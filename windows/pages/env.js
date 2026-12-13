'use strict';
// The env button (the strip's "env", Ctrl+Shift+E): the env files under the terminal's folder, as a view over the terminal
// in the same window, the Mac's EnvView.swift. One file opens at once; several first show a list. A file opens in the
// editor and nothing else: VS Code's own editor engine (Monaco, the web folder's env-editor.html/js, which this page
// loads into itself as the Mac loads it into a web view), in the user's theme, with the header and footer around it and
// the shared env's bands above it. In streamer and party mode the same editor shows a masked copy, read only.
// The app reads and writes the files (envbridge.js, envfiles.js): this page only ever names a file by its path below the
// folder. What a file holds stays in this page's memory while the view is open, and goes when it closes; the terminal's
// text (which the AI tools may read) never has it. The shared env (who a folder is shared with, conflicts, the bands)
// comes from the app's engine only through window.orbEnv (envsync.js).
(() => {
  const hud = document.getElementById('hud');
  const ask = (q) => atl.ask('term:env', q);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const tr = (k, p) => (window.t ? window.t(k, p) : k);
  const orb = window.orbEnv || null;
  /** One of the engine's calls: its answer, or null when there is none (no engine, a refused or failed call). */
  const E = (method, ...args) => (orb ? Promise.resolve(orb.call(method, ...args)).then((r) => (r && typeof r === 'object' && r.error ? null : r === undefined ? null : r)).catch(() => null) : Promise.resolve(null));
  const ago = (ms) => (window.I18N && ms ? window.I18N.fmtRelative(new Date(ms)) : '');
  const ICON = {
    back: '<path d="M10 3 5 8l5 5"/>', list: '<path d="M3 4h10M3 8h10M3 12h10"/>', check: '<path d="m3.5 8.5 3 3 6-7"/>',
    sync: '<path d="M13 8a5 5 0 0 0-9-3M3 2.5V5h2.5M3 8a5 5 0 0 0 9 3M13 13.5V11h-2.5"/>',
    off: '<path d="M2 2l12 12M2.5 6a8 8 0 0 1 4-1.8M10 5a8 8 0 0 1 3.5 1M4.5 8.5A5 5 0 0 1 7 7.3M10.5 8.7a5 5 0 0 1 1 .8M8 12h.01"/>',
    plus: '<circle cx="6.5" cy="5" r="2.5"/><path d="M1.5 13c0-2.5 2-4 5-4s5 1.5 5 4M13 4v4M11 6h4"/>',
    warn: '<path d="M8 2 1.5 13.5h13zM8 6.5v3.2M8 11.8h.01"/>', danger: '<path d="M8 1.8 14 5v6l-6 3.2L2 11V5zM8 5.5v3M8 10.6h.01"/>',
    lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>', clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.2 1.4"/>',
    link: '<path d="M6.5 9.5a2.5 2.5 0 0 0 3.5 0l2.5-2.5a2.5 2.5 0 0 0-3.5-3.5l-.8.8M9.5 6.5a2.5 2.5 0 0 0-3.5 0L3.5 9a2.5 2.5 0 0 0 3.5 3.5l.8-.8"/>',
    folder: '<path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.8H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
    doc: '<path d="M4 2h5l3 3v9H4zM9 2v3h3"/>', term: '<path d="M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8.5 10h2.5"/>',
    glass: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>', eyeoff: '<path d="M2 2l12 12M6.5 4.4A6 6 0 0 1 8 4.2c3 0 5.5 2.3 6.5 3.8a9 9 0 0 1-1.7 2M4.2 5.6A9 9 0 0 0 1.5 8c1 1.5 3.5 3.8 6.5 3.8.7 0 1.4-.1 2-.3"/>',
    exclaim: '<circle cx="8" cy="8" r="6"/><path d="M8 5v3.5M8 10.8h.01"/>', undo: '<path d="M3.5 6.5h6a3 3 0 0 1 0 6H6M3.5 6.5 6 4M3.5 6.5 6 9"/>',
  };
  const ic = (n) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON[n]}</svg>`;

  // ---------- the strip's button ----------
  const btn = document.createElement('button');
  btn.id = 'envbtn';
  btn.type = 'button';
  btn.textContent = 'env';
  btn.setAttribute('aria-label', tr('env.aria'));
  // Its tooltip, the Mac's: in a split pane's slim strip (Panes.swift's env button) always the files and whether they hold
  // changes not saved; on the full strip (the HUD's) "Back to the terminal" while the view is open.
  const tipBtn = () => {
    const open = !!S && !document.body.classList.contains('pane-split');
    btn.title = open ? tr('env.tip.back') : `${tr('env.tip.open')}${S && S.dirty ? tr('env.tip.unsaved') : ''}`;
  };
  atl.on('term:pane', tipBtn);
  hud.insertBefore(btn, document.getElementById('pin') || document.getElementById('star') || document.getElementById('end'));

  // ---------- the view: its parts stay in place (the editor is never drawn again, only shown and hidden) ----------
  const view = document.createElement('section');
  view.id = 'env';
  view.className = 'ev';
  view.hidden = true;
  view.setAttribute('aria-label', tr('env.aria'));
  // Focusable itself: while it looks for files (or finds none) it has the keys, so nothing typed reaches the shell.
  view.tabIndex = -1;
  view.innerHTML = '<div id="env-top"></div><div id="env-main"><div id="env-pane"></div><div id="env-edwrap" hidden><div id="ed"></div></div></div><div id="env-stat" hidden></div>';
  document.body.appendChild(view);
  const top = view.querySelector('#env-top');
  const pane = view.querySelector('#env-pane');
  const edwrap = view.querySelector('#env-edwrap');
  const stat = view.querySelector('#env-stat');

  // ---------- state (the Mac's EnvModel) ----------
  let S = null; // null: the view is closed
  tipBtn();
  let streamer = false;
  let closeKeys = (window.__keys && window.__keys.closePane) || 'ctrl+w';
  // The Save / Don't Save / Cancel question is up (askOpen; `asking` its answer), or an IME is composing text in the
  // picker's filter: the view isn't drawn again meanwhile, it is once they're done (deferred).
  let askOpen = false;
  let asking = null;
  const fresh = () => ({
    phase: 'scanning', files: [], truncated: false, where: '', root: '', query: '', selection: 0, rel: null, hasList: false,
    // The file as it was read or last saved (its own line ends), and the editor's text (\n only) now and as of then.
    orig: '', draft: '', draftBase: '', masked: null, dirty: false, locked: false, loneCR: false, crlf: false, bom: false,
    base: 0, token: 0, notice: null, textKeys: [], line: 1, col: 1,
  });
  // What the shared env says about this folder and file (refreshShare), and its engine's own state (its snapshot).
  let X = {};
  let snap = {};
  atl.on('term:keys', (k) => {
    if (k && k.closePane !== undefined) closeKeys = k.closePane;
  });
  atl.on('term:info', (i) => {
    const on = !!(i && i.streamer);
    if (on === streamer) return;
    streamer = on;
    if (!S) return;
    // The editor shows a masked copy from now on (a fresh page of it, so the real text never sits in its undo), or the file
    // again; the folder names follow, made-up ones or the real ones.
    ed.fresh = true;
    if (on) maskedNow();
    else push();
    renderAll();
    shownNames();
  });

  let noticeTimer = null;
  /** The footer's word: saved and reloaded go after a moment, an error stays until something else is said. */
  function say(kind, text) {
    S.notice = { kind, text };
    clearTimeout(noticeTimer);
    if (kind === 'saved' || kind === 'reloaded') noticeTimer = setTimeout(() => S && S.notice && S.notice.kind === kind && ((S.notice = null), renderStat(), renderTop()), 2500);
    renderStat();
    renderTop();
  }
  const words = (r) => (r && r.words) || tr('env.err.failed');
  const errorSay = (text) => say('error', text);

  // Changes not saved: the dot on the button, and the app told (main.js asks this page before the terminal ends or the
  // app quits, the Mac's confirmEnv).
  let toldDirty = false;
  // The engine learns what this view holds (its folder, the file open, changes not saved), as the Mac's EnvModel registers
  // itself: without it a friend's change to a file being edited would not be held back.
  const EDKEY = `v${Math.random().toString(36).slice(2, 12)}`;
  let toldEditor = '';
  function tellEditor() {
    if (!S || !S.root) return;
    const sig = `${S.root}\u0001${S.rel || ''}\u0001${S.dirty ? 1 : 0}`;
    if (sig === toldEditor) return;
    toldEditor = sig;
    E('setEditor', EDKEY, S.root, S.rel || null, !!S.dirty);
  }
  function tellDirty() {
    btn.classList.toggle('dirty', !!(S && S.dirty));
    tipBtn();
    tellEditor();
    const on = !!(S && S.dirty && !S.locked);
    if (on === toldDirty) return;
    toldDirty = on;
    ask({ type: 'dirty', on }).catch(() => {});
  }

  // ---------- the editor (Monaco in this page, as the Mac's EnvTextEditor) ----------
  // Monaco and the editor's script are the web folder's, loaded once, on first need. Its line to the app, the "envEditor"
  // message handler, is a message to this page (preload.js); nothing of a file leaves the page but through `ask`.
  const ed = { ready: false, held: null, version: null, sentEditable: null, sentLabel: null, fresh: true, loading: null, wake: null };
  const model = () => window.monaco && window.monaco.editor.getModels()[0];
  const editor = () => window.monaco && window.monaco.editor.getEditors()[0];
  const loadScript = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve(s);
    s.onerror = () => reject(new Error('script'));
    document.head.appendChild(s);
  });
  /** The editor's own script, whose listeners on the document (keys, copy, paste, the right click it turns off) only work
   *  while the editor has the focus: this page is the terminal's too, and its right click and keys are its own. */
  function loadEditorScript(src) {
    const real = document.addEventListener;
    document.addEventListener = function (type, fn, opts) {
      // Only what the editor's own script adds while it runs; anything else the page adds meanwhile is left alone.
      if (typeof fn !== 'function' || !document.currentScript || document.currentScript.src !== src) return real.call(this, type, fn, opts);
      return real.call(this, type, function (e) {
        if (S && e && e.target && edwrap.contains(e.target)) return fn.call(this, e);
        return undefined;
      }, opts);
    };
    return loadScript(src).finally(() => {
      delete document.addEventListener;
    });
  }
  function ensureEditor() {
    if (ed.loading) return ed.loading;
    ed.loading = (async () => {
      const base = await ask({ type: 'web' });
      if (!base) throw new Error('no web folder');
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = `${base}editor/monaco.css`;
      document.head.appendChild(css);
      await new Promise((resolve) => {
        css.onload = resolve;
        css.onerror = resolve;
      });
      // The editor's page was transparent: the env view's own colour shows.
      const ready = new Promise((resolve) => (ed.wake = resolve));
      await loadScript(`${base}editor/workers.js`);
      await loadScript(`${base}editor/monaco.js`);
      await loadEditorScript(`${base}env-editor.js`);
      await ready;
    })().catch((e) => {
      ed.loading = null;
      throw e;
    });
    return ed.loading;
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object' || !('__envEditor' in e.data)) return;
    const m = e.data.__envEditor;
    if (m && typeof m === 'object') fromEditor(m);
  });
  /** The editor's messages (the Mac's EnvTextEditor.Coordinator.userContentController). */
  function fromEditor(m) {
    switch (m.type) {
      case 'ready':
        ed.ready = true;
        ed.version = null;
        ed.held = null;
        ed.sentEditable = null;
        ed.sentLabel = null;
        if (ed.wake) ed.wake();
        if (S) push();
        break;
      case 'change': {
        if (typeof m.version === 'number') ed.version = m.version;
        if (!S) return;
        // The echo of a text this side put in: only the version is taken from it.
        if (m.ack === true) {
          if (typeof m.text === 'string') ed.held = m.text;
          return;
        }
        if (typeof m.text !== 'string' || m.text === ed.held) return;
        // Streamer mode: what the page holds is the masked display, never the file.
        if (streamer) {
          ed.held = m.text;
          return;
        }
        // This side put in a text (the disk's or a friend's) the page hasn't had yet, and the typing was on the old one: the
        // typing is kept, and a save must not silently replace that text.
        const unseen = ed.held !== S.draft;
        ed.held = m.text;
        typed(m.text);
        if (unseen) remoteRefused();
        break;
      }
      case 'cursor':
        if (S && Number.isInteger(m.line) && Number.isInteger(m.col) && (S.line !== m.line || S.col !== m.col)) {
          S.line = m.line;
          S.col = m.col;
          renderStat();
        }
        break;
      case 'stale':
        // The page had moved on when a text was put in: that text isn't shown, and a save must not silently replace it.
        if (S && !streamer) remoteRefused();
        break;
      case 'copy':
        // Through the app, which keeps it out of clipboard history. Streamer mode copies nothing: the page holds only dots.
        if (S && !streamer && typeof m.text === 'string') ask({ type: 'copy', text: m.text }).catch(() => {});
        break;
      case 'escape':
        // Esc that the editor had no use for: the keyboard goes back to the env view (a second Esc leaves it).
        if (S) view.focus();
        break;
      default:
    }
  }
  /** Puts into the editor what differs from what it holds (the Mac's Coordinator.push). */
  function push() {
    if (!ed.ready || !S || S.phase !== 'editor' || S.rel == null) return;
    const shown = streamer ? S.masked : S.draft;
    if (shown == null) return;
    const mdl = model();
    const edt = editor();
    if (!mdl || !edt) return;
    if (ed.held !== shown) {
      ed.held = shown;
      if (ed.fresh) {
        // A new file, or the other mode: a fresh text with no undo behind it, as a new page of the editor starts.
        ed.fresh = false;
        mdl.setValue(shown);
        ed.version = mdl.getVersionId();
        edt.setPosition({ lineNumber: 1, column: 1 });
        edt.setScrollTop(0);
        edt.setScrollLeft(0);
      } else window.EnvEditor.setText(shown, ed.version);
    }
    const editable = !S.locked && !S.loneCR && !streamer;
    if (ed.sentEditable !== editable) {
      ed.sentEditable = editable;
      window.EnvEditor.setReadOnly(!editable);
    }
    const label = tr('env.text.a11y');
    if (ed.sentLabel !== label) {
      ed.sentLabel = label;
      window.EnvEditor.setLabel(label);
    }
  }
  /** The editor's live text taken in (what was typed a moment ago may not have been told yet). */
  function flushLive() {
    if (S && S.phase === 'editor' && !streamer && ed.ready && window.EnvEditor) typed(window.EnvEditor.flush());
  }
  async function maskedNow() {
    if (!S || !S.rel) return;
    const { draft } = S;
    const r = await ask({ type: 'masked', text: draft }).catch(() => null);
    if (!S || S.draft !== draft) return;
    S.masked = r && typeof r.text === 'string' ? r.text : null;
    push();
  }

  // ---------- what the editor holds ----------
  /** What the editor holds now (it tells at every change; the Mac's EnvModel.typed). */
  function typed(s) {
    // Never the masked display text of streamer mode: that is only drawn, it is not the file.
    if (!S || !S.rel || S.locked || S.loneCR || streamer || s === S.draft || typeof s !== 'string') return;
    // Belt and braces: a text that is the masked display, or has a value that is only the mask, is never the file.
    if (s === S.masked || /^[ \t]*(?:export[ \t]+)?[A-Za-z_][\w.-]*[ \t]*=[ \t]*["']?•{9}["']?[ \t]*$/m.test(s)) return;
    S.draft = s;
    S.dirty = true;
    if (S.notice && S.notice.kind === 'saved') S.notice = null;
    tellDirty();
    scheduleKeys();
    renderTop();
    renderStat();
  }
  /** The editor refused a text put in (it had been typed in meanwhile): the disk or a friend changed the file, so a save
   *  must ask first. */
  function remoteRefused() {
    S.base = 0;
    S.notice = { kind: 'changedOnDisk' };
    renderTop();
    renderStat();
  }

  // The names the text holds (the share bands look at them), a moment after the last key.
  let keysTimer = null;
  function scheduleKeys() {
    clearTimeout(keysTimer);
    if (!X.link) return;
    keysTimer = setTimeout(updateKeys, 300);
  }
  async function updateKeys() {
    if (!S || !S.rel || !X.link) {
      if (S && S.textKeys.length) S.textKeys = [];
      return;
    }
    const { draft } = S;
    S.keysFor = draft;
    const r = await ask({ type: 'keys', text: draft }).catch(() => null);
    if (!S || S.draft !== draft) return;
    const keys = (r && r.keys) || [];
    if (keys.join('\n') === S.textKeys.join('\n')) return;
    S.textKeys = keys;
    refreshShare();
  }

  // ---------- open, scan, load ----------
  async function open() {
    S = fresh();
    X = {};
    btn.classList.add('on');
    tipBtn();
    // The window's bar over a split has an env button too (pages/tabs.js): it shows pressed while this view is open.
    ask({ type: 'open', on: true }).catch(() => {});
    view.hidden = false;
    document.body.classList.add('env-open');
    renderAll();
    view.focus();
    // The engine tells every change of the shared env; once per page (the callback looks at whether the view is open).
    if (orb && orb.onChange && !subscribed) {
      subscribed = true;
      try {
        orb.onChange(() => S && changedSoon());
        // A sync wrote a file: the open one is read again at once (the mtime poll stays as the fallback).
        if (orb.onWritten) orb.onWritten(() => S && poll());
      } catch {
        subscribed = false;
      }
    }
    startPolling();
    await scan();
  }
  let subscribed = false;
  let changeTimer = null;
  const changedSoon = () => {
    if (changeTimer) return;
    changeTimer = setTimeout(() => {
      changeTimer = null;
      refreshShare();
    }, 120);
  };
  async function scan() {
    const was = streamer;
    const r = await ask({ type: 'list' }).catch(() => null);
    if (!S) return;
    S.files = (r && r.files) || [];
    S.truncated = !!(r && r.truncated);
    S.where = (r && r.where) || '';
    S.root = (r && r.root) || '';
    S.selection = 0;
    // The engine learns the view opened (what a friend changed is seen; the server's copy is looked at again).
    tellEditor();
    E('viewOpened', S.root);
    // Streamer mode switched while the list was on its way: its names are asked for again.
    if (streamer !== was) shownNames();
    if (!S.files.length) S.phase = 'empty';
    else if (S.files.length === 1) {
      S.hasList = false;
      refreshShare();
      return load(S.files[0]);
    } else {
      S.hasList = true;
      S.phase = 'picker';
    }
    renderAll();
    refreshShare();
  }
  /** The folder names as streamer mode has them now, for the list, the strip and the bands (the app makes them up). */
  async function shownNames() {
    if (!S) return;
    const files = S.files;
    const r = await ask({ type: 'shown', folders: files.map((f) => f.folder) }).catch(() => null);
    if (!S || S.files !== files || !r) return;
    files.forEach((f, n) => {
      f.shownFolder = r.folders[n];
    });
    S.where = r.where;
    renderAll();
  }
  async function load(f) {
    const token = ++S.token;
    S.phase = 'scanning';
    renderAll();
    let r;
    try {
      [r] = await Promise.all([ask({ type: 'read', rel: f.rel }).catch(() => null), ensureEditor().catch(() => null)]);
    } catch {
      r = null;
    }
    if (!S || token !== S.token) return;
    if (!r || r.error || typeof r.text !== 'string' || !ed.ready) {
      S.rel = null;
      S.phase = S.hasList ? 'picker' : 'empty';
      renderAll();
      return errorSay(r && !r.error && !ed.ready ? tr('env.err.failed') : words(r));
    }
    Object.assign(S, {
      rel: f.rel, orig: r.text, draft: r.text.replace(/\r\n/g, '\n'), crlf: r.crlf, bom: r.bom, base: r.mtime,
      locked: !!r.hardLinked || !!f.hardLinked, dirty: false, phase: 'editor', notice: null, masked: null,
      loneCR: /\r(?!\n)/.test(r.text), textKeys: [], keysFor: null,
    });
    S.draftBase = S.draft;
    // The file opens straight in the editor, as in VS Code, with no undo behind it (a file read again, a reload, goes in as
    // an edit that stays undoable).
    ed.fresh = true;
    tellDirty();
    renderAll();
    if (streamer) await maskedNow();
    push();
    E('editorSettled', S.root);
    updateKeys();
    refreshShare();
    if (S.locked) say('error', tr('env.locked.copy.w'));
    focusEditor();
  }
  const focusEditor = () => {
    if (S && S.phase === 'editor' && ed.ready && !streamer && window.EnvEditor) window.EnvEditor.focus();
    else if (S) view.focus();
  };

  // ---------- closing: unsaved changes are asked about first ----------
  /**
   * True when the view may go: nothing unsaved, saved, or the user chose not to. The app asks it too (main.js, before End
   * This Terminal, the dashboard's End, End Session, Clean Up, quitting or an update's restart ends this terminal): a
   * question already up answers them all.
   */
  function settle() {
    flushLive();
    if (!S || !S.dirty || S.locked) return Promise.resolve(true);
    if (!asking) {
      asking = (async () => {
        const a = await askUnsaved();
        if (a === 'save') return await save(false);
        return a === 'discard';
      })().finally(() => {
        asking = null;
      });
    }
    return asking;
  }
  /** The editor and what it holds are let go of (the Mac's web view is released): nothing of the file stays in it. */
  function forgetText() {
    ed.held = '';
    ed.fresh = true;
    const mdl = model();
    if (mdl) mdl.setValue('');
    if (ed.ready) ed.version = mdl ? mdl.getVersionId() : null;
  }
  async function close() {
    if (!S) return;
    if (!(await settle())) return;
    const root = S.root;
    S = null;
    toldEditor = '';
    E('dropEditor', EDKEY);
    clearTimeout(noticeTimer);
    clearTimeout(keysTimer);
    stopPolling();
    forgetText();
    view.hidden = true;
    top.innerHTML = '';
    pane.innerHTML = '';
    stat.innerHTML = '';
    edwrap.hidden = true;
    stat.hidden = true;
    document.body.classList.remove('env-open');
    btn.classList.remove('on');
    ask({ type: 'open', on: false }).catch(() => {});
    tellDirty();
    if (root) E('editorSettled', root);
    X = {};
    // Back to the terminal, which has the keys again.
    window.dispatchEvent(new Event('focus'));
  }
  const toggle = () => (S ? close() : open());
  btn.addEventListener('click', toggle);
  atl.on('term:env', toggle);
  async function backToList() {
    if (!(await settle())) return;
    forgetFile();
    renderAll();
    view.focus();
  }
  function forgetFile() {
    clearTimeout(keysTimer);
    forgetText();
    Object.assign(S, { phase: 'picker', rel: null, orig: '', draft: '', draftBase: '', masked: null, dirty: false, locked: false, loneCR: false, notice: null, textKeys: [] });
    tellDirty();
    E('editorSettled', S.root);
    refreshShare();
  }

  // The question: Save / Don't Save / Cancel; Cancel has the focus, Esc cancels. It sits on the page itself, over the view,
  // so nothing drawn in the view meanwhile can take it away; the file is named as the strip names it (made-up folders in
  // streamer mode).
  function askUnsaved() {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.className = 'env-ask ev';
      box.innerHTML = '<div class="env-ask-box" role="alertdialog" aria-modal="true" aria-labelledby="env-ask-t">' +
        `<b id="env-ask-t">${esc(tr('env.ask.title', { name: fileTitle() }))}</b><p>${esc(tr('env.ask.text'))}</p>` +
        `<div class="env-ask-btns"><button type="button" class="ev-btn sm" data-a="discard">${esc(tr('env.dontSave'))}</button><button type="button" class="ev-btn sm" data-a="cancel">${esc(tr('common.cancel'))}</button>` +
        `<button type="button" class="ev-btn sm pri" data-a="save">${esc(tr('common.save'))}</button></div></div>`;
      const done = (a) => {
        box.remove();
        askOpen = false;
        removeEventListener('keydown', key, true);
        resolve(a);
        if (S) focusEditor();
      };
      const key = (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        done('cancel');
      };
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]');
        if (b) done(b.dataset.a);
        else if (e.target === box) done('cancel');
      });
      addEventListener('keydown', key, true);
      askOpen = true;
      document.body.appendChild(box);
      box.querySelector('[data-a="cancel"]').focus();
    });
  }

  // ---------- saving and the file changing on disk ----------
  /** Saves what the editor holds now (the buttons and Ctrl+S; the Mac's saveLive). */
  async function save(force) {
    flushLive();
    if (!S || !S.rel) return false;
    if (S.locked) {
      errorSay(tr('env.err.hardLinked'));
      return false;
    }
    const sent = S.draft;
    const { rel } = S;
    const r = await ask({ type: 'write', rel, draft: sent, orig: S.orig, crlf: S.crlf, bom: S.bom, base: force ? null : S.base }).catch(() => null);
    if (!S || S.rel !== rel) return false;
    if (r && typeof r.mtime === 'number') {
      S.base = r.mtime;
      S.orig = typeof r.text === 'string' ? r.text : sent;
      S.draftBase = S.orig.replace(/\r\n/g, '\n');
      // Text typed while it was being saved is still not saved.
      S.dirty = S.draft !== sent;
      tellDirty();
      say('saved');
      E('editorSettled', S.root);
      refreshShare();
      return true;
    }
    if (r && r.error === 'conflict') {
      S.notice = { kind: 'changedOnDisk' };
      renderTop();
      renderStat();
      return false;
    }
    if (r && r.error === 'badKey' && r.line) {
      if (window.EnvEditor) window.EnvEditor.reveal(r.line);
    }
    errorSay(words(r));
    return false;
  }
  /** Reads the file again, whatever the editor holds. */
  async function reload(force) {
    if (!S || !S.rel) return;
    const f = S.files.find((x) => x.rel === S.rel) || { rel: S.rel };
    const r = await ask({ type: 'read', rel: f.rel }).catch(() => null);
    if (!S || S.rel !== f.rel) return;
    if (!r || r.error || typeof r.text !== 'string') return errorSay(tr('env.err.unreadable'));
    // Something was typed while the file was being read: it isn't thrown away; the user picks (unless they asked to load).
    if (S.dirty && !force) {
      S.notice = { kind: 'changedOnDisk' };
      renderTop();
      renderStat();
      return;
    }
    clearTimeout(keysTimer);
    Object.assign(S, {
      orig: r.text, draft: r.text.replace(/\r\n/g, '\n'), crlf: r.crlf, bom: r.bom, base: r.mtime, locked: !!r.hardLinked || !!f.hardLinked,
      dirty: false, notice: null, masked: null, loneCR: /\r(?!\n)/.test(r.text),
    });
    S.draftBase = S.draft;
    tellDirty();
    if (streamer) await maskedNow();
    push();
    renderAll();
    E('editorSettled', S.root);
    updateKeys();
    say('reloaded');
  }
  // The file's date, looked at every 1.5 s: a change on disk (Claude, an editor, a friend's change the engine wrote)
  // reloads at once when nothing here is changed, else asks.
  let pollTimer = null;
  const startPolling = () => {
    clearInterval(pollTimer);
    pollTimer = setInterval(poll, 1500);
  };
  const stopPolling = () => clearInterval(pollTimer);
  async function poll() {
    if (!S || S.phase !== 'editor' || !S.rel || document.hidden || askOpen) return;
    const { rel } = S;
    const now = await ask({ type: 'modified', rel }).catch(() => undefined);
    if (!S || S.rel !== rel || S.phase !== 'editor') return;
    if (typeof now !== 'number') {
      if (!S.notice || S.notice.kind !== 'error' || S.notice.text !== tr('env.err.gone')) errorSay(tr('env.err.gone'));
      return;
    }
    if (Math.abs(now - S.base) <= 0.0005) return;
    if (S.dirty) {
      if (!S.notice || S.notice.kind !== 'changedOnDisk') {
        S.notice = { kind: 'changedOnDisk' };
        renderTop();
        renderStat();
      }
    } else reload(false);
  }

  // ---------- the shared env: what this folder's share says (through window.orbEnv) ----------
  let shareToken = 0;
  /** Asks the engine what the views draw (the Mac's views read EnvSync's published state): the share of this folder, an
   *  offer, the bands of the open file and of each name the text holds. All of it in one go, then drawn once. */
  async function refreshShare() {
    if (!S || !orb || !S.root) return;
    const mine = ++shareToken;
    const root = S.root;
    const rel = S.rel;
    const names = S.textKeys.slice();
    // The folder a share was linked to without asking, as streamer mode names it.
    if (streamer && snap.linkedNote && snap.linkedNote.folder) {
      const r = await ask({ type: 'shown', folders: [snap.linkedNote.folder] }).catch(() => null);
      if (S && r && r.folders) S.linkedShown = r.folders[0];
    } else if (S) S.linkedShown = null;
    try {
      const s = await orb.snapshot();
      if (s && typeof s === 'object') snap = s;
    } catch {}
    const [link, offer, shareRoot, missing] = await Promise.all([E('linkFor', root), E('offer', root), E('shareRoot', root), E('missingFiles', root)]);
    const next = { link, offer, shareRoot, missing: Array.isArray(missing) ? missing : [], rows: {}, tails: {}, dangers: [], deleted: [], held: 0, locked: false, status: null, files: {} };
    const jobs = [];
    if (rel && link) {
      jobs.push(E('hasHeld', root, rel).then((n) => (next.held = Number(n) || 0)));
      jobs.push(E('isLocked', root, rel).then((v) => (next.locked = v === true)));
      jobs.push(E('deleted', root, rel).then((l) => (next.deleted = Array.isArray(l) ? l : [])));
      jobs.push(E('statusLine', root, rel).then((l) => (next.status = typeof l === 'string' ? l : null)));
      // A dangerous name a friend set that is not in the file yet is not in the text: its band stands here.
      jobs.push(E('heldDangers', root, rel, names).then((l) => (next.dangers = Array.isArray(l) ? l : [])));
      jobs.push(rowsOf(root, rel, names).then((rows) => (next.rows = rows)));
    }
    if (S.phase === 'picker' && link) jobs.push(fileStates(root, link, next));
    await Promise.all(jobs);
    // A held dangerous name not in the text has no row yet (the rows above are the text's names): its band needs one (the Mac's sync.row).
    const extra = next.dangers.map((d) => d && d.name).filter((n) => typeof n === 'string' && !next.rows[n]);
    if (rel && link && extra.length) Object.assign(next.rows, await rowsOf(root, rel, extra));
    // The tails of what a friend changed too (the last 4 characters of their value, the engine says none under streamer mode).
    await Promise.all(Object.entries(next.rows).filter(([, i]) => i.conflict && !i.danger && !i.unwritable).map(([name]) => E('theirTail', root, rel, name).then((t) => (next.tails[name] = typeof t === 'string' ? t : null))));
    if (!S || mine !== shareToken) return;
    X = next;
    // The names of a file opened before the share was known (or typed since): looked at now.
    if (linkOf() && S.rel && S.keysFor !== S.draft) updateKeys();
    renderTop();
    renderStat();
    if (S.phase === 'picker') renderFiles();
  }
  /** The rows of the names that have something to say: a conflict, or only here. One call when the engine has it, else one per name. */
  async function rowsOf(root, rel, names) {
    if (!names.length) return {};
    const whole = await E('rowsFor', root, rel, names);
    const out = {};
    if (whole && typeof whole === 'object' && !Array.isArray(whole)) {
      for (const [name, info] of Object.entries(whole)) if (info && (info.conflict || info.local)) out[name] = info;
      return out;
    }
    await Promise.all(names.slice(0, 400).map((name) => E('row', root, rel, name).then((info) => {
      if (info && (info.conflict || info.local)) out[name] = info;
    })));
    return out;
  }
  /** For the list: which files the share has, which this folder left out, and which could still be shared. */
  async function fileStates(root, link, next) {
    const prefix = link.prefix || '';
    const rels = S.files.map((f) => f.rel);
    const paths = rels.map((rel) => (prefix ? `${prefix}/${rel}` : rel));
    const can = (await ask({ type: 'canShare', paths }).catch(() => null)) || [];
    await Promise.all(S.files.map(async (f, i) => {
      const [ignored, shared, unshare] = await Promise.all([E('isIgnored', root, f.rel), E('isShared', root, f.rel), E('canUnshareFile', root, f.rel)]);
      next.files[f.rel] = { ignored: ignored === true, shared: shared === true, canShareToo: shared !== true && ignored !== true && f.kind === 'env' && can[i] === true, canUnshare: unshare === true };
    }));
  }

  // ---------- drawing ----------
  function renderAll() {
    if (!S) return;
    renderTop();
    renderMain();
    renderStat();
  }
  const fileTitle = () => {
    if (!S || !S.rel) return S ? S.where : '';
    const f = S.files.find((x) => x.rel === S.rel);
    return f ? `${f.shownFolder ? `${f.shownFolder}/` : f.folder ? `${f.folder}/` : ''}${f.name}` : S.rel;
  };
  const linkOf = () => (X.link && X.link.share ? X.link : null);
  const me = () => snap.accountId;
  const peopleOf = (share) => [share.owner, ...(share.members || []).filter((m) => m.owner !== true)].filter(Boolean);
  const PAIRS = [[12, 3], [13, 5], [11, 3], [10, 2], [7, 6], [13, 9], [15, 7], [7, 12], [11, 6], [13, 14], [14, 12], [10, 3]];
  const hashOf = (id) => {
    let h = 5381;
    for (const ch of String(id)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
    return h;
  };
  /** One face (`.ev-av`): the picture when there is one, else the first letter on the person's two theme colours. */
  function face(p, size) {
    const [c1, c2] = PAIRS[hashOf(p.id) % PAIRS.length];
    const letter = esc(String(p.name || '?').trim().slice(0, 1).toUpperCase());
    const photo = typeof p.avatar === 'string' && /^https?:/i.test(p.avatar) ? `<img src="${esc(p.avatar)}" alt="" draggable="false" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : letter;
    return `<span class="ev-av" style="--s:${size}rem;--c1:var(--a${c1});--c2:var(--a${c2})" title="${esc(p.name || '')}">${photo}</span>`;
  }
  const faces = (people, max, size) => {
    const shown = people.slice(0, max);
    const more = people.length - shown.length;
    return `<span class="ev-faces">${shown.map((p) => face(p, size)).join('')}${more > 0 ? `<span class="more" style="--s:${size}rem">+${more}</span>` : ''}</span>`;
  };
  const btnHtml = (label, act, o = {}) => `<button type="button" class="ev-btn ${o.size || 'sm'}${o.pri ? ' pri' : ''}${o.ghost ? ' ghost' : ''}" data-act="${act}"${o.data || ''}>${o.icon ? ic(o.icon) : ''}${esc(label)}${o.kbd ? ` <span class="kbd">${esc(o.kbd)}</span>` : ''}</button>`;

  /** A band (`.ev-band`): a round icon, the words, and the actions on the right. warn = amber (a choice to make), danger =
   *  red, info = quiet. `words` is html already. */
  const band = (tone, icon, words, acts = '', label = '') => `<div class="ev-band${tone === 'danger' ? ' danger' : tone === 'info' ? ' info' : ''}" role="group"${label ? ` aria-label="${esc(label)}"` : ''}><span class="ico">${ic(icon)}</span><div class="tx">${words}</div><div class="acts">${acts}</div></div>`;
  const infoBand = (text, icon) => band('info', icon, esc(text));
  const varTag = (name) => `<span class="ev-var">${esc(name)}</span>`;

  /** A name a friend changed too (Theirs / Mine), one that can make programs run code (Apply / Don't apply), or one that
   *  can't be written. */
  function conflictBand(name, info) {
    const tone = info.danger || info.unwritable ? 'danger' : 'warn';
    const tail = X.tails[name];
    const text = info.unwritable ? tr('env.share.unwritable', { by: info.by, key: name })
      : info.danger ? tr('env.share.danger', { name: info.by, key: name })
        : tr(info.conflictDeleted ? 'env.share.conflict.deleted' : 'env.share.conflict', { name: info.by });
    const peek = !info.danger && !info.unwritable && tail ? `<span class="ev-peekval" title="${esc(tr('env.band.theirs.peek.help'))}">${esc(tr('env.band.theirs.peek', { tail }))}</span>` : '';
    const d = ` data-name="${esc(name)}"`;
    const acts = info.unwritable ? btnHtml(tr('env.share.danger.skip'), 'skip', { pri: true, data: d })
      : info.danger ? btnHtml(tr('env.share.danger.skip'), 'skip', { data: d }) + btnHtml(tr('env.share.danger.apply'), 'apply', { pri: true, data: d })
        : `<div class="ev-pair"><button type="button" data-act="theirs"${d}>${esc(tr('env.share.conflict.theirs'))}</button><button type="button" data-act="mine"${d}>${esc(tr('env.share.conflict.mine'))}</button></div>`;
    return band(tone, tone === 'danger' ? 'danger' : 'warn', `${varTag(name)}<span>${esc(text)}</span>${peek}`, acts, name);
  }

  /** The bands above the editor, the Mac's EnvBands and the editor's own. */
  function bandsHtml() {
    const out = [];
    const link = linkOf();
    if (X.offer && X.shareRoot) {
      out.push(band('warn', 'plus', esc(tr('env.share.offer', { name: X.offer.owner && X.offer.owner.name })),
        btnHtml(tr('env.share.offer.go'), 'offerGo', { pri: true }) + btnHtml(tr('env.share.offer.dismiss'), 'offerNo')));
    }
    if (snap.ended) out.push(band('warn', 'exclaim', esc(snap.ended), btnHtml(tr('common.ok'), 'endedOk')));
    if (snap.linkedNote && X.shareRoot && snap.linkedNote.root === X.shareRoot) {
      out.push(band('warn', 'check', esc(tr('env.share.linked', { folder: S.linkedShown || snap.linkedNote.folder })), btnHtml(tr('common.ok'), 'linkedOk')));
    }
    for (const p of X.missing || []) {
      out.push(band('warn', 'doc', esc(tr('env.share.err.fileMissing', { file: String(p).split('/').pop() })), btnHtml(tr('env.share.file.stopHere'), 'stopHere', { data: ` data-path="${esc(p)}"` })));
    }
    const err = link && snap.errorText && snap.errorText[link.share.id];
    if (err) out.push(band('danger', 'exclaim', esc(err)));
    if (S.phase === 'editor' && S.rel) {
      if (S.locked) out.push(band('warn', 'link', esc(tr('env.locked.banner'))));
      if (S.notice && S.notice.kind === 'changedOnDisk') {
        out.push(band('warn', 'warn', esc(tr('env.changed.banner')), btnHtml(tr('env.loadDisk'), 'loadDisk') + btnHtml(tr('env.keepMine'), 'keepMine', { pri: true })));
      }
      if (link) {
        if (X.held > 0) {
          const people = peopleOf(link.share).filter((p) => p.id !== me());
          out.push(band('info', 'clock', `${people.length ? faces(people, 2, 1.25) : ''}<span>${esc(tr('env.share.held', { count: X.held }))}</span>`,
            btnHtml(tr('env.band.held.save'), 'save', { size: 'xs', kbd: 'Ctrl+S' })));
        }
        if (X.locked) out.push(infoBand(tr('env.share.err.fileLocked', { file: S.rel.split('/').pop() }), 'lock'));
        const inFile = new Set(S.textKeys);
        for (const d of X.dangers || []) {
          if (inFile.has(d.name)) continue;
          const info = X.rows[d.name];
          if (info) out.push(conflictBand(d.name, info));
        }
      }
      if (S.loneCR) out.push(infoBand(tr('env.text.loneCR'), 'warn'));
      if (link) {
        // The names the text holds: one a friend changed too, one that can make programs run code or can't be written, and
        // the names that stay only here.
        const infos = S.textKeys.map((k) => [k, X.rows[k]]).filter(([, i]) => i);
        for (const [k, i] of infos) if (i.conflict) out.push(conflictBand(k, i));
        const mineOnly = infos.filter(([, i]) => i.local).map(([k]) => k);
        if (mineOnly.length) out.push(infoBand(tr('env.text.onlyMe.w', { names: mineOnly.join(', ') }), 'lock'));
      }
      out.push(deletedHtml());
    }
    return out.join('');
  }
  let showDeleted = false;
  /** Under the bands: what was deleted in the last 14 days, with Restore. */
  function deletedHtml() {
    const list = X.deleted || [];
    if (!list.length) return '';
    let h = `<div class="env-deleted"><div class="env-deleted-h"><span>${esc(tr('env.share.deleted.summary', { count: list.length }))}</span>${btnHtml(showDeleted ? tr('common.close') : tr('env.share.deleted.show'), 'deletedToggle', { size: 'xs', ghost: true })}</div>`;
    if (showDeleted) {
      for (const d of list) {
        const at = d.at ? ago(new Date(d.at).getTime()) : '';
        h += `<div class="env-deleted-r"><b>${esc(d.name)}</b><span>${esc(d.by || '')}${at ? ` · ${esc(at)}` : ''}</span><i></i>${btnHtml(tr('env.share.deleted.restore'), 'restore', { size: 'xs', data: ` data-name="${esc(d.name)}" data-v="${Number(d.version) || 0}"` })}</div>`;
      }
    }
    return `${h}</div>`;
  }

  function stripHtml() {
    const editorOpen = S.phase === 'editor' && S.rel;
    const link = editorOpen || S.phase === 'picker' ? linkOf() : null;
    const title = editorOpen ? fileTitle() : S.where;
    let h = `<div class="ev-strip">${btnHtml(tr('env.strip.terminal'), 'leave', { icon: 'back', data: ` title="${esc(tr('env.strip.back.w'))}"` }).replace('class="ev-btn', 'class="ev-btn back')}`;
    if (editorOpen && S.hasList) h += btnHtml(tr('env.strip.files'), 'files', { icon: 'list', data: ` title="${esc(tr('env.strip.files.help'))}"` }).replace('class="ev-btn', 'class="ev-btn back');
    h += `<span class="file"><span class="k">${esc(tr('env.editor.strip.env'))} ·</span><span class="path">${esc(title)}</span>${S.dirty ? `<span class="dirty" title="${esc(tr('env.unsaved'))}" aria-label="${esc(tr('env.unsaved'))}"></span>` : ''}</span><span class="sp"></span>`;
    if (streamer) h += `<span class="ev-sync" title="${esc(tr('env.hidden.help'))}">${ic('eyeoff')}${esc(tr('env.hidden'))}</span>`;
    if (link && editorOpen) {
      const off = snap.online === false;
      h += `<span class="ev-sync${off ? ' off' : ''}" role="status">${ic(off ? 'off' : snap.syncing ? 'sync' : 'check')}${esc(tr(off ? 'env.editor.sync.offline' : snap.syncing ? 'env.share.syncing' : 'env.share.synced'))}</span>`;
    }
    if (editorOpen || S.phase === 'picker') {
      const l = linkOf();
      if (l) {
        const names = peopleOf(l.share).filter((p) => p.id !== me()).map((p) => p.name);
        h += `<button type="button" class="ev-share" data-act="share" title="${esc(tr('env.share.button.shared.help', { names: names.join(', ') }))}" aria-label="${esc(tr('env.share.button'))}">${faces(peopleOf(l.share), 3, 1.375)}<span class="lbl">${esc(tr('env.share.button'))}</span></button>`;
      } else {
        h += `<button type="button" class="ev-share new" data-act="share" title="${esc(tr('env.share.button.help'))}" aria-label="${esc(tr('env.share.button'))}">${ic('plus')}${esc(tr('env.share.button'))}</button>`;
      }
    }
    return `${h}</div>`;
  }
  function renderTop() {
    if (!S) return;
    // A button of the strip or a band that had the focus keeps it through the redraw (its index among the buttons).
    const active = document.activeElement && top.contains(document.activeElement) ? [...top.querySelectorAll('button')].indexOf(document.activeElement) : -1;
    const bands = bandsHtml();
    top.innerHTML = stripHtml() + (bands ? `<div class="ev-tray">${bands}</div>` : '');
    if (active >= 0) top.querySelectorAll('button')[active]?.focus();
  }
  function renderStat() {
    if (!S) return;
    const editorOpen = S.phase === 'editor' && S.rel;
    stat.hidden = !editorOpen;
    edwrap.hidden = !editorOpen;
    if (!editorOpen) return;
    const n = S.notice;
    let tail;
    if (n && n.kind === 'saved') tail = `<span class="ok">${ic('check')}${esc(tr('env.status.saved'))}</span>`;
    else if (n && n.kind === 'reloaded') tail = `<span class="acc">${ic('sync')}${esc(tr('env.status.reloaded'))}</span>`;
    else if (n && n.kind === 'error') tail = `<span class="err">${ic('exclaim')}${esc(n.text)}</span>`;
    else if (X.status) tail = `<span class="acc">${esc(X.status)}</span>${btnHtml(tr('env.share.undo'), 'undo', { size: 'xs', icon: 'undo' })}`;
    else if (linkOf() && (snap.online === false || snap.syncing)) tail = `<span class="${snap.online === false ? 'warnc' : ''}">${esc(tr(snap.online === false ? 'env.share.offline' : 'env.share.syncing'))}</span>`;
    else tail = `<span>${esc(tr('env.status.hint.w'))}</span>`;
    stat.innerHTML = `<span class="num">${esc(tr('env.status.cursor', { line: S.line, col: S.col }))}</span><span class="sp"></span>${tail}`;
  }

  function renderMain() {
    if (!S) return;
    const editorOpen = S.phase === 'editor' && S.rel;
    edwrap.hidden = !editorOpen;
    pane.hidden = !!editorOpen;
    if (editorOpen) return;
    if (S.phase === 'scanning') {
      pane.innerHTML = `<div class="env-center">${ic('glass')}<p>${esc(tr('env.scanning'))}</p></div>`;
    } else if (S.phase === 'empty') {
      pane.innerHTML = `<div class="env-center">${ic('doc')}<b>${esc(tr('env.empty.title'))}</b><p>${esc(tr('env.empty.detail1.w'))}</p><p>${esc(tr('env.empty.detail2.w'))}</p></div>`;
    } else if (S.phase === 'picker') renderPicker();
  }

  // ---------- the list (several files): type to filter, ↑↓ ↩ ----------
  let composingFilter = false;
  const shown = () => {
    const q = S.query.trim().toLowerCase();
    return q ? S.files.filter((f) => `${f.folder}/${f.name}`.toLowerCase().includes(q)) : S.files;
  };
  function renderPicker() {
    pane.innerHTML = `<div class="env-filter-row">${ic('glass')}<input class="env-q" type="text" spellcheck="false" autocomplete="off" placeholder="${esc(tr('env.filter.placeholder', { count: S.files.length }))}" aria-label="${esc(tr('env.filter.aria'))}" value="${esc(S.query)}"><span class="env-hint">${esc(tr('env.picker.hint'))}</span></div>` +
      '<div class="env-files" role="listbox"></div>';
    const q = pane.querySelector('.env-q');
    const typedFilter = () => {
      S.query = q.value;
      S.selection = 0;
      renderFiles();
    };
    q.addEventListener('input', (e) => !e.isComposing && typedFilter());
    q.addEventListener('compositionstart', () => (composingFilter = true));
    q.addEventListener('compositionend', () => {
      composingFilter = false;
      typedFilter();
    });
    renderFiles();
    q.focus();
  }
  function renderFiles() {
    const box = pane.querySelector('.env-files');
    if (!box || !S) return;
    const list = shown();
    if (!list.length) {
      box.innerHTML = `<div class="env-center">${ic('glass')}<p>${esc(tr('env.noMatch', { query: S.query }))}</p></div>`;
      return;
    }
    const rootName = (S.where.split(/[\\/]/).filter(Boolean).pop()) || S.where;
    let h = '';
    list.forEach((f, i) => {
      if (i === 0 || list[i - 1].folder !== f.folder) {
        const n = list.filter((x) => x.folder === f.folder).length;
        const name = f.folder ? f.shownFolder || f.folder : rootName;
        h += `<div class="env-group">${ic('folder')}<b>${esc(f.folder ? name : tr('env.group.thisFolder', { name }))}</b><i>${n}</i></div>`;
      }
      const st = X.files && X.files[f.rel];
      const badges = (f.kind === 'template' ? `<span class="env-badge">${esc(tr('env.badge.template'))}</span>` : f.kind === 'envrc' ? '<span class="env-badge">direnv</span>' : '')
        + (f.hardLinked ? `<span class="env-badge">${esc(tr('env.badge.hardLink'))}</span>` : '')
        + (st ? (st.ignored ? `<span class="env-badge">${esc(tr('env.share.file.notHere'))}</span>` : st.shared ? `<span class="env-badge">${esc(tr('env.share.file.shared'))}</span>` : st.canShareToo ? `<span class="env-badge">${esc(tr('env.share.file.notShared'))}</span>` : '') : '');
      const act = st && st.ignored ? btnHtml(tr('env.share.file.syncAgain'), 'syncAgain', { size: 'xs', pri: true, data: ` data-rel="${esc(f.rel)}"` })
        : st && st.canShareToo ? btnHtml(tr('env.share.file.shareToo'), 'shareToo', { size: 'xs', pri: true, data: ` data-rel="${esc(f.rel)}"` }) : '';
      h += `<div class="env-row"><div class="env-file${i === S.selection ? ' sel' : ''}${f.kind === 'template' ? ' tpl' : ''}" data-i="${i}" role="option" aria-selected="${i === S.selection}" aria-label="${esc(tr(f.kind === 'template' ? 'env.file.a11y.template' : 'env.file.a11y', { name: f.name, count: f.keys ?? 0 }))}">` +
        `${ic(f.kind === 'template' ? 'doc' : f.kind === 'envrc' ? 'term' : 'doc')}<b>${esc(f.name)}</b>${badges}<span class="env-sp"></span>` +
        `<small>${esc(tr('env.variables', { count: f.keys ?? 0 }))}</small><small class="ago">${esc(ago(f.mtime))}</small></div>${act}</div>`;
    });
    if (S.truncated) h += `<p class="env-note">${esc(tr('env.truncated', { max: 100 }))}</p>`;
    box.innerHTML = h;
  }

  // ---------- clicks ----------
  const rowName = (el) => el.dataset.name;
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (b && S) return act(b.dataset.act, b);
    const file = e.target.closest('.env-file');
    if (file && S) {
      const f = shown()[Number(file.dataset.i)];
      if (f) load(f);
    }
    document.querySelector('.env-menu')?.remove();
  });
  async function act(a, el) {
    const root = S.root;
    const rel = S.rel;
    const after = (p) => Promise.resolve(p).then(() => refreshShare());
    switch (a) {
      case 'leave': return close();
      case 'files': return backToList();
      case 'share': return void ask({ type: 'share' }).catch(() => {});
      case 'save': return save(false);
      case 'loadDisk': return reload(true);
      case 'keepMine': return save(true);
      case 'theirs': return after(E('resolve', root, rel, rowName(el), true));
      case 'mine': return after(E('resolve', root, rel, rowName(el), false));
      case 'apply': return after(E('resolve', root, rel, rowName(el), true));
      case 'skip': return after(E('skipDanger', root, rel, rowName(el)));
      case 'offerGo': return after(E('openLinkWindow', X.offer, X.shareRoot));
      case 'offerNo': return after(E('dismissOffer', X.offer && X.offer.id, X.shareRoot));
      case 'endedOk': return after(E('clearEnded'));
      case 'linkedOk': return after(E('clearLinkedNote'));
      case 'stopHere': return after(E('stopSyncingHere', root, el.dataset.path));
      case 'undo': return after(E('undoApplied'));
      case 'restore': return after(E('restore', root, rel, rowName(el), Number(el.dataset.v) || 0));
      case 'syncAgain': return after(E('syncHereAgain', root, el.dataset.rel));
      case 'shareToo': return after(E('shareFile', root, el.dataset.rel));
      case 'deletedToggle':
        showDeleted = !showDeleted;
        return renderTop();
      default:
    }
  }
  // Right click on a shared file in the list: stop sharing it (when this account may).
  view.addEventListener('contextmenu', (e) => {
    const file = e.target.closest('.env-file');
    if (!S || !file) return;
    const f = shown()[Number(file.dataset.i)];
    const st = f && X.files && X.files[f.rel];
    document.querySelector('.env-menu')?.remove();
    if (!st || !st.shared || !st.canUnshare) return;
    e.preventDefault();
    const menu = document.createElement('div');
    menu.className = 'env-menu ev';
    menu.innerHTML = `<button type="button" class="ev-btn sm">${esc(tr('env.share.file.unshare'))}</button>`;
    menu.style.left = `${Math.min(e.clientX, innerWidth - 220)}px`;
    menu.style.top = `${Math.min(e.clientY, innerHeight - 50)}px`;
    menu.querySelector('button').addEventListener('click', () => {
      menu.remove();
      E('unshareFile', S.root, f.rel).then(() => refreshShare());
    });
    document.body.appendChild(menu);
  });
  // The editor loses nothing when the view is behind a question or a menu; the window coming back puts the keys in it.
  addEventListener('focus', () => S && setTimeout(() => S && !askOpen && !view.contains(document.activeElement) && focusEditorOrFirst(), 0));
  function focusEditorOrFirst() {
    if (S.phase === 'editor' && S.rel) return focusEditor();
    (pane.querySelector('.env-q') || top.querySelector('[data-act="leave"]') || view).focus();
  }

  // ---------- keys: the view has them while it is open ----------
  // A key press as a combo, as terminal.js and the app's menu read it (shortcuts.js comboOf): the key where it is on the
  // keyboard, whatever the layout types there (Ctrl+S is Ctrl+S on a Russian layout too, and the close keys never slip
  // through to the menu, which would close the window without asking), or what it types when it comes without a place
  // (SendKeys, Remote Desktop, the on-screen keyboard give no scan code).
  const NAMED = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', PageUp: 'pageup', PageDown: 'pagedown',
    Home: 'home', End: 'end', Enter: 'return', NumpadEnter: 'return', Tab: 'tab', Space: 'space', Insert: 'insert', Delete: 'delete',
    Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',',
    Period: '.', Slash: '/', Backquote: '`', NumpadAdd: 'plus', NumpadSubtract: 'numsub', Escape: 'esc',
  };
  const SHIFTED = { '+': '=', _: '-', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`',
    '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };
  const typedKey = (k) => {
    if (!k) return null;
    if (k.length === 1) {
      const c = SHIFTED[k] || k.toLowerCase();
      return /^[a-z0-9]$/.test(c) || Object.values(NAMED).includes(c) ? c : null;
    }
    const m = /^F([1-9]|1[0-9]|2[0-4])$/.exec(k);
    return m ? `f${m[1]}` : k === ' ' ? 'space' : NAMED[k] || null;
  };
  const comboOf = (e) => {
    const c = e.code || '';
    let m;
    const key = (m = /^Key([A-Z])$/.exec(c)) ? m[1].toLowerCase()
      : (m = /^(?:Digit|Numpad)([0-9])$/.exec(c)) ? m[1]
        : (m = /^F([1-9]|1[0-9]|2[0-4])$/.exec(c)) ? `f${m[1]}` : NAMED[c] || typedKey(e.key);
    return key ? [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', key].filter(Boolean).join('+') : '';
  };
  addEventListener('keydown', (e) => {
    // An IME's keys are its own while it composes (229: the key went to it).
    if (!S || askOpen || e.isComposing || e.keyCode === 229) return;
    const combo = comboOf(e);
    const inEditor = !!(e.target.closest && e.target.closest('#env-edwrap'));
    // Esc: the editor has its own first (closing Find, ending a multi-cursor; what it doesn't use comes back as a message
    // and the keyboard goes to the view), then back to the terminal. The close keys (Ctrl+W) go back too, whatever the swap.
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (inEditor) return;
      e.preventDefault();
      e.stopPropagation();
      const menu = document.querySelector('.env-menu');
      if (menu) return menu.remove();
      const field = e.target.closest && e.target.closest('#env input');
      if (field && !field.classList.contains('env-q')) return field.blur();
      return close();
    }
    if (closeKeys && combo === closeKeys) {
      e.preventDefault();
      e.stopPropagation();
      return close();
    }
    if (combo === 'ctrl+s') {
      e.preventDefault();
      e.stopPropagation();
      if (S.phase === 'editor') save(false);
      return;
    }
    if (inEditor) return;
    if (S.phase === 'picker') {
      const list = shown();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        S.selection = Math.min(list.length - 1, Math.max(0, S.selection + (e.key === 'ArrowDown' ? 1 : -1)));
        pane.querySelectorAll('.env-file').forEach((el) => {
          const on = Number(el.dataset.i) === S.selection;
          el.classList.toggle('sel', on);
          el.setAttribute('aria-selected', String(on));
          if (on) el.scrollIntoView({ block: 'nearest' });
        });
      } else if (e.key === 'Enter' && list[S.selection] && !(e.target.closest && e.target.closest('button'))) {
        e.preventDefault();
        load(list[S.selection]);
      }
    }
  }, true);
  // Ending the terminal with unsaved changes asks first.
  document.getElementById('end')?.addEventListener('click', async (e) => {
    flushLive();
    if (!S || !S.dirty || S.locked) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (await settle()) {
      if (S) {
        S.dirty = false;
        tellDirty();
      }
      atl.send('term:end');
    }
  }, true);

  // The app's way in (main.js): settle() before it ends this terminal, dirty() to know whether it needs to.
  window.EnvView = { isOpen: () => !!S, toggle, close, settle, dirty: () => !!(S && S.dirty && !S.locked) };
})();
