'use strict';
// feedbackfiles.js's checks: the allowed types by extension and first bytes, the size per kind, and the count (4 files, 1 video),
// the same picture refused twice (by its bytes, under any name), then a send against a stand-in API and storage (the PUT
// through a stand-in for Electron's net.request, as main.js hands it).
//   node tests/feedbackfiles.selfcheck.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

// i18n reads the app's catalogs; a stand-in is enough here.
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === './i18n') return { t: (k) => k };
  return realLoad.call(this, request, ...rest);
};
const { check, fits, magicOk, createFeedbackFiles, LIMIT } = require('../src/feedbackfiles');

const MB = 1024 * 1024;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');
const gif = Buffer.from('GIF89a', 'latin1');
const mp4 = Buffer.from('\0\0\0\x18ftypisom', 'latin1');
const oldMov = Buffer.from('\0\0\0\x08wide', 'latin1');
const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

// Types: extension and first bytes must agree.
assert.deepStrictEqual(check('a.png', 100, png), { mime: 'image/png', kind: 'image' });
assert.deepStrictEqual(check('a.JPEG', 100, jpg), { mime: 'image/jpeg', kind: 'image' });
assert.strictEqual(check('a.webp', 100, webp).mime, 'image/webp');
assert.strictEqual(check('a.gif', 100, gif).mime, 'image/gif');
assert.deepStrictEqual(check('a.mp4', 100, mp4), { mime: 'video/mp4', kind: 'video' });
assert.strictEqual(check('a.mov', 100, mp4).mime, 'video/quicktime');
assert.strictEqual(check('a.mov', 100, oldMov).mime, 'video/quicktime');
assert.strictEqual(check('a.webm', 100, webm).mime, 'video/webm');
assert.strictEqual(check('a.mp4', 100, oldMov).error, 'bad_type'); // only QuickTime takes the old atoms
assert.strictEqual(check('a.png', 100, jpg).error, 'bad_type'); // a JPEG named .png
assert.strictEqual(check('a.svg', 100, Buffer.from('<svg')).error, 'bad_type');
assert.strictEqual(check('a.heic', 100, mp4).error, 'bad_type');
assert.strictEqual(check('noext', 100, png).error, 'bad_type');
assert.strictEqual(check('a.png', 0, Buffer.alloc(0)).error, 'empty');
assert.strictEqual(magicOk('image/png', png.subarray(0, 4)), false);
assert.strictEqual(magicOk('image/gif', Buffer.from('GIF88a', 'latin1')), false);

// Sizes: 10 MB a photo, 50 MB a video, the limit itself allowed.
assert.strictEqual(check('a.png', 10 * MB, png).mime, 'image/png');
assert.deepStrictEqual(check('a.png', 10 * MB + 1, png), { error: 'too_big', kind: 'image', limit: LIMIT.image });
assert.strictEqual(check('a.mp4', 50 * MB, mp4).kind, 'video');
assert.deepStrictEqual(check('a.mp4', 50 * MB + 1, mp4), { error: 'too_big', kind: 'video', limit: 50 * MB });
assert.strictEqual(check('a.gif', 11 * MB, gif).error, 'too_big');

// Count: 4 files, 1 of them a video.
assert.strictEqual(fits([], 'video'), true);
assert.strictEqual(fits(['video'], 'video'), false);
assert.strictEqual(fits(['video'], 'image'), true);
assert.strictEqual(fits(['image', 'image', 'image'], 'image'), true);
assert.strictEqual(fits(['image', 'image', 'image', 'image'], 'image'), false);
assert.strictEqual(fits(['image', 'image', 'image', 'video'], 'image'), false);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbk-'));
  const write = (name, head, size) => {
    const p = path.join(dir, name);
    const b = Buffer.alloc(size);
    head.copy(b);
    fs.writeFileSync(p, b);
    return p;
  };
  const picks = [write('one.png', png, 2000), write('clip.mp4', mp4, 3000), write('two.mov', mp4, 100), write('fake.jpg', png, 100), write('note.txt', Buffer.from('hi'), 2)];
  let chosen = picks; // what the stand-in picker answers next
  const calls = [];
  const puts = [];
  const pushed = [];
  const cloud = {
    appCall: async (method, p, body) => {
      calls.push([method, p, body]);
      if (p === 'v1/feedback') return { id: 'f', files: body.files.map((f, i) => ({ id: `0000000${i}-0000-4000-8000-000000000000`, name: f.name, url: `https://storage.example/${i}`, headers: { 'content-type': f.mime, 'Content-Length': '9' } })) };
      return { id: 'x', done: true };
    },
  };
  // Electron's net.request as feedbackfiles.js uses it: setHeader, end(body), then 'response' and its 'end'. The second
  // file's storage refuses it.
  const request = (opts) => {
    const req = new EventEmitter();
    const headers = {};
    req.setHeader = (k, v) => {
      headers[k] = v;
    };
    req.getUploadProgress = () => ({ active: false });
    req.abort = () => req.emit('abort');
    req.end = (data) => {
      puts.push([opts.url, headers, data.length, opts.method, opts.redirect]);
      setImmediate(() => {
        const res = new EventEmitter();
        res.statusCode = opts.url.endsWith('/1') ? 500 : 200;
        req.emit('response', res);
        res.emit('end');
      });
    };
    return req;
  };
  const dialog = { showOpenDialog: async () => ({ canceled: false, filePaths: chosen }) };
  const ff = createFeedbackFiles({ cloud, request, dialog, push: (fn, v) => pushed.push([fn, v]) });

  const r = await ff.handle({ type: 'fbkPick', have: [] });
  assert.deepStrictEqual(r.files.map((f) => [f.name, f.kind, f.size]), [['one.png', 'image', 2000], ['clip.mp4', 'video', 3000]]);
  assert.deepStrictEqual(r.errors.map((e) => [e.name, e.error]), [['two.mov', 'too_many_files'], ['fake.jpg', 'bad_type'], ['note.txt', 'bad_type']]);
  assert.ok(r.files.every((f) => !('path' in f) && /^[0-9a-f-]{36}$/.test(f.ref)), 'no path goes to the page');

  // A second pick of the same files counts what's already there: the picture that's in is refused as the same file, the
  // video as one too many.
  const have = r.files.map((f) => f.ref);
  const again = await ff.handle({ type: 'fbkPick', have });
  assert.deepStrictEqual(again.files, []);
  assert.deepStrictEqual(again.errors.map((e) => [e.name, e.error]), [['one.png', 'same_file'], ['clip.mp4', 'too_many_files'], ['two.mov', 'too_many_files'], ['fake.jpg', 'bad_type'], ['note.txt', 'bad_type']]);
  assert.deepStrictEqual(again.errors[0], { error: 'same_file', name: 'one.png', same: have[0], sameName: 'one.png' });

  // The same bytes under another name are the same file too; a different picture goes in.
  chosen = [write('one 2.png', fs.readFileSync(picks[0]), 2000), write('three.png', Buffer.concat([png, Buffer.from([1])]), 2000)];
  const renamed = await ff.handle({ type: 'fbkPick', have });
  assert.deepStrictEqual(renamed.errors, [{ error: 'same_file', name: 'one 2.png', same: have[0], sameName: 'one.png' }]);
  assert.deepStrictEqual(renamed.files.map((f) => f.name), ['three.png']);

  // Unknown refs aren't sent.
  assert.strictEqual((await ff.handle({ type: 'fbkSend', body: 'hi', refs: ['nope'] })).error, 'read');

  // A drop forgets the ref.
  await ff.handle({ type: 'fbkDrop', refs: [renamed.files[0].ref] });
  assert.strictEqual((await ff.handle({ type: 'fbkSend', body: 'hi', refs: [renamed.files[0].ref] })).error, 'read');

  const sent = await ff.handle({ type: 'fbkSend', body: 'it broke', refs: r.files.map((f) => f.ref) });
  assert.deepStrictEqual(sent, { ok: true, failed: 1 });
  const [first] = calls;
  assert.deepStrictEqual([first[0], first[1], first[2].body], ['POST', 'v1/feedback', 'it broke']);
  assert.deepStrictEqual(first[2].files.map((f) => [f.name, f.size, f.mime, f.sha256.length]), [['one.png', 2000, 'image/png', 64], ['clip.mp4', 3000, 'video/mp4', 64]]);
  // Straight to the storage: one PUT per file at the address the API signed, no redirect followed, its headers but the length.
  assert.deepStrictEqual(puts.map((p) => [p[0], p[2], p[3], p[4]]), [['https://storage.example/0', 2000, 'PUT', 'error'], ['https://storage.example/1', 3000, 'PUT', 'error']]);
  assert.deepStrictEqual(puts[0][1], { 'content-type': 'image/png' }, "the body's own length is sent");
  assert.deepStrictEqual(pushed.filter(([fn, v]) => fn === 'fbkProgress' && 'done' in v).map(([, v]) => [v.ref, v.done]), [[r.files[0].ref, true], [r.files[1].ref, false]]);
  assert.deepStrictEqual(calls.slice(1).map((c) => c[1]), ['v1/feedback/files/00000000-0000-4000-8000-000000000000/done']);
  // Sent: the refs are gone.
  assert.strictEqual((await ff.handle({ type: 'fbkSend', body: 'x', refs: [r.files[0].ref] })).error, 'read');

  // The API's refusal comes back as it is, and the refs stay for another try.
  const ff2 = createFeedbackFiles({ cloud: { appCall: async () => ({ error: 'too_big', kind: 'video', limit: 50 * MB }) }, request, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [picks[1]] }) } });
  const p2 = await ff2.handle({ type: 'fbkPick', have: [] });
  assert.deepStrictEqual(await ff2.handle({ type: 'fbkSend', body: 'x', refs: [p2.files[0].ref] }), { error: 'too_big', kind: 'video', limit: 50 * MB });
  assert.strictEqual((await ff2.handle({ type: 'fbkDrop', refs: [p2.files[0].ref] })).ok, true);

  // Send-time checks: a file that grew past its limit, or went, since it was picked; a folder is never taken.
  fs.mkdirSync(path.join(dir, 'folder.png'));
  const grows = write('grows.png', png, 500);
  const goes = write('goes.jpg', jpg, 500);
  const ff3 = createFeedbackFiles({ cloud, request, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [path.join(dir, 'folder.png'), grows, goes] }) } });
  const p3 = await ff3.handle({ type: 'fbkPick', have: [] });
  assert.deepStrictEqual(p3.errors.map((e) => [e.name, e.error]), [['folder.png', 'read']]);
  assert.deepStrictEqual(p3.files.map((f) => f.name), ['grows.png', 'goes.jpg']);
  write('grows.png', png, 10 * MB + 1);
  assert.deepStrictEqual(await ff3.handle({ type: 'fbkSend', body: 'x', refs: [p3.files[0].ref] }), { error: 'too_big', kind: 'image', limit: 10 * MB, name: 'grows.png' });
  fs.rmSync(goes);
  assert.deepStrictEqual(await ff3.handle({ type: 'fbkSend', body: 'x', refs: [p3.files[1].ref] }), { error: 'read', name: 'goes.jpg' });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('feedbackfiles: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
