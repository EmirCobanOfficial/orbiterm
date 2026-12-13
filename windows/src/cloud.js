'use strict';

// The Windows app's link to the Orbiterm API, in Electron's main process: the user's hacker name and tag, how
// many are online, their XP, and the friends, messages and notifications that the API pushes into a live socket. It
// ports the Mac app's Cloud.swift (with CloudBridge, the pages' "cloud" handler), Social.swift and ClientKey.swift.
// main.js tells it what only main.js knows (whether the user is working, how long since the last input, the theme),
// passes it the pages' "cloud" messages, pushes its state and live events to the pages, and kicks it after sleep; a
// network change it notices itself (watchNetwork). Nothing here waits on the network: the dashboard and the terminals
// work offline, the API catches up.
//
// Updates are the one part left out. The Mac app takes its builds from the API's offers; this app updates from GitHub
// releases (electron-updater, in main.js). So no build number goes to the API (its update offers, and its rule that
// pauses XP on a build a newer release replaced, are about Mac builds), `update` is always null and "check for updates"
// is just a heartbeat.

const crypto = require('node:crypto');
const cp = require('node:child_process');
const dc = require('node:diagnostics_channel');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUnseal } = require('./unseal');
const { dayAfterToday } = require('./tokenledger');

const API = 'https://terminal-api.atalaykarahan.com';
// Where Node's WebSocket reports the pings it answers (the API's, every 25 s); see `watch`.
const PING = 'undici:websocket:ping';
const THEME = /^[a-z0-9-]{1,40}$/;

// Only the friends, messages, notifications, feedback, Roadmap, account, sign-in, settings-sync, badges and releases endpoints,
// as the Mac's CloudBridge allows them; the pages never reach anything else with the token.
// v1/me/profile and v1/me/avatar: Settings → PROFILE's links and picture (profile.js). v1/orb/me: your ORB (social.js loadOrb).
// v1/wrapped: the season's Wrapped, read only, and POST v1/wrapped/watched (the API's wrapped.ts; wrapped.js), as the Mac's CloudBridge.
// v1/me/sanctions and v1/appeals: the restriction screen and its appeal (cloud.js).
const SOCIAL_ROUTES = ['v1/me/status', 'v1/me/activity', 'v1/me/leaderboard', 'v1/me/profile', 'v1/me/avatar', 'v1/feedback', 'v1/orb/me', 'v1/wrapped', 'v1/wrapped/watched', 'v1/me/sanctions',
  // The shared env's list, for the invites (social.js loadEnvInvites): this exact route and nothing under it, so no env value can
  // reach a page (envsync.js makes every other v1/env call itself, through envCall).
  'v1/env/shares'];
const SOCIAL_TREES = [
  'v1/social', 'v1/friends', 'v1/messages', 'v1/leaderboard', 'v1/notifications',
  'v1/roadmap',
  // The Roadmap's Build board (the API's build.ts; roadmap.js loadBuild), as the Mac's CloudBridge.
  'v1/build', 'v1/account', 'v1/auth', 'v1/settings', 'v1/badges', 'v1/releases', 'v1/appeals',
  // The shared notes (share, invite, accept, remove, leave, stop; web/notes.js and social.js), as the Mac's CloudBridge.
  'v1/notes',
  // A whole screen in one answer (the API's screens.ts: a person's profile page).
  'v1/screens',
];
// The calls the app makes itself for the notes' files and live line (attachments.js, notessync.js), never a page's: a file's
// upload is made and finished, removed or brought back, and a note's socket ticket asked for, each by its id.
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const APP_CALLS = [
  ['POST', new RegExp(`^v1/notes/${ID}/attachments$`)],
  ['POST', new RegExp(`^v1/notes/${ID}/ticket$`)],
  ['POST', new RegExp(`^v1/attachments/${ID}/(?:done|restore)$`)],
  ['DELETE', new RegExp(`^v1/attachments/${ID}$`)],
  // The speed reader's stats when it closes (pages/reader.js through main.js's term:readerReport), the Mac's Cloud.social call.
  ['POST', /^v1\/reader\/sessions$/],
  // Feedback with photos or videos (feedbackfiles.js): the feedback with its files' list, then each file's done.
  ['POST', /^v1\/feedback$/],
  ['POST', new RegExp(`^v1/feedback/files/${ID}/done$`)],
];
const FILE_PATH = new RegExp(`^v1/attachments/${ID}/file$`);
// A note's file is 20 MB at most (attachments.js): a download that says it's bigger isn't read.
const FILE_MAX = 20 * 1024 * 1024;
const under = (p, t) => p === t || p.startsWith(t + '/') || p.startsWith(t + '?');
// Signing out answers with this PC's new token: only signOut() here calls it, so the token stays in the main process
// and never reaches a page. Checked as the API reads the path (decoded, any case, slashes squeezed).
const PRIVATE = ['v1/account/signout'];
const isPrivate = (p) => {
  let d;
  try {
    d = decodeURIComponent(p).toLowerCase().replace(/\/{2,}/g, '/');
  } catch {
    return true;
  }
  return PRIVATE.some((t) => under(d, t));
};
// A fragment or a ';' parameter isn't sent as part of the path, so what's checked wouldn't be what goes out
// ("v1/account/signout#" would reach sign-out).
const allowed = (p) =>
  !/[#;]/.test(p) && !p.includes('..') && !isPrivate(p) && (SOCIAL_ROUTES.includes(p) || SOCIAL_TREES.some((t) => under(p, t)));
// The shared env's own calls (envsync.js), never a page's: its shares and what it needs to know who this account is.
const ENV_CALLS = new RegExp(`^v1/(?:env/shares(?:/${ID}(?:/(?:changes|files|files/remove|restore|accept|log|members|members/${ID}|admins/${ID}))?)?|social(?:/profile/me)?|account)(?:\\?[A-Za-z0-9=&_.-]*)?$`);
// The AI tools the API counts hours with for their badges (its badges.ts).
const TOOLS = new Set(['claude', 'codex', 'gemini', 'antigravity', 'cursor']);

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

// What the API accepts about the app (api/src/routes.ts) is plain characters only, so a later admin page can't be fed
// markup through them. A value it refuses fails the whole call, every minute, so anything else is dropped here.
const clean = (s, notAllowed, max) => String(s).replace(notAllowed, '').replace(/\s+/g, ' ').trim().slice(0, max);

// main.js's answers, guarded: a mistake there mustn't stop the heartbeat.
const ask = (f, fallback) => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

// Written to a temporary file first, then renamed over the old one, so a crash halfway leaves the old file rather than
// half a new one. Windows can refuse the rename while something (an antivirus scan) has the file open: then in place.
function write(file, data, mode) {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, data, { mode });
    fs.renameSync(temp, file);
  } catch {
    try {
      fs.rmSync(temp, { force: true });
      fs.writeFileSync(file, data, { mode });
    } catch {}
  }
}

// Which PC an account belongs to: SHA-256 of the machine's ID with the Mac app's salt, so it reveals nothing about the
// hardware. On Windows the ID is the MachineGuid that Windows writes at setup; on a Mac (while developing) it's the
// hardware UUID, which gives the Mac app's own hash. It signs nobody in (other software can read either); the token does.
function machineId() {
  const run = (file, args) =>
    new Promise((resolve) => {
      cp.execFile(file, args, { encoding: 'utf8', windowsHide: true, timeout: 10_000 }, (err, out) =>
        // Without NULs, in case the tool answers in UTF-16.
        resolve(err ? '' : String(out).replace(/\0/g, '')),
      );
    });
  return (async () => {
    if (process.platform === 'win32') {
      const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
      // The 64-bit view first: a 32-bit process would read WOW6432Node, which has no MachineGuid. 32-bit Windows has no
      // such view, hence the second try.
      for (const view of [['/reg:64'], []]) {
        const out = await run(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', ...view]);
        const m = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(out);
        if (m) return m[1];
      }
    } else if (process.platform === 'darwin') {
      const m = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(await run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']));
      if (m) return m[1];
    }
    return '';
  })();
}

// The system as the heartbeat reports it, e.g. "Windows 11 Pro (10.0.26100)". Windows 11 still calls itself Windows 10
// in the registry name os.version() reads (newer Node corrects that itself); its builds start at 22000.
function systemVersion() {
  const release = os.release();
  if (process.platform !== 'win32') return `${os.type()} ${release}`;
  let name = os.version() || 'Windows';
  if (Number(release.split('.')[2]) >= 22000) name = name.replace(/^Windows 10\b/, 'Windows 11');
  return `${name} (${release})`;
}

// Released builds sign every call to the API with a key the public repository never has. The released app holds it in
// its guard (native/guard.c: resources\guard.node, which signs only inside that release's own program); a run from the
// sources against the local API (npm run staging) has its key passed in. The API serves only the published app that
// way (its src/clientauth.ts): a copy built from source can't sign, so it earns no XP and can't use friends or messages.
// `intact`: whether the app's pages are still the release's own (main.js); nothing is signed when they aren't.
function signer(clientKey, guard, intact = () => true) {
  const key =
    clientKey && clientKey.id && /^(?:[0-9a-f]{2})+$/i.test(String(clientKey.secret || ''))
      ? { id: String(clientKey.id), secret: Buffer.from(String(clientKey.secret), 'hex') }
      : null;
  // How far the API's clock is ahead of this PC's (from its Date header), in seconds: a PC set to the wrong time still
  // signs with a time the API accepts.
  let skew = 0;
  return {
    // Adds x-at-key, x-at-time, x-at-nonce and x-at-sig: HMAC-SHA256 of "v2", the time, a new random nonce, the method,
    // the path with query, the body's SHA-256 and the Authorization header's SHA-256. The API takes each nonce once and
    // only with that token, so a call copied off the wire can't be sent again or under another account.
    sign(method, url, body, headers) {
      if ((!key && !guard) || !intact()) return;
      const time = String(Math.trunc(Date.now() / 1000 + skew));
      const nonce = crypto.randomBytes(16).toString('hex');
      const text = ['v2', time, nonce, method, url.pathname + url.search, sha256(body ?? ''), sha256(headers.authorization ?? '')].join('\n');
      const signed = guard ? guard.sign(text) : { id: key.id, sig: crypto.createHmac('sha256', key.secret).update(text).digest('hex') };
      if (!signed) return;
      headers['x-at-key'] = signed.id;
      headers['x-at-time'] = time;
      headers['x-at-nonce'] = nonce;
      headers['x-at-sig'] = signed.sig;
    },
    // Keeps up with the API's clock from a reply.
    learn(res) {
      const date = Date.parse(res.headers.get('date') || '');
      if (!Number.isNaN(date)) skew = (date - Date.now()) / 1000;
    },
  };
}

// Whether this PC has a network, as Chromium's own watch on Windows' network adapters has it (Electron's net.isOnline:
// a reading, nothing goes out to ask). Null outside Electron (cloud.js run by plain Node, where `electron` is only the
// path to its program): then only main.js's kicks tell of a change.
function electronOnline() {
  try {
    const { net } = require('electron');
    return net && typeof net.isOnline === 'function' ? () => net.isOnline() : null;
  } catch {
    return null;
  }
}

// A reply outside 2xx: its status and the API's error code ('' when it gave none).
class Failure extends Error {
  constructor(status, code) {
    super(code || `http_${status}`);
    this.status = status;
    this.code = code;
  }
}

// The API client for main.js. Options:
// - apiBase: the API (default ATALAY_API_URL, else production)
// - dataDir: a folder of the app's for the device token, the pending name and these settings
// - version: the app's version; clientKey: { id, secret (hex) }, or null to call unsigned
// - isActive(): is the user working right now, for XP (on the Mac, Activity.swift: input in the last five minutes and a
//   sign of work in the last five: a busy Claude session, a job using the CPU, typing in a chat or terminal)
// - idleSeconds(): seconds since the last key, mouse or touch input anywhere on the PC, for "away"
// - theme(): the chosen theme's id
// - mascot(): -1 when the Viktoria mascot is off, else her Mischief level (0..3), for the profile
// - onChange(state): the page's state changed (`json()`); onSocial(text): a live event
// - tools(): the AI tools at work since the last heartbeat (claude, codex, gemini, antigravity), for their badges
// - protect: { seal(text), open(bytes) }, both async: text sealed by Windows for this user (Electron's safeStorage); only
//   `open` is used, to read the keys the old end-to-end encrypted messages were sealed with (unseal.js). Without it
//   nothing of them is opened here.
// - tokens: the token ledger (tokenledger.js), { start(), batch(max), sent(batch) }: the tokens burned, sent after a heartbeat
// - isOnline(): whether the PC has a network now (default Electron's net.isOnline; none outside Electron)
// No input for this long (seconds) reads as away from the keyboard (the Mac's Social.awayAfter).
const AWAY_AFTER = 300;

function createCloud(opts = {}) {
  const dataDir = opts.dataDir;
  if (!dataDir) throw new Error('createCloud: dataDir is required');
  const isOnline = typeof opts.isOnline === 'function' ? opts.isOnline : electronOnline();
  const isActive = opts.isActive || (() => false);
  const toolsAtWork = opts.tools || (() => []);
  const idleSeconds = opts.idleSeconds || (() => 0);
  const theme = opts.theme || (() => 'atalay');
  const mascot = opts.mascot || (() => -1);
  const onChange = opts.onChange || (() => {});
  const onSocial = opts.onSocial || (() => {});
  // The network came back: what else holds a line to the API tries again too (main.js: the shared notes' lines).
  const onNetBack = opts.onNetBack || (() => {});
  // How calls go out: Node's fetch by default; the app passes Electron's net.fetch, which goes through Windows' proxy
  // settings and certificate store (antivirus that scans HTTPS, a company proxy).
  const fetcher = opts.fetch || fetch;
  // The shared staging API answers only calls with its access key (the API's src/gate.ts); anything else gets a plain 404.
  // Only a staging build has one (main.js), and it goes to that API's own address and nowhere else.
  const accessKey = typeof opts.accessKey === 'string' && opts.accessKey ? opts.accessKey : null;
  // Paths resolve against the base like links in a page, so it ends with a slash.
  const base = new URL(String(opts.apiBase || process.env.ATALAY_API_URL || API).replace(/\/*$/, '/'));
  const version = clean(opts.version || 'dev', /[^A-Za-z0-9.+-]/g, 32) || 'dev';
  const osVersion = clean(systemVersion(), /[^A-Za-z0-9 ().,+_-]/g, 64);
  const key = signer(opts.clientKey, opts.guard);
  // What the app reports about itself when it registers and on every heartbeat. No build number: see the top.
  const client = () => ({ appVersion: version, osVersion });

  // ---------- what's kept on this PC ----------

  // The device token, kept in the app's folder and readable by this user only. One per API (production, a local one
  // while developing), so the two never sign each other out; named as the Mac app names it.
  const host = base.hostname.replace(/^\[|\]$/g, '').replace(/[^A-Za-z0-9.-]/g, '_') || 'api';
  const tokenFile = path.join(dataDir, `device-token-${host}${base.port ? `-${base.port}` : ''}`);
  const readToken = () => {
    try {
      return fs.readFileSync(tokenFile, 'utf8').trim() || null;
    } catch {
      return null;
    }
  };
  const saveToken = (token) => {
    if (token) return write(tokenFile, token, 0o600);
    try {
      fs.rmSync(tokenFile, { force: true });
    } catch {}
  };

  // What the Mac app keeps in UserDefaults, under the same names: the last known name, tag and XP (an offline launch
  // shows them), a name picked offline, "install updates right away", "share my token counts" (and the first day it lets
  // go out) and a machine ID of its own when there's none.
  const settingsFile = path.join(dataDir, 'cloud.json');
  let settings = {};
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (s && typeof s === 'object' && !Array.isArray(s)) settings = s;
  } catch {}
  function save(changes) {
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === undefined) delete settings[k];
      else settings[k] = v;
    }
    write(settingsFile, JSON.stringify(settings, null, 2));
  }

  // A name picked while the API was out of reach (first launch or a rename). It shows at once, stays on this PC across
  // restarts and goes to the API with the first heartbeat that gets through.
  const pendingName = () => (typeof settings.pendingHackerName === 'string' && settings.pendingHackerName) || null;
  const setPending = (name) => save({ pendingHackerName: name });

  let hashed = null;
  const deviceHash = () =>
    (hashed ??= machineId().then((id) => {
      if (!id) {
        // No machine ID (never seen on a real PC): a random one kept by the app, so PCs never share a hash.
        id = (typeof settings.fallbackDeviceID === 'string' && settings.fallbackDeviceID) || crypto.randomUUID().toUpperCase();
        save({ fallbackDeviceID: id });
      }
      return sha256('atalay-terminal/device/v1:' + id);
    }));

  // ---------- state ----------

  // Starts with the last known name and tag (or a name picked offline), so an offline launch still shows them.
  let S = {
    reachable: false,
    // Null until the API answered; false means the user still has to pick a way in (the welcome screen).
    registered: null,
    hackerName: pendingName() ?? (typeof settings.hackerName === 'string' ? settings.hackerName : null),
    // Names repeat; name + tag (1-9999, shown as #0427) is unique, like Discord.
    tag: Number.isInteger(settings.hackerTag) ? settings.hackerTag : null,
    online: 0,
    working: null,
    // Settings: "install updates right away", kept for main.js's updater to read.
    updateRightAway: settings.updateRightAway === true,
    // Settings, "check for updates": asking now, and when it last asked (ms).
    checking: false,
    checkedAt: null,
    xpPaused: false,
    orb: null,
    // Why the API refused a name picked offline ("name_full", ...), for the page to show once.
    nameError: null,
    // Your level and active time as the API counts them (api/src/xp.ts); the pages show them as they are.
    xp: settings.xp && typeof settings.xp === 'object' ? settings.xp : null,
    // Settings → Privacy, "share my token counts": off, this PC sends the API no token counts at all (sendUsage).
    shareTokens: settings.shareTokens !== false,
    // The account is suspended (the heartbeat answered 403 account_suspended): the page shows why and until when
    // (cloud.js, from v1/me/sanctions, which a suspended account can still reach).
    suspended: false,
  };
  let running = false;

  // What the dashboard page shows (Cloud.json on the Mac): the hacker name and tag, online count, version and XP. The
  // update fields are there as the page expects them, and empty.
  function json() {
    return {
      reachable: S.reachable, registered: S.registered, hackerName: S.hackerName, tag: S.tag,
      online: S.online, working: S.working, version, build: 0,
      update: null, updating: null, updateError: null, nameError: S.nameError,
      updateReady: false, updateRightAway: S.updateRightAway, checking: S.checking, checkedAt: S.checkedAt,
      xpPaused: S.xpPaused, xp: S.xp, orb: S.orb,
      shareTokens: S.shareTokens, suspended: S.suspended,
    };
  }

  // Every change goes through here, as through `state`'s didSet in Cloud.swift: the name, tag and XP are kept for an
  // offline launch, the page hears about it, and the live socket opens or closes with the sign-in.
  function set(changes) {
    const old = S;
    const before = JSON.stringify(json());
    S = { ...S, ...changes };
    if (JSON.stringify(json()) === before) return;
    const kept = {};
    if (S.hackerName !== old.hackerName) kept.hackerName = S.hackerName;
    if (S.tag !== old.tag) kept.hackerTag = S.tag;
    if (S.xp && JSON.stringify(S.xp) !== JSON.stringify(old.xp)) kept.xp = S.xp;
    if (Object.keys(kept).length) save(kept);
    if (!running) return;
    try {
      onChange(json());
    } catch (e) {
      console.error('cloud: onChange', e);
    }
    sync();
  }

  // ---------- hacker name and heartbeat ----------

  let timer = null;
  let beating = null;

  // Every minute, at launch and after sleep or a network change. Signed in: a heartbeat. Without a token (first launch,
  // a lost token, launched offline): ask the API, which no longer recognises a PC by its hash, so the user picks a name.
  // Asked for while one runs, it waits for that one.
  function beat() {
    if (!beating) {
      beating = (async () => {
        const token = readToken();
        if (token) await heartbeat(token);
        else await identify();
      })()
        .catch((e) => console.error('cloud: heartbeat', e))
        .finally(() => {
          beating = null;
        });
    }
    return beating;
  }

  // Keeps this PC online, says whether its user is working (XP) and sends a name picked offline.
  async function heartbeat(token) {
    // The theme too: the leaderboard shows someone's card in their theme, and anyone can take it.
    const body = { ...client(), active: !!ask(isActive, false), tz: -Math.round(new Date().getTimezoneOffset()) };
    const th = ask(theme, '');
    if (typeof th === 'string' && THEME.test(th)) body.theme = th;
    // Viktoria too: -1 when she is off, else her Mischief level (0..3); a profile shows it.
    const mc = ask(mascot, -1);
    if (Number.isInteger(mc) && mc >= -1 && mc <= 3) body.mascot = mc;
    // Which AI tools were at work, for their badges (hours with each).
    const tools = ask(toolsAtWork, []);
    body.tools = Array.isArray(tools) ? [...new Set(tools)].filter((t) => TOOLS.has(t)).sort() : [];
    let a;
    try {
      a = await call('POST', 'v1/heartbeat', body, token);
      // No name (nor tag) yet: a token from `begin`, before signing in or picking one.
      if (!(a.hackerName === null || a.hackerName === undefined || typeof a.hackerName === 'string') || !Number.isInteger(a.online)) throw new Error('unexpected answer');
    } catch (e) {
      if (e.status === 403 && e.code === 'account_suspended') return set({ reachable: true, suspended: true });
      if (e.status !== 401) return set({ reachable: false });
      // The token isn't valid anymore: start over.
      saveToken(null);
      return identify();
    }
    let name = typeof a.hackerName === 'string' ? a.hackerName : null;
    let tag = Number.isInteger(a.tag) ? a.tag : null;
    const wanted = pendingName();
    if (wanted) {
      const r = await send(wanted, token);
      if (r.saved) {
        if (pendingName() === wanted) setPending(null);
        name = r.name;
        tag = r.tag;
      } else if (r.refused) {
        if (pendingName() === wanted) setPending(null);
        set({ nameError: r.refused });
      } else {
        name = wanted;
        tag = S.tag ?? tag;
      }
    }
    set({
      reachable: true, registered: true, hackerName: name, tag, online: a.online, working: Number.isInteger(a.working) ? a.working : null,
      xp: a.xp && typeof a.xp === 'object' ? a.xp : S.xp, xpPaused: a.xpPaused === true,
      orb: a.orb && typeof a.orb === 'object' ? a.orb : S.orb, suspended: false,
    });
    // Without a name the API takes none yet: they wait for the account it signs in to. Not awaited: the first read of
    // every transcript and the POSTs can take minutes, and the beat must stay free meanwhile.
    if (typeof a.hackerName === 'string') sendUsage(token).catch((e) => console.error('cloud: usage', e));
  }

  // Tokens burned (tokenledger.js): the days that changed since they last went out, at most every five minutes, a few
  // hundred rows a call, each already as the API takes it. The API keeps the larger of each number, so a call that fails is
  // simply made again. It takes each row on its own and names any it can't (`rejected`), so one bad row never costs the
  // others; a call it refuses whole as malformed isn't made again (it never would take it).
  let usageAt = 0;
  let sendingUsage = false;
  async function sendUsage(token) {
    const tokens = opts.tokens;
    // Settings → Privacy, "share my token counts" off: none go out, nor the past days the first read found. Turned back
    // on, only the days after that day go out (shareTokensFrom, setShareTokens).
    if (!tokens || !S.shareTokens || sendingUsage || Date.now() - usageAt < 290_000) return;
    sendingUsage = true;
    usageAt = Date.now();
    try {
      for (let i = 0; i < 8; i++) {
        const from = shareTokensFrom();
        const batch = await tokens.batch(500, from);
        if (!batch) return;
        // Asked again right before each call: making a batch can take minutes the first time, and the switch may have
        // been turned off meanwhile (or off and on again, which moves the first day that may go out).
        if (!S.shareTokens || shareTokensFrom() !== from) return;
        try {
          const a = await call('POST', 'v1/usage', { source: batch.source, days: batch.rows }, token);
          if (Array.isArray(a.rejected) && a.rejected.length) console.warn(`cloud: the API left out ${a.rejected.length} token rows of ${batch.rows.length}`);
          tokens.sent(batch);
        } catch (e) {
          if (e.status !== 400) return;
          tokens.sent(batch);
        }
      }
    } finally {
      sendingUsage = false;
    }
  }

  // The first day whose token counts may go out (the ledger's batch), null when "share my token counts" was never turned
  // back on after being off.
  const shareTokensFrom = () => (typeof settings.shareTokensFrom === 'string' && settings.shareTokensFrom) || null;

  // Settings → Privacy, "share my token counts" (the "cloud" handler's shareTokens), kept on this PC.
  function setShareTokens(on) {
    // Back on after being off: only the days after today go out from now on. Today, the days it was off and any day not
    // sent before it was turned off stay on this PC, since it was off on all or part of them.
    if (on && !S.shareTokens) {
      const from = dayAfterToday();
      if (from > (shareTokensFrom() || '')) save({ shareTokensFrom: from });
    }
    save({ shareTokens: on });
    set({ shareTokens: on });
  }

  async function identify() {
    let a;
    try {
      a = await call('POST', 'v1/devices/identify', { ...client(), deviceHash: await deviceHash() });
      if (typeof a.known !== 'boolean') throw new Error('unexpected answer');
    } catch {
      return set({ reachable: false });
    }
    if (a.known && typeof a.token === 'string') {
      saveToken(a.token);
      return heartbeat(a.token);
    }
    const name = pendingName();
    if (name) {
      // Named offline before this PC was registered: register with that name now.
      setPending(null);
      const r = await register(name);
      if (r.error) set({ reachable: true, registered: false, hackerName: null, tag: null, nameError: r.error });
      return;
    }
    set({ reachable: true, registered: false, hackerName: null, tag: null });
  }

  // What became of a name the user picked, as the page's reply: done, queued (kept on this PC while offline, sent when
  // the API answers again) or refused with the API's code.
  const DONE = () => ({ error: null });

  // The one registration under way (`begin`, or `register` before there's a token): a second click, or a guest name typed
  // while a sign-in's `begin` is still on its way, waits for it and then goes on its token, instead of making another
  // device (which would take this PC's hash from the first and leave a name behind).
  let registering = null;

  async function registerOnce(name) {
    while (registering) {
      const r = registering;
      await r.catch(() => {});
      if (registering === r) registering = null;
    }
    // A token already (from `begin`: a sign-in started on the welcome screen, or a new account just signed in to): the
    // name goes on it.
    if (readToken()) return name ? rename(name) : DONE();
    const t = create(name);
    registering = t;
    let outcome;
    try {
      outcome = await t;
    } finally {
      if (registering === t) registering = null;
    }
    // Online with its name at once. Not inside the task: a heartbeat that hears 401 registers again, and would wait on itself.
    const token = readToken();
    if (!outcome.error && name && token) await heartbeat(token);
    return outcome;
  }

  // The user picked a name (the page's "register").
  const register = (name) => registerOnce(name);

  // The welcome screen's sign-in: signing in needs a token, so this PC gets one without a name. Signing in to an account
  // then brings that account's name, XP and friends; a new account picks its name after (`register`). The API keeps a PC
  // without a name out of sight meanwhile. Already has a token: nothing to do.
  const begin = () => registerOnce(null);

  // POST /v1/devices, with a name or without one (`begin`). A token that came meanwhile is never replaced.
  async function create(name) {
    const body = { ...client(), deviceHash: await deviceHash() };
    if (name) body.hackerName = name;
    for (let attempt = 0; attempt < 2; attempt++) {
      let a;
      try {
        a = await call('POST', 'v1/devices', body);
        if (typeof a.token !== 'string' || !(a.hackerName === null || a.hackerName === undefined || typeof a.hackerName === 'string')) {
          throw new Error('unexpected answer');
        }
      } catch (e) {
        // Another copy of the app registering this PC at the same moment: once more (the API frees the hash).
        if (e.status === 409 && e.code === 'device_exists' && attempt === 0) continue;
        if (e.status) return { error: e.code || 'failed' };
        set({ reachable: false });
        return name ? keep(name) : { error: 'offline' };
      }
      if (readToken()) return name ? rename(name) : DONE();
      saveToken(a.token);
      if (name && pendingName() === name) setPending(null);
      set({
        reachable: true, registered: true, hackerName: typeof a.hackerName === 'string' ? a.hackerName : null,
        tag: Number.isInteger(a.tag) ? a.tag : null, nameError: null,
      });
      return DONE();
    }
    // Still taken: a name waits here and goes with the next heartbeat (identify registers it).
    return name ? keep(name) : { error: 'device_exists' };
  }

  async function rename(name) {
    const token = readToken();
    if (!token || !S.reachable) return keep(name);
    const r = await send(name, token);
    if (r.saved) {
      setPending(null);
      set({ hackerName: r.name, tag: r.tag, nameError: null });
      return DONE();
    }
    if (r.refused) return { error: r.refused };
    // Offline or signed out: the next heartbeat sends it (signing in again first).
    return keep(name);
  }

  // Saved (with the tag it got), refused (the API said no, with its code) or neither: try again later.
  async function send(name, token) {
    try {
      const a = await call('PATCH', 'v1/me', { hackerName: name }, token);
      if (typeof a.hackerName === 'string' && Number.isInteger(a.tag)) return { saved: true, name: a.hackerName, tag: a.tag };
    } catch (e) {
      if (e.status && e.status < 500 && e.status !== 401) return { refused: e.code || 'failed' };
    }
    return {};
  }

  // Keeps a name picked while the API is out of reach: it shows at once and goes out with the next heartbeat.
  function keep(name) {
    setPending(name);
    set({ hackerName: name, nameError: null });
    return { error: null, queued: true };
  }

  // Settings, "check for updates": the API offers this app nothing, so it's a heartbeat now (main.js's updater asks
  // GitHub).
  async function checkUpdate() {
    if (S.checking) return;
    set({ checking: true });
    await beat();
    set({ checking: false, checkedAt: Date.now() });
  }

  function setUpdateRightAway(on) {
    save({ updateRightAway: on });
    set({ updateRightAway: on });
  }

  // ---------- the account (Settings → ACCOUNT, account.js) ----------

  // Why a call failed, as the page shows it: the API's code, or "offline" when it couldn't be reached.
  const why = (e) => (e && e.status ? e.code || 'failed' : 'offline');

  // This PC leaves the account and goes on as a guest, under the same name with a new tag; the account stays on the
  // server, to sign in to again. The new token comes straight here, never to a page. Null when done, else why not.
  async function signOut() {
    const token = readToken();
    if (!token) return 'signed_out';
    let a;
    try {
      a = await call('POST', 'v1/account/signout', {}, token);
      if (typeof a.token !== 'string' || typeof a.hackerName !== 'string' || !Number.isInteger(a.tag)) throw new Error('unexpected answer');
    } catch (e) {
      return why(e);
    }
    saveToken(a.token);
    set({ hackerName: a.hackerName, tag: a.tag });
    await heartbeat(a.token);
    // The API closed the live line it had with the old token: a new one now, with the new token's ticket.
    delay = 2;
    detach();
    open();
    return null;
  }

  // The account is deleted on the server (hidden at once, signed out on all its computers, erased after the days the API
  // keeps it); this PC starts over as on its first launch (the welcome screen again). `reason` and `text`: why they're
  // leaving, if they said (account.js deleteData), kept with the deleted account.
  async function deleteAccount(reason, text) {
    const token = readToken();
    if (!token) return 'signed_out';
    const reasons = {};
    if (typeof reason === 'string' && reason) reasons.reason = reason.slice(0, 40);
    if (typeof text === 'string' && text) reasons.text = text.slice(0, 1000);
    try {
      await call('DELETE', 'v1/account', Object.keys(reasons).length ? reasons : undefined, token);
    } catch (e) {
      return why(e);
    }
    saveToken(null);
    setPending(null);
    save({ xp: null });
    set({ registered: false, hackerName: null, tag: null, xp: null, orb: null });
    await identify();
    return null;
  }

  // ---------- friends and messages ----------

  // A one-use ticket for the live socket (it can't carry the token in a header from every client).
  async function liveTicket() {
    const token = readToken();
    if (!token) return null;
    try {
      const a = await call('POST', 'v1/live/ticket', {}, token);
      return typeof a.ticket === 'string' ? a.ticket : null;
    } catch {
      return null;
    }
  }

  function liveURL(ticket) {
    const u = new URL('v1/live', base);
    u.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    u.searchParams.set('ticket', ticket);
    // `hb`: this app says whether its user is away at once and again every 25 s (checkAway), so the API takes it as away
    // until it has and lets the line go when it falls quiet.
    u.searchParams.set('hb', '1');
    // A WebSocket from here can't count on carrying a header, so the address carries an HMAC of its one-use ticket
    // under the access key instead: it proves the key without giving it away, and is no use with another ticket.
    if (accessKey) u.searchParams.set('ak', crypto.createHmac('sha256', accessKey).update(ticket).digest('hex'));
    return u.href;
  }

  // The friends and messages endpoints for the pages: JSON in, the API's JSON out, or `{error}` with its code
  // ("offline" when it can't be reached, "signed_out" before there's a token). `own`: a call the app makes itself
  // (unseal.js), to a path it wrote: those aren't among the ones pages may reach.
  async function social(method, p, body, own = false) {
    const token = readToken();
    if (!token) return { error: 'signed_out' };
    let url;
    try {
      url = new URL(p, base);
    } catch {
      return { error: 'bad_path' };
    }
    // The path as it resolved must still be one of the allowed ones: Node's URL reads %2e%2e as "..", which the check
    // on the path as sent doesn't see.
    if (url.origin !== base.origin || !url.href.startsWith(base.href) || !(own || allowed(url.href.slice(base.href.length)))) {
      return { error: 'bad_path' };
    }
    method = method.toUpperCase();
    const withBody = method !== 'GET' && method !== 'HEAD' && body !== null && typeof body === 'object';
    try {
      const r = await request(method, url, withBody ? body : undefined, token);
      let json = null;
      try {
        json = JSON.parse(r.text);
      } catch {}
      if (r.status >= 200 && r.status < 300) return json ?? {};
      // Signed out (another install on this PC took the token): the heartbeat signs in again.
      if (r.status === 401 && running) beat();
      const failure = { error: json && typeof json.error === 'string' ? json.error : `http_${r.status}` };
      // A timed ban (403 feedback_banned) says until when; the page words it.
      if (json && typeof json.until === 'string') failure.until = json.until;
      // A wait in seconds (429 too_frequent on a profile comment); the page counts it down.
      if (json && typeof json.retryAfter === 'number' && Number.isFinite(json.retryAfter)) failure.retryAfter = json.retryAfter;
      // A file too big for its kind (413 too_big) says which kind and its limit; the feedback window words it.
      if (json && typeof json.kind === 'string') failure.kind = json.kind;
      if (json && typeof json.limit === 'number') failure.limit = json.limit;
      return failure;
    } catch {
      return { error: 'offline' };
    }
  }

  // The shared env's calls (envsync.js): one of ENV_CALLS, with the token; the API's JSON or { error } with its code.
  async function envCall(method, p, body) {
    p = String(p);
    if (/[#;]/.test(p) || p.includes('..') || !ENV_CALLS.test(p)) return { error: 'bad_path' };
    return social(String(method || 'GET'), p, body, true);
  }

  // ---------- the shared notes' own calls (the Mac's Cloud.notesTicket and fileData, Attachments.swift) ----------

  // One of APP_CALLS: the API's JSON, or { error } with its code. Never a page's path (attachments.js and notessync.js build
  // these from ids they checked).
  async function appCall(method, p, body) {
    const m = String(method || '').toUpperCase();
    if (!APP_CALLS.some(([verb, rx]) => verb === m && rx.test(p))) return { error: 'bad_path' };
    return social(m, p, body, true);
  }

  // A shared note's socket: a ticket (one use, 30 s) and the address to open it at, { url }; { gone } when this account isn't in
  // the note any more, { error } when the API can't be reached. The page opens the socket; the staging API's gate takes the
  // `ak` proof in the address (a page's WebSocket can't add a header), as the live line does.
  async function notesTicket(id) {
    const nid = String(id || '').toLowerCase();
    if (!new RegExp(`^${ID}$`).test(nid)) return { error: 'bad_id' };
    const d = await appCall('POST', `v1/notes/${nid}/ticket`, {});
    if (!d || typeof d !== 'object') return { error: 'offline' };
    if (typeof d.ticket === 'string' && d.ticket) {
      const u = new URL(`v1/notes/${nid}/sync`, base);
      u.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
      u.searchParams.set('ticket', d.ticket);
      if (accessKey) u.searchParams.set('ak', crypto.createHmac('sha256', accessKey).update(d.ticket).digest('hex'));
      return { url: u.href };
    }
    if (d.error === 'not_found') return { gone: true };
    return { error: typeof d.error === 'string' ? d.error : 'offline' };
  }

  // A signed GET of a shared note's file, streamed by the API: { data, headers } (names in lower case), or { error, headers }
  // with the API's code ("offline", "signed_out", "http_<status>"). Two minutes at most.
  async function fileData(p) {
    const token = readToken();
    if (!token) return { error: 'signed_out', headers: {} };
    if (!FILE_PATH.test(p)) return { error: 'bad_path', headers: {} };
    const url = new URL(p, base);
    const headers = { authorization: 'Bearer ' + token };
    if (accessKey) headers['x-orbiterm-access'] = accessKey;
    headers['x-orbiterm-lang'] = require('./i18n').lang();
    key.sign('GET', url, undefined, headers);
    try {
      const res = await fetcher(String(url), { method: 'GET', headers, signal: AbortSignal.timeout(120_000) });
      key.learn(res);
      const h = {};
      res.headers.forEach((v, k) => {
        h[k.toLowerCase()] = v;
      });
      if (res.status >= 200 && res.status < 300) {
        if (Number(h['content-length']) > FILE_MAX + 1024) return { error: 'bad_answer', headers: h };
        const data = Buffer.from(await res.arrayBuffer());
        if (data.length > FILE_MAX + 1024) return { error: 'bad_answer', headers: h };
        return { data, headers: h };
      }
      if (res.status === 401 && running) beat();
      if (res.status === 426 && typeof opts.onUpdateRequired === 'function') opts.onUpdateRequired();
      let code = '';
      try {
        const j = JSON.parse(await res.text());
        if (j && typeof j.error === 'string') code = j.error;
      } catch {}
      return { error: code || `http_${res.status}`, headers: h };
    } catch {
      return { error: 'offline', headers: {} };
    }
  }

  // ---------- the messages sealed end to end before (unseal.js, the Mac's Unseal.swift) ----------
  // Messages are encrypted on the server now. The keys the old versions kept sit in a file of the app's folder sealed by
  // Windows for this user, one per API as the token is; unseal.js reads them and hands the server what it needs to open
  // the old messages. Nothing is ever written to that file; once the server has no sealed message of this account left,
  // unseal.js has it deleted, so the old keys stop existing.
  const vaultFile = path.join(dataDir, `e2ee-vault-${host}${base.port ? `-${base.port}` : ''}`);
  const unseal =
    opts.protect && typeof opts.protect.open === 'function'
      ? createUnseal({
          social: (method, p, body) => social(method, p, body, true),
          async loadVault() {
            let sealed;
            try {
              sealed = fs.readFileSync(vaultFile);
            } catch (e) {
              if (e.code === 'ENOENT') return null;
              throw e;
            }
            return opts.protect.open(sealed);
          },
          dropVault() {
            fs.rmSync(vaultFile, { force: true });
          },
        })
      : null;

  // ---------- the live socket (Social.swift) ----------
  // The app's live line to the API for friends and messages: one WebSocket the API pushes events into (a message, a
  // friend request, a friend coming online). It opens once this PC is signed in and reopens on its own after a drop, at
  // once when the PC woke up (main.js) or the network came back (watchNetwork).

  let ws = null;
  // The line's last `hello`, for a page that loaded again (Ctrl+R): its modules load their data on it, and the line stays open.
  let lastHello = null;
  let opening = false;
  let delay = 2;
  let retry = null;
  let signedIn = false;
  let away = false;
  let awayTimer = null;
  // Set when the PC goes to sleep (main.js: powerMonitor's suspend), and held after it wakes until input comes after the
  // wake: a wake at night is nobody at the keyboard. `wokeAt`: when it woke (resume), to tell input since then.
  let asleep = false;
  let wokeAt = 0;
  // When the API was last told: said again every 25 s, which keeps the line alive (`hb`).
  let toldAt = 0;
  let watchdog = null;
  let heard = 0;
  let pingsSeen = false;
  let noSocket = false;

  // Cloud's state changed: keep the line open while signed in and the API answers. Not before there's a name: a token
  // from the welcome screen (`begin`) reaches no friends or messages yet.
  function sync() {
    signedIn = S.registered === true && !!S.hackerName;
    if (signedIn && S.reachable) open();
    if (!signedIn) close();
  }

  function open() {
    if (!running || !signedIn || ws || opening) return;
    if (typeof WebSocket !== 'function') {
      if (!noSocket) console.warn("cloud: this Node has no WebSocket, so friends and messages won't update live");
      noSocket = true;
      return;
    }
    opening = true;
    clearTimeout(retry);
    retry = null;
    liveTicket()
      .then((ticket) => {
        if (!running || !signedIn) return;
        if (!ticket) return later();
        const t = new WebSocket(liveURL(ticket));
        ws = t;
        t.onopen = () => {
          if (ws !== t) return;
          heard = Date.now();
          // Measured now, not the last word: it may be from before a sleep.
          checkAway(true);
        };
        t.onmessage = (e) => {
          if (ws !== t) return;
          heard = Date.now();
          if (typeof e.data !== 'string') return;
          delay = 2;
          event(e.data);
        };
        t.onerror = t.onclose = () => drop(t);
        watch(t);
        watchInput();
      })
      .catch((e) => {
        console.error('cloud: live socket', e);
        later();
      })
      .finally(() => {
        opening = false;
      });
  }

  // Each event goes to main.js (the dashboard, the notices and the chat panels hear every one) as JSON.stringify writes
  // it, not as it came: main.js runs it in the pages as code (`social(${text})`), so a line that isn't JSON never gets
  // there. Your own XP changing (the daily bonus, a new level) also updates the state, so the top bar shows it at once.
  function event(text) {
    let e;
    try {
      e = JSON.parse(text);
    } catch {
      return;
    }
    deliver(e);
  }

  function deliver(e) {
    if (e && e.type === 'hello') lastHello = JSON.stringify(e);
    try {
      onSocial(JSON.stringify(e));
    } catch (err) {
      console.error('cloud: onSocial', err);
    }
    if (e && e.type === 'xp' && e.xp && typeof e.xp === 'object') set({ xp: e.xp });
    // The line (re)connected: the messages sealed end to end before, opened if this PC still has their keys.
    if (e && e.type === 'hello' && unseal) unseal.run();
  }

  // The API pings every 25 s and Node's WebSocket answers by itself, but unlike the Mac app's it can't ping on its own
  // to check the line (Electron 45's, Node 24 with undici 7, has no ping; Electron's net.WebSocket neither), and the API
  // answers nothing the app sends (it only reads `afk`), so a ping of the app's own would go unanswered. So this side
  // listens for the API's pings, the Mac's check turned around: a line that died silently (sleep, a network switch)
  // shows by their stopping, and with nothing heard for 35 s (a ping missed, plus the 10 s the Mac app waits for a
  // pong) it counts as dead. Node tells of pings only on a diagnostics channel; until one has come through, nothing is
  // called dead, so a Node or a proxy that doesn't pass them on just leaves this check off.
  function watch(t) {
    clearInterval(watchdog);
    heard = Date.now();
    watchdog = setInterval(() => {
      if (ws === t && pingsSeen && Date.now() - heard > 35_000) drop(t);
    }, 5_000);
    watchdog.unref?.();
  }

  const onPing = (m) => {
    // Node 24 says which socket was pinged, Node 22 doesn't (and there's one at a time here).
    if (!ws || (m && m.websocket && m.websocket !== ws)) return;
    pingsSeen = true;
    heard = Date.now();
  };

  // ---------- away from keyboard ----------

  // Like Discord's idle: no key, mouse or touch input anywhere on this PC for 5 minutes (AWAY_AFTER), or asleep. Friends
  // then see "AFK" and can't fire at it; any input brings it back, after a sleep within seconds.
  function watchInput() {
    if (awayTimer) return;
    awayTimer = setInterval(() => checkAway(), 5_000);
    awayTimer.unref?.();
  }

  function checkAway(always = false) {
    const idle = Number(ask(idleSeconds, 0)) || 0;
    // Input since the wake: less idle than the time since it (whole seconds, and 2 s left for the wake's own stir).
    if (asleep && wokeAt && idle < (Date.now() - wokeAt) / 1000 - 3) asleep = false;
    const now = asleep || idle > AWAY_AFTER;
    if (!always && now === away && Date.now() - toldAt < 25_000) return;
    away = now;
    tellAway(idle);
  }

  // `why` and `idle` only go to the API's log.
  function tellAway(idle) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({ type: 'afk', afk: away, why: asleep ? 'sleep' : away ? 'idle' : 'input', idle: Math.round(idle) }));
      toldAt = Date.now();
    } catch {}
  }

  // The PC is going to sleep (main.js: suspend): away at once, and until input comes after it wakes.
  function sleeping() {
    asleep = true;
    wokeAt = 0;
    away = true;
    tellAway(Number(ask(idleSeconds, 0)) || 0);
  }

  // The PC woke up (main.js: resume): a fresh line, still away until input comes.
  function woke() {
    if (asleep) wokeAt = Date.now();
    kick();
  }

  // Forgets the current line: no more events or checks from it, and it's closed.
  function detach() {
    const t = ws;
    ws = null;
    lastHello = null;
    clearInterval(watchdog);
    watchdog = null;
    if (!t) return;
    t.onopen = t.onmessage = t.onerror = t.onclose = null;
    try {
      t.close();
    } catch {}
  }

  function drop(t) {
    if (ws !== t) return;
    detach();
    later();
  }

  // Again after 2 s, then twice as long each time up to a minute; an event coming through starts over at 2 s.
  function later() {
    if (!running || !signedIn) return;
    clearTimeout(retry);
    retry = setTimeout(() => {
      retry = null;
      open();
    }, delay * 1000);
    retry.unref?.();
    delay = Math.min(delay * 2, 60);
  }

  function close() {
    clearTimeout(retry);
    retry = null;
    detach();
  }

  // ---------- HTTP ----------

  // One call: signed, with the token when there is one, 15 s at most; the API's clock is learned from the reply.
  async function request(method, url, body, token) {
    const headers = {};
    const data = body === undefined ? undefined : JSON.stringify(body);
    if (data !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = 'Bearer ' + token;
    if (accessKey && new URL(url).origin === base.origin) headers['x-orbiterm-access'] = accessKey;
    if (new URL(url).origin === base.origin) headers['x-orbiterm-lang'] = require('./i18n').lang();
    key.sign(method, url, data, headers);
    const res = await fetcher(String(url), { method, headers, body: data, signal: AbortSignal.timeout(15_000) });
    key.learn(res);
    if (res.status === 426 && typeof opts.onUpdateRequired === 'function') opts.onUpdateRequired();
    return { status: res.status, text: await res.text() };
  }

  async function call(method, p, body, token) {
    const r = await request(method, new URL(p, base), body, token);
    let json = null;
    try {
      json = JSON.parse(r.text);
    } catch {}
    if (r.status < 200 || r.status >= 300) throw new Failure(r.status, json && typeof json.error === 'string' ? json.error : '');
    if (!json || typeof json !== 'object') throw new Error('unreadable answer');
    return json;
  }

  // ---------- main.js's side ----------

  // The pages' "cloud" handler (CloudBridge on the Mac): the hacker name, settings and update screens, and the
  // friends, messages and notifications calls. The reply is what the page's promise resolves to.
  async function handle(body) {
    const b = body && typeof body === 'object' ? body : {};
    const name = typeof b.name === 'string' ? b.name : '';
    switch (b.type) {
      case 'state':
        return json();
      case 'register':
        return register(name);
      // The welcome screen, before signing in: a token without a name.
      case 'begin':
        return begin();
      case 'rename':
        return rename(name);
      case 'update':
        // Nothing is ever on offer from the API here (main.js's updater installs from GitHub), so there's nothing to do.
        return true;
      case 'checkUpdate':
        await checkUpdate();
        return json();
      case 'updateRightAway':
        setUpdateRightAway(b.on === true);
        return json();
      case 'social': {
        const p = typeof b.path === 'string' ? b.path : '';
        if (!allowed(p)) return { error: 'bad_path' };
        const method = typeof b.method === 'string' ? b.method : 'GET';
        return social(method, p, b.body);
      }
      case 'openChat':
        // The chat panel is main.js's to open.
        return { openChat: typeof b.id === 'string' ? b.id : '' };
      // The account changed (signed in, merged): its name and XP now, not at the next minute's heartbeat.
      case 'refresh':
        await beat();
        return json();
      // Signing out on this PC, and deleting the account: the token changes here, the page gets the new state.
      case 'signOut':
        return { error: await signOut(), state: json() };
      case 'deleteAccount':
        return { error: await deleteAccount(b.reason, b.text), state: json() };
      // Settings → Privacy, "share my token counts": kept on this PC, asked before every call that sends them.
      case 'shareTokens':
        setShareTokens(b.on === true);
        return json();
      default:
        throw new Error('unknown message');
    }
  }

  // A heartbeat now and every minute, and the live socket once signed in.
  function start() {
    if (running) return;
    running = true;
    // Tokens burned, read from the AI tools' own records (tokenledger.js); they go out after a heartbeat.
    try {
      if (opts.tokens) opts.tokens.start();
    } catch (e) {
      console.error('cloud: token ledger', e);
    }
    dc.subscribe(PING, onPing);
    beat();
    timer = setInterval(beat, 60_000);
    timer.unref?.();
    watchNetwork();
    // Started again after a stop: the line comes back with the state it had.
    sync();
  }

  function stop() {
    if (!running) return;
    running = false;
    clearInterval(timer);
    timer = null;
    clearInterval(awayTimer);
    awayTimer = null;
    clearInterval(netTimer);
    netTimer = null;
    close();
    dc.unsubscribe(PING, onPing);
  }

  // ---------- the network coming and going (Cloud.swift's NWPathMonitor) ----------
  // The network coming back syncs at once instead of at the next heartbeat (and the live socket opens again without
  // waiting out its backoff); losing it shows offline at once. Nothing here can be told of a change, so Chromium's
  // reading is looked at every few seconds: a reading, no traffic, and nothing goes to the API while it stays the same.
  // The first reading only says where it stands.
  let netUp = null;
  let netTimer = null;

  function watchNetwork() {
    if (!isOnline || netTimer) return;
    netUp = null;
    checkNetwork();
    netTimer = setInterval(checkNetwork, 3_000);
    netTimer.unref?.();
  }

  function checkNetwork() {
    let up;
    try {
      up = isOnline() === true;
    } catch {
      return;
    }
    const was = netUp;
    netUp = up;
    if (!running || was === null || was === up) return;
    if (up) {
      kick();
      // As the Mac's Social.kick takes the notes' lines with it (notesNetBack).
      onNetBack();
    } else set({ reachable: false });
  }

  // The PC woke up (main.js) or the network came back (checkNetwork): a line opened before may be dead without anyone
  // noticing (no error comes until something is sent), so a fresh one now instead of waiting out a backoff; and a
  // heartbeat, which shows at once whether the API can be reached again.
  function kick() {
    if (!running) return;
    beat();
    delay = 2;
    detach();
    open();
  }

  // The app's own call to a path it wrote (mascotasset.js: v1/assets/viktoria): not one the pages may reach.
  // Client-signed, no Authorization header: works before a device is registered (the API's route needs no device).
  const api = async (method, p) => {
    if (method !== 'GET' || p !== 'v1/assets/viktoria') return { error: 'bad_path' };
    try {
      const r = await request('GET', new URL(p, base), undefined, null);
      let json = null;
      try {
        json = JSON.parse(r.text);
      } catch {}
      if (r.status >= 200 && r.status < 300) return json ?? {};
      return { error: json && typeof json.error === 'string' ? json.error : `http_${r.status}` };
    } catch {
      return { error: 'offline' };
    }
  };

  // `social`: the pages' calls (the allow-list above), for a note window's page, which has no `cloud` handler (notewindow.js).
  return { start, stop, kick, sleeping, woke, json, lastHello: () => lastHello, handle, api, social: (method, p, body) => (allowed(String(p)) ? social(String(method || 'GET'), String(p), body) : { error: 'bad_path' }), appCall, envCall, notesTicket, fileData };
}

module.exports = { createCloud };
