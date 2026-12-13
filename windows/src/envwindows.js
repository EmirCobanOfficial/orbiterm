'use strict';
// The shared env's windows (the Mac's EnvSyncView.swift: EnvHubWindow, EnvShareWindow, EnvInviteWindow, EnvHistoryWindow) and the
// main-side work two of them need. Pages: windows/pages/envhub.*, envshare.*, envinvite.*, over envkit.* and envlink.js.
//
//   showHub({ select, tab, invite })   "Ortak env'ler": the shares, an invite, a share's people and history. One window,
//                                      opened again where it was. `select`: a share (or invite) id; `tab`: 'people' | 'history'.
//   showShare({ root, title })         The Share sheet for a folder; a folder in a share already opens that share in the hub.
//   showInvite(opts)                   Where an invite's (or an accepted share's) files go on this PC: { shareId, invite, preselect,
//                                      snapshot } ("invite": a waiting invite's Aç; else an accepted share with its pulled variables).
//   showHistory(shareId)               A share's history: the hub on its Geçmiş.
//   streamerChanged(on)                Streamer mode was switched: the pages redraw their names and hide every value at once.
//
// What a page may not see stays here: the values of a share being made (the Share sheet's files) and the values of an invite's
// share (the folder step's preview) live in these sessions' memory and go nowhere but the engine's call the user asked for
// (envsync.js: create, link). The pages get names, counts and flags, as the Mac's native views do.
//
// Pages reach this file through window.orbEnv.win(op, ...args) (envwin:call) and are told of changes by envwin:push; the engine's
// own state and actions come through window.orbEnv.snapshot / call / onChange (envsync.js).
const path = require('path');
const os = require('os');
const { BrowserWindow, ipcMain, dialog, shell, app } = require('electron');
const envFiles = require('./envfiles');
const { t } = require('./i18n');

const PAGES = path.join(__dirname, '..', 'pages');
const REM = 16;

const engine = () => require('./envsync');
const tr = (key, params) => t(`env.${key}`, params);

// ---------- helpers ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid = (v) => (typeof v === 'string' && UUID.test(v.toLowerCase()) ? v.toLowerCase() : null);
const str = (v, max = 1024) => (typeof v === 'string' && v.length <= max ? v : '');
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** A value that may be a promise, a plain value or nothing. */
const wait = async (v) => {
  try {
    return await v;
  } catch {
    return undefined;
  }
};

const DANGEROUS = new Set([
  'PATH', 'NODE_OPTIONS', 'NODE_PATH', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH',
  'PYTHONPATH', 'PYTHONSTARTUP', 'RUBYOPT', 'PERL5OPT', 'BASH_ENV', 'ENV', 'PROMPT_COMMAND', 'SHELL', 'GIT_SSH',
  'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'SSH_ASKPASS', 'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS',
  'BROWSER', 'EDITOR', 'VISUAL', 'PAGER', 'GIT_PAGER', 'GIT_EXTERNAL_DIFF', 'ELECTRON_RUN_AS_NODE', 'NODE_EXTRA_CA_CERTS',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE',
  'COMSPEC', 'PATHEXT', 'PSMODULEPATH',
]);
const DANGEROUS_PREFIXES = ['NPM_CONFIG_', 'DYLD_', 'LD_', 'GIT_', 'PYTHON', 'PERL', 'RUBY', 'NODE_'];
/** Names that can make a program run code or send traffic elsewhere (EnvSync.isDangerous). */
function isDangerous(name) {
  let u = String(name).trim();
  if (u.startsWith('export ')) u = u.slice(7).trim();
  u = u.toUpperCase();
  return DANGEROUS.has(u) || DANGEROUS_PREFIXES.some((p) => u.startsWith(p));
}
/** Whether a name and value may go to the API (EnvSync.sendable): 65 536 bytes, no NUL, a variable's name. */
const sendable = (name, value) =>
  envFiles.isKey(name) && String(name).length <= 128 && Buffer.byteLength(String(value), 'utf8') <= 65536 && !String(value).includes('\0');
/** Whether the API takes this path in a share (EnvFiles.canShare): at most 5 parts, no hidden folder, an env name that is no template. */
function canShare(rel) {
  const parts = String(rel).split('/');
  if (rel.length > 255 || parts.length < 1 || parts.length > 5) return false;
  if (parts.some((p) => !p || p === '.' || p === '..' || p.length > 100 || p.includes('\\'))) return false;
  if (envFiles.kindOf(parts[parts.length - 1]) !== 'env') return false;
  return !parts.slice(0, -1).some((p) => p.startsWith('.'));
}
/** A name's state in a file (EnvSync.effective): its last enabled line, else the last disabled one. */
function effective(lines) {
  const on = new Map();
  const off = new Map();
  for (const l of lines) {
    if (l.kind !== 'pair' || !envFiles.isKey(l.key)) continue;
    if (l.enabled) on.set(l.key, l);
    else off.set(l.key, l);
  }
  // The canonical value (what a program reads, and what the engine sends and hashes), not the raw text between the quotes.
  const out = new Map();
  for (const [k, l] of off) out.set(k, { value: envFiles.canonical(l), enabled: false });
  for (const [k, l] of on) out.set(k, { value: envFiles.canonical(l), enabled: true });
  return out;
}
/** The variables of a file under a root: Map name -> { value, enabled }, or null when it isn't there (or can't be read). */
async function readVars(root, rel) {
  try {
    const r = await envFiles.read(rel, root);
    return effective(JSON.parse(r.linesJSON));
  } catch {
    return null;
  }
}
const isDir = (p) => {
  try {
    return require('fs').statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// ---------- windows ----------
const owned = new Map(); // webContents id -> { win, kind }
let hub = null;
let shareWin = null;
const inviteWins = new Map(); // session id -> window
const deps = { recentFolders: null };

/** Optional wiring: `recentFolders(n)` -> a promise of the folders worked in last (the hub's empty window offers them). */
function init(d) {
  Object.assign(deps, d || {});
}

function webPrefs() {
  return { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, devTools: !app.isPackaged };
}

function open({ page, query, width, height, minWidth, minHeight, title, resizable = true, parent = null, kind }) {
  const win = new BrowserWindow({
    width, height, minWidth, minHeight, title, resizable, show: false, autoHideMenuBar: true, backgroundColor: '#140b05',
    ...(parent && !parent.isDestroyed() ? { parent, modal: true } : {}),
    webPreferences: webPrefs(),
  });
  win.setMenuBarVisibility(false);
  const id = win.webContents.id;
  owned.set(id, { win, kind });
  win.once('closed', () => owned.delete(id));
  // A window shows these pages and nothing else; a link out of one goes nowhere.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    win.show();
    win.focus();
  });
  win.loadFile(path.join(PAGES, page), { query: Object.fromEntries(Object.entries(query || {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])) });
  return win;
}

const push = (win, msg) => {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('envwin:push', msg);
};

function showHub({ select, tab, invite } = {}) {
  const id = uuid(select) || uuid(invite);
  const tabName = tab === 'history' ? 'history' : 'people';
  if (hub && !hub.isDestroyed()) {
    if (hub.isMinimized()) hub.restore();
    hub.show();
    hub.focus();
    push(hub, { type: 'goto', select: id, tab: tabName });
    return hub;
  }
  let empty = true;
  try {
    const snap = engine().snapshot();
    empty = !(snap && Array.isArray(snap.shares) && snap.shares.length);
  } catch {}
  hub = open({
    page: 'envhub.html', query: { select: id, tab: tabName }, kind: 'hub', title: tr('hub.title'),
    width: (empty ? 56.25 : 75) * REM, height: (empty ? 38.75 : 50) * REM, minWidth: 56 * REM, minHeight: 36 * REM,
  });
  hub.once('closed', () => { hub = null; });
  return hub;
}

function showHistory(shareId) {
  return showHub({ select: shareId, tab: 'history' });
}

function showShare({ folder: given, root, title } = {}) {
  const folder = str(root || given, 4096);
  if (!folder) return null;
  // A folder in a share already manages it in the hub (EnvShareWindow.show(manage:)).
  try {
    const l = engine().linkFor && engine().linkFor(folder);
    if (l && l.share) return showHub({ select: l.share.id, tab: 'people' });
  } catch {}
  if (shareWin && !shareWin.isDestroyed()) shareWin.close();
  const parent = BrowserWindow.getFocusedWindow();
  const win = open({
    page: 'envshare.html', query: { root: folder, title: str(title, 300) }, kind: 'share', title: tr('share.sheet.title'),
    width: 50 * REM, height: 46.5 * REM, resizable: false, parent: parent && !owned.has(parent.webContents.id) ? parent : null,
  });
  shareWin = win;
  // The id is read now: once the window has closed, its webContents is destroyed and reading it throws.
  const wcId = win.webContents.id;
  win.once('closed', () => {
    shareSessions.delete(wcId);
    if (shareWin === win) shareWin = null;
  });
  return win;
}

let inviteSeq = 0;
function showInvite(opts = {}) {
  const shareId = uuid(opts.shareId || (opts.share && opts.share.id));
  if (!shareId) return null;
  for (const [sid, w] of inviteWins) {
    const s = linkSessions.get(sid);
    if (s && s.shareId === shareId && w && !w.isDestroyed()) {
      w.show();
      w.focus();
      return w;
    }
  }
  const sid = `w${++inviteSeq}`;
  // The share itself, as the Mac's EnvInviteWindow.show(invite:) is handed it: `joined` is read off it (an invite accepted elsewhere).
  let share = opts.share || null;
  if (!share) {
    try {
      share = engine().share(shareId);
    } catch {}
  }
  const s = new LinkSession({
    key: sid, shareId, share, snapshot: opts.snapshot, preselect: typeof opts.preselect === 'string' ? opts.preselect : null, invite: !!opts.invite,
  });
  linkSessions.set(sid, s);
  const win = open({
    page: 'envinvite.html', query: { session: sid }, kind: 'invite', title: tr('invite.window.title'), width: 50 * REM, height: 44 * REM, minWidth: 40 * REM, minHeight: 30 * REM,
  });
  inviteWins.set(sid, win);
  s.wc = win.webContents;
  win.once('closed', () => {
    inviteWins.delete(sid);
    linkSessions.delete(sid);
  });
  return win;
}

function streamerChanged(on) {
  for (const { win } of owned.values()) push(win, { type: 'streamer', on: !!on });
}

// ---------- the Share sheet's session (EnvShareSheet.swift: ShareSheetModel) ----------
const shareSessions = new Map(); // webContents id -> session

class ShareSession {
  constructor(folder) {
    this.folder = folder;
    this.root = '';
    this.remotes = [];
    this.files = []; // { path, prod, vars: [{ name, value, enabled, ok }] }
  }

  /** The project's env files and their names (never a value): what the sheet lists. */
  async load() {
    const E = engine();
    const root = (await wait(E.rootOf ? E.rootOf(this.folder) : this.folder)) || this.folder;
    const found = ((await envFiles.discover(root)).files || []).filter((f) => f.kind === 'env' && canShare(f.rel));
    const keys = (await wait(E.remoteKeys ? E.remoteKeys(root) : [])) || [];
    const files = [];
    for (const f of found) {
      const vars = [...((await readVars(root, f.rel)) || new Map()).entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([name, v]) => ({ name, value: v.value, enabled: v.enabled, ok: sendable(name, v.value) }));
      files.push({ path: f.rel, prod: f.name.toLowerCase().includes('prod'), vars });
    }
    this.root = root;
    this.remotes = keys;
    this.files = files;
    return {
      root, title: path.basename(root),
      files: files.map((f) => ({ path: f.path, prod: f.prod, vars: f.vars.map((v) => ({ name: v.name, ok: v.ok })) })),
    };
  }

  /** `choice`: { members: [ids], files: [{ path, ticked, names: { name: ticked } }] }. The values go to the engine's create and nowhere else. */
  async go(choice) {
    const members = (Array.isArray(choice.members) ? choice.members : []).filter((x) => typeof x === 'string').slice(0, 20);
    const out = [];
    for (const f of this.files) {
      const c = (choice.files || []).find((x) => x && x.path === f.path);
      if (!c || !c.ticked) continue;
      const send = [];
      const here = [];
      for (const v of f.vars) {
        const on = v.ok && c.names && c.names[v.name] !== false;
        if (on) send.push({ name: v.name, value: v.value, enabled: v.enabled });
        else here.push(v.name);
      }
      out.push({ path: f.path, vars: send, onlyMe: here });
    }
    if (!members.length || !out.length) return { error: tr('share.err.failed') };
    const E = engine();
    let e;
    try {
      e = await E.create(path.basename(this.root), this.remotes, members, this.root, out);
    } catch {
      e = tr('share.err.failed');
    }
    if (e && typeof e === 'object') e = e.error || null;
    if (e) return { error: String(e) };
    let shareId = null;
    try {
      const l = E.linkFor && E.linkFor(this.folder);
      shareId = l && l.share ? l.share.id : null;
    } catch {}
    return { ok: true, shareId };
  }
}

// ---------- the folder step's session (EnvInviteView.swift: LinkModel) ----------
const linkSessions = new Map(); // key -> session

class LinkSession {
  /** `key`: the page's handle (a hub's share id, or a window's id). */
  constructor({ key, shareId, share = null, snapshot = null, preselect = null, invite = false }) {
    this.key = key;
    this.shareId = shareId;
    this.share = share;
    this.snapshot = snapshot; // { path: { name: { value, enabled, deleted } } }: the share's variables, once pulled; null for a waiting invite
    this.joined = snapshot != null || !!(share && share.pending !== true);
    this.preselect = preselect;
    this.invite = invite;
    this.candidates = []; // [{ root, same, worktree }]
    this.searched = false;
    this.root = null;
    this.previews = [];
    this.keep = new Set();
    this.danger = new Set();
    this.linkedElsewhere = false;
    this.phase = 'choosing'; // choosing | adding | done
    this.asking = false;
    this.error = null;
    this.outcome = null;
    this.leaveBusy = false;
    this.leaveError = null;
    this.run = 0;
    this.wc = null;
  }

  get me() {
    try {
      return engine().snapshot().accountId || null;
    } catch {
      return null;
    }
  }

  currentShare() {
    try {
      const f = (engine().snapshot().shares || []).find((x) => x.id === this.shareId);
      if (f) this.share = f;
    } catch {}
    return this.share;
  }

  get accepted() { return this.snapshot != null; }

  /** The owner never leaves from here, and a share accepted already is only left alone on this folder. */
  get canLeave() {
    const s = this.currentShare();
    return !!(this.invite && s && s.owner && s.owner.id !== this.me);
  }

  state() {
    const s = this.currentShare();
    return {
      key: this.key, shareId: this.shareId, share: s, joined: this.joined, accepted: this.accepted, canLeave: this.canLeave, invite: this.invite,
      candidates: this.candidates, searched: this.searched, root: this.root, previews: this.previews, keep: [...this.keep], danger: [...this.danger],
      linkedElsewhere: this.linkedElsewhere, phase: this.phase, asking: this.asking, error: this.error, outcome: this.outcome,
      leaveBusy: this.leaveBusy, leaveError: this.leaveError,
    };
  }

  emit() {
    if (this.wc && !this.wc.isDestroyed()) this.wc.send('envwin:push', { type: 'link', key: this.key, state: this.state() });
  }

  /** The folders on this PC that may be this project: the same repo (a remote in common), and ones that only share its name. */
  async load() {
    const E = engine();
    const s = this.currentShare();
    if (!s) { this.searched = true; return this.emit(); }
    const known = (await new Promise((res) => {
      let done = false;
      const fin = (v) => { if (!done) { done = true; res(Array.isArray(v) ? v : []); } };
      try {
        const r = E.knownRoots(fin);
        if (r && typeof r.then === 'function') r.then(fin, () => fin([]));
      } catch { fin([]); }
    })) || [];
    const linked = (await wait(E.linkedRoots && E.linkedRoots())) || {};
    const keys = new Set(s.remotes || []);
    const free = known.filter((k) => !linked[k.root] || linked[k.root] === s.id);
    const hasKey = (k) => (k.keys ? [...(k.keys instanceof Set ? k.keys : k.keys)].some((x) => keys.has(x)) : false);
    const same = free.filter(hasKey);
    const hint = free.filter((k) => !hasKey(k) && String(k.name || '').toLowerCase() === String(s.title).toLowerCase());
    const worktree = (r) => {
      try {
        return !isDir(path.join(r, '.git')) && require('fs').statSync(path.join(r, '.git')).isFile();
      } catch {
        return false;
      }
    };
    this.candidates = [...same.map((k) => ({ root: k.root, same: true, worktree: worktree(k.root) })), ...hint.map((k) => ({ root: k.root, same: false, worktree: false }))];
    this.searched = true;
    this.emit();
    if (this.preselect) await this.choose(this.preselect);
    else if (same.length) await this.choose(same[0].root);
  }

  async choose(p) {
    if (this.phase !== 'choosing') return;
    const E = engine();
    const dir = str(p, 4096);
    if (!dir) return;
    const r = (await wait(E.rootOf ? E.rootOf(dir) : dir)) || dir;
    const linked = (await wait(E.linkedRoots && E.linkedRoots())) || {};
    if (linked[r] && linked[r] !== this.shareId) {
      this.linkedElsewhere = true;
      return this.emit();
    }
    this.linkedElsewhere = false;
    this.root = r;
    this.keep = new Set();
    this.danger = new Set();
    this.error = null;
    this.asking = false;
    this.emit();
    await this.compute(r);
  }

  /** "Klasör seç…": the folder dialog, then the choice. */
  async pick(parent) {
    const r = await dialog.showOpenDialog(parent, { properties: ['openDirectory'], buttonLabel: tr('invite.folder.choose').replace('…', '') });
    if (r.canceled || !r.filePaths[0]) return;
    await this.choose(r.filePaths[0]);
  }

  /** What adding would do to each file of the share in `root`. Names and counts only. */
  async compute(root) {
    const mine = ++this.run;
    const s = this.currentShare();
    const paths = (s && s.files ? s.files.map((f) => f.path) : []);
    const snap = this.snapshot;
    const out = [];
    for (const rel of paths) {
      const p = { path: rel, creates: false, noFolder: null, total: 0, same: 0, different: [], mine: [], danger: [], blind: false };
      const theirs = Object.entries((snap && snap[rel]) || {}).filter(([, v]) => !v.deleted);
      p.total = theirs.length;
      const here = await readVars(root, rel);
      if (here) {
        if (snap == null) p.blind = true;
        else {
          for (const [n, r] of theirs.sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
            const l = here.get(n);
            const same = !!l && l.value === r.value && l.enabled === r.enabled;
            if (same) p.same += 1;
            else if (l) p.different.push(n);
            if (!same && isDangerous(n)) p.danger.push(n);
          }
          const names = new Set(theirs.map(([n]) => n));
          p.mine = [...here.keys()].filter((k) => !names.has(k)).sort();
        }
      } else {
        p.creates = true;
        const dir = path.posix.dirname(rel);
        if (dir && dir !== '.' && !isDir(path.join(root, ...dir.split('/')))) p.noFolder = dir;
        p.danger = theirs.map(([n]) => n).filter(isDangerous).sort();
      }
      out.push(p);
    }
    if (mine !== this.run || this.root !== root) return;
    this.previews = out;
    this.emit();
  }

  setKeep(rel, name, on) {
    const k = `${rel}\u0001${name}`;
    if (on) this.keep.add(k); else this.keep.delete(k);
  }

  setDanger(rel, name, on) {
    const k = `${rel}\u0001${name}`;
    if (on) this.danger.add(k); else this.danger.delete(k);
  }

  /** "Projeme ekle": an invite is accepted here (this is what says yes), its variables pulled once; when names differ the choices
   *  are shown first and a second press adds. Then the folder is linked. */
  async add() {
    const root = this.root;
    if (!root || this.phase !== 'choosing') return;
    this.error = null;
    if (this.accepted) return this.finish(root);
    const E = engine();
    this.phase = 'adding';
    this.emit();
    let r;
    try {
      r = await E.acceptInvite(this.shareId);
    } catch {
      r = { error: tr('share.err.failed') };
    }
    if (r && r.share) { this.share = r.share; this.joined = true; }
    if (!r || !r.snapshot) {
      this.phase = 'choosing';
      this.error = (r && r.error) || tr('share.err.failed');
      return this.emit();
    }
    this.snapshot = r.snapshot;
    await this.compute(root);
    if (this.root !== root) { this.phase = 'choosing'; return this.emit(); }
    if (this.previews.some((p) => p.different.length || p.danger.length)) {
      this.phase = 'choosing';
      this.asking = true;
      return this.emit();
    }
    return this.finish(root);
  }

  async finish(root) {
    const E = engine();
    const mine = new Set();
    let kept = [];
    for (const p of this.previews) {
      for (const n of p.different) if (this.keep.has(`${p.path}\u0001${n}`)) { mine.add(`${p.path}\u0001${n}`); kept.push(n); }
      kept = kept.concat(p.mine);
    }
    try {
      await E.link(this.shareId, root, { auto: false, link: true, mine, danger: new Set(this.danger) });
    } catch {
      this.phase = 'choosing';
      this.error = tr('share.err.failed');
      return this.emit();
    }
    const ok = this.previews.filter((p) => !p.noFolder);
    this.outcome = {
      root, updated: ok.filter((p) => !p.creates).map((p) => p.path), created: ok.filter((p) => p.creates).map((p) => p.path),
      kept: kept.filter((n, i) => kept.indexOf(n) === i),
    };
    this.phase = 'done';
    this.emit();
  }

  /** "İstemiyorum", once sure: a waiting invite is declined; an accepted one is left (for every computer of this account). */
  async leave() {
    if (!this.canLeave || this.leaveBusy) return;
    const E = engine();
    if (!this.joined) {
      try { await E.declineInvite(this.shareId); } catch {}
      return { closed: true };
    }
    this.leaveBusy = true;
    this.leaveError = null;
    this.emit();
    let e = null;
    try {
      const me = this.me;
      if (me) {
        const r = await E.removeMember(this.shareId, me);
        e = r && typeof r === 'object' ? r.error || null : r || null;
      }
    } catch {
      e = tr('share.err.failed');
    }
    this.leaveBusy = false;
    this.leaveError = e ? String(e) : null;
    this.emit();
    return e ? null : { closed: true };
  }

  /** "Not here": this folder only; the share stays everywhere else and the offer for this folder is not made again. */
  notHere() {
    try {
      if (this.root) engine().dismissOffer(this.shareId, this.root);
    } catch {}
  }
}

// ---------- the pages' calls ----------
/** The folders the app knows (the hub's empty window offers them, and "open env" may open only these). */
async function knownFolders() {
  const E = engine();
  const out = [];
  try {
    const known = await new Promise((res) => {
      let done = false;
      const fin = (v) => { if (!done) { done = true; res(Array.isArray(v) ? v : []); } };
      try {
        const r = E.knownRoots(fin);
        if (r && typeof r.then === 'function') r.then(fin, () => fin([]));
      } catch { fin([]); }
    });
    for (const k of known) out.push(k.root);
  } catch {}
  try {
    const linked = (await wait(E.linkedRoots && E.linkedRoots())) || {};
    for (const r of Object.keys(linked)) if (!out.includes(r)) out.push(r);
  } catch {}
  return out;
}

function senderWindow(e) {
  const o = owned.get(e.sender.id);
  return o ? o.win : null;
}

const OPS = {
  /** The streamer names and this PC's home folder, for the page's aliases and "~". */
  async init() {
    let names = {};
    try {
      const webDir = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', '..', 'mac', 'Resources', 'web');
      const text = require('fs').readFileSync(path.join(webDir, 'streamer-names.js'), 'utf8');
      const o = text.indexOf('{', text.indexOf('STREAMER_NAMES'));
      const lists = JSON.parse(text.slice(o, text.lastIndexOf('}') + 1));
      for (const kind of ['project', 'title']) if (Array.isArray(lists[kind])) names[kind] = lists[kind];
    } catch {}
    return { names, home: os.homedir() };
  },

  /** The folders worked in last, still there, one per project (the hub's empty window). */
  async recent() {
    const folders = deps.recentFolders ? ((await wait(deps.recentFolders(24))) || []) : await knownFolders();
    const home = os.homedir();
    const E = engine();
    const out = [];
    for (const f of folders) {
      if (typeof f !== 'string' || f === home || !isDir(f)) continue;
      // One per project: its share root (the Mac's EnvSync.cachedRootOf), which is also what "open env" checks it against.
      const root = (await wait(E.cachedRootOf ? E.cachedRootOf(f) : f)) || f;
      if (out.includes(root)) continue;
      out.push(root);
      if (out.length === 4) break;
    }
    return out;
  },

  /** "Env'i aç": the env screen of a folder, only one the app knows. */
  async openEnv(e, folder) {
    const f = str(folder, 4096);
    if (!f || !(await knownFolders()).includes(f)) return { error: 'unknown' };
    try {
      await require('./envview').openEnv(f);
    } catch {
      // never an error's text: it could name a path
      return { error: tr('share.err.failed') };
    }
    return { ok: true };
  },

  /** "Finder'da göster" (Explorer here): a linked folder only. */
  async reveal(e, folder) {
    const f = str(folder, 4096);
    const linked = (await wait(engine().linkedRoots && engine().linkedRoots())) || {};
    if (!f || !own(linked, f) || !isDir(f)) return { error: 'unknown' };
    shell.openPath(f);
    return { ok: true };
  },

  /** The folder dialog (a project's folder on this PC): the chosen path, or null. */
  async chooseFolder(e) {
    const r = await dialog.showOpenDialog(senderWindow(e) || undefined, { properties: ['openDirectory'], buttonLabel: tr('invite.folder.choose').replace('…', '') });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  },

  /** An unlinked share's "Klasör seç…": the folder, then the folder step in a window of its own with it chosen. */
  async openLinkWindow(e, shareId, folder) {
    const id = uuid(shareId);
    const f = str(folder, 4096);
    if (!id || !f) return { error: 'bad' };
    const E = engine();
    const s = (E.snapshot().shares || []).find((x) => x.id === id);
    if (!s) return { error: 'gone' };
    const root = (await wait(E.rootOf ? E.rootOf(f) : f)) || f;
    if (E.openLinkWindow) E.openLinkWindow(s, root);
    else showInvite({ shareId: id, preselect: root });
    return { ok: true };
  },

  /** An invite's "Aç": the folder step in a window of its own. */
  'invite.open'(e, shareId) {
    const id = uuid(shareId);
    if (!id) return { error: 'bad' };
    showInvite({ shareId: id, invite: true });
    return { ok: true };
  },

  close(e) {
    const w = senderWindow(e);
    if (w) w.close();
    return { ok: true };
  },

  showHub(e, select, tab) {
    showHub({ select, tab });
    return { ok: true };
  },

  // ----- the Share sheet -----
  async 'share.load'(e, folder) {
    const f = str(folder, 4096);
    if (!f) return { error: tr('share.err.failed') };
    const s = new ShareSession(f);
    shareSessions.set(e.sender.id, s);
    try {
      return await s.load();
    } catch {
      return { error: tr('share.err.failed') };
    }
  },
  async 'share.go'(e, choice) {
    const s = shareSessions.get(e.sender.id);
    if (!s) return { error: tr('share.err.failed') };
    return s.go(choice || {});
  },
  'share.people'(e, shareId) {
    const w = senderWindow(e);
    showHub({ select: shareId, tab: 'people' });
    if (w) w.close();
    return { ok: true };
  },

  // ----- the folder step (the hub's pane, or its own window) -----
  /** `key`: the session's handle; the hub uses the invite's id, a window the id it was opened with. */
  async 'link.open'(e, shareId, opts) {
    const id = uuid(shareId);
    if (!id) return { error: 'bad' };
    const key = `h${e.sender.id}:${id}`;
    const s = new LinkSession({ key, shareId: id, preselect: opts && typeof opts.preselect === 'string' ? opts.preselect : null, invite: true });
    s.wc = e.sender;
    linkSessions.set(key, s);
    s.load();
    return s.state();
  },
  'link.state'(e, key) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    s.wc = e.sender;
    return s.state();
  },
  async 'link.load'(e, key) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    s.wc = e.sender;
    if (!s.searched) await s.load();
    return s.state();
  },
  async 'link.choose'(e, key, p) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    await s.choose(p);
    return s.state();
  },
  async 'link.pick'(e, key) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    await s.pick(senderWindow(e) || undefined);
    return s.state();
  },
  'link.keep'(e, key, rel, name, on) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    s.setKeep(str(rel), str(name), !!on);
    return s.state();
  },
  'link.danger'(e, key, rel, name, on) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    s.setDanger(str(rel), str(name), !!on);
    return s.state();
  },
  async 'link.add'(e, key) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    await s.add();
    return s.state();
  },
  async 'link.leave'(e, key) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    const r = await s.leave();
    return { ...s.state(), closed: !!(r && r.closed) };
  },
  'link.notHere'(e, key) {
    const s = linkSessions.get(String(key));
    if (!s) return { error: 'gone' };
    s.notHere();
    return { ok: true };
  },
  'link.end'(e, key) {
    linkSessions.delete(String(key));
    return { ok: true };
  },
};

ipcMain.handle('envwin:call', async (e, op, ...args) => {
  // Only the shared env's own windows.
  if (!owned.has(e.sender.id) || typeof op !== 'string' || !own(OPS, op)) return { error: 'refused' };
  try {
    return await OPS[op](e, ...args);
  } catch (err) {
    return { error: tr('share.err.failed') };
  }
});

module.exports = { showHub, showShare, showInvite, showHistory, streamerChanged, init, isDangerous, canShare };
