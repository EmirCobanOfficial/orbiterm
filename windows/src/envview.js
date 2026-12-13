'use strict';
// The env view's side in the app (the Mac's MainWindowController.openEnv(folder:) and EnvSync.openShare): opening a
// project's env screen in the terminal that is in its folder (a new terminal when none is), and the Share button's window.
// main.js hands over what it owns (init); the shared env's engine (envsync.js) and its windows (envwindows.js) are
// required when first needed, as they load nothing for someone who never shares.
const path = require('path');

let deps = null;

/**
 * `chats`: main.js's Map of terminals; `termCwd(id, chat)`: the folder a terminal's env view looks at; `showChat(id)`:
 * brings its window to the front; `openChatWindow(opts)`: a new terminal, its id; `send(page, channel, data)`; `dialog`
 * and `tr` for the one question this asks.
 */
function init(d) {
  deps = d;
}

const lazy = (name) => {
  try {
    return require(name);
  } catch {
    return null;
  }
};

/** Whether two folders are the same one (Windows paths ignore case and take either slash). */
const same = (a, b) => {
  const norm = (p) => path.resolve(String(p || '')).replace(/[\\/]+$/, '').toLowerCase();
  return !!a && !!b && norm(a) === norm(b);
};

/** The share root of a folder (the git top level, the engine's one-minute cache: it runs git), else the folder itself. */
async function rootOf(folder) {
  if (typeof folder !== 'string' || !folder) return null;
  const sync = lazy('./envsync');
  try {
    const r = sync && typeof sync.cachedRootOf === 'function' ? await sync.cachedRootOf(folder) : null;
    if (typeof r === 'string' && r) return r;
  } catch {}
  return folder;
}

/**
 * The env screen of the project at `folder`: the terminal whose folder belongs to it comes to the front with its env view
 * open; none, a new terminal in the folder opens it.
 */
async function openEnv(folder) {
  if (!deps || typeof folder !== 'string' || !folder) return false;
  const { chats, termCwd, showChat, openChatWindow, send } = deps;
  const target = await rootOf(folder);
  // A terminal whose folder's share root is this one (the Mac's EnvSync.cachedRootOf(folder) == folder): one in a subfolder too.
  const shownNow = [...chats.entries()].filter(([, c]) => c.win && !c.win.isDestroyed());
  const roots = await Promise.all(shownNow.map(([id, c]) => rootOf(termCwd(id, c))));
  const hit = shownNow.find(([id, c], i) => chats.get(id) === c && c.win && !c.win.isDestroyed() && same(roots[i], target));
  if (hit) {
    const [id, c] = hit;
    showChat(id);
    if (!c.envOpen) send(c.page, 'term:env');
    return true;
  }
  const id = openChatWindow({ cwd: folder, title: path.basename(folder) });
  const c = chats.get(id);
  if (!c) return false;
  const wc = c.page && c.page.webContents;
  const toggle = () => !c.envOpen && send(c.page, 'term:env');
  // The page's scripts have run when it has loaded: its env view is listening then.
  if (wc && !wc.isDestroyed() && wc.isLoading()) wc.once('did-finish-load', () => setTimeout(toggle, 0));
  else setTimeout(toggle, 0);
  return true;
}

/**
 * The Share button (the Mac's EnvSync.openShare): the share sheet, or the manage view of a share this folder is in; "sign
 * in" first when the account isn't. Never for a folder the page didn't list.
 */
async function openShare(folder) {
  if (!deps || typeof folder !== 'string' || !folder) return;
  const sync = lazy('./envsync');
  if (sync && typeof sync.openShare === 'function') await sync.openShare(folder);
}

module.exports = { init, openEnv, openShare };
