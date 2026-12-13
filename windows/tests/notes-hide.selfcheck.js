'use strict';
// Text hidden by hand in a note (⌘⇧H / Ctrl+Shift+H, the right-click menu, the capsule's Show), kept in the note itself: the
// notes' Yjs model as the page runs it (web/notesync.js, built from mac/notesync) and the masking the page draws with
// (web/notes-secrets.js). A shared note is one A4 page: what one hides is dots for everyone, what one shows is plain for all.
//   node tests/notes-hide.selfcheck.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WEB = path.join(__dirname, '../../mac/Resources/web');
globalThis.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'notesync.js'), 'utf8'), { filename: 'notesync.js' });
const NS = globalThis.NoteSync;
const S = require(path.join(WEB, 'notes-secrets.js'));

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  void name;
};
const marks = (m, id) => {
  const b = m.list().find((x) => x.id === id);
  return { text: b.text, hide: b.hide, show: b.show };
};
const hidden = (m, id) => {
  const b = m.list().find((x) => x.id === id);
  return b.hide.map(([s, e]) => b.text.slice(s, e));
};
// Two writers of one shared note: every change goes to the other as it would over the live line.
function pair(blocks) {
  const a = new NS.NoteModel(blocks);
  const b = new NS.NoteModel([]);
  b.applyState(a.encodeState());
  a.doc.on('update', (u, o) => o !== 'remote' && NS.Y.applyUpdate(b.doc, u, 'remote'));
  b.doc.on('update', (u, o) => o !== 'remote' && NS.Y.applyUpdate(a.doc, u, 'remote'));
  return [a, b];
}
const ID = 'blk1';

// ---------- A4: one hides, all see dots; one shows, all see it plain ----------
ok('hide syncs', () => {
  const [a, b] = pair([{ id: ID, type: 'p', text: 'wifi Kedi123 here' }]);
  a.setHidden(ID, 5, 12, true);
  assert.deepStrictEqual(marks(a, ID), marks(b, ID));
  assert.deepStrictEqual(hidden(b, ID), ['Kedi123']);
  b.setHidden(ID, 5, 12, null);
  assert.deepStrictEqual(hidden(a, ID), []);
  assert.deepStrictEqual(marks(a, ID), marks(b, ID));
  // What the page draws is the same on both sides too.
  const ba = a.list()[0];
  const bb = b.list()[0];
  assert.deepStrictEqual(S.masks(ba.text, ba), S.masks(bb.text, bb));
});
ok('show of a found password syncs and wins over finding', () => {
  const [a, b] = pair([{ id: ID, type: 'p', text: 'password: hunter2' }]);
  const blk = () => b.list()[0];
  assert.deepStrictEqual(S.masks(blk().text, blk()).map((k) => blk().text.slice(k.s, k.e)), ['hunter2']);
  a.setHidden(ID, 10, 17, false);
  assert.deepStrictEqual(S.masks(blk().text, blk()), []);
  assert.deepStrictEqual(blk().show, [[10, 17]]);
  // ...and hidden again (⌘⇧H on it): dots for both.
  b.setHidden(ID, 10, 17, true);
  const x = a.list()[0];
  assert.deepStrictEqual(S.masks(x.text, x), [{ s: 10, e: 17, sec: true, man: true }]);
});

// ---------- offsets: typing before, in and after a hidden run ----------
ok('offsets', () => {
  const [a, b] = pair([{ id: ID, type: 'p', text: 'pin 4321 ok' }]);
  a.setHidden(ID, 4, 8, true);
  a.textInsert(ID, 0, 'my '); // before: the run moves with its letters
  assert.deepStrictEqual(hidden(b, ID), ['4321']);
  b.textInsert(ID, 11, '!'); // right after its end: plain, not hidden with it
  assert.deepStrictEqual(hidden(a, ID), ['4321']);
  assert.strictEqual(a.list()[0].text, 'my pin 4321! ok');
  a.textInsert(ID, 7, 'X'); // at its start: plain too
  assert.deepStrictEqual(hidden(b, ID), ['4321']);
  b.textInsert(ID, 10, '9'); // inside: hidden with it
  assert.deepStrictEqual(hidden(a, ID), ['43921']);
  a.textDelete(ID, 0, 3); // deleted before
  assert.deepStrictEqual(hidden(b, ID), ['43921']);
  b.textDelete(ID, 4, 3); // "X" and the first two hidden letters
  assert.deepStrictEqual(hidden(a, ID), ['921']);
  a.textSet(ID, 'pin 921! ok and more', 20); // typing at the end (the page's way): no hiding spreads
  assert.deepStrictEqual(hidden(b, ID), ['921']);
  b.textReplace(ID, 5, 6, 'ZZ'); // a letter inside replaced: the new ones hidden
  assert.deepStrictEqual(hidden(a, ID), ['9ZZ1']);
  assert.deepStrictEqual(marks(a, ID), marks(b, ID));
});
ok('typing at the end of a block that ends hidden stays plain', () => {
  const m = new NS.NoteModel([{ id: ID, type: 'p', text: 'key abc' }]);
  m.setHidden(ID, 4, 7, true);
  m.textInsert(ID, 7, ' done');
  assert.deepStrictEqual(hidden(m, ID), ['abc']);
});
ok('two writers at once converge', () => {
  const a = new NS.NoteModel([{ id: ID, type: 'p', text: 'token abcdef end' }]);
  const b = new NS.NoteModel([]);
  b.applyState(a.encodeState());
  a.setHidden(ID, 6, 12, true); // hidden here...
  b.textInsert(ID, 9, 'XY'); // ...while the friend types inside it, offline
  b.textInsert(ID, 0, '> ');
  NS.Y.applyUpdate(a.doc, b.encodeState(), 'remote');
  NS.Y.applyUpdate(b.doc, a.encodeState(), 'remote');
  assert.deepStrictEqual(marks(a, ID), marks(b, ID));
  assert.deepStrictEqual(hidden(a, ID), ['abcXYdef']);
});
ok('hide and show at once converge', () => {
  const a = new NS.NoteModel([{ id: ID, type: 'p', text: 'one two three' }]);
  const b = new NS.NoteModel([]);
  b.applyState(a.encodeState());
  a.setHidden(ID, 0, 7, true);
  b.setHidden(ID, 4, 13, true);
  NS.Y.applyUpdate(a.doc, b.encodeState(), 'remote');
  NS.Y.applyUpdate(b.doc, a.encodeState(), 'remote');
  // Both see the same (the A4 rule); where they overlap stays hidden. (Yjs keeps one run's end: the part only one of them
  // hid may come out plain for both, to be hidden again. Two hides over the same words in the same moment only.)
  assert.deepStrictEqual(marks(a, ID), marks(b, ID));
  assert(hidden(a, ID).join('').includes('two'));
});

// ---------- Enter, Backspace, undo ----------
ok('split and merge carry the runs', () => {
  const [a, b] = pair([{ id: ID, type: 'p', text: 'ab SECRET cd' }]);
  a.setHidden(ID, 3, 9, true);
  const made = a.split(ID, 6, { type: 'p' }); // Enter inside it
  assert.deepStrictEqual(hidden(b, ID), ['SEC']);
  assert.deepStrictEqual(hidden(b, made), ['RET']);
  b.merge(ID, made); // Backspace at the new block's start
  assert.deepStrictEqual(hidden(a, ID), ['SECRET']);
  assert.strictEqual(a.list().length, 1);
});
ok('undo takes a hide back', () => {
  const m = new NS.NoteModel([{ id: ID, type: 'p', text: 'x secret y' }]);
  const um = m.undoManager();
  m.setHidden(ID, 2, 8, true);
  assert.deepStrictEqual(hidden(m, ID), ['secret']);
  um.undo();
  assert.deepStrictEqual(hidden(m, ID), []);
});

// ---------- a local note's file: the runs are in the block ----------
ok('file round trip', () => {
  const m = new NS.NoteModel([{ id: ID, type: 'p', text: 'a b c' }]);
  m.setHidden(ID, 2, 3, true);
  const kept = JSON.parse(JSON.stringify(m.toBlocks()));
  assert.deepStrictEqual(kept, [{ id: ID, type: 'p', text: 'a b c', hide: [[2, 3]] }]);
  const back = new NS.NoteModel(kept.map((x) => NS.specOf(x, x.id)));
  assert.deepStrictEqual(hidden(back, ID), ['b']);
  // A block without runs is written as before (no new fields).
  assert.deepStrictEqual(NS.plainOf({ id: ID, type: 'p', text: 'x', hide: [], show: [] }), { id: ID, type: 'p', text: 'x' });
});
ok('runs from a file are checked', () => {
  const spec = NS.specOf({ type: 'p', text: 'abc', hide: [[0, 2], [2, 9], [-1, 1], [1, 1], 'x', [0.5, 2]], show: 'no' }, ID);
  assert.deepStrictEqual(spec.hide, [[0, 2]]);
  assert.strictEqual(spec.show, undefined);
  // A block of a type from a newer Orbiterm keeps its fields as they were.
  assert.deepStrictEqual(NS.specOf({ type: 'poll', hide: [[0, 1]] }, ID).e, { hide: [[0, 1]] });
});

// ---------- what the page draws, names and copies ----------
ok('masks: found, hidden by hand, shown by hand', () => {
  const text = 'password: hunter2 and pin 4321';
  const b = { text, hide: [[26, 30]], show: [] };
  assert.deepStrictEqual(S.masks(text, b), [
    { s: 10, e: 17, sec: true },
    { s: 26, e: 30, sec: true, man: true },
  ]);
  assert.deepStrictEqual(S.masks(text, { text, hide: [], show: [[10, 17]] }), []);
  // A hand-hidden run over a found one: hidden by hand (stays dots with the cursor in it).
  assert.deepStrictEqual(S.masks(text, { text, hide: [[10, 17]], show: [] }), [{ s: 10, e: 17, sec: true, man: true }]);
});
ok('no leak in names, cards, the share sheet', () => {
  const text = 'Bank pin 4321 and password: hunter2';
  const b = { text, hide: [[9, 13]], show: [] };
  const v = S.veilOf(text, b);
  assert.strictEqual(v, 'Bank pin •••••••• and password: ••••••••');
  assert(!v.includes('4321') && !v.includes('hunter2'));
  // Side by side (found right after hidden): one row of dots.
  assert.strictEqual(S.veilOf('ab', { text: 'ab', hide: [[0, 1]], show: [] }), '••••••••b');
  // The live note's name (nameOf: the first line, veiled, then the links' words): from a block as the model gives it.
  const m = new NS.NoteModel([{ id: ID, type: 'h1', text: 'Router 9f8e7d [admin](https://x.com)' }]);
  m.setHidden(ID, 7, 13, true);
  const top = m.toBlocks()[0];
  assert.strictEqual(S.veilOf(top.text, top).replace(/\[([^\[\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+)\)/gi, '$1'), 'Router •••••••• admin');
});
ok('⌘C with the cursor in a value, nothing selected: the whole value', () => {
  const text = 'login pin 4321 and password: hunter2!';
  const b = { text, hide: [[10, 14]], show: [] };
  assert.strictEqual(S.copyAt(b, { start: 12, end: 12, collapsed: true }), '4321');
  assert.strictEqual(S.copyAt(b, { start: 10, end: 10, collapsed: true }), '4321'); // at its edge
  assert.strictEqual(S.copyAt(b, { start: 31, end: 31, collapsed: true }), 'hunter2!'); // a found one
  assert.strictEqual(S.copyAt(b, { start: 2, end: 2, collapsed: true }), null); // outside: the page's own copy
  assert.strictEqual(S.copyAt(b, { start: 10, end: 13, collapsed: false }), null); // something selected: the page's own copy
  assert.strictEqual(S.copyAt({ text, hide: [], show: [[29, 37]] }, { start: 31, end: 31, collapsed: true }), null); // shown
});
ok('copy does not show: the note is unchanged by it', () => {
  const [a, b] = pair([{ id: ID, type: 'p', text: 'pin 4321' }]);
  a.setHidden(ID, 4, 8, true);
  const before = JSON.stringify(b.toBlocks());
  const x = a.list()[0];
  assert.strictEqual(S.copyAt(x, { start: 6, end: 6, collapsed: true }), '4321');
  assert.strictEqual(JSON.stringify(b.toBlocks()), before);
  assert.deepStrictEqual(S.masks(x.text, x), [{ s: 4, e: 8, sec: true, man: true }]);
});
ok('⌘⇧H toggles: what is all dots is shown, else hidden', () => {
  const text = 'pin 4321 ok';
  const b = { text, hide: [[4, 8]], show: [] };
  assert.strictEqual(S.allMasked([{ b, a: 4, z: 8 }]), true); // shown
  assert.strictEqual(S.allMasked([{ b, a: 2, z: 8 }]), false); // hidden (all of it)
  assert.strictEqual(S.allMasked([]), false);
  assert.deepStrictEqual(S.runAt(text, b, 6), { s: 4, e: 8, sec: true, man: true });
  assert.deepStrictEqual(S.runAt(text, { text, hide: [], show: [[0, 3]] }, 1), { s: 0, e: 3, shown: true });
  assert.strictEqual(S.runAt(text, b, 10), null);
});

// ---------- the page's strings and the capsule ----------
ok('strings: en and tr have the same keys', () => {
  const en = JSON.parse(fs.readFileSync(path.join(WEB, 'i18n/en/notes.json'), 'utf8'));
  const tr = JSON.parse(fs.readFileSync(path.join(WEB, 'i18n/tr/notes.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(en).sort(), Object.keys(tr).sort());
  for (const k of ['secret.copy', 'secret.copied', 'secret.show', 'secret.hide', 'secret.unhide', 'secret.cut', 'secret.tipHidden']) assert(en[k] && tr[k], k);
  assert.strictEqual(en['secret.copied'], 'Copied ✓');
  assert.strictEqual(tr['secret.copied'], 'Kopyalandı ✓');
});
ok('the page: capsule 1.5 s, the keys, the menu (source)', () => {
  const src = fs.readFileSync(path.join(WEB, 'notes.js'), 'utf8');
  assert(/capDone = setTimeout\(capReset, 1500\)/.test(src), 'Copied ✓ for 1.5 s');
  assert(/e\.shiftKey && e\.code === 'KeyH'/.test(src), '⌘⇧H / Ctrl+Shift+H');
  assert(/e\.code === 'KeyC' && copyAtCaret\(e\)/.test(src), '⌘C / Ctrl+C in a value');
  assert(/if \(!allSel && hideMenu\(e\)\) return;/.test(src), 'the right-click menu');
  // The hand-hidden ones stay dots with the cursor in them: only the found ones show there.
  assert(/querySelectorAll\('\.sec:not\(\.man\)'\)\)\s*o\.classList\.toggle\('here'/.test(src));
});

// ---------- what an AI's note tools read: found and hand-hidden runs as ‹•••›, places kept ----------
// The page's Markdown (notes.js toText) for plain and quote blocks, enough to check places line up.
const md = (list) => list.map((b) => (b.type === 'quote' ? b.text.split('\n').map((l) => `> ${l}`).join('\n') : b.text)).join('\n');
const holed = (list) => md(list.map((b) => ({ ...b, text: S.holes(b.text, b) })));
ok('AI reads hand-hidden and found secrets as the mask', () => {
  const m = new NS.NoteModel([
    { id: 'a', type: 'p', text: 'wifi Kedi123 here' },
    { id: 'b', type: 'p', text: 'db password: hunter2' },
    { id: 'c', type: 'quote', text: 'pin 4711\nline two' },
    { id: 'd', type: 'p', text: 'nothing to hide' },
  ]);
  m.setHidden('a', 5, 12, true);
  m.setHidden('c', 4, 13, true); // "4711\nline": across the quote's line break
  const list = m.list();
  const real = md(list);
  const h = holed(list);
  assert.strictEqual(h.length, real.length, 'stand-ins keep every place');
  assert.strictEqual(h.split('\n').length, real.split('\n').length, 'and every line');
  const ai = S.forAi(h);
  for (const v of ['Kedi123', 'hunter2', '4711', 'line two']) assert(!ai.includes(v), v);
  assert.strictEqual(ai, 'wifi ‹•••› here\ndb password: ‹•••›\n> pin ‹•••›\n> ‹•••› two\nnothing to hide');
  // A password shown by hand is plain for the people in the note, and the app's own mask (redactMore) still covers it for an AI.
  m.setHidden('b', 13, 20, false);
  assert(S.forAi(holed(m.list())).includes('hunter2'));
});
ok('AI edits next to a masked run are refused, elsewhere allowed; a whole rewrite is refused', () => {
  const m = new NS.NoteModel([
    { id: 'a', type: 'p', text: 'wifi Kedi123 here' },
    { id: 'b', type: 'p', text: 'nothing to hide' },
  ]);
  m.setHidden('a', 5, 12, true);
  const real = md(m.list());
  const h = holed(m.list());
  assert.strictEqual(S.editHitsMask(real, h, 'wifi'), true);
  assert.strictEqual(S.editHitsMask(real, h, 'here\nnothing'), true);
  assert.strictEqual(S.editHitsMask(real, h, 'nothing'), false);
  assert.strictEqual(S.editHitsMask(real, h, 'not in it'), false);
  // notes.js refuses note_write when the stand-ins differ from the real text.
  assert.notStrictEqual(h, real);
  const plain = new NS.NoteModel([{ id: 'b', type: 'p', text: 'nothing to hide' }]);
  assert.strictEqual(holed(plain.list()), md(plain.list()));
});
ok('the page reads notes for AI through the mask (source)', () => {
  const src = fs.readFileSync(path.join(WEB, 'notes.js'), 'utf8');
  assert(/markdown: aiText\(blocksOf\(n\)\)/.test(src), 'agentRead');
  assert(/preview: shown\.length > 160/.test(src), 'agentList');
  assert(/SX\.editHitsMask\(md, holedText\(have\), old\)/.test(src), 'note_edit');
  assert(/if \(holedText\(have\) !== md\) return bad\(/.test(src), 'note_write');
});

console.log(`notes-hide: ${n} checks ok`);
