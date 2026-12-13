'use strict';
// The env button's line from a terminal window's page (pages/env.js) to its folder's env files (envfiles.js): the Mac's
// EnvModel file side (EnvView.swift) over IPC. The page names a file only by its path below the terminal's folder and
// gets back its text for the editor (Monaco, the web folder's env-editor.html/js); envfiles.js checks the path again on
// every read and write. What a file holds goes to the page of the window it was asked from and to the clipboard when the
// user copies, nowhere else: never logged, never in an error's text, never given to the AI tools (the env view is a page
// of its own, not the terminal's text).
const { pathToFileURL } = require('url');
const envFiles = require('./envfiles');
const { t } = require('./i18n');

const MAX = envFiles.MAX_SIZE;

// Why a read or write didn't happen, in the Mac's words (EnvModel.words); never what the file holds.
const WORD_CODES = ['notAllowed', 'notText', 'tooBig', 'readOnly', 'hardLinked', 'conflict', 'busy', 'denied', 'failed'];
const fail = (e) => {
  const code = e && WORD_CODES.includes(e.code) ? e.code : 'failed';
  return { error: code, words: t(`env.err.${code}`) };
};

// What the page sends is never cut short to fit: a text too long to be a 1 MB file is refused (tooBig), as the file is.
const str = (v) => (typeof v === 'string' ? v : '');
const relOf = (v) => (typeof v === 'string' && v.length <= 1024 ? v : '');
const tooBig = () => new envFiles.EnvError('tooBig');
const bytes = (s) => Buffer.byteLength(s, 'utf8');
const count = (s, ch) => s.split(ch).length - 1;

/** The line end of each physical line these lines are written as (a multi-line value takes its first line's), the Mac's
 *  EnvModel.eols: the last line of a file with no final newline has none of its own, so it takes the file's main one. */
function eolsOf(lines, finalNewline, crlf) {
  const main = crlf ? '\r\n' : '\n';
  const out = [];
  lines.forEach((l, i) => {
    const eol = !l.eol || (!finalNewline && i === lines.length - 1) ? main : l.eol;
    for (let n = count(envFiles.serialize(l), '\n') + 1; n > 0; n--) out.push(eol);
  });
  return out;
}

/**
 * What was typed becomes the file's text, each line written back as typed (the Mac's EnvModel.applyDraft): a line nobody
 * touched keeps its own line end; a new or changed one takes the file's. `orig` is the file as it was read or last saved,
 * `draft` the editor's text (\n only). Nothing typed: the file as it was.
 */
async function applied(orig, draft, crlf) {
  const base = orig.replace(/\r\n/g, '\n');
  if (draft === base) return orig;
  const old = base.split('\n');
  const now = draft.split('\n');
  const finalNewline = !orig || orig.endsWith('\n');
  const baseEols = eolsOf(await envFiles.parseText(orig), finalNewline, crlf);
  const known = baseEols.length === Math.max(0, old.length - 1) || baseEols.length === old.length;
  let pre = 0;
  while (pre < old.length && pre < now.length && old[pre] === now[pre]) pre++;
  let suf = 0;
  while (suf < old.length - pre && suf < now.length - pre && old[old.length - 1 - suf] === now[now.length - 1 - suf]) suf++;
  const main = crlf ? '\r\n' : '\n';
  let out = '';
  for (let i = 0; i < now.length; i++) {
    if (i === now.length - 1) {
      out += now[i];
      break;
    }
    let eol = main;
    if (known) {
      if (i < pre && i < baseEols.length) eol = baseEols[i];
      else if (i >= now.length - suf) {
        const j = old.length - (now.length - i);
        if (j >= 0 && j < baseEols.length) eol = baseEols[j];
      }
    }
    out += now[i] + eol;
  }
  return out;
}

/** A line written like NAME=value whose NAME can't be one (`1KEY=x`, `=secret`): the first, with its line number
 *  (the Mac's EnvModel.badAssignment). */
function badAssignment(lines) {
  let n = 1;
  for (const l of lines) {
    const at = n;
    n += count(l.raw, '\n') + 1;
    if (l.kind !== 'other') continue;
    const line = l.raw.trim();
    const eq = line.indexOf('=');
    if (line.startsWith('#') || eq < 0) continue;
    let name = line.slice(0, eq).trim();
    if (name.startsWith('export ')) name = name.slice(7).trim();
    if (/[ \t]/.test(name) || envFiles.isKey(name)) continue;
    return { line: at, key: name };
  }
  return null;
}

/** The file as it is drawn in streamer and party mode (the Mac's EnvModel.maskedDisplay): names, `=`, `export` and blank
 *  lines show; a value, a comment, a trailing comment and any other line are dots. Only for the editor to show. */
async function masked(text) {
  const dots = '•••••••••';
  const lines = await envFiles.parseText(text.replace(/\r\n/g, '\n'));
  const out = lines.map((l) => {
    if (l.kind === 'blank') return l.raw;
    if (l.kind === 'pair') {
      const body = (l.export ? 'export ' : '') + l.key + (l.sep || '=') + dots;
      return l.enabled === false ? '# ' + body : body;
    }
    return dots;
  });
  return out.join('\n') + (text.endsWith('\n') ? '\n' : '');
}

/**
 * `chatOf(event)`: the terminal window an IPC came from, [id, chat] (main.js); `rootOf([id, chat])`: the folder its env
 * view looks at (main.js's termCwd: where its shell is now, else where it started); `streamer`: the dashboard's streamer
 * mode (made-up folder names); `tildify`: a path as the strip shows it; `native` (envnative.js): the copy kept out of
 * Clipboard History and the save that keeps a file's permissions, `clipboard` the plain copy when it can't; `web`: the
 * web folder, where the editor's page and Monaco are (the page loads them from there). `onState(found)`: the view
 * opened or closed, or its changes not saved came or went (c.envOpen, c.envDirty). `onShare(root, title)`: the Share
 * button (envview.js).
 */
function createEnvBridge({ ipcMain, chatOf, clipboard, streamer, tildify, home, rootOf, native = null, web = '', onState = () => {}, onShare = () => {} }) {
  const rootFor = rootOf || ((found) => found[1].cwd || home);
  // The folder each page's view lists, fixed then (by the page's webContents): its reads, writes and looks at the disk use
  // that one, wherever the shell has gone since. A page that hasn't listed has none, and is refused.
  const roots = new WeakMap();
  const shownFolder = (folder) => (streamer.on && folder ? folder.split('/').map((p) => streamer.fake('project', p)).join('/') : folder);
  const shownWhere = (root) => (streamer.on ? streamer.folder(root) : tildify(root));
  ipcMain.handle('term:env', async (e, q) => {
    const found = chatOf(e);
    const page = e && e.sender;
    if (!found || !q || typeof q !== 'object' || !page || typeof page !== 'object') throw new Error('refused');
    const c = found[1];
    const root = roots.get(page);
    switch (q.type) {
      // Where the editor's page and Monaco are (the page loads them as the Mac's web view loads env-editor.html).
      case 'web':
        return web ? pathToFileURL(web).href.replace(/\/?$/, '/') : null;
      // The env files under the terminal's folder, its subprojects' too, grouped and ordered (EnvFiles.discover).
      case 'list': {
        const at = rootFor(found);
        roots.set(page, at);
        // The helper is built while the user looks, so the first copy or save doesn't wait for it.
        if (native) native.prepare();
        const l = await envFiles.discover(at);
        return {
          files: l.files.map((f) => ({ ...f, shownFolder: shownFolder(f.folder) })),
          truncated: l.truncated,
          where: shownWhere(at),
          // The folder the engine knows this view by (the shared env's calls); the page never shows it.
          root: at,
        };
      }
      // The folder names as the strip and the list show them now (streamer mode switched since the list).
      case 'shown': {
        if (!root) return null;
        const folders = Array.isArray(q.folders) ? q.folders.slice(0, 1000).map(str) : [];
        return { folders: folders.map(shownFolder), where: shownWhere(root) };
      }
      // A file's text for the editor.
      case 'read': {
        if (!root) return fail({ code: 'notAllowed' });
        try {
          const r = await envFiles.readText(relOf(q.rel), root);
          return { text: r.text, crlf: r.crlf, bom: r.bom, mtime: r.mtime, hardLinked: r.hardLinked };
        } catch (err) {
          return fail(err);
        }
      }
      // Saves what was typed: `draft` is the editor's text, `orig` the file as it was read or last saved (`base` the mtime
      // it had; null overwrites). Every enabled variable needs a valid name, and a line written like one needs it too.
      case 'write': {
        if (!root) return fail({ code: 'notAllowed' });
        const orig = str(q.orig);
        const draft = str(q.draft);
        if (bytes(orig) > MAX || bytes(draft) > 2 * MAX) return fail(tooBig());
        let text;
        let lines;
        try {
          text = await applied(orig, draft, q.crlf === true);
          if (bytes(text) + envFiles.bomBytes(envFiles.cleanBom(q.bom)) > MAX) throw tooBig();
          lines = await envFiles.parseText(text);
        } catch (err) {
          return fail(err);
        }
        const wrong = badAssignment(lines);
        if (wrong) {
          const message = wrong.key ? t('env.err.badName.w', { key: wrong.key.slice(0, 80) }) : t('env.err.noName');
          return { error: 'badKey', line: wrong.line, words: t('env.err.line', { line: wrong.line, message }) };
        }
        const bad = lines.find((l) => l.kind === 'pair' && !envFiles.isKey(l.key));
        if (bad) return { error: 'badKey', words: bad.key ? t('env.err.badName.w', { key: bad.key.slice(0, 80) }) : t('env.err.noName') };
        try {
          return { mtime: await envFiles.write(text, envFiles.cleanBom(q.bom), relOf(q.rel), root, typeof q.base === 'number' ? q.base : null, native), text };
        } catch (err) {
          return fail(err);
        }
      }
      // The names the text holds (the share bands look at them), first of each.
      case 'keys': {
        const text = str(q.text);
        if (bytes(text) > 2 * MAX) return { keys: [] };
        try {
          const seen = new Set();
          for (const l of await envFiles.parseText(text.replace(/\r\n/g, '\n'))) if (l.kind === 'pair' && l.key) seen.add(l.key);
          return { keys: [...seen] };
        } catch {
          return { keys: [] };
        }
      }
      // Which of these share paths (a file's path below the share's root) the API takes.
      case 'canShare':
        return Array.isArray(q.paths) ? q.paths.slice(0, 1000).map((p) => envFiles.canShare(p)) : [];
      // The text as streamer and party mode draw it, every value hidden.
      case 'masked': {
        const text = str(q.text);
        if (bytes(text) > 2 * MAX) return fail(tooBig());
        try {
          return { text: await masked(text) };
        } catch (err) {
          return fail(err);
        }
      }
      // When the file last changed (the page's 1.5 s look), null when it's gone.
      case 'modified':
        return root ? envFiles.modified(relOf(q.rel), root) : null;
      // Whether the page holds changes not saved (main.js asks it before a terminal ends or the app quits).
      case 'dirty':
        c.envDirty = q.on === true;
        onState(found);
        return true;
      // Whether the view is over the terminal (the env button of the window's bar over a split shows it pressed).
      case 'open':
        c.envOpen = q.on === true;
        onState(found);
        return true;
      // The Share button: the sheet, or the manage view, or "sign in" (the Mac's EnvSync.openShare, envview.js).
      case 'share':
        if (!root) return false;
        onShare(root);
        return true;
      // To the clipboard, plain text: what the editor copied; kept out of Clipboard History and the cloud clipboard when
      // the helper can, else an ordinary copy.
      case 'copy': {
        const text = str(q.text);
        if (text.length > 2 * MAX) return fail(tooBig());
        if (native && (await native.copy(text))) return true;
        clipboard.writeText(text);
        return true;
      }
      default:
        throw new Error('unknown request');
    }
  });
}

module.exports = { createEnvBridge };
