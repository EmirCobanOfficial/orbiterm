'use strict';
// The pages were written for WKWebView on the Mac: they call the app through window.webkit.messageHandlers.<name>
// .postMessage(body), a promise where the Mac's handler replies, and they get a few values the Mac sets before they
// load (the terminals' font, the messages panel's role and friend). This gives them the same over Electron's IPC, so
// they run unchanged, and inserts the theme's colours before they draw (and again when the theme changes).
const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');

const boot = ipcRenderer.sendSync('atl:boot') || {};

// Viktoria's window (main.js's atl:boot says so) gets her own line and nothing else: no other handler, no terminal
// channels, no Ring.
const full = !boot.mascot;
const handlers = {};
// `mcp`: Settings > Claude, the local MCP server (mcp.js); `notesai`: Settings > Privacy > AI tools and my notes
// (notesai.js); `keys`: Settings › Shortcuts (shortcuts.js); `claudeAccounts`: Settings › Claude's accounts and the top bar's
// limits popover (claudeaccounts.js). main.js answers them for the dashboard's page only.
for (const name of full
  ? ['radar', 'cloud', 'git', 'theme', 'overlay', 'messages', 'savers', 'chats', 'archive', 'trash', 'spend', 'files', 'notes', 'noteWindow', 'feed', 'mcp', 'notesai', 'keys', 'claudeAccounts']
  : ['mascot']) {
  handlers[name] = { postMessage: (body) => ipcRenderer.invoke('atl:post', name, body) };
}
// Settings › Claude shows the app's own words when a request is refused ("A chat is running with this account. End it
// first."), as the Mac's reply does, without Electron's "Error invoking remote method 'atl:post': Error: " before them.
// main.js's atl:post answers a thrown error with `{ error }` instead of rejecting: that answer is a refusal too, so the page
// shows its message rather than taking it for the accounts (no answer of claudeaccounts.js carries `error` itself).
if (handlers.claudeAccounts) {
  handlers.claudeAccounts = {
    postMessage: (body) =>
      ipcRenderer.invoke('atl:post', 'claudeAccounts', body).then(
        (r) => {
          if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
          return r;
        },
        (e) => {
          throw new Error(String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
        },
      ),
  };
}
// The env view's editor (web/env-editor.js) is loaded into the terminal's own page (pages/env.js): its "envEditor" line is a
// message to the page itself (pages/env.js listens for it); nothing of the file's text goes to the app this way.
if (full) handlers.envEditor = { postMessage: (body) => window.postMessage({ __envEditor: body }, '*') };
contextBridge.exposeInMainWorld('webkit', { messageHandlers: handlers });
// The pages name the computer and the command key by it ("this PC", Ctrl+).
contextBridge.exposeInMainWorld('__platform', process.platform);
// This app shares notes (notessync.js): social.js shows the shared notes' invites, as on the Mac (the corner notice, the bell,
// the notes board). Every page with the full set of handlers, as the notices and chat panels have their own social.js.
if (full) contextBridge.exposeInMainWorld('__notesSharing', true);
// This app shares env files (envsync.js): social.js shows the shared env's invites, as on the Mac (the corner notice, the bell).
if (full) contextBridge.exposeInMainWorld('__envSharing', true);
// The shared env's engine (envsync.js) for the pages that draw it (the hub, the share sheet, the env view): its state as JSON, its
// actions by name (a list the main process checks), and its changes as they come. A page gets no value of any variable but its
// own file's through it.
if (full) {
  contextBridge.exposeInMainWorld('orbEnv', {
    snapshot: () => ipcRenderer.invoke('envsync:snapshot'),
    call: (method, ...args) => ipcRenderer.invoke('envsync:call', String(method), args),
    onChange: (cb) => {
      const f = (_e, snap) => cb(snap);
      ipcRenderer.on('envsync:changed', f);
      // Hearing the changes starts with the main process knowing this page asked.
      ipcRenderer.invoke('envsync:snapshot').catch(() => {});
      return () => ipcRenderer.removeListener('envsync:changed', f);
    },
    // The shared env's own windows (envwindows.js): an operation by name, and what the main process pushes to them.
    win: (op, ...args) => ipcRenderer.invoke('envwin:call', op, ...args),
    onWin: (cb) => {
      const f = (_e, ...a) => cb(...a);
      ipcRenderer.on('envwin:push', f);
      return () => ipcRenderer.removeListener('envwin:push', f);
    },
    // A sync wrote a file ({ root, path }: the share's root and the file's path below it): an open view of it reads it again.
    onWritten: (cb) => {
      const f = (_e, w) => cb(w);
      ipcRenderer.on('envsync:written', f);
      ipcRenderer.invoke('envsync:snapshot').catch(() => {});
      return () => ipcRenderer.removeListener('envsync:written', f);
    },
  });
}
// The UI language's dictionaries (i18n.js, main.js's atl:boot) before the page's scripts, as window.__i18n. The pages beside the app's
// code (windows/pages) don't sit in the web folder, so main.js hands them web/i18n.js's source to run here; the others load it by a tag.
if (boot.i18n) {
  contextBridge.executeInMainWorld({ func: (d) => { window.__i18n = d; }, args: [boot.i18n] });
  if (/[\\/]pages[\\/][^\\/]*$/.test(location.pathname)) {
    const src = ipcRenderer.sendSync('atl:i18n-source');
    // Run here and now, in the page's world, before its first <script> (executeInMainWorld returns only once it has run;
    // webFrame.executeJavaScript promises no such order). These pages carry no CSP, so eval is allowed.
    if (src) {
      try {
        contextBridge.executeInMainWorld({ func: (code) => { (0, eval)(code); }, args: [src] });
      } catch {
        webFrame.executeJavaScript(src).catch(() => {});
      }
    }
  }
  // A page that stays open (a terminal window) takes the new language's text without loading again.
  ipcRenderer.on('atl:i18n', (_e, d) => {
    try {
      contextBridge.executeInMainWorld({ func: (next) => { if (window.I18N) window.I18N._set(next); }, args: [d] });
    } catch {}
  });
}
// The terminal look is set by a function run in the page's own world: exposeInMainWorld would hand the page a frozen
// object, and fonts.js assigns window.__terminalLook.font when the family changes.
if (boot.look) contextBridge.executeInMainWorld({ func: (look) => { window.__terminalLook = { ...look }; }, args: [boot.look] });
// A dashboard page loaded again by Ctrl+R opens the view it was on (git.js reads this); never after a crash or a forced restart.
if (boot.restore) contextBridge.executeInMainWorld({ func: () => { window.__restoreView = true; } });
// A terminal window's text size (main.js's termFontSize), before it draws its first line.
if (boot.termFont) contextBridge.exposeInMainWorld('__termFont', boot.termFont);
// Its font family when one is picked in Settings (termfont.js); empty, the page's own stack.
if (boot.termFamily) contextBridge.exposeInMainWorld('__termFamily', boot.termFamily);
// The Windows build its ConPTY comes with (main.js's WIN_BUILD), for xterm.js's windowsPty.
if (boot.winBuild) contextBridge.exposeInMainWorld('__winBuild', boot.winBuild);
// Her page learns where her downloaded pak is only when it is there (mascotasset.js serves it to her window alone).
if (boot.mascot && boot.pak) contextBridge.exposeInMainWorld('__viktoriaPak', 'viktoria://pak');
if (boot.role) contextBridge.exposeInMainWorld('__MESSAGES_ROLE__', boot.role);
if (boot.friend) contextBridge.exposeInMainWorld('__MESSAGES_FRIEND__', boot.friend);
// Only the dashboard's page: its notes open in windows of their own and its community feed is drawn by a window of its own.
if (boot.dashboard) {
  contextBridge.exposeInMainWorld('__noteWindows', true);
  contextBridge.exposeInMainWorld('__nativeFeed', true);
}
// Staging's demo for screenshots (main.js's DEMO): web/app.js shows four made-up projects and nothing real.
if (boot.demo) contextBridge.exposeInMainWorld('__DEMO__', true);
if (boot.noteWindow) contextBridge.exposeInMainWorld('__NOTE_WINDOW__', boot.noteWindow);
// The chat window's size as it was left, without the ring for its glow (main.js's chatWindowSize), or null the first time.
if (boot.role === 'chat') contextBridge.exposeInMainWorld('__CHAT_SIZE__', boot.chatSize || null);
// A terminal window: the keys the app takes there and the Esc swap (shortcuts.js); changes come on term:keys.
if (boot.keys) contextBridge.exposeInMainWorld('__keys', boot.keys);

// A terminal window's line to its shell (pages/terminal.js): only its own channels.
const TERM = /^term:/;
if (full) {
  contextBridge.exposeInMainWorld('atl', {
    send: (channel, data) => TERM.test(channel) && ipcRenderer.send(channel, data),
    on: (channel, fn) => TERM.test(channel) && ipcRenderer.on(channel, (_e, data) => fn(data)),
    // A question with an answer (which of a line's pieces are files).
    ask: (channel, data) => (TERM.test(channel) ? ipcRenderer.invoke(channel, data) : Promise.reject(new Error('not a terminal channel'))),
    // Where a file dropped on the terminal is on disk, for its path to be pasted (the Mac's performDragOperation):
    // Electron's webUtils, as a File's own path is gone. Empty for anything that isn't a file on disk.
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file) || '';
      } catch {
        return '';
      }
    },
  });
}

// The Ring: the middle mouse button, anywhere in the app's windows, with Ctrl as it came, or alone (a touchpad's
// three-finger tap can be one: Windows' touchpad settings), or not at all (Settings › Shortcuts, shortcuts.js; its keys,
// Ctrl+K as it came, are the menu's). Neither the page nor the terminal under the pointer gets that press: no orbit
// zoom, no autoscroll, no click sent to the program. Cancelling the pointer press keeps its mouse events from coming.
let wheelPress = false;
let ringMouse = ['ctrl', 'plain', 'off'].includes(boot.ringMouse) ? boot.ringMouse : 'ctrl';
ipcRenderer.on('atl:ringMouse', (_e, mode) => {
  if (['ctrl', 'plain', 'off'].includes(mode)) ringMouse = mode;
});
const swallow = (e) => {
  e.preventDefault();
  e.stopImmediatePropagation();
};
if (full) {
  window.addEventListener('pointerdown', (e) => {
    wheelPress = e.button === 1 && (ringMouse === 'plain' || (ringMouse === 'ctrl' && e.ctrlKey));
    if (!wheelPress) return;
    swallow(e);
    ipcRenderer.send('atl:wheel');
  }, true);
  for (const type of ['mousedown', 'pointerup', 'mouseup', 'auxclick']) {
    window.addEventListener(type, (e) => {
      if (e.button === 1 && wheelPress) swallow(e);
    }, true);
  }
}

// Files dragged over the dashboard while its feedback window is open (feedbackfiles.js; the Mac's DashboardWebView): the
// app is asked once per drag, with the files' types only, whether it takes them; if so neither the page's own drop targets
// nor Chromium (which would open the file) get the drag, and the dropped files' paths go from here to the app, never to the
// page. Otherwise the drag is the page's as always.
if (boot.dashboard) {
  let take; // this drag: undefined, not asked yet; null, the page's; { n, room, video }, the feedback window's
  let quiet = null;
  const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const done = () => {
    clearTimeout(quiet);
    quiet = null;
    if (take) ipcRenderer.send('atl:fbkDragEnd');
    take = undefined;
  };
  const over = (e) => {
    if (!hasFiles(e)) return;
    if (take === undefined) {
      const types = [...e.dataTransfer.items].filter((i) => i.kind === 'file').map((i) => i.type || '');
      take = ipcRenderer.sendSync('atl:fbkDrag', types) || null;
    }
    if (!take) return;
    swallow(e);
    e.dataTransfer.dropEffect = take.n > 0 ? 'copy' : 'none';
    // No dragover for a moment: the drag left the window (or was let go outside it).
    clearTimeout(quiet);
    quiet = setTimeout(done, 350);
  };
  window.addEventListener('dragenter', over, true);
  window.addEventListener('dragover', over, true);
  window.addEventListener('dragleave', (e) => {
    if (take && hasFiles(e)) swallow(e);
  }, true);
  window.addEventListener('drop', (e) => {
    const t = take;
    if (!t || !hasFiles(e)) return void done();
    swallow(e);
    const paths = t.n > 0 ? [...e.dataTransfer.files].map((f) => {
      try {
        return webUtils.getPathForFile(f) || '';
      } catch {
        return '';
      }
    }).filter(Boolean) : [];
    done();
    if (paths.length) ipcRenderer.send('atl:fbkDropped', paths);
  }, true);
}

// WKWebView draws the Mac's thin overlay scrollbars; Chromium on Windows draws wide light ones, which glare in a dark
// page wherever it left them alone (Source Control's lists). Thin ones in the theme's colours instead: an area that
// hides its own keeps it hidden (its rule is more specific), and the terminal keeps xterm.js's.
webFrame.insertCSS(':where(:not(.xterm *)){scrollbar-width:thin;scrollbar-color:var(--dim2) transparent}', { cssOrigin: 'author' });

// The theme: before the page draws, and again when it changes.
let themeKey = boot.css ? webFrame.insertCSS(boot.css, { cssOrigin: 'author' }) : null;
ipcRenderer.on('atl:theme', (_e, css) => {
  if (themeKey) webFrame.removeInsertedCSS(themeKey);
  themeKey = webFrame.insertCSS(css, { cssOrigin: 'author' });
  window.dispatchEvent(new Event('themechange'));
});
