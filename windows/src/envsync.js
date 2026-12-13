'use strict';
// Shared env (araştırma/ortak-env/sozlesme.md §4): the env files of a project, shared with friends and kept the same on every
// computer. The Mac's EnvSync.swift, ported one to one. Everything goes through the API from here (cloud.js envCall); a page
// can only list the shares (for the invites), never reach one's variables. What a variable holds lives in the user's own env
// file and in this process's memory only: it is never logged, never written to this app's state files (only a salted hash, to
// tell "changed since the last sync"), never put in an error's text, and never handed to a note or an AI tool.
//
// The Swift class is main-actor bound, so this is one single-threaded engine too: between two `await`s nothing else runs. The
// pages (the hub, the share sheet, the env view) read `snapshot()` and call the CALLABLE methods over IPC (registerIpc).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const envFiles = require('./envfiles');
const { t: L } = require('./i18n');

const SEP = '\u0001';
const dict = () => Object.create(null);
/** A copy of a name-keyed object that cannot be poisoned by a name like `__proto__` (a valid variable name). */
const nullify = (o) => Object.assign(dict(), o);

// ---------- what the API sends ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : undefined);
const int = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : undefined);
const bool = (v) => (typeof v === 'boolean' ? v : undefined);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : undefined);

/** A person; a share's owner whose account was deleted comes with a null name, tag and picture: that never fails a share. */
function decodePerson(raw) {
  if (!isObj(raw) || typeof raw.id !== 'string') return null;
  const p = { id: raw.id, name: str(raw.name) ?? '?' };
  const tag = int(raw.tag);
  if (tag !== undefined) p.tag = tag;
  const avatar = str(raw.avatar);
  if (avatar !== undefined) p.avatar = avatar;
  return p;
}

function decodeMember(raw) {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  const m = { id: raw.id, name: raw.name };
  for (const [k, f] of [['tag', int], ['owner', bool], ['invited', bool], ['avatar', str], ['admin', bool]]) {
    const v = f(raw[k]);
    if (v !== undefined) m[k] = v;
  }
  return m;
}

function decodeMembers(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const r of list) {
    const m = decodeMember(r);
    if (!m) return null;
    out.push(m);
  }
  return out;
}

/** The API's ShareView: counts and names of files only, never a value or a variable's name. Null when it doesn't decode. */
function decodeShare(raw) {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string') return null;
  const owner = decodePerson(raw.owner);
  const members = decodeMembers(raw.members);
  const vars = num(raw.vars);
  const seq = num(raw.seq);
  if (!owner || !members || !Array.isArray(raw.files) || vars === undefined || seq === undefined) return null;
  const files = [];
  for (const f of raw.files) {
    if (!isObj(f) || typeof f.path !== 'string') return null;
    const file = { path: f.path };
    if (typeof f.addedBy === 'string') file.addedBy = f.addedBy;
    files.push(file);
  }
  const s = { id: raw.id, title: raw.title, owner, members, files, vars, seq };
  if (Array.isArray(raw.remotes) && raw.remotes.every((r) => typeof r === 'string')) s.remotes = raw.remotes.slice();
  if (typeof raw.updatedAt === 'string') s.updatedAt = raw.updatedAt;
  if (typeof raw.pending === 'boolean') s.pending = raw.pending;
  const by = decodePerson(raw.invitedBy);
  if (by) s.invitedBy = by;
  return s;
}

/** One line of a share's history (GET v1/env/shares/:id/log). Values arrive decrypted and live in memory only. */
function decodeLogEntry(raw) {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.at !== 'string' || typeof raw.kind !== 'string') return null;
  const e = { id: raw.id, at: raw.at, kind: raw.kind };
  const actor = decodePerson(raw.actor);
  if (actor) e.actor = actor;
  const target = decodePerson(raw.target);
  if (target) e.target = target;
  for (const [k, f] of [['path', str], ['name', str], ['old', str], ['new', str], ['oldEnabled', bool], ['newEnabled', bool], ['count', int]]) {
    const v = f(raw[k]);
    if (v !== undefined) e[k] = v;
  }
  return e;
}

/** A variable on the server, as a pull or a conflict answer tells it. In memory only. */
function parseRemote(d) {
  if (!isObj(d) || typeof d.path !== 'string' || typeof d.name !== 'string') return null;
  return {
    path: d.path,
    name: d.name,
    r: {
      value: typeof d.value === 'string' ? d.value : null,
      enabled: typeof d.enabled === 'boolean' ? d.enabled : true,
      version: num(d.version) ?? 0,
      seq: num(d.seq) ?? 0,
      deleted: typeof d.deleted === 'boolean' ? d.deleted : false,
      by: typeof d.by === 'string' ? d.by : null,
      at: typeof d.at === 'string' ? d.at : null,
      undo: typeof d.undo === 'boolean' ? d.undo : false,
    },
  };
}
const parseRemotes = (list) => (Array.isArray(list) ? list.map(parseRemote).filter(Boolean) : []);

// ---------- names ----------

const DANGEROUS = new Set([
  'PATH', 'NODE_OPTIONS', 'NODE_PATH', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH',
  'PYTHONPATH', 'PYTHONSTARTUP', 'RUBYOPT', 'PERL5OPT', 'BASH_ENV', 'ENV', 'PROMPT_COMMAND', 'SHELL', 'GIT_SSH',
  'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'SSH_ASKPASS', 'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS',
  'BROWSER', 'EDITOR', 'VISUAL', 'PAGER', 'GIT_PAGER', 'GIT_EXTERNAL_DIFF', 'ELECTRON_RUN_AS_NODE', 'NODE_EXTRA_CA_CERTS',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE',
  // Windows' own (the Mac's SHELL and PATH here): the shell Node and most tools start, what counts as a program, PowerShell's modules.
  'COMSPEC', 'PATHEXT', 'PSMODULEPATH',
]);
const DANGEROUS_PREFIXES = ['NPM_CONFIG_', 'DYLD_', 'LD_', 'GIT_', 'PYTHON', 'PERL', 'RUBY', 'NODE_'];

/** Names that can make a program run code or send traffic elsewhere: trimmed, an `export ` in front dropped, compared in upper case. */
function isDangerous(name) {
  let u = String(name).trim();
  if (u.startsWith('export ')) u = u.slice(7).trim();
  u = u.toUpperCase();
  return DANGEROUS.has(u) || DANGEROUS_PREFIXES.some((p) => u.startsWith(p));
}

/** Values compared as bytes, the way the hash and the API compare them. */
const same = (a, b) => (a ?? null) === (b ?? null);

/** Whether a value may go to the API (65 536 bytes, no NUL) and the name is a variable's name. */
const sendable = (name, value) =>
  envFiles.validKey(name) && name.length <= 128 && Buffer.byteLength(value, 'utf8') <= 65536 && !value.includes('\0');

/**
 * A name's state in a file: its last enabled line, else a disabled one. With `synced` (name to the hash of the value last synced)
 * and a `hasher`, the disabled line is the one whose value is the synced one; when none is, the name is `ambiguous` (switched off,
 * with its synced value unknown here) and no other commented line's value is ever taken for it.
 */
function effective(lines, synced, hasher) {
  const on = new Map();
  const off = new Map();
  lines.forEach((l, i) => {
    if (l.kind !== 'pair' || !envFiles.validKey(l.key)) return;
    if (l.enabled) on.set(l.key, i);
    else if (off.has(l.key)) off.get(l.key).push(i);
    else off.set(l.key, [i]);
  });
  const out = new Map();
  // The canonical value (what a program reads), not the raw text between the quotes.
  for (const [k, idxs] of off) {
    let pick = idxs[idxs.length - 1];
    let ambiguous = false;
    if (!on.has(k) && synced && hasher) {
      const h = synced[k];
      if (h) {
        let m = -1;
        for (let j = idxs.length - 1; j >= 0; j--) {
          if (hasher(envFiles.canonical(lines[idxs[j]])) === h) {
            m = idxs[j];
            break;
          }
        }
        if (m >= 0) pick = m;
        else ambiguous = true;
      }
    }
    out.set(k, { value: envFiles.canonical(lines[pick]), enabled: false, index: pick, ambiguous });
  }
  for (const [k, i] of on) out.set(k, { value: envFiles.canonical(lines[i]), enabled: true, index: i, ambiguous: false });
  return out;
}

/** `effective` for one name only (what a change to that name needs, without hashing every other commented line again). */
function effectiveOne(lines, name, h, hasher) {
  let on = -1;
  const off = [];
  lines.forEach((l, i) => {
    if (l.kind === 'pair' && l.key === name) {
      if (l.enabled) on = i;
      else off.push(i);
    }
  });
  if (on >= 0) return { value: envFiles.canonical(lines[on]), enabled: true, index: on, ambiguous: false };
  if (!off.length) return null;
  let pick = off[off.length - 1];
  let ambiguous = false;
  if (h) {
    let m = -1;
    for (let j = off.length - 1; j >= 0; j--) {
      if (hasher(envFiles.canonical(lines[off[j]])) === h) {
        m = off[j];
        break;
      }
    }
    if (m >= 0) pick = m;
    else ambiguous = true;
  }
  return { value: envFiles.canonical(lines[pick]), enabled: false, index: pick, ambiguous };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A share id as the API writes it: nothing else may go into a path. */
const isUUID = (s) => typeof s === 'string' && UUID.test(s);

const KNOWN_ERRORS = new Set([
  'offline', 'not_friends', 'too_many_members', 'too_many_files', 'too_many_vars', 'too_big', 'too_many_shares', 'file_exists',
  'already_member', 'owner_cannot_leave', 'not_owner', 'not_shared_file', 'bad_change', 'self', 'members_required', 'rate_limited',
  'bad_name', 'bad_path', 'duplicate', 'not_allowed', 'not_member', 'owner',
]);

// ---------- git (the share root of a folder, and its remotes) ----------

const REMOTE_RULE = /^[a-z0-9][a-z0-9.-]*(\/[^\s/\\]+)+$/;

/** What git printed in `dir`, or null when it failed or took more than 6 s. Never run on a path a page chose. */
async function gitRead(dir, args) {
  let git;
  try {
    git = require('./git');
  } catch {
    return null;
  }
  let guards = [];
  try {
    guards = await git.readGuards(dir);
  } catch {}
  return new Promise((resolve) => {
    let p;
    try {
      p = spawn(git.gitExecutable(), ['-C', dir, '-c', 'core.fsmonitor=false', ...guards, ...args], {
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      return resolve(null);
    }
    const out = [];
    let size = 0;
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {}
      finish(null);
    }, 6000);
    p.stdout.on('data', (d) => {
      size += d.length;
      if (size > 1 << 20) {
        try {
          p.kill();
        } catch {}
        return finish(null);
      }
      out.push(d);
    });
    p.on('error', () => finish(null));
    p.on('close', (code) => finish(code === 0 ? Buffer.concat(out).toString('utf8') : null));
  });
}

/** The share root of a folder: the git top level, or the folder itself when it is no repo. */
async function rootOf(folder) {
  const key = envFiles.real(folder);
  const top = ((await gitRead(key, ['rev-parse', '--show-toplevel'])) || '').trim();
  return top ? envFiles.real(top) : key;
}

const rootMemo = new Map();
/** `rootOf` with a one-minute memory per folder (it runs `git`, so callers never wait on it in a loop). */
async function cachedRootOf(folder) {
  const c = rootMemo.get(folder);
  if (c && Date.now() - c.at < 60_000) return c.root;
  const root = await rootOf(folder);
  if (rootMemo.size > 400) rootMemo.clear();
  rootMemo.set(folder, { root, at: Date.now() });
  return root;
}

/** The remote keys of the repo at `root` (at most 10 remotes, origin first): `host/owner/repo`, lower case. */
async function remoteKeys(root) {
  const listed = await gitRead(root, ['remote']);
  if (listed == null) return [];
  const names = listed.split('\n').map((n) => n.trim()).filter(Boolean);
  const o = names.indexOf('origin');
  if (o >= 0) {
    names.splice(o, 1);
    names.unshift('origin');
  }
  let parseRemoteAddress;
  try {
    parseRemoteAddress = require('./gitship').parseRemote;
  } catch {
    return [];
  }
  const out = [];
  for (const n of names.slice(0, 10)) {
    const url = ((await gitRead(root, ['remote', 'get-url', n])) || '').trim();
    if (!url) continue;
    const r = parseRemoteAddress(n, url);
    if (!r.host) continue;
    const key = `${r.host}/${r.owner}/${r.repo}`.toLowerCase();
    // The API's own rule for a remote (it drops others without a word): the same here, so both sides compare the same keys.
    if ([...key].length > 300 || !REMOTE_RULE.test(key)) continue;
    if (!out.includes(key)) out.push(key);
    if (out.length === 5) break;
  }
  return out;
}

const sleep0 = () => new Promise((r) => setImmediate(r));

// ---------- the engine ----------

function createEnvSync() {
  const bus = new EventEmitter();

  // What init() hands over (main.js): the API, the data folder, the helpers of the app.
  let cloudCall = async () => ({ error: 'signed_out' });
  let dataDir = path.join(os.homedir(), '.orbiterm');
  let host = 'api';
  let native = null;
  let streamer = { on: false, fake: (_k, v) => v };
  let openFolders = () => [];
  let recentFolders = () => [];
  let pushDash = () => {};
  let showAlert = () => {};
  let broad = () => false;

  // ----- published state (what snapshot() tells) -----
  let rev = 0;
  let shares = [];
  let online = true;
  let syncing = false;
  let applied = null;
  /** A message for the env view of a share that ended (removed, stopped), shown once. */
  let ended = null;
  /** A folder that was linked without asking (a new computer): its env view says so once. */
  let linkedNote = null;
  let errorText = dict();
  let signedIn = null;
  let accountId = null;
  let friends = [];
  let myAvatar = null;
  let myAvatarFor = null;

  let store = { v: 1, shares: dict() };
  let storeLoaded = '';
  /** The server's variables, by share, path, name. Only in memory; complete once a pull from 0 came. */
  const remote = new Map();
  const complete = new Set();
  const busy = new Set();
  const again = new Set();
  const fullNext = new Set();
  const lastFull = new Map();
  const actions = new Map();
  let waiting = new Set();
  let held = new Map();
  let lockedFiles = new Set();
  /** New files (or ones that came back) held back because the editor has unsaved edits of them. */
  let editingNew = new Set();
  /** Shares this account is ending itself (leave, stop sharing): the live event that comes before the HTTP answer ends them silently. */
  const endingByMe = new Set();
  const errorAt = new Map();
  let pendingInitial = new Map();
  const rootCache = new Map();
  const resolving = new Set();
  let known = null;
  let sigs = new Map();
  let watchTimer = null;
  let pullTimer = null;
  let loading = false;
  const offerKeys = new Map();
  const openedWaiting = new Set();
  let appliedTimer = null;
  let expireTimer = null;
  /** The env views that are open: key -> { folder, openRel, dirty } (what the Mac reads off its EnvModels). */
  const editors = new Map();

  // ----- change notice -----
  let changePending = false;
  function bump() {
    rev = (rev + 1) >>> 0;
    if (changePending) return;
    changePending = true;
    setTimeout(() => {
      changePending = false;
      bus.emit('change');
    }, 0);
  }

  const shown = (title) => (streamer.on ? streamer.fake('project', title) : title);

  // ----- errors that go away -----
  function setError(id, text) {
    const old = errorText[id];
    if (text == null) {
      if (old == null) return;
      delete errorText[id];
      errorAt.delete(id);
      return;
    }
    errorText[id] = text;
    if (old !== text) {
      errorAt.set(id, Date.now());
      clearTimeout(expireTimer);
      expireTimer = setTimeout(expireErrors, 12_000);
      expireTimer.unref?.();
    }
  }
  function expireErrors() {
    for (const [id, at] of [...errorAt]) {
      if (Date.now() - at >= 10_000) {
        delete errorText[id];
        errorAt.delete(id);
      }
    }
    bump();
  }

  // A path with its links resolved, remembered (the editor asks for every row of every redraw).
  let realCache = new Map();
  function real(p) {
    if (realCache.has(p)) return realCache.get(p);
    if (realCache.size > 400) realCache = new Map();
    const r = envFiles.real(p);
    realCache.set(p, r);
    return r;
  }

  // ----- identity and the list -----

  async function social(method, p, body) {
    const r = await cloudCall(method, p, body);
    return r;
  }

  function setOnline(v) {
    if (online !== v) {
      online = v;
      bump();
    }
  }

  /** Who this account is (its id names the state file) and its friends; whether it is signed in with GitHub or e-mail. */
  async function identify() {
    const d = await social('GET', 'v1/social');
    if (!isObj(d) || d.error != null || !isObj(d.me) || typeof d.me.id !== 'string') {
      if (isObj(d) && d.error === 'offline') setOnline(false);
      // No token (signed out): what this process holds of the account goes; its state file stays for the next sign-in.
      else if (isObj(d) && d.error === 'signed_out' && accountId != null) forget();
      return false;
    }
    const me = d.me.id;
    setOnline(true);
    friends = (Array.isArray(d.friends) ? d.friends : [])
      .map((f) => {
        if (!isObj(f) || typeof f.id !== 'string') return null;
        const name = typeof f.nick === 'string' && f.nick ? f.nick : typeof f.name === 'string' ? f.name : null;
        if (name == null) return null;
        const p = { id: f.id, name };
        const tag = int(f.tag);
        if (tag !== undefined) p.tag = tag;
        if (typeof f.avatar === 'string') p.avatar = f.avatar;
        return p;
      })
      .filter(Boolean);
    const a = await social('GET', 'v1/account');
    if (isObj(a) && a.error == null) signedIn = typeof a.signedIn === 'boolean' ? a.signedIn : null;
    if (accountId !== me) {
      accountId = me;
      loadStore(me);
    }
    if (myAvatarFor !== me) {
      myAvatarFor = me;
      myAvatar = null;
      loadMyAvatar(me).catch(() => {});
    }
    return true;
  }

  /** The token is gone: nothing of the account stays in memory (the values least of all). */
  function forget() {
    accountId = null;
    storeLoaded = '';
    myAvatarFor = null;
    myAvatar = null;
    friends = [];
    signedIn = null;
    shares = [];
    store = { v: 1, shares: dict() };
    remote.clear();
    complete.clear();
    waiting = new Set();
    held = new Map();
    lockedFiles = new Set();
    editingNew = new Set();
    pendingInitial = new Map();
    known = null;
    sigs = new Map();
    errorText = dict();
    errorAt.clear();
    applied = null;
    ended = null;
    linkedNote = null;
    bump();
  }

  /** Once per account; a failed fetch is tried again on the next identify. */
  async function loadMyAvatar(me) {
    const d = await social('GET', 'v1/social/profile/me');
    if (!isObj(d) || d.error != null) {
      if (myAvatarFor === me) myAvatarFor = null;
      return;
    }
    if (accountId !== me) return;
    myAvatar = typeof d.avatar === 'string' && d.avatar ? d.avatar : null;
    bump();
  }

  /** The list, then a pull and a reconcile for every link. */
  function refreshAll() {
    if (loading) return;
    loading = true;
    waiting = new Set();
    (async () => {
      try {
        if (!(await identify())) return;
        await loadShares();
        autoLinkAll().catch(() => {});
        for (const id of Object.keys(store.shares)) sync(id);
      } catch {
        // never an error's text
      } finally {
        loading = false;
      }
    })();
  }

  async function loadShares() {
    const r = await social('GET', 'v1/env/shares');
    if (!isObj(r) || !Array.isArray(r.shares)) {
      if (isObj(r) && r.error === 'offline') setOnline(false);
      return;
    }
    setOnline(true);
    const previous = shares;
    // A share that fails to decode keeps what this computer knew of it (if anything): only the server's list says a share is over.
    const now = [];
    for (const raw of r.shares) {
      const s = decodeShare(raw);
      if (s) now.push(s);
      else if (isObj(raw) && typeof raw.id === 'string') {
        const old = previous.find((p) => p.id === raw.id);
        if (old) now.push(old);
      }
    }
    shares = now;
    // A share this account is no longer in (removed or stopped while this computer was off): its state goes.
    const ids = new Set(r.shares.map((x) => (isObj(x) ? x.id : null)).filter((x) => typeof x === 'string'));
    for (const id of Object.keys(store.shares)) {
      if (ids.has(id)) continue;
      const title = previous.find((p) => p.id === id)?.title ?? '';
      endShare(id, !title || endingByMe.has(id) ? null : L('env.share.ended.removed', { title: shown(title) }));
    }
    bump();
  }

  const accepted = () => shares.filter((s) => s.pending !== true);
  const share = (id) => shares.find((s) => s.id === id) || null;
  /** A share given as an object or as its id (the pages send either). */
  const asShare = (s) => (typeof s === 'string' ? share(s) : isObj(s) ? share(s.id) || s : null);

  function upsert(s) {
    const i = shares.findIndex((x) => x.id === s.id);
    if (i >= 0) shares[i] = s;
    else shares.unshift(s);
    bump();
  }

  // ----- live events -----

  /** A live event from the API's line (cloud.js): the text as the line sent it. None of them carries a value or a name. */
  function handle(json) {
    if (typeof json !== 'string' || (!json.includes('"type":"env.') && !json.includes('"type":"hello"'))) return;
    let o;
    try {
      o = JSON.parse(json);
    } catch {
      return;
    }
    if (!isObj(o) || typeof o.type !== 'string') return;
    const type = o.type;
    switch (type) {
      case 'hello':
        refreshAll();
        break;
      case 'env.changed': {
        const st = typeof o.id === 'string' ? store.shares[o.id] : null;
        const seq = num(o.seq);
        if (!st || seq === undefined || !(seq > st.cursor)) return;
        sync(o.id);
        break;
      }
      case 'env.members': {
        const i = typeof o.id === 'string' ? shares.findIndex((s) => s.id === o.id) : -1;
        const m = decodeMembers(o.members);
        if (i < 0 || !m) return;
        shares[i] = { ...shares[i], members: m };
        bump();
        break;
      }
      case 'env.invite':
      case 'env.added': {
        const s = decodeShare(o.share);
        if (s) upsert(s);
        if (type === 'env.added') autoLinkAll().catch(() => {});
        break;
      }
      case 'env.invite_gone':
        if (typeof o.id === 'string') {
          shares = shares.filter((s) => s.id !== o.id);
          bump();
        }
        break;
      case 'env.removed': {
        // After this computer's own leave or removal the share is already gone here: nothing to say.
        const id = o.id;
        if (typeof id !== 'string' || (!store.shares[id] && !share(id))) return;
        if (endingByMe.has(id)) return endShare(id, null);
        endShare(id, L('env.share.ended.removed', { title: shown(share(id)?.title ?? '') }));
        break;
      }
      case 'env.unshared': {
        const id = o.id;
        if (typeof id !== 'string' || (!store.shares[id] && !share(id))) return;
        if (endingByMe.has(id)) return endShare(id, null);
        const s = share(id);
        endShare(id, L('env.share.ended.unshared', { name: s?.owner.name ?? '', title: shown(s?.title ?? '') }));
        break;
      }
      default:
        break;
    }
  }

  /** The share is over for this account: its state and links are dropped, watching stops, no file is touched. */
  function endShare(id, text) {
    const st = store.shares[id];
    const had = !!st || (share(id) ? share(id).pending !== true : false);
    const roots = st ? st.links.map((l) => l.root) : [];
    delete store.shares[id];
    remote.delete(id);
    complete.delete(id);
    shares = shares.filter((s) => s.id !== id);
    // Everything this computer kept about the share and its folders goes with it.
    const mine = id + SEP;
    for (const k of [...pendingInitial.keys()]) if (k.startsWith(mine)) pendingInitial.delete(k);
    for (const k of [...held.keys()]) if (k.startsWith(mine)) held.delete(k);
    waiting = new Set([...waiting].filter((k) => !k.startsWith(mine)));
    lockedFiles = new Set([...lockedFiles].filter((k) => !k.startsWith(mine)));
    editingNew = new Set([...editingNew].filter((k) => !k.startsWith(mine)));
    endingByMe.delete(id);
    for (const r of roots) {
      for (const k of [...sigs.keys()]) if (k.startsWith(r + SEP)) sigs.delete(k);
      offerKeys.delete(r);
    }
    setError(id, null);
    fullNext.delete(id);
    again.delete(id);
    actions.delete(id);
    lastFull.delete(id);
    known = null;
    persist();
    if (had && text) ended = text;
    bump();
  }

  // ----- the state file -----

  function stateFile() {
    if (!accountId) return null;
    const safe = [...accountId].map((c) => (/[A-Za-z0-9-]/.test(c) ? c : '_')).join('');
    return path.join(dataDir, 'EnvSync', host, `${safe}.json`);
  }

  function loadStore(account) {
    if (storeLoaded === account) return;
    storeLoaded = account;
    remote.clear();
    complete.clear();
    shares = [];
    store = { v: 1, shares: dict() };
    const file = stateFile();
    if (file) {
      try {
        const s = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (isObj(s) && s.v === 1 && isObj(s.shares)) {
          for (const [id, st] of Object.entries(s.shares)) {
            if (!isObj(st) || !Array.isArray(st.links)) continue;
            const links = [];
            for (const l of st.links) {
              if (!isObj(l) || typeof l.root !== 'string' || !isObj(l.files)) continue;
              const files = dict();
              for (const [p, names] of Object.entries(l.files)) if (isObj(names)) files[p] = nullify(names);
              const link = { root: l.root, files };
              if (Array.isArray(l.missing)) link.missing = l.missing.filter((x) => typeof x === 'string');
              if (Array.isArray(l.ignored)) link.ignored = l.ignored.filter((x) => typeof x === 'string');
              if (isObj(l.inodes)) link.inodes = nullify(l.inodes);
              links.push(link);
            }
            const next = {
              cursor: num(st.cursor) ?? 0,
              seen: num(st.seen) ?? 0,
              notHere: Array.isArray(st.notHere) ? st.notHere.filter((x) => typeof x === 'string') : [],
              links,
            };
            if (st.later === true) next.later = true;
            store.shares[id] = next;
          }
        }
      } catch {
        // no file, or one that doesn't read: a fresh state (the next pull rebuilds it)
      }
    }
    bump();
  }

  function persist() {
    const file = stateFile();
    if (!file) return;
    let data;
    try {
      data = JSON.stringify(store);
    } catch {
      return;
    }
    try {
      const dir = path.dirname(file);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const part = path.join(dir, `.${path.basename(file)}.${process.pid}.part`);
      fs.writeFileSync(part, data, { mode: 0o600 });
      for (let i = 0; ; i++) {
        try {
          fs.renameSync(part, file);
          break;
        } catch (err) {
          // Another program (an antivirus, the indexer) holding the file a moment: tried again, as notesstore.js does.
          if (i < 4 && err && ['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
            continue;
          }
          try {
            fs.unlinkSync(part);
          } catch {}
          break;
        }
      }
    } catch {
      // the state is rebuilt by the next pull
    }
  }

  // ----- hashing (no keychain: a salt in a file of the app's own) -----

  let saltKey = null;
  function salt() {
    if (saltKey) return saltKey;
    const dir = path.join(dataDir, 'Keys');
    const file = path.join(dir, `env-sync-salt-${host}`);
    const read = () => {
      try {
        const d = fs.readFileSync(file);
        return d.length === 32 ? d : null;
      } catch {
        return null;
      }
    };
    saltKey = read();
    if (!saltKey) {
      const fresh = crypto.randomBytes(32);
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        // `wx`: two copies of the app starting at once keep one key, not two.
        fs.writeFileSync(file, fresh, { mode: 0o600, flag: 'wx' });
      } catch {}
      saltKey = read() || fresh;
    }
    return saltKey;
  }
  const hash = (value) => crypto.createHmac('sha256', salt()).update(String(value), 'utf8').digest('hex');

  // ----- roots (the git top level of a folder) -----

  /** The share root of a folder: the git top level, or the folder itself when it is no repo. Cached; the first ask works it out
   *  off the main thread (git runs in its own process) and the views redraw when it is known. */
  function shareRoot(folder) {
    const key = real(folder);
    if (rootCache.has(key)) return rootCache.get(key);
    prepare(folder);
    return null;
  }

  function prepare(folder) {
    const key = real(folder);
    if (rootCache.has(key) || resolving.has(key)) return;
    resolving.add(key);
    rootOf(key)
      .catch(() => key)
      .then((r) => {
        resolving.delete(key);
        rootCache.set(key, r);
        if (openedWaiting.delete(key)) viewOpened(key);
        bump();
      });
  }

  /** The folder's path below `root`, "/"-separated; '' when it is the root or not inside it. */
  function prefixOf(folder, root) {
    const f = real(folder);
    const r = real(root);
    if (f === r) return '';
    const rel = path.relative(r, f);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
    return rel.split(path.sep).join('/');
  }

  // ----- known folders -----

  /** Every open terminal's folder, the recent ones and the linked roots, each as its share root, with its remote keys. Cached for a
   *  minute. [{ root, keys: [...], name }] */
  async function knownRoots() {
    if (known && Date.now() - known.at < 60_000) return known.roots;
    const folders = [];
    for (const f of [...(await openFolders()), ...Object.values(store.shares).flatMap((s) => s.links.map((l) => l.root))]) if (typeof f === 'string' && f) folders.push(f);
    let recents = [];
    try {
      recents = (await recentFolders(200)).filter((x) => typeof x === 'string' && x);
    } catch {}
    const list = [...folders, ...recents];
    const resolved = [];
    // A few folders at a time (each runs git).
    for (let i = 0; i < list.length; i += 6) {
      const part = await Promise.all(
        list.slice(i, i + 6).map(async (f) => {
          try {
            if (!fs.statSync(f).isDirectory()) return null;
          } catch {
            return null;
          }
          return rootOf(f).catch(() => null);
        }),
      );
      resolved.push(...part);
    }
    const seen = new Set();
    const out = [];
    for (const root of resolved) {
      if (!root || broad(root) || seen.has(root)) continue;
      seen.add(root);
      out.push({ root, keys: await remoteKeys(root).catch(() => []), name: path.basename(root) });
    }
    known = { at: Date.now(), roots: out };
    return out;
  }

  /** root -> the share it is linked to. */
  function linkedRoots() {
    const m = dict();
    for (const [id, st] of Object.entries(store.shares)) for (const l of st.links) m[l.root] = id;
    return { ...m };
  }

  /** Roots that match a share: the same repo (a remote in common), and ones that only share its name. */
  function matches(s, among) {
    const sh = asShare(s);
    if (!sh) return { same: [], hint: [] };
    const linked = linkedRoots();
    const keys = new Set(sh.remotes ?? []);
    const roots = Array.isArray(among) ? among : [];
    const free = roots.filter((r) => linked[r.root] == null || linked[r.root] === sh.id);
    const sameRepo = free.filter((r) => (r.keys || []).some((k) => keys.has(k)));
    const hint = free.filter((r) => !(r.keys || []).some((k) => keys.has(k)) && String(r.name).toLowerCase() === sh.title.toLowerCase());
    return { same: sameRepo, hint };
  }

  /** A new computer or a sign-in: a share accepted on ANOTHER computer (this one has no state for it at all: a share accepted here,
   *  and one answered "Later", always has some) with exactly one matching known root is linked without asking. */
  async function autoLinkAll() {
    const open = accepted().filter((s) => !store.shares[s.id]);
    if (!open.length) return;
    const roots = await knownRoots();
    for (const s of open) {
      if (store.shares[s.id]) continue;
      const m = matches(s, roots).same;
      if (m.length !== 1) continue;
      link(s.id, m[0].root, { auto: true }, true);
    }
  }

  // ----- links -----

  /** The share a folder is tied to: { share, root, prefix }, or null (also while its root is still being worked out). */
  function linkFor(folder) {
    const root = shareRoot(folder);
    if (!root) return null;
    for (const [id, st] of Object.entries(store.shares)) {
      if (!st.links.some((l) => l.root === root)) continue;
      const s = share(id);
      if (s) return { share: s, root, prefix: prefixOf(folder, root) };
    }
    return null;
  }

  /** An accepted share that matches the folder's root (same repo), has no link here, and was not turned down for this root. */
  function offer(folder) {
    const root = shareRoot(folder);
    if (!root || linkedRoots()[root] != null) return null;
    const keys = new Set(offerKeys.get(root) ?? []);
    if (!offerKeys.has(root)) loadKeys(root);
    if (!keys.size) return null;
    return accepted().find((s) => (s.remotes ?? []).some((k) => keys.has(k)) && !(store.shares[s.id]?.notHere.includes(root))) || null;
  }

  function loadKeys(root) {
    offerKeys.set(root, []);
    remoteKeys(root)
      .catch(() => [])
      .then((k) => {
        offerKeys.set(root, k);
        bump();
      });
  }

  function dismissOffer(id, root) {
    // A page's call: a share id and a folder, or nothing (no stray state under another key).
    if (!isUUID(id) || typeof root !== 'string' || !root) return;
    // Through the share's queue: a pass that is writing files holds the state while it does.
    enqueue(id, async () => {
      const st = store.shares[id] ?? (store.shares[id] = emptyState());
      st.notHere.push(root);
      persist();
      bump();
    });
  }

  const emptyState = () => ({ cursor: 0, seen: 0, notHere: [], links: [] });

  /** Ties a root to a share and starts syncing it. A share's first state on this computer comes from one pull from 0.
   *  `initial`: { auto, link, mine: [keys], danger: [keys] } (keys are `path\u0001name`). */
  function link(id, root, initial, announce = false) {
    root = envFiles.real(String(root));
    const linked = linkedRoots();
    if (!(linked[root] == null || linked[root] === id) || !share(id)) return;
    const st = store.shares[id] ?? emptyState();
    if (!st.links.some((l) => l.root === root)) st.links.push({ root, files: dict() });
    st.notHere = st.notHere.filter((r) => r !== root);
    delete st.later;
    store.shares[id] = st;
    persist();
    pendingInitial.set(id + SEP + root, makeInitial(initial));
    if (announce) linkedNote = { root, folder: path.basename(root) };
    fullNext.add(id);
    sync(id);
    bump();
  }

  function makeInitial(i) {
    i = isObj(i) ? i : {};
    return {
      auto: i.auto !== false,
      // A first link of a root (the files may be created, names only here stay here); false for one name's "Theirs".
      link: i.link !== false,
      mine: new Set(i.mine && typeof i.mine[Symbol.iterator] === 'function' ? i.mine : []),
      danger: new Set(i.danger && typeof i.danger[Symbol.iterator] === 'function' ? i.danger : []),
    };
  }

  // ----- running a share (one at a time) -----

  function sync(id) {
    if (busy.has(id)) {
      again.add(id);
      return;
    }
    busy.add(id);
    syncing = true;
    (async () => {
      try {
        do {
          again.delete(id);
          for (;;) {
            const q = actions.get(id);
            if (!q || !q.length) break;
            const next = q.shift();
            try {
              await next();
            } catch {
              // an action never stops the share's loop
            }
          }
          try {
            await runShare(id);
          } catch {
            // nor does a pass (no text: it could hold a path)
          }
        } while (again.has(id) || (actions.get(id) || []).length);
      } finally {
        busy.delete(id);
        syncing = busy.size > 0;
        bump();
      }
    })();
  }

  function enqueue(id, work) {
    if (!actions.has(id)) actions.set(id, []);
    actions.get(id).push(work);
    sync(id);
  }

  /** One API call: { json, error }; the error is the API's code ("offline" when it can't be reached). */
  async function call(method, p, body) {
    const r = await social(method, p, body);
    if (!isObj(r)) {
      setOnline(false);
      return { json: {}, error: 'offline' };
    }
    if (typeof r.error === 'string') {
      setOnline(r.error !== 'offline');
      return { json: r, error: r.error === 'http_429' || r.error === 'Too Many Requests' ? 'rate_limited' : r.error };
    }
    setOnline(true);
    return { json: r, error: null };
  }

  function memberName(s, id) {
    if (!id) return '?';
    if (s) {
      if (s.owner.id === id) return s.owner.name;
      const m = s.members.find((x) => x.id === id);
      if (m) return m.name;
    }
    return friends.find((f) => f.id === id)?.name ?? '?';
  }

  const remoteOf = (id, p, name) => remote.get(id)?.get(p)?.get(name);
  function setRemote(id, p, name, r) {
    if (!remote.has(id)) remote.set(id, new Map());
    const byPath = remote.get(id);
    if (!byPath.has(p)) byPath.set(p, new Map());
    byPath.get(p).set(name, r);
  }

  const sigOf = (root, p) => envFiles.signature(p, root);

  async function runShare(id) {
    const sh0 = share(id);
    const st0 = store.shares[id];
    if (!accountId || !sh0 || sh0.pending === true || !st0 || !st0.links.length) return;
    // Files of the share a link has no state for yet are new on this computer (created, or merged by the safe rules).
    const freshPaths = (l, files) => {
      const pre = id + SEP + l.root + SEP;
      const waits = new Set([...waiting].filter((k) => k.startsWith(pre)).map((k) => k.slice(pre.length)));
      return new Set(files.filter((f) => !(f in l.files) && !(l.ignored ?? []).includes(f) && !waits.has(f)));
    };
    // A file that is back after it was missing is compared with the whole share (its batch is the server's full copy), so the pull
    // is a whole one. A file that is still missing holds nothing: the cursor moves on, and the whole copy is read when it comes back.
    const reappearing = (l) => (l.missing ?? []).filter((p) => sigOf(l.root, p) != null);
    const needFull =
      fullNext.delete(id) || st0.links.some((l) => freshPaths(l, sh0.files.map((f) => f.path)).size || reappearing(l).length) || st0.cursor === 0 || !complete.has(id);
    const since = needFull ? 0 : st0.cursor;
    const r = await call('GET', `v1/env/shares/${id}/changes?since=${since}`);
    if (r.error) {
      if (r.error === 'not_found') endShare(id, L('env.share.ended.removed', { title: shown(sh0.title) }));
      return;
    }
    const seq = num(r.json.seq);
    if (seq === undefined || !Array.isArray(r.json.files)) return;
    const files = r.json.files.filter((f) => isObj(f) && typeof f.path === 'string').map((f) => (typeof f.addedBy === 'string' ? { path: f.path, addedBy: f.addedBy } : { path: f.path }));
    const paths = files.map((f) => f.path);
    // The API says so when it purged deletions this computer missed. A whole pull after an earlier one (this computer was off, or
    // the app restarted, for longer than the server keeps a deletion) is the same: what the whole answer lacks was deleted.
    const apiReset = r.json.reset === true;
    const absentIsGone = apiReset || (since === 0 && st0.cursor > 0);
    const vars = parseRemotes(r.json.vars);
    // The memory copy of the server's variables.
    if (since === 0) {
      remote.set(id, new Map());
      complete.add(id);
    }
    for (const v of vars) setRemote(id, v.path, v.name, v.r);
    if (needFull) lastFull.set(id, Date.now());
    const cur = share(id);
    if (cur && (JSON.stringify(cur.files.map((f) => [f.path, f.addedBy ?? null])) !== JSON.stringify(files.map((f) => [f.path, f.addedBy ?? null])) || cur.seq !== seq)) {
      upsert({ ...cur, files, seq: Math.max(cur.seq, seq) });
    }
    // A file that left the share: its state is dropped and it is no longer watched; the local file stays.
    const links = store.shares[id]?.links ?? [];
    for (const l of links) {
      for (const p of Object.keys(l.files)) if (!paths.includes(p)) delete l.files[p];
      if (l.missing) l.missing = l.missing.filter((p) => paths.includes(p));
      if (l.ignored) {
        const ig = l.ignored.filter((p) => paths.includes(p));
        if (ig.length) l.ignored = ig;
        else delete l.ignored;
      }
    }
    const sh = share(id);
    const st = store.shares[id];
    if (!sh || !st) return;
    const cursor = st.cursor;
    const shPaths = sh.files.map((f) => f.path);
    let heldAny = false;
    for (const l of [...st.links]) {
      const batch = dict();
      const add = (p, n, rr) => (batch[p] ??= []).push([n, rr]);
      // What changed since this computer last dealt with the share (the whole share after a reset).
      for (const v of vars) if (apiReset || v.r.seq > cursor) add(v.path, v.name, v.r);
      // A name the whole answer lacks was deleted for good while this computer was away (one only this computer has stays).
      if (absentIsGone) {
        for (const [p, names] of Object.entries(l.files)) {
          for (const [n, s] of Object.entries(names)) {
            if (!s.local && s.v > 0 && !remoteOf(id, p, n) && !(batch[p]?.some((x) => x[0] === n))) {
              add(p, n, { value: null, enabled: true, version: s.v + 1, seq, deleted: true, by: null, at: null, undo: false });
            }
          }
        }
      }
      const whole = (p) => [...(remote.get(id)?.get(p) ?? new Map())].filter(([, v]) => !v.deleted).sort((a, b) => a[1].seq - b[1].seq);
      const fresh = freshPaths(l, shPaths);
      for (const p of fresh) batch[p] = whole(p);
      // A file that came back: its batch is the server's whole copy (like a new file), not what changed since the cursor.
      for (const p of reappearing(l)) if (shPaths.includes(p) && !fresh.has(p)) batch[p] = whole(p);
      const ikey = id + SEP + l.root;
      const initial = pendingInitial.get(ikey) ?? makeInitial({ auto: true });
      if (await reconcile(id, sh, l.root, batch, fresh, initial, new Set())) heldAny = true;
      // The link window's choices are kept until every new file of the link has been dealt with (one may wait for its folder).
      if (![...waiting].some((k) => k.startsWith(ikey + SEP)) && ![...editingNew].some((k) => k.startsWith(ikey + SEP))) pendingInitial.delete(ikey);
    }
    const s = store.shares[id];
    if (!heldAny && s) {
      const news = vars.filter((v) => v.r.seq > cursor);
      const own = news.length > 0 && news.every((v) => v.r.by === accountId);
      s.cursor = Math.max(s.cursor, seq);
      if (own || (since === 0 && cursor === 0)) s.seen = Math.max(s.seen, s.cursor);
    }
    persist();
    bump();
  }

  // ----- reconciling one link -----

  const isHeld = (root, p) => {
    const r = real(root);
    for (const m of editors.values()) {
      if (!m.dirty || !m.openRel) continue;
      const top = rootCache.get(real(m.folder));
      if (!top || real(top) !== r) continue;
      const pre = prefixOf(m.folder, top);
      if ((pre ? `${pre}/${m.openRel}` : m.openRel) === p) return true;
    }
    return false;
  };

  function linkOf(id, root) {
    return store.shares[id]?.links.find((l) => l.root === root) ?? null;
  }

  function setInodes(id, root, inodes) {
    const l = linkOf(id, root);
    if (!l) return;
    const list = Object.keys(inodes).length ? inodes : null;
    if (JSON.stringify(l.inodes ?? null) === JSON.stringify(list)) return;
    if (list) l.inodes = list;
    else delete l.inodes;
    persist();
  }

  function setMissing(id, root, missing) {
    const l = linkOf(id, root);
    if (!l) return;
    const list = missing.size ? [...missing].sort() : null;
    if (JSON.stringify(l.missing ?? null) === JSON.stringify(list)) return;
    if (list) l.missing = list;
    else delete l.missing;
    persist();
  }

  function setFiles(id, root, files) {
    const l = linkOf(id, root);
    if (!l) return;
    l.files = files;
    persist();
  }

  function mutate(id, root, change) {
    const l = linkOf(id, root);
    if (!l) return;
    change(l.files);
    persist();
  }

  /** Reads and parses files (what a reconcile is about to look at), a file at a time so a big one never holds the app. */
  async function prefetch(paths, root) {
    const out = dict();
    for (const p of paths) {
      try {
        const c = envFiles.readRaw(p, root);
        out[p] = { c, lines: envFiles.parse(c.text) };
      } catch {
        // not there, or not a file this app may read: processFile finds out again
      }
      await sleep0();
    }
    return out;
  }

  const freshVar = () => ({ v: 0, h: '', e: true, local: false });

  /**
   * Remote changes into the link's files, then local changes out. Returns true when something was held back (an editor with
   * unsaved edits, or a file that can't be written or is missing): the cursor then stays, so the changes come again.
   * `initial` is for the files that are new to this link; `allowDanger` the dangerous names (`path\u0001name`) the user said Apply to.
   */
  async function reconcile(id, sh, root, batch, fresh, initial, allowDanger) {
    const link0 = linkOf(id, root);
    if (!link0) return false;
    // The files are read and parsed once, before anything of the link is looked at.
    const pre = await prefetch(
      [...new Set([...Object.keys(link0.files), ...fresh])].filter((p) => sh.files.some((f) => f.path === p) && !(link0.ignored ?? []).includes(p)).sort(),
      root,
    );
    const link1 = linkOf(id, root);
    if (!link1) return false;
    const files = Object.assign(dict(), link1.files);
    const inodes = Object.assign(dict(), link1.inodes ?? {});
    const missingBefore = new Set(link1.missing ?? []);
    const missing = new Set(missingBefore);
    const pushes = [];
    let anyHeld = false;
    const appliedBy = new Map();
    const notes = [];
    const ignored = new Set(link1.ignored ?? []);
    const shPaths = new Set(sh.files.map((f) => f.path));
    const paths = [...new Set([...Object.keys(files), ...fresh])].filter((p) => shPaths.has(p) && !ignored.has(p));
    for (const p of paths.sort()) {
      const isNew = fresh.has(p) && files[p] == null;
      const changes = (batch[p] ?? []).slice().sort((a, b) => a[1].seq - b[1].seq);
      const wkey = id + SEP + root + SEP + p;
      const res = await processFile(id, sh, root, p, changes, isNew, isNew ? initial : null, allowDanger, missingBefore.has(p), inodes[p] ?? null, pre[p] ?? null, files[p] ?? dict());
      const pass = res.pass;
      if (pass.editing) {
        anyHeld = true;
        held.set(wkey, pass.held);
        editingNew.add(wkey);
        continue;
      }
      editingNew.delete(wkey);
      if (pass.held > 0) {
        anyHeld = true;
        held.set(wkey, pass.held);
      } else held.delete(wkey);
      if (pass.missing) missing.add(p);
      if (pass.skipped) {
        // A file that is not there holds nothing back: the cursor goes on, and the server's whole copy comes when it is back.
        if (pass.missing) continue;
        if (isNew) waiting.add(wkey);
        else anyHeld = true;
        continue;
      }
      missing.delete(p);
      waiting.delete(wkey);
      lockedFiles.delete(wkey);
      files[p] = res.state;
      if (pass.ino) inodes[p] = pass.ino;
      pushes.push(...pass.pushes);
      notes.push(...pass.notes);
      if (pass.items.length && !isNew) {
        const a = appliedBy.get(p) ?? { root, path: p, who: pass.who, items: [], shown: Date.now() };
        a.items.push(...pass.items);
        a.who = pass.who;
        appliedBy.set(p, a);
      }
      if (pass.wrote) writtenNotice(root, p);
    }
    setFiles(id, root, files);
    setInodes(id, root, inodes);
    setMissing(id, root, missing);
    for (const a of appliedBy.values()) show(a);
    if (notes.length) {
      setError(id, L('env.share.err.badVar', { key: notes[0] }));
      bump();
    }
    // Local changes out, 200 at a time.
    let failed = false;
    for (let index = 0; index < pushes.length; index += 200) {
      const chunk = pushes.slice(index, index + 200);
      const body = {
        changes: chunk.map((c) => {
          const d = { path: c.path, name: c.name, op: c.op, base: c.base };
          if (c.op === 'set') {
            d.value = c.value ?? '';
            d.enabled = c.enabled;
          }
          return d;
        }),
      };
      const r = await call('POST', `v1/env/shares/${id}/changes`, body);
      if (r.error) {
        if (r.error === 'not_found') endShare(id, L('env.share.ended.removed', { title: shown(sh.title) }));
        else if (r.error !== 'offline') fail(id, r.error);
        failed = true;
        break;
      }
      if (!notes.length) setError(id, null);
      applyResults(id, root, chunk, Array.isArray(r.json.results) ? r.json.results : []);
    }
    // A clean pass takes an old message away (a "save first" or an undo note must not stay for ever).
    const at = errorAt.get(id);
    if (!failed && !notes.length && at != null && Date.now() - at > 5000) setError(id, null);
    return anyHeld;
  }

  /** An API error code as words (the code never reaches the screen). */
  function errorMessage(e) {
    if (e === 'sign_in') return L('env.share.signIn');
    return KNOWN_ERRORS.has(e) ? L(`env.share.err.${e}`) : L('env.share.err.failed');
  }

  function fail(id, code) {
    setError(id, errorMessage(code));
    bump();
  }

  function applyResults(id, root, chunk, results) {
    mutate(id, root, (files) => {
      chunk.forEach((c, i) => {
        if (i >= results.length || !isObj(results[i])) return;
        const r = results[i];
        const version = num(r.version) ?? 0;
        switch (r.status) {
          case 'applied':
          case 'same':
            if (c.op === 'delete') {
              if (files[c.path]) delete files[c.path][c.name];
            } else {
              (files[c.path] ??= dict())[c.name] = { v: version, h: hash(c.value ?? ''), e: c.enabled, local: false };
            }
            break;
          case 'conflict': {
            const cur = isObj(r.current) ? r.current : {};
            const deleted = cur.deleted === true;
            const value = typeof cur.value === 'string' ? cur.value : null;
            const enabled = typeof cur.enabled === 'boolean' ? cur.enabled : true;
            if (c.op === 'set' && !deleted && same(value, c.value) && enabled === c.enabled) {
              (files[c.path] ??= dict())[c.name] = { v: version, h: hash(c.value ?? ''), e: c.enabled, local: false };
            } else {
              const s = { ...(files[c.path]?.[c.name] ?? freshVar()), conflict: { v: version } };
              (files[c.path] ??= dict())[c.name] = s;
              setRemote(id, c.path, c.name, { value, enabled, version, seq: 0, deleted, by: typeof cur.by === 'string' ? cur.by : null, at: typeof cur.at === 'string' ? cur.at : null, undo: false });
            }
            break;
          }
          default:
            break;
        }
      });
    });
    bump();
  }

  /**
   * One file: the remote changes first (rules 1 to 4 of the contract), then what changed here. Written once.
   * A file that is not there is created only when it is new to this link; one this link synced before is paused (never recreated
   * and never taken for "every name deleted"). A file that came back (`reappeared`) is compared with the server first: names it
   * lacks come back from the server's copy, and values that differ from the last sync are conflicts, not pushes. A file replaced
   * while the app was away (another id, or most of the synced names changed or gone at once: a template copied over it) is
   * treated the same way. Resolves to { pass, state }.
   */
  async function processFile(id, sh, root, p, changes, isNew, initial, allowDanger, reappearedIn, knownIno, prefetched, stateIn) {
    const original = Object.assign(dict(), stateIn);
    const wkey = id + SEP + root + SEP + p;
    const serverFile = remote.get(id)?.get(p) ?? new Map();
    const newPass = () => ({ held: 0, skipped: false, missing: false, wrote: false, editing: false, pushes: [], items: [], notes: [], who: '', ino: '' });
    let pass = newPass();
    const skippedPass = (extra = {}) => ({ pass: { ...newPass(), skipped: true, ...extra }, state: original });
    // The editor has unsaved edits of this file and the sync would write the file (a first link, or the file is back): wait for it.
    if ((isNew || reappearedIn) && isHeld(root, p)) {
      pass.editing = true;
      pass.held = Math.max(changes.length, 1);
      return { pass, state: original };
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      let state = Object.assign(dict(), original);
      pass = newPass();
      let reappeared = reappearedIn;
      let text = '';
      let bom = false;
      let mtime = 0;
      let ino = '';
      let ours = false;
      let created = false;
      let parsed = null;
      try {
        const c = attempt === 0 && prefetched ? prefetched.c : envFiles.readRaw(p, root);
        if (attempt === 0 && prefetched) parsed = prefetched.lines;
        ({ text, bom, mtime, ino, ours } = c);
      } catch (e) {
        if (e && e.code === 'notAllowed') {
          let there = false;
          try {
            fs.lstatSync(path.join(real(root), ...p.split('/')));
            there = true;
          } catch {}
          if (there) return skippedPass();
          // Not there. A file this link synced before is paused: recreating it would push "every other name deleted".
          if (!isNew) return skippedPass({ missing: true });
          const wants = initial?.link === true || changes.some((x) => !x[1].deleted);
          let c = null;
          if (wants) {
            try {
              envFiles.create(p, root);
              c = envFiles.readRaw(p, root);
            } catch {
              c = null;
            }
          }
          if (!c) return skippedPass();
          ({ text, mtime, ino } = c);
          created = true;
        } else {
          lockedFiles.add(wkey);
          bump();
          return skippedPass();
        }
      }
      pass.ino = ino;
      // Another file under the same name (rm and made again, a copy, but also an editor's or an AI tool's safe save, which writes a
      // new file and renames it over): on its own that is an ordinary save, so it only makes the check below stricter.
      const inoChanged = !isNew && !created && knownIno != null && ino !== '' && ino !== knownIno && !ours;
      const lines = parsed ?? envFiles.parse(text);
      const crlf = lines.length > 0 && lines[0].eol === '\r\n';
      const finalNewline = text === '' || text.endsWith('\n');
      // One hash per value in this pass (a value is hashed the first time it is asked about).
      const memo = new Map();
      const H = (v) => {
        let h = memo.get(v);
        if (h === undefined) {
          h = hash(v);
          memo.set(v, h);
        }
        return h;
      };
      const synced = () => {
        const o = dict();
        for (const [n, s] of Object.entries(state)) if (s.h) o[n] = s.h;
        return o;
      };
      let eff = effective(lines, synced(), H);
      const compute = () => effective(lines, synced(), H);
      // Most of the synced names changed or gone at once (`cp .env.example .env` while the app was closed): the file was replaced.
      // With another id a third is enough.
      if (!reappeared && !isNew && !created && initial?.link !== true) {
        const syncedNames = Object.entries(original).filter(([, s]) => s.v > 0 && !s.local && !s.conflict);
        if (syncedNames.length >= 3) {
          let diff = 0;
          for (const [name, s] of syncedNames) {
            const e = eff.get(name);
            if (!e) {
              diff++;
              continue;
            }
            if (!e.ambiguous && (s.h !== H(e.value) || s.e !== e.enabled)) diff++;
          }
          if (diff >= 3 && diff * (inoChanged ? 3 : 2) > syncedNames.length) reappeared = true;
        }
      }
      let edited = false;
      let unwritable = false;
      // Names whose lines go when the pass ends (taking them out at once would move the index of every line after them).
      let removed = new Set();
      const flushRemoved = () => {
        if (!removed.size) return;
        for (let i = lines.length - 1; i >= 0; i--) if (lines[i].kind === 'pair' && removed.has(lines[i].key)) lines.splice(i, 1);
        removed = new Set();
        eff = compute();
      };
      // Sets a line to the server's value, then looks at the file again: it must be that line that stands for the name now (a
      // switched-off line with another enabled one before it would hand the name that other value). A line that is commented out
      // is never rewritten into a live one: the comment stays and a new line follows.
      const apply = (idx, value, enabled, name) => {
        unwritable = false;
        let target = idx;
        let added = false;
        const backup = { ...lines[idx] };
        if (enabled && !lines[idx].enabled) {
          const l = envFiles.newLine(name);
          if (!envFiles.setValue(l, value, true)) {
            unwritable = true;
            return false;
          }
          lines.push(l);
          target = lines.length - 1;
          added = true;
        } else if (!envFiles.setValue(lines[idx], value, enabled)) {
          unwritable = true;
          return false;
        }
        const x = effectiveOne(lines, name, H(value), H);
        if (x && x.index === target && !x.ambiguous && same(x.value, value) && x.enabled === enabled) {
          eff.set(name, x);
          edited = true;
          return true;
        }
        if (added) lines.pop();
        else lines[idx] = backup;
        return false;
      };
      let remoteChanges = changes;
      if (remoteChanges.length && initial?.link !== true && isHeld(root, p)) {
        pass.held = remoteChanges.length;
        remoteChanges = [];
      }
      if (reappeared) {
        // The file is back (made again, maybe from a template): names of the last sync it lacks come back as the server has them.
        for (const name of Object.keys(original).sort()) {
          const s = original[name];
          if (!(s.v > 0 && !s.local && !eff.has(name))) continue;
          const r = serverFile.get(name);
          if (r && !r.deleted && r.value != null) {
            const l = envFiles.newLine(name);
            if (envFiles.setValue(l, r.value, r.enabled)) {
              lines.push(l);
              edited = true;
              state[name] = { v: r.version, h: H(r.value), e: r.enabled, local: false };
            } else {
              state[name] = { v: r.version, h: '', e: r.enabled, local: false, conflict: { v: r.version }, bad: true };
            }
          } else delete state[name];
        }
        eff = compute();
      }
      for (const [name, c] of remoteChanges) {
        if (!envFiles.validKey(name)) continue;
        const key = p + SEP + name;
        const cur = eff.get(name);
        const s = state[name];
        pass.who = memberName(sh, c.by);
        const conflict = (bad = false) => {
          const v = { ...(s ?? freshVar()), conflict: { v: c.version } };
          if (bad) v.bad = true;
          else delete v.bad;
          state[name] = v;
        };
        if (s?.local === true) {
          state[name] = { ...s, v: c.version };
          continue;
        }
        const sameAsCur = cur != null && same(cur.value, c.value) && cur.enabled === c.enabled;
        const dangerous = !c.deleted && isDangerous(name) && !sameAsCur;
        if (initial && !initial.auto) {
          // The link window: the user's own choices.
          if (dangerous && !initial.danger.has(key) && !allowDanger.has(key)) {
            state[name] = { v: c.version, h: '', e: true, local: true };
            continue;
          }
          if (cur && !c.deleted && !sameAsCur && initial.mine.has(key)) {
            state[name] = { v: c.version, h: '', e: true, local: true };
            continue;
          }
        } else if (dangerous && !allowDanger.has(key)) {
          conflict();
          continue;
        }
        // Switched off here with no line holding the synced value: nothing of the server's is written over some other commented line.
        if (cur?.ambiguous === true) {
          conflict();
          continue;
        }
        if (c.deleted) {
          if (!cur) {
            delete state[name];
            continue;
          }
          if (s && s.h === H(cur.value) && s.e === cur.enabled) {
            removed.add(name);
            eff.delete(name);
            edited = true;
            delete state[name];
            pass.items.push({ name, kind: 'removed', version: c.version });
          } else conflict();
          continue;
        }
        const value = c.value;
        if (value == null) continue;
        if (s && !s.conflict && c.version <= s.v && s.v > 0 && initial?.link !== true) continue;
        if (!cur) {
          if (removed.has(name)) flushRemoved();
          const l = envFiles.newLine(name);
          if (!envFiles.setValue(l, value, c.enabled)) {
            conflict(true);
            continue;
          }
          lines.push(l);
          eff.set(name, { value: envFiles.canonical(l), enabled: c.enabled, index: lines.length - 1, ambiguous: false });
          edited = true;
          state[name] = { v: c.version, h: H(value), e: c.enabled, local: false };
          pass.items.push({ name, kind: 'added', version: c.version });
          continue;
        }
        if (same(cur.value, value) && cur.enabled === c.enabled) {
          state[name] = { v: c.version, h: H(value), e: c.enabled, local: false };
        } else if (initial && !initial.auto && !initial.mine.has(key)) {
          // "Use theirs" in the link window.
          if (apply(cur.index, value, c.enabled, name)) state[name] = { v: c.version, h: H(value), e: c.enabled, local: false };
          else conflict(unwritable);
        } else if (s && !s.conflict && s.h === H(cur.value) && s.e === cur.enabled) {
          if (apply(cur.index, value, c.enabled, name)) {
            state[name] = { v: c.version, h: H(value), e: c.enabled, local: false };
            pass.items.push({ name, kind: 'changed', version: c.version });
          } else conflict(unwritable);
        } else conflict();
      }
      // A first link: names only this computer has stay here.
      if (initial?.link === true) {
        for (const name of eff.keys()) if (!state[name]) state[name] = { v: 0, h: '', e: true, local: true };
      }
      // What changed here, to go out.
      for (const name of [...eff.keys()].sort()) {
        const cur = eff.get(name);
        const s = state[name];
        if (s?.local === true || s?.conflict) continue;
        if (cur.ambiguous) {
          // Switched off here: the server's own value goes out as switched off, never another commented line's.
          const t = serverFile.get(name);
          if (s && s.v > 0 && s.e && t && !t.deleted && t.version === s.v && t.value != null && sendable(name, t.value) && H(t.value) === s.h) {
            pass.pushes.push({ path: p, name, op: 'set', value: t.value, enabled: false, base: s.v });
          }
          continue;
        }
        if (!sendable(name, cur.value)) {
          // A name or value the API would refuse stays on this computer (one bad variable never blocks the others).
          state[name] = { v: s?.v ?? 0, h: s?.h ?? '', e: s?.e ?? true, local: true };
          pass.notes.push(name);
          continue;
        }
        if (s && s.v > 0) {
          if (s.h !== H(cur.value) || s.e !== cur.enabled) {
            if (reappeared) {
              // Not a decision: the file came back (from a template, say). The user picks, nothing silently overwrites the shared value.
              state[name] = { ...s, conflict: { v: serverFile.get(name)?.version ?? s.v } };
            } else {
              pass.pushes.push({ path: p, name, op: 'set', value: cur.value, enabled: cur.enabled, base: s.v });
            }
          }
        } else if (!s || s.v === 0) {
          const t = serverFile.get(name);
          if (reappeared && t && t.deleted) {
            // A name someone deleted, back in a file that came back: the user decides, it is not pushed over the deletion.
            state[name] = { v: t.version, h: '', e: cur.enabled, local: false, conflict: { v: t.version } };
          } else if (reappeared && !s) {
            // Not part of the last sync (a template's placeholders, say): stays here until the user shares it.
            state[name] = { v: 0, h: '', e: true, local: true };
          } else {
            pass.pushes.push({ path: p, name, op: 'set', value: cur.value, enabled: cur.enabled, base: 0 });
          }
        }
      }
      if (!created && !reappeared && initial?.link !== true) {
        for (const [name, s] of Object.entries(state)) {
          if (s.v > 0 && !eff.has(name) && !s.local && !s.conflict) pass.pushes.push({ path: p, name, op: 'delete', value: null, enabled: true, base: s.v });
        }
      }
      if (!edited) return { pass, state };
      flushRemoved();
      const out = envFiles.textOf(lines, crlf, finalNewline);
      // A received value never makes a second entry (or loses one): what was written is read again and must hold the very names and values.
      const want = lines.filter((l) => l.kind === 'pair');
      const got = envFiles.parse(out).filter((l) => l.kind === 'pair');
      const ok = want.length === got.length && want.every((w, i) => w.key === got[i].key && w.enabled === got[i].enabled && envFiles.canonical(w) === envFiles.canonical(got[i]));
      if (!ok) {
        setError(id, L('env.share.err.verify', { file: p.split('/').pop() }));
        bump();
        return skippedPass();
      }
      try {
        await envFiles.write(out, bom, p, root, mtime, native);
        pass.wrote = true;
        const n = envFiles.inode(p, root);
        if (n) pass.ino = n;
        remember(root, p);
        return { pass, state };
      } catch (e) {
        if (e && e.code === 'conflict') continue;
        lockedFiles.add(wkey);
        return skippedPass();
      }
    }
    return skippedPass();
  }

  /** The file's signature after this app wrote it, so the watcher doesn't take that for a change made elsewhere. */
  function remember(root, p) {
    const sig = sigOf(root, p);
    if (sig) sigs.set(root + SEP + p, { sig, at: Date.now(), pending: false });
  }

  // ----- watching the linked files -----

  /** Every 2 s: a linked file that changed and then stayed the same for a while (this tick against the last) is reconciled. A file
   *  that vanished, or one that was missing and is back, is reconciled at once. */
  function watch() {
    if (!accountId) return;
    const items = [];
    for (const [id, st] of Object.entries(store.shares)) {
      if (share(id)?.pending === true) continue;
      for (const l of st.links) {
        for (const p of Object.keys(l.files)) items.push({ id, root: l.root, path: p, missing: false });
        for (const p of l.missing ?? []) if (l.files[p]) items.push({ id, root: l.root, path: p, missing: true });
      }
    }
    if (!items.length) return;
    const now = Date.now();
    const due = new Set();
    for (const it of items) {
      const key = it.root + SEP + it.path;
      if (!store.shares[it.id]) continue;
      const sig = sigOf(it.root, it.path);
      if (sig == null) {
        if (sigs.has(key)) {
          sigs.delete(key);
          due.add(it.id);
        }
        continue;
      }
      const old = sigs.get(key);
      if (!old) {
        sigs.set(key, { sig, at: now, pending: false });
        if (it.missing) due.add(it.id);
        continue;
      }
      if (old.sig !== sig) sigs.set(key, { sig, at: now, pending: true });
      else if (old.pending && now - old.at >= 800) {
        sigs.set(key, { sig, at: old.at, pending: false });
        due.add(it.id);
      }
    }
    for (const id of due) sync(id);
  }

  // ----- the editor (the env view's page tells what it holds) -----

  /** A page's env view: its folder, the file it has open (its path below the folder) and whether it holds changes not saved. */
  function setEditor(key, folder, openRel, dirty) {
    if (typeof key !== 'string' || !key || key.length > 64 || typeof folder !== 'string') return;
    if (editors.size > 100 && !editors.has(key)) return;
    editors.set(key, { folder, openRel: typeof openRel === 'string' && openRel ? openRel : null, dirty: dirty === true });
    prepare(folder);
  }
  const dropEditor = (key) => void editors.delete(key);

  /** The editor saved or dropped its changes: what was held back applies now, and what was saved goes out. */
  function editorSettled(folder) {
    const l = linkFor(folder);
    if (l) sync(l.share.id);
  }

  const sharePath = (l, rel) => (l.prefix ? `${l.prefix}/${rel}` : rel);

  function hasHeld(folder, rel) {
    const l = linkFor(folder);
    return l ? held.get(l.share.id + SEP + l.root + SEP + sharePath(l, rel)) ?? 0 : 0;
  }

  function isLocked(folder, rel) {
    const l = linkFor(folder);
    return l ? lockedFiles.has(l.share.id + SEP + l.root + SEP + sharePath(l, rel)) : false;
  }

  /** The env view of a folder opened: this share's cursor is seen, and the server's copy is looked at again (what can be undone). */
  function viewOpened(folder) {
    prepare(folder);
    const l = linkFor(folder);
    if (!l) {
      openedWaiting.add(real(folder));
      return;
    }
    const st = store.shares[l.share.id];
    if (st) st.seen = st.cursor;
    persist();
    if (Date.now() - (lastFull.get(l.share.id) ?? 0) > 30_000) fullNext.add(l.share.id);
    sync(l.share.id);
    bump();
  }

  function hasUnseen(folder) {
    const l = linkFor(folder);
    const st = l && store.shares[l.share.id];
    return !!st && st.cursor > st.seen;
  }

  /** A page's env view: the file on disk was written by a sync (its own text must be read again). */
  function writtenNotice(root, p) {
    bus.emit('written', { root, path: p });
  }

  // ----- what the editor shows -----

  /** A file of the share this folder was told to stop syncing: it is in the share but never read, written or pushed here. */
  function isIgnored(folder, rel) {
    const l = linkFor(folder);
    if (!l) return false;
    const p = sharePath(l, rel);
    return l.share.files.some((f) => f.path === p) && linkOf(l.share.id, l.root)?.ignored?.includes(p) === true;
  }

  /** "Sync here again" on a file that was left out: it counts as new here again and is merged by the safe rules. */
  function syncHereAgain(folder, rel) {
    const l = linkFor(folder);
    if (!l) return;
    const id = l.share.id;
    const p = sharePath(l, rel);
    enqueue(id, async () => {
      const lk = linkOf(id, l.root);
      if (!lk) return;
      const ig = (lk.ignored ?? []).filter((x) => x !== p);
      if (ig.length) lk.ignored = ig;
      else delete lk.ignored;
      persist();
      fullNext.add(id);
      bump();
    });
  }

  function isShared(folder, rel) {
    const l = linkFor(folder);
    return !!l && l.share.files.some((f) => f.path === sharePath(l, rel)) && !isIgnored(folder, rel);
  }

  function row(folder, rel, name) {
    const l = linkFor(folder);
    if (!l || !l.share.files.some((f) => f.path === sharePath(l, rel)) || isIgnored(folder, rel)) return null;
    const p = sharePath(l, rel);
    const s = linkOf(l.share.id, l.root)?.files[p]?.[name];
    const r = remoteOf(l.share.id, p, name);
    const conflict = !!s?.conflict;
    return {
      version: r?.version ?? s?.v ?? 0,
      local: s?.local === true,
      conflict,
      conflictDeleted: conflict && (r?.deleted ?? false),
      danger: conflict && s?.bad !== true && isDangerous(name) && !(r?.deleted ?? false),
      by: memberName(l.share, r?.by),
      undo: r?.undo ?? false,
      unwritable: conflict && s?.bad === true,
    };
  }

  /** `row` for several names of one file at once: { name: rowInfo } (the env view asks for every row of a redraw). */
  function rowsFor(folder, rel, names) {
    const out = {};
    for (const n of Array.isArray(names) ? names.slice(0, 5000) : []) if (typeof n === 'string') out[n] = row(folder, rel, n);
    return out;
  }

  /** The last 4 characters of the value a friend set (what the conflict band shows); null when there is none or the streamer hides values. */
  function theirTail(folder, rel, name) {
    if (streamer.on) return null;
    const l = linkFor(folder);
    const v = l && remoteOf(l.share.id, sharePath(l, rel), name);
    if (!v || v.deleted || v.value == null) return null;
    // Characters as the Mac counts them (Swift's Character: a letter and its combining marks are one), not code points.
    const chars = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(v.value)].map((g) => g.segment);
    if (chars.length < 12) return null;
    return chars.slice(-4).join('');
  }

  /** Dangerous names a friend set that are held and not in the file yet (so no row shows them): [{ name, by }]. */
  function heldDangers(folder, rel, inFile) {
    const l = linkFor(folder);
    if (!l) return [];
    const p = sharePath(l, rel);
    const state = linkOf(l.share.id, l.root)?.files[p];
    if (!state) return [];
    const names = new Set(Array.isArray(inFile) ? inFile : []);
    return Object.entries(state)
      .filter(([n, v]) => v.conflict && !names.has(n) && (v.bad === true || isDangerous(n)) && remoteOf(l.share.id, p, n)?.deleted === false)
      .map(([n]) => n)
      .sort()
      .map((n) => ({ name: n, by: memberName(l.share, remoteOf(l.share.id, p, n)?.by) }));
  }

  /** Files of the share this folder lost (deleted here): paused until they are back. */
  function missingFiles(rootOrFolder) {
    const r = shareRoot(rootOrFolder);
    if (!r) return [];
    for (const st of Object.values(store.shares)) {
      const l = st.links.find((x) => x.root === r);
      if (l) return l.missing ?? [];
    }
    return [];
  }

  /** Variables a friend deleted that can still be brought back (the API says so for 14 days): [{ name, by, at, version }]. */
  function deleted(folder, rel) {
    const l = linkFor(folder);
    if (!l) return [];
    const p = sharePath(l, rel);
    return [...(remote.get(l.share.id)?.get(p) ?? new Map())]
      .filter(([, v]) => v.deleted && v.undo)
      .map(([n, r]) => ({ name: n, by: memberName(l.share, r.by), at: r.at ? Date.parse(r.at) || null : null, version: r.version }))
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }

  function words(a) {
    if (a.items.length === 1) {
      const i = a.items[0];
      return L(i.kind === 'added' ? 'env.share.status.added' : i.kind === 'removed' ? 'env.share.status.removed' : 'env.share.status.changed', { name: a.who, key: i.name });
    }
    return L('env.share.status.many', { name: a.who, count: a.items.length });
  }

  function statusLine(folder, rel) {
    const l = linkFor(folder);
    if (!applied || !l || applied.root !== l.root || applied.path !== sharePath(l, rel)) return null;
    return words(applied);
  }

  function show(a) {
    applied = a;
    clearTimeout(appliedTimer);
    appliedTimer = setTimeout(() => {
      applied = null;
      bump();
    }, 8000);
    appliedTimer.unref?.();
    bump();
  }

  /** Undo of what the status line says: an added name is deleted, a changed or deleted one is brought back. */
  function undoApplied() {
    const a = applied;
    const sid = a && linkedRoots()[a.root];
    if (!a || !sid) return;
    applied = null;
    clearTimeout(appliedTimer);
    bump();
    enqueue(sid, async () => {
      for (const i of a.items) {
        if (i.kind === 'added') {
          const r = await call('POST', `v1/env/shares/${sid}/changes`, { changes: [{ path: a.path, name: i.name, op: 'delete', base: i.version }] });
          // Only an accepted delete takes the line away: a conflict (the name changed again) or an error leaves everything as it is.
          const status = Array.isArray(r.json.results) && isObj(r.json.results[0]) ? r.json.results[0].status : null;
          if (r.error || !(status === 'applied' || status === 'same')) {
            if (r.error) {
              if (r.error !== 'offline') fail(sid, r.error);
            } else {
              setError(sid, L('env.share.err.undoConflict'));
              bump();
            }
            continue;
          }
          mutate(sid, a.root, (files) => {
            if (files[a.path]) delete files[a.path][i.name];
          });
          // The line goes with it.
          await removeLine(a.root, a.path, i.name);
        } else {
          await restoreNow(sid, a.root, a.path, i.name, i.version);
        }
      }
    });
  }

  async function removeLine(root, p, name) {
    let c;
    try {
      c = envFiles.readRaw(p, root);
    } catch {
      return;
    }
    const lines = envFiles.parse(c.text).filter((l) => !(l.kind === 'pair' && l.key === name));
    const crlf = lines.length > 0 && lines[0].eol === '\r\n';
    try {
      await envFiles.write(envFiles.textOf(lines, crlf, c.text === '' || c.text.endsWith('\n')), c.bom, p, root, c.mtime, native);
      remember(root, p);
      writtenNotice(root, p);
    } catch {
      // the line stays; the next pass looks again
    }
  }

  // ----- editor actions -----

  function context(folder, rel) {
    const l = linkFor(folder);
    return l ? { id: l.share.id, root: l.root, path: sharePath(l, rel) } : null;
  }

  /** "Only me" and "Share again" on a row. */
  function setLocal(folder, rel, name, local) {
    const c = context(folder, rel);
    if (!c) return;
    setLocalAt(c.id, c.root, c.path, name, local === true);
  }

  function setLocalAt(id, root, p, name, local) {
    // Through the share's queue: a pass that is writing files holds its copy of the state while it does.
    enqueue(id, async () => {
      mutate(id, root, (files) => {
        const s = { ...(files[p]?.[name] ?? freshVar()), local };
        (files[p] ??= dict())[name] = s;
      });
      bump();
    });
  }

  /** The files of a share on this computer, with the names kept only here and the others the share knows (for the manage window). */
  function onlyMeFiles(shareId) {
    const st = store.shares[shareId];
    const s = share(shareId);
    if (!st || !s) return [];
    const out = [];
    for (const f of s.files) {
      const states = st.links.map((l) => l.files[f.path]).find(Boolean);
      if (!states) continue;
      const known = new Set([...Object.keys(states), ...[...(remote.get(shareId)?.get(f.path) ?? new Map())].filter(([, v]) => !v.deleted).map(([n]) => n)]);
      const mine = Object.entries(states).filter(([, v]) => v.local).map(([n]) => n).sort();
      out.push({ path: f.path, mine, others: [...known].filter((n) => !mine.includes(n)).sort() });
    }
    return out;
  }

  /** "Only me" / "Share again" for a name of a file of the share, from the manage window. */
  function setLocalShare(id, p, name, local) {
    const l = store.shares[id]?.links.find((x) => x.files[p]);
    if (!l) return;
    setLocalAt(id, l.root, p, name, local === true);
  }

  /** The version a variable can still be brought back from (the API says so for 14 days), null when it can't. */
  function restorableVersion(id, p, name) {
    if (!store.shares[id]?.links.some((l) => l.files[p])) return null;
    const r = remoteOf(id, p, name);
    return r && r.undo ? r.version : null;
  }

  function restoreShare(id, p, name, base) {
    const l = store.shares[id]?.links.find((x) => x.files[p]);
    if (!l) return;
    enqueue(id, () => restoreNow(id, l.root, p, name, base));
  }

  /** "Bring back the previous value" on a row, and "Restore" on a deleted one. */
  function restore(folder, rel, name, base) {
    const c = context(folder, rel);
    if (!c) return;
    enqueue(c.id, () => restoreNow(c.id, c.root, c.path, name, base));
  }

  /** Conflict band: Theirs writes the server's value (or deletes), Mine pushes the local one. `apply` false: "Don't apply" on a
   *  danger band, the name stays on this computer. */
  function resolve(folder, rel, name, theirs, applyIt = true) {
    const c = context(folder, rel);
    if (!c) return;
    enqueue(c.id, async () => {
      if (!theirs) {
        mutate(c.id, c.root, (files) => {
          const s0 = files[c.path]?.[name];
          if (!s0) return;
          const s = { ...s0 };
          if (applyIt) {
            // Mine: the version the server has now is the base; a changed hash makes the push below send it. An empty hash differs
            // from every value (a name with only commented lines stays unambiguous, and goes out).
            s.v = s.conflict?.v ?? s.v;
            s.h = '';
          } else {
            s.local = true;
          }
          delete s.conflict;
          delete s.bad;
          files[c.path][name] = s;
        });
        bump();
        return;
      }
      // The editor has unsaved edits of this file: nothing changes (the band stays) until they are saved or dropped.
      if (isHeld(c.root, c.path)) {
        setError(c.id, L('env.share.err.saveFirst'));
        bump();
        return;
      }
      let server = remoteOf(c.id, c.path, name);
      if (!server || !complete.has(c.id)) {
        const r = await call('GET', `v1/env/shares/${c.id}/changes?since=0`);
        if (!r.error) {
          remote.set(c.id, new Map());
          complete.add(c.id);
          for (const v of parseRemotes(r.json.vars)) setRemote(c.id, v.path, v.name, v.r);
          server = remoteOf(c.id, c.path, name);
        }
      }
      if (!server) {
        // The deletion is gone from the server (purged): nothing to bring back, so the state and the line go.
        if (complete.has(c.id)) {
          mutate(c.id, c.root, (files) => {
            if (files[c.path]) delete files[c.path][name];
          });
          await removeLine(c.root, c.path, name);
          bump();
        }
        return;
      }
      // The server's copy wins: the name is made "unchanged since sync" first, so the ordinary rules write it.
      let cur = null;
      try {
        cur = effective(envFiles.parse(envFiles.readRaw(c.path, c.root).text)).get(name) ?? null;
      } catch {}
      mutate(c.id, c.root, (files) => {
        const s = { ...(files[c.path]?.[name] ?? freshVar()) };
        delete s.conflict;
        delete s.bad;
        s.local = false;
        s.v = Math.max(0, server.version - 1);
        if (cur) {
          s.h = hash(cur.value);
          s.e = cur.enabled;
        }
        (files[c.path] ??= dict())[name] = s;
      });
      const key = c.path + SEP + name;
      const sh = share(c.id);
      if (sh) {
        const batch = dict();
        batch[c.path] = [[name, server]];
        await reconcile(c.id, sh, c.root, batch, new Set(), null, new Set([key]));
      }
      bump();
    });
  }

  /** "Don't apply" on a danger band. */
  const skipDanger = (folder, rel, name) => resolve(folder, rel, name, false, false);

  async function restoreNow(id, root, p, name, base) {
    const r = await call('POST', `v1/env/shares/${id}/restore`, { path: p, name, base });
    const result = isObj(r.json.result) ? r.json.result : null;
    if (r.error || !result) {
      if (r.error && r.error !== 'offline') fail(id, r.error);
      return;
    }
    const version = num(result.version);
    if (result.status !== 'applied' || typeof result.value !== 'string' || version === undefined) {
      if (result.status === 'gone') {
        setError(id, L('env.share.undo.gone'));
        bump();
      }
      if (result.status === 'conflict') {
        setError(id, L('env.share.err.undoConflict'));
        bump();
      }
      return;
    }
    const c = { value: result.value, enabled: typeof result.enabled === 'boolean' ? result.enabled : true, version, seq: num(r.json.seq) ?? 0, deleted: false, by: accountId, at: null, undo: true };
    setRemote(id, p, name, c);
    // Written like any remote change; a name this computer changed meanwhile becomes a conflict instead.
    const sh = share(id);
    if (sh) {
      const batch = dict();
      batch[p] = [[name, c]];
      await reconcile(id, sh, root, batch, new Set(), null, new Set());
    }
    fullNext.add(id);
    bump();
  }

  /** Under the file list: "Not shared" · "Share too". */
  function shareFile(folder, rel) {
    const c = context(folder, rel);
    if (!c) return;
    enqueue(c.id, async () => {
      let text;
      try {
        text = envFiles.readRaw(c.path, c.root).text;
      } catch {
        return;
      }
      const eff = effective(envFiles.parse(text));
      const names = [...eff.keys()].sort().filter((n) => sendable(n, eff.get(n).value));
      const vars = names.map((n) => ({ name: n, value: eff.get(n).value, enabled: eff.get(n).enabled }));
      const r = await call('POST', `v1/env/shares/${c.id}/files`, { path: c.path, vars });
      if (r.error) {
        if (r.error !== 'offline') fail(c.id, r.error);
        return;
      }
      const s = share(c.id);
      if (s && !s.files.some((f) => f.path === c.path)) upsert({ ...s, files: [...s.files, { path: c.path, addedBy: accountId }] });
      mutate(c.id, c.root, (files) => {
        const m = dict();
        for (const n of names) m[n] = { v: 1, h: hash(eff.get(n).value), e: eff.get(n).enabled, local: false };
        files[c.path] = m;
      });
      const lk = linkOf(c.id, c.root);
      if (lk && lk.ignored?.includes(c.path)) {
        const ig = lk.ignored.filter((x) => x !== c.path);
        if (ig.length) lk.ignored = ig;
        else delete lk.ignored;
        persist();
      }
      fullNext.add(c.id);
    });
  }

  function unshareFile(folder, rel) {
    const c = context(folder, rel);
    if (!c) return;
    enqueue(c.id, async () => {
      const r = await call('POST', `v1/env/shares/${c.id}/files/remove`, { path: c.path });
      if (r.error) {
        if (r.error !== 'offline') fail(c.id, r.error);
        return;
      }
      mutate(c.id, c.root, (files) => {
        delete files[c.path];
      });
      const s = share(c.id);
      if (s) upsert({ ...s, files: s.files.filter((f) => f.path !== c.path) });
    });
  }

  /** The file-missing band's "Stop syncing this file here": this folder only, the file stays in the share for everyone else. */
  function stopSyncingHere(folder, p) {
    const r = shareRoot(folder);
    if (!r) return;
    for (const [id, st] of Object.entries(store.shares)) {
      const lk = st.links.find((x) => x.root === r);
      if (!lk) continue;
      enqueue(id, async () => {
        const l = linkOf(id, r);
        if (!l) return;
        delete l.files[p];
        const m = (l.missing ?? []).filter((x) => x !== p);
        if (m.length) l.missing = m;
        else delete l.missing;
        const ig = l.ignored ?? [];
        if (!ig.includes(p)) ig.push(p);
        l.ignored = ig;
        const key = id + SEP + r + SEP + p;
        held.delete(key);
        waiting.delete(key);
        editingNew.delete(key);
        lockedFiles.delete(key);
        sigs.delete(r + SEP + p);
        persist();
        bump();
      });
      return;
    }
  }

  const isOwner = (s) => {
    const sh = asShare(s);
    return !!sh && sh.owner.id === accountId;
  };
  const isAdmin = (s, id) => {
    const sh = asShare(s);
    return !!sh && (sh.owner.id === id || sh.members.some((m) => m.id === id && m.admin === true && m.invited !== true));
  };
  /** Owner or admin: may invite and remove people. */
  const canManage = (s) => !!accountId && isAdmin(s, accountId);

  /** May this account remove a file from the share: the owner, or whoever added the file (the API decides; this only offers it to them). */
  function canUnshareFile(folder, rel) {
    const l = linkFor(folder);
    const f = l && l.share.files.find((x) => x.path === sharePath(l, rel));
    return !!f && !!accountId && (l.share.owner.id === accountId || f.addedBy === accountId);
  }

  // ----- sharing, managing, answering invites -----

  const message = (e) => errorMessage(e);

  /** Creates a share and ties this root to it, with every sent variable at version 1. `vars` are in memory only here. `files`:
   *  [{ path, vars: [{ name, value, enabled }], onlyMe: [names] }]. Resolves to the error text, or null. */
  async function create(title, remotes, members, root, files) {
    const list = Array.isArray(files) ? files : [];
    const body = {
      title: String(title ?? ''),
      members: Array.isArray(members) ? members : [],
      files: list.map((f) => ({ path: f.path, vars: (f.vars ?? []).map((v) => ({ name: v.name, value: v.value, enabled: v.enabled })) })),
    };
    const rem = Array.isArray(remotes) ? remotes.slice(0, 5) : [];
    if (rem.length) body.remotes = rem;
    const r = await call('POST', 'v1/env/shares', body);
    if (r.error) return message(r.error);
    const s = decodeShare(r.json.share);
    if (!s) return L('env.share.err.failed');
    const fileStates = dict();
    for (const f of list) {
      const m = dict();
      for (const v of f.vars ?? []) m[v.name] = { v: 1, h: hash(v.value), e: v.enabled, local: false };
      for (const n of f.onlyMe ?? []) m[n] = { v: 0, h: '', e: true, local: true };
      fileStates[f.path] = m;
    }
    upsert(s);
    store.shares[s.id] = { cursor: s.seq, seen: s.seq, notHere: [], links: [{ root: envFiles.real(String(root)), files: fileStates }] };
    complete.delete(s.id);
    fullNext.add(s.id);
    persist();
    bump();
    return null;
  }

  async function addMember(id, friend) {
    if (!isUUID(id) || !isUUID(friend)) return L('env.share.err.failed');
    const r = await call('POST', `v1/env/shares/${id}/members`, { id: friend });
    if (r.error) return message(r.error);
    await loadShares();
    return null;
  }

  async function removeMember(id, member) {
    if (!isUUID(id) || !isUUID(member)) return L('env.share.err.failed');
    const mine = member === accountId;
    if (mine) endingByMe.add(id);
    const r = await call('DELETE', `v1/env/shares/${id}/members/${member}`);
    if (r.error) {
      if (mine) endingByMe.delete(id);
      return message(r.error);
    }
    if (mine) endShare(id, null);
    else await loadShares();
    return null;
  }

  async function setAdmin(id, member, admin) {
    if (!isUUID(id) || !isUUID(member)) return L('env.share.err.failed');
    const r = await call('POST', `v1/env/shares/${id}/admins/${member}`, { admin: admin === true });
    if (r.error) return message(r.error);
    await loadShares();
    return null;
  }

  /** A page of the share's history, newest first. `before`: the id of the oldest line already shown. */
  async function log(id, before, limit = 40) {
    if (!isUUID(id)) return { entries: [], more: false, error: L('env.share.err.failed'), gone: false };
    const n = Math.min(Math.max(Math.trunc(Number(limit)) || 40, 1), 100);
    let p = `v1/env/shares/${id}/log?limit=${n}`;
    if (typeof before === 'string' && before && /^[0-9]+$/.test(before)) p += `&before=${before}`;
    const r = await call('GET', p);
    if (r.error) return { entries: [], more: false, error: message(r.error), gone: r.error === 'not_found' };
    const entries = (Array.isArray(r.json.entries) ? r.json.entries : []).map(decodeLogEntry).filter(Boolean);
    return { entries, more: r.json.more === true, error: null, gone: false };
  }

  async function stopSharing(id) {
    if (!isUUID(id)) return L('env.share.err.failed');
    endingByMe.add(id);
    const r = await call('DELETE', `v1/env/shares/${id}`);
    if (r.error) {
      endingByMe.delete(id);
      return message(r.error);
    }
    endShare(id, null);
    return null;
  }

  const isWaitingInvite = (id) => shares.some((s) => s.id === id && s.pending === true);

  /** The pages' windows (envwindows.js, part B), asked for when needed. */
  const windows = () => require('./envwindows');

  /** The invite's buttons (the pages post `envInvite`): Open shows where the files would go (the invite is accepted only by "add to
   *  my project" there, `acceptInvite`), decline says no. The id comes from a page, so it must be a UUID of an invite this account
   *  really has waiting. */
  async function invite(rawId, act) {
    const id = String(rawId ?? '').toLowerCase();
    if (!isUUID(id) || !(act === 'open' || act === 'decline')) return;
    if (!accountId) await identify();
    if (!accountId) return;
    if (!isWaitingInvite(id)) await loadShares();
    const s = isWaitingInvite(id) ? share(id) : null;
    if (!s) return;
    if (act === 'decline') {
      await declineInvite(id);
      return;
    }
    windows().showInvite({ shareId: s.id, invite: s, share: s });
  }

  /** Says no to a waiting invite; the error text when it did not work, null when it is gone. */
  async function declineInvite(rawId) {
    const id = String(rawId ?? '').toLowerCase();
    if (!isUUID(id)) return L('env.share.err.failed');
    if (!accountId) await identify();
    const me = accountId;
    if (!me) return L('env.share.err.failed');
    const r = await call('DELETE', `v1/env/shares/${id}/members/${me}`);
    if (r.error) return r.error;
    shares = shares.filter((s) => s.id !== id);
    bump();
    return null;
  }

  /** "Add to my project" on an invite: accepted here, then the whole share pulled once (in memory) for the window's preview. This
   *  computer holds a state for the share from the accept on (made before the call, so the live event that follows it can't link a
   *  folder on its own), and only the link window or an offer ever ties a folder to it. Asked again after a failed pull, an invite
   *  already accepted only pulls. Resolves to { share, snapshot, error }. */
  async function acceptInvite(rawId) {
    const id = String(rawId ?? '').toLowerCase();
    if (!isUUID(id)) return { share: null, snapshot: null, error: L('env.share.err.failed') };
    if (!accountId) await identify();
    if (!share(id)) await loadShares();
    if (isWaitingInvite(id)) {
      const fresh = !store.shares[id];
      if (fresh) {
        store.shares[id] = { ...emptyState(), later: true };
        persist();
      }
      const a = await call('POST', `v1/env/shares/${id}/accept`, {});
      if (a.error) {
        if (fresh) {
          delete store.shares[id];
          persist();
        }
        return { share: null, snapshot: null, error: message(a.error) };
      }
      const s = decodeShare(a.json.share);
      if (!s) return { share: null, snapshot: null, error: L('env.share.err.failed') };
      upsert(s);
    }
    const s = share(id);
    if (!s) return { share: null, snapshot: null, error: L('env.share.err.failed') };
    const c = await call('GET', `v1/env/shares/${id}/changes?since=0`);
    if (c.error) return { share: s, snapshot: null, error: message(c.error) };
    const snap = snapshotOf(c.json);
    remote.set(id, snapRemote(snap));
    complete.add(id);
    return { share: s, snapshot: snap, error: null };
  }

  /** { path: { name: EnvRemote } } as a pull tells it. */
  function snapshotOf(json) {
    const out = dict();
    for (const v of parseRemotes(json.vars)) (out[v.path] ??= dict())[v.name] = v.r;
    return out;
  }
  function snapRemote(snap) {
    const m = new Map();
    for (const [p, names] of Object.entries(snap)) m.set(p, new Map(Object.entries(names)));
    return m;
  }

  /** "Add here" on the offer band: the link window with that folder selected. */
  async function openLinkWindow(s, root) {
    const sh = asShare(s);
    if (!sh || !isUUID(sh.id)) return;
    const c = await call('GET', `v1/env/shares/${sh.id}/changes?since=0`);
    if (c.error) return showAlert(message(c.error));
    const snap = snapshotOf(c.json);
    remote.set(sh.id, snapRemote(snap));
    complete.add(sh.id);
    windows().showInvite({ shareId: sh.id, share: sh, snapshot: snap, seq: num(c.json.seq) ?? sh.seq, preselect: root });
  }

  /** The Share button: the sheet, or the manage view, or "sign in". */
  async function openShare(folder) {
    if (signedIn == null || !accountId) await identify();
    if (signedIn !== true) return showAlert(L('env.share.signIn'));
    prepare(folder);
    const l = linkFor(folder);
    if (l) windows().showHub({ select: l.share.id, tab: 'people' });
    else {
      const root = shareRoot(folder);
      windows().showShare({ folder, root, title: path.basename(root || folder) });
    }
  }

  /** The hub's "Open env": the env view of `folder` (envview.js, part C). */
  function openEnv(folder) {
    return require('./envview').openEnv(folder);
  }

  // ----- data for windows -----

  /** { path: { name: EnvRemote } } of a share: values, for the invite window's preview only. */
  function remoteSnapshot(id) {
    const out = dict();
    for (const [p, names] of remote.get(id) ?? new Map()) out[p] = Object.assign(dict(), Object.fromEntries(names));
    return out;
  }
  const localState = (id, root) => linkOf(id, root)?.files ?? {};
  const hashOf = (value) => hash(value);

  // ----- the sidebar's row ("Ortak env'ler", web/chats.js): names and counts only -----

  const byTitle = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  function hubGroups() {
    const waitingList = shares.filter((s) => s.pending === true).sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    const mine = accepted().filter((s) => isOwner(s)).sort((a, b) => byTitle.compare(a.title, b.title));
    const withMe = accepted().filter((s) => !isOwner(s)).sort((a, b) => byTitle.compare(a.title, b.title));
    return { waiting: waitingList, mine, withMe };
  }

  let feedLast = '';
  let feedTimer = null;
  let feedSub = false;
  const feed = {
    /** Sends the row's data to the dashboard (`force`: even when it didn't change, e.g. the page reloaded). */
    push(force = false) {
      if (!feedSub) {
        feedSub = true;
        bus.on('change', () => {
          clearTimeout(feedTimer);
          feedTimer = setTimeout(() => feed.push(), 250);
          feedTimer.unref?.();
        });
      }
      const g = hubGroups();
      const projects = [...g.mine, ...g.withMe];
      const d = { from: undefined, invites: g.waiting.length, names: projects.slice(0, 4).map((s) => shown(s.title)), projects: projects.length, title: undefined };
      if (g.waiting.length) {
        d.title = shown(g.waiting[0].title);
        d.from = (g.waiting[0].invitedBy ?? g.waiting[0].owner).name;
      }
      const json = JSON.stringify(d);
      if (!force && json === feedLast) return;
      feedLast = json;
      pushDash(`envHub(${json})`);
    },
  };

  // ----- the snapshot (what the pages read) -----

  let snapCache = null;
  /** The state as JSON-able data: names, counts and ids only, never a value. */
  function snapshot() {
    if (snapCache && snapCache.rev === rev && snapCache.streamer === streamer.on) return snapCache.value;
    const roots = linkedRoots();
    const facts = {};
    for (const s of shares) {
      if (s.pending === true) continue;
      const st = store.shares[s.id];
      const links = st ? st.links.map((l) => l.root) : [];
      let conflicts = 0;
      for (const l of st?.links ?? []) for (const names of Object.values(l.files)) for (const v of Object.values(names)) if (v.conflict) conflicts++;
      facts[s.id] = {
        root: links[0] ?? null,
        links,
        role: isOwner(s) ? 'owner' : accountId && isAdmin(s, accountId) ? 'admin' : 'member',
        conflicts,
        error: errorText[s.id] ?? null,
        later: st?.later === true,
        unseen: !!st && st.cursor > st.seen,
      };
    }
    const value = {
      rev,
      accountId,
      signedIn,
      online,
      syncing,
      shares: JSON.parse(JSON.stringify(shares)),
      friends: JSON.parse(JSON.stringify(friends)),
      myAvatar,
      errorText: { ...errorText },
      applied: applied ? { ...applied, items: applied.items.map((i) => ({ ...i })), text: words(applied) } : null,
      ended,
      linkedNote: linkedNote ? { ...linkedNote } : null,
      streamer: streamer.on === true,
      linkedRoots: roots,
      facts,
    };
    snapCache = { rev, streamer: streamer.on, value };
    return value;
  }

  // ----- the app's own hooks -----

  let started = false;
  /** The app started (or the line said hello): the list, then a pull and a reconcile for every link. */
  function start() {
    if (started) return;
    started = true;
    watchTimer = setInterval(watch, 2000);
    watchTimer.unref?.();
    pullTimer = setInterval(kick, 300_000);
    pullTimer.unref?.();
    refreshAll();
  }

  /** The network came back, the PC woke, or five minutes passed: pull everything. */
  function kick() {
    refreshAll();
  }

  function stop() {
    clearInterval(watchTimer);
    clearInterval(pullTimer);
    watchTimer = pullTimer = null;
    started = false;
  }

  /** Streamer mode was switched: the views redraw with (or without) the made-up names; so does the sidebar's row. */
  function streamerChanged() {
    bump();
    feed.push(true);
    try {
      require('./envwindows').streamerChanged?.(streamer.on === true);
    } catch {
      // part B's module may not be there
    }
  }

  const clearEnded = () => {
    ended = null;
    bump();
  };
  const clearLinkedNote = () => {
    linkedNote = null;
    bump();
  };

  function init(o = {}) {
    if (typeof o.call === 'function') cloudCall = o.call;
    if (typeof o.dataDir === 'string') dataDir = o.dataDir;
    if (typeof o.apiBase === 'string') {
      try {
        const u = new URL(o.apiBase);
        host = [...`${u.hostname || 'api'}${u.port ? `-${u.port}` : ''}`].map((c) => (/[A-Za-z0-9.-]/.test(c) ? c : '_')).join('');
      } catch {}
    }
    native = o.native ?? null;
    if (o.streamer) streamer = o.streamer;
    if (typeof o.openFolders === 'function') openFolders = o.openFolders;
    if (typeof o.recentFolders === 'function') recentFolders = o.recentFolders;
    if (typeof o.pushDash === 'function') pushDash = o.pushDash;
    if (typeof o.alert === 'function') showAlert = o.alert;
    broad = typeof o.broad === 'function' ? o.broad : () => false;
  }

  // ----- IPC (the pages' line to the engine) -----

  /** The methods a page may call over `envsync:call` (what the Mac's views call on EnvSync). Nothing else is reachable: none that
   *  hands back a value (remoteSnapshot, acceptInvite's pull, localState, hashOf), ties a folder to a share or makes one (link,
   *  create: the windows' own sessions do that, envwindows.js), or opens a terminal in a folder a page names. */
  const CALLABLE = new Set([
    // state and lookups
    'snapshot', 'accepted', 'share', 'linkFor', 'offer', 'dismissOffer', 'linkedRoots', 'shareRoot',
    'isOwner', 'isAdmin', 'canManage', 'canUnshareFile', 'shown', 'fake', 'onlyMeFiles',
    // the env view
    'setEditor', 'dropEditor', 'editorSettled', 'hasHeld', 'isLocked', 'viewOpened', 'hasUnseen', 'isIgnored', 'syncHereAgain', 'isShared', 'row', 'rowsFor',
    'theirTail', 'heldDangers', 'missingFiles', 'deleted', 'statusLine', 'undoApplied', 'setLocal', 'setLocalShare', 'restorableVersion', 'restore',
    'restoreShare', 'resolve', 'skipDanger', 'shareFile', 'unshareFile', 'stopSyncingHere', 'clearEnded', 'clearLinkedNote',
    // sharing, managing, invites
    'addMember', 'removeMember', 'setAdmin', 'log', 'stopSharing', 'declineInvite', 'openLinkWindow', 'refreshAll', 'kick',
  ]);

  function registerIpc(ipcMain, { allow = () => true } = {}) {
    const subs = new Set();
    const subscribe = (wc) => {
      if (subs.has(wc)) return;
      subs.add(wc);
      wc.once('destroyed', () => subs.delete(wc));
    };
    const each = (channel, payload) => {
      for (const wc of [...subs]) {
        if (wc.isDestroyed()) subs.delete(wc);
        else {
          try {
            wc.send(channel, payload);
          } catch {}
        }
      }
    };
    ipcMain.handle('envsync:snapshot', (e) => {
      if (!allow(e)) throw new Error('refused');
      subscribe(e.sender);
      return snapshot();
    });
    // The env views a page told of (setEditor) go with the page (the Mac's EnvModels are weak): a page closed or crashed with
    // changes not saved would otherwise hold a friend's changes to that file back until the app quits.
    const pageEditors = new Map(); // webContents -> Set of editor keys
    const ownEditor = (wc, key) => {
      if (typeof key !== 'string') return;
      let keys = pageEditors.get(wc);
      if (!keys) {
        pageEditors.set(wc, (keys = new Set()));
        const gone = () => {
          const mine = pageEditors.get(wc);
          pageEditors.delete(wc);
          const folders = [];
          for (const k of mine || []) {
            const m = editors.get(k);
            if (m) folders.push(m.folder);
            editors.delete(k);
          }
          for (const f of folders) editorSettled(f);
        };
        wc.once('destroyed', gone);
        wc.once('render-process-gone', gone);
      }
      keys.add(key);
    };
    ipcMain.handle('envsync:call', async (e, method, args) => {
      if (!allow(e)) throw new Error('refused');
      if (typeof method !== 'string' || !CALLABLE.has(method)) return { error: 'unknown' };
      if (method === 'setEditor' && Array.isArray(args)) ownEditor(e.sender, args[0]);
      try {
        const v = await api[method](...(Array.isArray(args) ? args : []));
        return v === undefined ? null : v;
      } catch {
        // never the text of an error: it could name a path
        return { error: 'failed' };
      }
    });
    let sending = false;
    bus.on('change', () => {
      if (sending) return;
      sending = true;
      setTimeout(() => {
        sending = false;
        if (subs.size) each('envsync:changed', snapshot());
      }, 40);
    });
    bus.on('written', (w) => each('envsync:written', w));
  }

  const api = Object.assign(bus, {
    init, start, stop, kick, handle, registerIpc, snapshot, feed, streamerChanged, CALLABLE,
    // lookups
    accepted, share, linkFor, offer, dismissOffer, linkedRoots, knownRoots, matches, shareRoot, prepare, cachedRootOf, rootOf, remoteKeys,
    isOwner, isAdmin, canManage, canUnshareFile, shown, fake: (kind, text) => streamer.fake(String(kind), String(text)), remoteSnapshot, localState, hashOf, onlyMeFiles,
    real,
    // the env view
    setEditor, dropEditor, editorSettled, hasHeld, isLocked, viewOpened, hasUnseen, isIgnored, syncHereAgain, isShared, row, rowsFor, theirTail, heldDangers,
    missingFiles, deleted, statusLine, undoApplied, setLocal, setLocalShare, restorableVersion, restore, restoreShare, resolve, skipDanger, shareFile,
    unshareFile, stopSyncingHere, clearEnded, clearLinkedNote, sharePath,
    // sharing, managing, invites
    link, create, addMember, removeMember, setAdmin, log, stopSharing, invite, declineInvite, acceptInvite, openLinkWindow, openShare, openEnv, refreshAll,
    // for the tests of the engine's rules (pure)
    isDangerous, isUUID, sendable,
  });
  // The state the Mac's views read off the object (a getter each: Object.assign would copy the value of the moment).
  const readOnly = { rev: () => rev, accountId: () => accountId, signedIn: () => signedIn, online: () => online, syncing: () => syncing, shares: () => shares,
    friends: () => friends, myAvatar: () => myAvatar, applied: () => applied, ended: () => ended, linkedNote: () => linkedNote, errorText: () => errorText };
  for (const [k, get] of Object.entries(readOnly)) Object.defineProperty(api, k, { get, enumerable: true });
  return api;
}

module.exports = createEnvSync();
module.exports.createEnvSync = createEnvSync;
