'use strict';
// Photos and videos sent with feedback (web/cloud.js, the feedback window), the Mac's FeedbackFiles.swift. The page picks,
// pastes (Ctrl+V, read here in the key press: pasteKey) and drops files on the window (preload.js hands the dropped files'
// paths straight here, never to the page); each file is checked here (type, first bytes, 10 MB a photo, 50 MB a video, 4
// files with 1 video at most, the same picture twice by its SHA-256), gets a small picture (a JPEG data: URL of at most
// 96 KB; a video's poster from Windows' own thumbnails) and goes to the page as what it is under an opaque ref: the path
// stays here. The big view reads a held file from orbiterm-fbk://file/<ref> (with Range). On send the API checks the list and
// signs one upload per file, the bytes go straight to the storage from here with their progress, and the API looks at what
// arrived. Nothing here logs a file's bytes or the feedback's text.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { fileURLToPath } = require('url');
const i18n = require('./i18n');
const { cleanName } = require('./attachments');

const MB = 1024 * 1024;
// The API's limits (a photo, a video; files and videos per feedback), checked here first so a file that can't go is said
// at once, before anything is sent.
const LIMIT = { image: 10 * MB, video: 50 * MB };
const MAX_FILES = 4;
const MAX_VIDEOS = 1;
// The only types taken, by extension; the first bytes must agree.
const TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};
const MIMES = new Set(Object.values(TYPES));
const HEAD = 16;
// The longest side of the small pictures sent to the page (a tile is 6.5rem, drawn at 2x), and the most one may weigh.
const THUMB = 400;
const THUMB_MAX = 96 * 1024;
// Above this many pixels a photo gets no small picture (making one could decode it whole), as on the Mac.
const THUMB_PIXELS = 60_000_000;
// At most this many files are looked at from one pick, paste or drop.
const AT_ONCE = 20;

const kindOf = (mime) => (mime.startsWith('video/') ? 'video' : 'image');
const ext = (name) => path.extname(String(name || '')).slice(1).toLowerCase();
const at = (b, off, s) => b.length >= off + s.length && b.toString('latin1', off, off + s.length) === s;

/** Whether the first bytes are the type `mime` says. */
function magicOk(mime, b) {
  switch (mime) {
    case 'image/png':
      return b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/jpeg':
      return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/webp':
      return at(b, 0, 'RIFF') && at(b, 8, 'WEBP');
    case 'image/gif':
      return at(b, 0, 'GIF87a') || at(b, 0, 'GIF89a');
    case 'video/mp4':
      return at(b, 4, 'ftyp');
    case 'video/quicktime':
      // Old QuickTime files start with an atom other than ftyp.
      return ['ftyp', 'moov', 'mdat', 'wide', 'free'].some((a) => at(b, 4, a));
    case 'video/webm':
      return b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    default:
      return false;
  }
}

/** A file as the API will take it: { mime, kind }, or { error: 'bad_type' | 'empty' | 'too_big', kind?, limit? }. */
function check(name, size, head) {
  const mime = TYPES[ext(name)];
  if (!mime) return { error: 'bad_type' };
  const kind = kindOf(mime);
  if (!size) return { error: 'empty' };
  if (size > LIMIT[kind]) return { error: 'too_big', kind, limit: LIMIT[kind] };
  if (!magicOk(mime, head)) return { error: 'bad_type' };
  return { mime, kind };
}

/** Whether one more file of `kind` fits beside `have` (kinds already added): ≤ 4 files, ≤ 1 video. */
function fits(have, kind) {
  if (have.length >= MAX_FILES) return false;
  return kind !== 'video' || have.filter((k) => k === 'video').length < MAX_VIDEOS;
}

/** A file as it is now: { size, head } (its first 16 bytes), null when it isn't a regular file or can't be read. A file
 *  that ends early (emptied since) gives the bytes it has, not a failed read (the Mac's end-of-file fix). */
async function facts(p) {
  try {
    const st = await fs.promises.stat(p);
    if (!st.isFile()) return null;
    if (!st.size) return { size: 0, head: Buffer.alloc(0) };
    const fh = await fs.promises.open(p, 'r');
    try {
      const b = Buffer.alloc(HEAD);
      const { bytesRead } = await fh.read(b, 0, HEAD, 0);
      return { size: st.size, head: b.subarray(0, bytesRead) };
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** `facts` checked: { size, mime, kind } or { error, … }. */
function look(name, f) {
  if (!f) return { error: 'read' };
  const c = check(name, f.size, f.head);
  return c.error ? c : { ...c, size: f.size };
}

/** The SHA-256 of a file read in 1 MB chunks, never more than `limit` bytes: { sha, size } or { error: 'too_big' | 'read' }. */
async function hashFile(p, limit) {
  const h = crypto.createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of fs.createReadStream(p, { highWaterMark: MB })) {
      size += chunk.length;
      if (size > limit) return { error: 'too_big' };
      h.update(chunk);
    }
  } catch {
    return { error: 'read' };
  }
  return { sha: h.digest('hex'), size };
}

// ---------- what the page shows of a file: its size in pixels, a video's length (the Mac's ImageIO and AVFoundation) ----------

/** The EXIF orientation in a JPEG's APP1 segment (its content after the length), 0 when it says none. */
function exifOrientation(seg) {
  if (seg.length < 14 || seg.toString('latin1', 0, 6) !== 'Exif\0\0') return 0;
  const t = seg.subarray(6);
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (o >= 0 && o + 2 <= t.length ? (le ? t.readUInt16LE(o) : t.readUInt16BE(o)) : 0);
  const u32 = (o) => (o >= 0 && o + 4 <= t.length ? (le ? t.readUInt32LE(o) : t.readUInt32BE(o)) : 0);
  const ifd = u32(4);
  const n = u16(ifd);
  for (let i = 0; i < n && i < 256; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return 0;
}

/** A JPEG's size from its frame header, read marker by marker (nothing decoded); EXIF orientations 5-8 turn it a quarter. */
async function jpegSize(fh) {
  let pos = 2, orient = 0;
  const m4 = Buffer.alloc(4);
  for (let i = 0; i < 512; i++) {
    const { bytesRead } = await fh.read(m4, 0, 4, pos);
    if (bytesRead < 2 || m4[0] !== 0xff) return null;
    const m = m4[1];
    if (m === 0xff) {
      pos += 1;
      continue;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
      pos += 2;
      continue;
    }
    if (m === 0xd9 || m === 0xda || bytesRead < 4) return null;
    const len = m4.readUInt16BE(2);
    if (len < 2) return null;
    if (m === 0xe1 && !orient && len > 16) {
      const seg = Buffer.alloc(len - 2);
      await fh.read(seg, 0, seg.length, pos + 4);
      orient = exifOrientation(seg);
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const s = Buffer.alloc(5);
      const r = await fh.read(s, 0, 5, pos + 4);
      if (r.bytesRead < 5) return null;
      const h = s.readUInt16BE(1), w = s.readUInt16BE(3);
      return orient >= 5 && orient <= 8 ? { w: h, h: w } : { w, h };
    }
    pos += 2 + len;
  }
  return null;
}

/** A photo's size in pixels from its header: { w, h } or null. */
async function imageSize(p, mime) {
  const fh = await fs.promises.open(p, 'r');
  try {
    if (mime === 'image/jpeg') return await jpegSize(fh);
    const b = Buffer.alloc(32);
    const { bytesRead } = await fh.read(b, 0, 32, 0);
    const h = b.subarray(0, bytesRead);
    if (mime === 'image/png' && h.length >= 24 && at(h, 12, 'IHDR')) return { w: h.readUInt32BE(16), h: h.readUInt32BE(20) };
    if (mime === 'image/gif' && h.length >= 10) return { w: h.readUInt16LE(6), h: h.readUInt16LE(8) };
    if (mime === 'image/webp' && h.length >= 30) {
      if (at(h, 12, 'VP8X')) return { w: 1 + h.readUIntLE(24, 3), h: 1 + h.readUIntLE(27, 3) };
      if (at(h, 12, 'VP8 ')) return { w: h.readUInt16LE(26) & 0x3fff, h: h.readUInt16LE(28) & 0x3fff };
      if (at(h, 12, 'VP8L')) {
        const [b0, b1, b2, b3] = [h[21], h[22], h[23], h[24]];
        return { w: 1 + (b0 | ((b1 & 0x3f) << 8)), h: 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)) };
      }
    }
    return null;
  } finally {
    await fh.close();
  }
}

/** The boxes in an MP4/QuickTime buffer: fn(type, content) for each, false stops. */
function boxes(b, fn) {
  let p = 0;
  while (p + 8 <= b.length) {
    let len = b.readUInt32BE(p);
    const type = b.toString('latin1', p + 4, p + 8);
    let hdr = 8;
    if (len === 1) {
      if (p + 16 > b.length) return;
      len = Number(b.readBigUInt64BE(p + 8));
      hdr = 16;
    } else if (len === 0) len = b.length - p;
    if (len < hdr || p + len > b.length) return;
    if (fn(type, b.subarray(p + hdr, p + len)) === false) return;
    p += len;
  }
}

/** A movie box's length (mvhd) and its first picture track's size, turned as it plays (tkhd's matrix). */
function moovFacts(moov) {
  const out = {};
  boxes(moov, (type, c) => {
    if (type === 'mvhd' && c.length >= 32) {
      const v1 = c[0] === 1;
      const scale = c.readUInt32BE(v1 ? 20 : 12);
      const dur = v1 ? Number(c.readBigUInt64BE(24)) : c.readUInt32BE(16);
      if (scale > 0 && dur > 0 && Number.isFinite(dur / scale)) out.dur = dur / scale;
    } else if (type === 'trak' && !out.w) {
      boxes(c, (t2, k) => {
        if (t2 !== 'tkhd') return true;
        const m = k[0] === 1 ? 52 : 40; // where the matrix starts
        if (k.length < m + 44) return false;
        const w = k.readUInt32BE(m + 36) / 65536, h = k.readUInt32BE(m + 40) / 65536;
        if (w > 0 && h > 0) {
          const turned = k.readInt32BE(m) === 0 && k.readInt32BE(m + 16) === 0;
          out.w = Math.round(turned ? h : w);
          out.h = Math.round(turned ? w : h);
        }
        return false;
      });
    }
    return true;
  });
  return out;
}

/** An MP4 or MOV's { dur?, w?, h? }: its top-level boxes are walked by their headers to the movie box, read alone (a few KB). */
async function videoFacts(p, size) {
  const fh = await fs.promises.open(p, 'r');
  try {
    const hb = Buffer.alloc(16);
    let pos = 0;
    for (let i = 0; i < 64 && pos + 8 <= size; i++) {
      const { bytesRead } = await fh.read(hb, 0, 16, pos);
      if (bytesRead < 8) break;
      let len = hb.readUInt32BE(0);
      let hdr = 8;
      if (len === 1) {
        if (bytesRead < 16) break;
        len = Number(hb.readBigUInt64BE(8));
        hdr = 16;
      } else if (len === 0) len = size - pos;
      if (len < hdr) break;
      if (hb.toString('latin1', 4, 8) === 'moov') {
        if (len > 32 * MB) return {};
        const moov = Buffer.alloc(len - hdr);
        const r = await fh.read(moov, 0, moov.length, pos + hdr);
        return moovFacts(moov.subarray(0, r.bytesRead));
      }
      pos += len;
    }
    return {};
  } finally {
    await fh.close();
  }
}

/** The Range header's bytes of a file `size` long: { start, end }, null (all of it) or 'bad'. */
function parseRange(h, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n <= 0) return 'bad';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start >= size || start > end ? 'bad' : { start, end };
}

/**
 * cloud: cloud.js ({ appCall }). request: Electron's net.request (the PUT to the storage, with its upload progress). dialog,
 * nativeImage, clipboard: Electron's. parent(sender): the picker's window. push(fn, value): window.__radar.<fn>(value) on
 * the dashboard's page. tmp: the folder pasted pictures are written in (os.tmpdir()).
 */
function createFeedbackFiles({ cloud, request, dialog, parent, nativeImage, clipboard, push = () => {}, tmp = os.tmpdir() }) {
  // ref → { path, name, size, mime, kind, sha, temp }: the files picked for the feedback window, until it's sent or one is
  // removed. temp: a pasted picture written here, deleted with its ref.
  const refs = new Map();
  const known = (list) => (Array.isArray(list) ? list.filter((r) => typeof r === 'string' && refs.has(r)) : []);
  // The feedback window is open and takes files dropped on the dashboard and Ctrl+V: the refs it shows (for the count). null:
  // it doesn't (closed); a drag over the dashboard then goes to the page as always.
  let zone = null;
  // A pick, a paste or a drop is being looked at: one at a time, so the count can't be gone around.
  let taking = false;
  // A send is under way: the page loading again doesn't let go of its files (they're going up).
  let sending = false;
  // Pasted pictures, in a folder of this run's own (so two copies of the app never clear each other's).
  const pasteDir = path.join(tmp, `orbiterm-feedback-${process.pid}`);

  function removeTemp(p) {
    const dir = path.dirname(p);
    if (path.resolve(path.dirname(dir)) !== path.resolve(pasteDir)) return;
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  function forget(ref) {
    const f = refs.get(ref);
    if (!f) return;
    refs.delete(ref);
    if (f.temp) removeTemp(f.path);
  }

  // A small picture as a JPEG data: URL, its longest side THUMB, nil above THUMB_MAX: Windows' own thumbnail of the file
  // (a video's poster frame too; none for what Windows can't read, as a WebM: the page draws a film tile).
  async function thumbOf(p) {
    if (!nativeImage || typeof nativeImage.createThumbnailFromPath !== 'function') return null;
    let img;
    try {
      img = await nativeImage.createThumbnailFromPath(p, { width: THUMB, height: THUMB });
    } catch {
      return null;
    }
    if (!img || img.isEmpty()) return null;
    const s = img.getSize();
    const k = THUMB / Math.max(s.width, s.height, 1);
    if (k < 1) img = img.resize({ width: Math.max(1, Math.round(s.width * k)), height: Math.max(1, Math.round(s.height * k)), quality: 'good' });
    for (const q of [80, 60]) {
      const b = img.toJPEG(q);
      if (b && b.length && b.length <= THUMB_MAX) return `data:image/jpeg;base64,${b.toString('base64')}`;
    }
    return null;
  }

  // { w, h, dur?, thumb? } of a photo or a video; any of it may be missing (a WebM's length: the page reads it itself).
  async function media(p, kind, mime, size) {
    const out = {};
    try {
      const s = kind === 'video' ? (mime === 'video/webm' ? {} : await videoFacts(p, size)) : await imageSize(p, mime);
      if (s && s.w > 0 && s.h > 0) [out.w, out.h] = [s.w, s.h];
      if (s && s.dur > 0) out.dur = s.dur;
    } catch {}
    if (kind === 'image' && out.w * out.h > THUMB_PIXELS) return out;
    const thumb = await thumbOf(p);
    if (thumb) out.thumb = thumb;
    return out;
  }

  // Picked, pasted or dropped files looked at, each against the API's rules and the files already in (`have`):
  // { files: [{ ref, name, size, mime, kind, w?, h?, dur?, thumb? }], errors: [{ error, name, size?, kind?, limit?, same?, sameName? }] }.
  // Only each file's size and first bytes are read, then its SHA-256 in chunks (the same picture already in, even under
  // another name, is said and not added) and its small picture. `temp`: files written here (a pasted picture), deleted when
  // they aren't taken.
  async function take(paths, have, temp = new Set()) {
    const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p);
    const held = known(have);
    const kinds = held.map((r) => refs.get(r).kind);
    const seen = new Map(held.map((r) => [refs.get(r).sha, r])); // sha: the ref that has it
    const files = [];
    const errors = [];
    for (const p of list.slice(AT_ONCE)) if (temp.has(p)) removeTemp(p);
    for (const p of list.slice(0, AT_ONCE)) {
      const isTemp = temp.has(p);
      const name = cleanName(path.basename(p));
      const f = await facts(p);
      let c = look(name, f);
      if (!c.error && !fits(kinds, c.kind)) {
        c = { error: 'too_many_files', kind: c.kind, videos: kinds.filter((k) => k === 'video').length, files: kinds.length };
      }
      if (c.error) {
        // The size stays for the words ("It's 74.2 MB"); nothing else of a file that can't go.
        errors.push({ ...c, name, ...(f ? { size: f.size } : {}) });
        if (isTemp) removeTemp(p);
        continue;
      }
      const h = await hashFile(p, LIMIT[c.kind]);
      if (h.error) {
        errors.push({ error: 'read', name });
        if (isTemp) removeTemp(p);
        continue;
      }
      if (seen.has(h.sha)) {
        const same = seen.get(h.sha);
        errors.push({ error: 'same_file', name, same, sameName: (refs.get(same) || {}).name || '' });
        if (isTemp) removeTemp(p);
        continue;
      }
      const m = await media(p, c.kind, c.mime, c.size);
      const ref = crypto.randomUUID();
      refs.set(ref, { path: p, name, size: c.size, mime: c.mime, kind: c.kind, sha: h.sha, temp: isTemp });
      seen.set(h.sha, ref);
      kinds.push(c.kind);
      files.push({ ...m, ref, name, size: c.size, mime: c.mime, kind: c.kind });
    }
    return { files, errors };
  }

  // The refs just taken count among the window's at once, until the page says its list again (a drop right after can't go
  // around the count or the same-picture check).
  function held(r) {
    if (!zone) return;
    for (const f of (r && r.files) || []) zone.push(f.ref);
  }

  // The picker (only the allowed types), then `take`. `have`: the refs already in the window, for the count.
  async function pick(sender, have) {
    if (taking) return { files: [], errors: [], busy: true };
    taking = true;
    try {
      const win = parent ? parent(sender) : null;
      const options = {
        title: i18n.t('cloud.feedback.pick'),
        buttonLabel: i18n.t('attach.pick.add'),
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: i18n.t('cloud.feedback.pickKinds'), extensions: Object.keys(TYPES) }],
      };
      const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (r.canceled || !Array.isArray(r.filePaths)) return { files: [], errors: [] };
      const out = await take(r.filePaths, have);
      held(out);
      return out;
    } finally {
      taking = false;
    }
  }

  // Files the app took by itself (dropped, pasted): the page is told it's busy (fbkTaking: Send and Add wait, no other drop),
  // then gets the answer (fbkAdded).
  function begin(work) {
    if (!zone || taking || sending) return false;
    const have = zone.slice();
    taking = true;
    push('fbkTaking', true);
    (async () => {
      let r;
      try {
        r = await work(have);
      } catch {
        r = { files: [], errors: [] };
      }
      held(r);
      taking = false;
      push('fbkAdded', r);
    })();
    return true;
  }

  // ---------- dropping files on the dashboard while the feedback window is open (preload.js) ----------

  /** A drag of files came over the dashboard, with their types (no paths yet): { n, room, video } for the page's overlay when
   *  the feedback window takes it (n: how many would be added), null when the drag is the page's as always. */
  function drag(mimes) {
    if (!zone) return null;
    const kinds = known(zone).map((r) => refs.get(r).kind);
    let n = 0;
    if (!taking && !sending) {
      const k = kinds.slice();
      for (const m of (Array.isArray(mimes) ? mimes : []).slice(0, AT_ONCE)) {
        const mime = String(m || '').toLowerCase();
        if (!MIMES.has(mime) || !fits(k, kindOf(mime))) continue;
        k.push(kindOf(mime));
        n++;
      }
    }
    const o = { n, room: Math.max(0, MAX_FILES - kinds.length), video: !kinds.includes('video') };
    push('fbkOver', o);
    return o;
  }
  /** The drag left or ended: the overlay goes. */
  function dragEnd() {
    push('fbkOver', null);
  }
  /** Dropped: looked at as picked, and handed to the page (fbkAdded, the shape of a pick's answer). */
  function dropped(paths) {
    push('fbkOver', null);
    const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && path.isAbsolute(p));
    if (list.length) begin((have) => take(list, have));
  }

  // ---------- Ctrl+V in the dashboard while the feedback window is open (main.js's before-input-event) ----------

  /** A pasted picture written to a file of its own: PNG, or JPEG when a PNG of it would be over a photo's limit (a photo
   *  copied from a page or Photos). { file } or { error } (too big even so, said with its size). */
  async function pasted(img, base) {
    const s = img.getSize();
    if (s.width * s.height > THUMB_PIXELS) return { error: { error: 'too_big', kind: 'image', limit: LIMIT.image, size: s.width * s.height * 4, name: cleanName(`${base}.png`) } };
    let data = img.toPNG(), type = 'png';
    if (data.length > LIMIT.image) [data, type] = [img.toJPEG(90), 'jpg'];
    const name = cleanName(`${base}.${type}`);
    const dir = path.join(pasteDir, crypto.randomUUID());
    const file = path.join(dir, name);
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(file, data);
    } catch {
      return { error: { error: 'read', name } };
    }
    return { file };
  }

  // What is on the clipboard for a paste in the feedback window: { text: true } (words: the page pastes them), { files }
  // (copied in Explorer, all of them), { image } (a nativeImage: a Win+Shift+S screenshot, a picture copied from a page) or
  // {} (nothing to take). Electron 45's clipboard is the web's (read → [ClipboardItem], each Blob by getType; no
  // availableFormats, readBuffer or readImage): files copied in Explorer come as text/uri-list, a picture as image/png.
  async function clipboardPaste() {
    const items = await clipboard.read();
    const item = Array.isArray(items) ? items[0] : null;
    const types = item && Array.isArray(item.types) ? item.types : [];
    if (types.includes('text/plain')) {
      const words = await (await item.getType('text/plain')).text();
      if (String(words || '').trim()) return { text: true };
    }
    if (types.includes('text/uri-list')) {
      const list = (await (await item.getType('text/uri-list')).text()).split(/\r?\n/);
      const files = [];
      for (const line of list) {
        const u = line.trim();
        if (!/^file:/i.test(u)) continue;
        try {
          const p = fileURLToPath(u);
          if (path.isAbsolute(p)) files.push(p);
        } catch {}
      }
      if (files.length) return { files };
    }
    if (types.includes('image/png')) {
      const bytes = Buffer.from(await (await item.getType('image/png')).arrayBuffer());
      const img = bytes.length ? nativeImage.createFromBuffer(bytes) : null;
      if (img && !img.isEmpty()) return { image: img };
    }
    return {};
  }

  /** Ctrl+V in the dashboard's page (`input`, Electron's before-input-event; `page`, its webContents) while the feedback
   *  window is open: files copied in Explorer (all of them), or a picture (a screenshot taken with Win+Shift+S, a picture
   *  copied from a page), are taken as dropped. Electron 45 reads the clipboard only asynchronously and the key must be
   *  kept from the page in this call, so the key is kept (true) and, once the clipboard is read, words (and anything
   *  else not taken) are pasted into the page as always (page.paste()). false: not this key, or the window doesn't take
   *  files now (the page pastes as always). */
  let pasting = false;
  function pasteKey(input, page) {
    if (!input || input.type !== 'keyDown' || !input.control || input.alt || input.shift || input.meta) return false;
    if (input.code !== 'KeyV' && String(input.key || '').toLowerCase() !== 'v') return false;
    if (!zone || taking || sending || !clipboard || typeof clipboard.read !== 'function') return false;
    if (pasting) return true;
    pasting = true;
    const asText = () => {
      try {
        if (page && !page.isDestroyed()) page.paste();
      } catch {}
    };
    (async () => {
      let got = {};
      try {
        got = await clipboardPaste();
      } catch {}
      if (got.files) {
        if (!begin((have) => take(got.files, have))) asText();
        return;
      }
      if (got.image) {
        const d = new Date();
        const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join('.');
        const base = i18n.t('cloud.feedback.pastedName', { time });
        const img = got.image;
        const ok = begin(async (have) => {
          const r = await pasted(img, base);
          if (r.error) return { files: [], errors: [r.error] };
          return take([r.file], have, new Set([r.file]));
        });
        if (!ok) asText();
        return;
      }
      asText();
    })().finally(() => {
      pasting = false;
    });
    return true;
  }

  // ---------- the big view: a held file's bytes, by its ref (orbiterm-fbk://file/<ref>, with Range) ----------

  async function respond(req) {
    const base = { 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    let ref = null;
    try {
      const u = new URL(req.url);
      const m = u.protocol === 'orbiterm-fbk:' && u.hostname === 'file' && /^\/([0-9a-f-]{36})$/i.exec(u.pathname);
      if (m) ref = m[1].toLowerCase();
    } catch {}
    const f = ref && refs.get(ref);
    let st = null;
    if (f) {
      try {
        st = await fs.promises.stat(f.path);
      } catch {}
    }
    if (!f || !st || !st.isFile() || !st.size) return new Response(null, { status: 404, headers: base });
    const size = st.size;
    // Chromium plays a QuickTime movie's H.264 as MP4; it refuses the type video/quicktime.
    const headers = { ...base, 'Content-Type': f.mime === 'video/quicktime' ? 'video/mp4' : f.mime };
    let start = 0, end = size - 1, status = 200;
    const range = req.headers.get('range');
    if (range) {
      const r = parseRange(range, size);
      if (r === 'bad') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
      if (r) {
        ({ start, end } = r);
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      }
    }
    headers['Content-Length'] = String(end - start + 1);
    if (req.method === 'HEAD') return new Response(null, { status, headers });
    return new Response(Readable.toWeb(fs.createReadStream(f.path, { start, end, highWaterMark: MB })), { status, headers });
  }
  /** On the dashboard's session (the page that shows it); anything else is a 404. */
  function attach(ses) {
    if (!ses.protocol.isProtocolHandled('orbiterm-fbk')) ses.protocol.handle('orbiterm-fbk', respond);
  }

  // ---------- send ----------

  // The feedback with its files: POST v1/feedback with what each is, a PUT of each to the address it signed, then each one's
  // done. { ok, failed } (failed: files that didn't make it after the feedback itself was taken) or the API's { error, ... }.
  async function send(body, list) {
    if (typeof body !== 'string') return { error: 'bad_request' };
    // A drop or a paste still being looked at: the page waits for it (it shows as busy), so this is a page out of step.
    if (taking || sending) return { error: 'busy' };
    sending = true;
    try {
      const refList = Array.isArray(list) ? list : [];
      const picked = known(refList).map((r) => [r, refs.get(r)]);
      if (!picked.length || picked.length !== refList.length) return { error: 'read' };
      const kinds = [];
      const metas = [];
      for (const [ref, f] of picked) {
        // Changed since it was picked: checked again as it is now, and hashed in chunks (no file is held whole here).
        const c = look(f.name, await facts(f.path));
        if (c.error) return { ...c, name: f.name };
        if (!fits(kinds, c.kind)) return { error: 'too_many_files' };
        const hsh = await hashFile(f.path, LIMIT[c.kind]);
        if (hsh.error) return { error: hsh.error, name: f.name, ...(hsh.error === 'too_big' ? { kind: c.kind, limit: LIMIT[c.kind] } : {}) };
        kinds.push(c.kind);
        metas.push({ ref, path: f.path, name: f.name, size: hsh.size, mime: c.mime, kind: c.kind, sha256: hsh.sha });
      }
      const m = await cloud.appCall('POST', 'v1/feedback', { body, files: metas.map((x) => ({ name: x.name, size: x.size, mime: x.mime, sha256: x.sha256 })) });
      if (!m || typeof m !== 'object') return { error: 'offline' };
      if (typeof m.error === 'string') return m;
      // The feedback is in: from here a failed file is counted, not sent again with the text. A pasted picture's own file goes
      // once it's up.
      const temps = picked.filter(([, f]) => f.temp).map(([, f]) => f.path);
      for (const r of refList) refs.delete(r);
      const signed = Array.isArray(m.files) ? m.files : [];
      let failed = 0;
      // One file in memory at a time, read right before its own PUT and let go after it. Each file's progress goes to the
      // page as it goes up (fbkProgress), then whether it made it.
      for (let i = 0; i < metas.length; i++) {
        const f = metas[i];
        let data = null;
        try {
          const st = await fs.promises.stat(f.path);
          if (st.isFile() && st.size === f.size && st.size <= LIMIT[f.kind]) data = await fs.promises.readFile(f.path);
        } catch {}
        const ok = !!data && data.length === f.size && (await upload(signed[i], data, f.ref));
        data = null;
        push('fbkProgress', { ref: f.ref, done: ok });
        if (!ok) failed++;
      }
      for (const p of temps) removeTemp(p);
      return { ok: true, failed };
    } finally {
      sending = false;
    }
  }

  // The bytes to the address the API signed, through Chromium's network (the system's proxy), with the upload's progress
  // (its length is set from the body: Content-Length can't be set by hand). true when the storage took them.
  function put(href, headers, data, ref) {
    return new Promise((resolve) => {
      let req;
      try {
        req = request({ method: 'PUT', url: href, redirect: 'error' });
        for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
      } catch {
        return resolve(false);
      }
      let last = -1;
      const tick = setInterval(() => {
        let p;
        try {
          p = req.getUploadProgress();
        } catch {
          return;
        }
        if (p && p.active && p.started && p.current !== last) {
          last = p.current;
          push('fbkProgress', { ref, sent: p.current, total: p.total || data.length });
        }
      }, 100);
      const kill = setTimeout(() => req.abort(), 300_000);
      let over = false;
      const end = (ok) => {
        if (over) return;
        over = true;
        clearInterval(tick);
        clearTimeout(kill);
        resolve(ok);
      };
      req.on('response', (res) => {
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        res.on('data', () => {});
        res.on('end', () => end(ok));
        res.on('error', () => end(false));
      });
      req.on('error', () => end(false));
      req.on('abort', () => end(false));
      req.on('redirect', () => req.abort());
      try {
        req.end(data);
      } catch {
        end(false);
      }
    });
  }

  // One file to the storage at the address the API signed (the files come back in the order they were sent), then done.
  async function upload(s, data, ref) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(s.id) || typeof s.url !== 'string' || !s.headers || typeof s.headers !== 'object') return false;
    let url;
    try {
      url = new URL(s.url);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const headers = {};
    for (const [k, v] of Object.entries(s.headers)) if (typeof v === 'string' && k.toLowerCase() !== 'content-length') headers[k] = v;
    if (!(await put(url.href, headers, data, ref))) return false;
    const done = await cloud.appCall('POST', `v1/feedback/files/${s.id.toLowerCase()}/done`, {});
    return !!done && typeof done === 'object' && typeof done.error !== 'string';
  }

  // ---------- the page loading again, the app quitting ----------

  // The page loaded (again, Ctrl+R): the files a page before it held are let go (a pasted picture's file deleted), unless a
  // send is taking them up. Pasted pictures left by a run of the app that has ended go too.
  function reset() {
    zone = null;
    if (!sending) for (const r of [...refs.keys()]) forget(r);
    clearOld();
  }
  function clearOld() {
    fs.promises
      .readdir(tmp)
      .then((names) => {
        for (const name of names) {
          const m = /^orbiterm-feedback-(\d+)$/.exec(name);
          if (!m || Number(m[1]) === process.pid) continue;
          let alive = true;
          try {
            process.kill(Number(m[1]), 0);
          } catch (e) {
            alive = e.code !== 'ESRCH';
          }
          if (!alive) fs.promises.rm(path.join(tmp, name), { recursive: true, force: true }).catch(() => {});
        }
      })
      .catch(() => {});
  }
  /** The app quits: this run's pasted pictures go. */
  function cleanUp() {
    try {
      fs.rmSync(pasteDir, { recursive: true, force: true });
    } catch {}
  }

  const TYPES_HANDLED = new Set(['fbkPick', 'fbkSend', 'fbkDrop', 'fbkZone', 'fbkReset']);
  const handles = (type) => TYPES_HANDLED.has(type);

  /** The feedback window's file messages; every one answers. `sender` picks the picker's window. */
  async function handle(body, sender) {
    switch (body.type) {
      case 'fbkPick':
        return pick(sender, body.have);
      case 'fbkSend':
        return send(body.body, body.refs);
      case 'fbkDrop':
        for (const r of known(body.refs)) forget(r);
        return { ok: true };
      case 'fbkZone':
        zone = body.on === true ? known(body.have) : null;
        return { ok: true };
      case 'fbkReset':
        reset();
        return { ok: true };
      default:
        return { error: 'unknown request' };
    }
  }

  return { handles, handle, attach, drag, dragEnd, dropped, pasteKey, cleanUp, respond };
}

module.exports = {
  createFeedbackFiles, check, fits, magicOk, facts, look, hashFile, imageSize, videoFacts, parseRange, LIMIT, MAX_FILES, MAX_VIDEOS,
};
