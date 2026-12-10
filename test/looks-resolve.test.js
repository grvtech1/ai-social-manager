// P1B B1: the text hash of a line, and which saved look still belongs to which line of the current script. Pure.
// A look belongs to the WORDS of a line, never to a version note: whatever versions came after, a row is valid when the line's
// hash matches, or when it is his pick and the words are only slightly different (a small edit).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-resolve.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { lineHash, wordsOf, wordsSimilar } from '../src/looks/text-hash.js';
import { resolveLooks } from '../src/looks/resolve.js';

const scene = (id, narration) => ({ id, narration });
const row = (lineId, narration, over = {}) => ({ content_id: 'c1', line_id: lineId, version_id: 'v1', look: 'screen', source: 'ai', reason: 'why', text_hash: lineHash(narration), words: wordsOf(narration), rev: 1, updated_at: 'x', ...over });
const owner = (lineId, narration, over = {}) => row(lineId, narration, { source: 'owner', look: 'riso', reason: '', ...over });
const resolve = (scenes, rows) => resolveLooks({ scenes, rows });

test('lineHash: 16 hex, same for case, punctuation and spacing changes', () => {
  const h = lineHash('Is this the end of Hinglish, really?');
  assert.match(h, /^[0-9a-f]{16}$/);
  assert.equal(lineHash('  is THIS the end of hinglish   really '), h);
  assert.equal(lineHash('Is this the end... of Hinglish; really!!'), h);
  assert.notEqual(lineHash('Is this the end of Hinglish, truly?'), h);
});

test('lineHash: punctuation between words is a space, digits and Devanagari letters stay', () => {
  assert.equal(lineHash('price,now'), lineHash('price now'));
  assert.notEqual(lineHash('5 apps'), lineHash('6 apps'));
  assert.notEqual(lineHash('यह क्या है'), lineHash('यह क्या'));
  assert.equal(lineHash('यह क्या है?'), lineHash('यह क्या है'));
});

test('lineHash: the same Devanagari letter written composed or decomposed hashes the same (NFC)', () => {
  assert.equal(lineHash('क़'), lineHash('क़'));
  assert.equal(wordsOf('क़'), wordsOf('क़'));
});

test('lineHash: empty, missing, punctuation-only and non-text input all hash like the empty line, never throw', () => {
  for (const v of ['', null, undefined, 42, '?!...', '   ']) assert.match(lineHash(v), /^[0-9a-f]{16}$/);
  assert.equal(lineHash(null), lineHash(''));
  assert.equal(lineHash('?!...'), lineHash(''));
});

test('wordsOf: the normalised words, cut at 400 characters', () => {
  assert.equal(wordsOf('  Ye TOOL, free hai! '), 'ye tool free hai');
  assert.equal(wordsOf(null), '');
  assert.ok(wordsOf('word '.repeat(200)).length <= 400);
});

test('wordsOf cuts at a whole word: no partial token is ever stored', () => {
  const tokens = (from, n) => Array.from({ length: n }, (_, i) => `w${String(from + i).padStart(5, '0')}`); // 6 chars + a space = 7
  const a = tokens(0, 70).join(' '); // 489 characters
  const out = wordsOf(a);
  assert.ok(out.length <= 400 && out.length > 380, String(out.length));
  const whole = new Set(a.split(' '));
  assert.ok(out.split(' ').every((t) => whole.has(t)), 'every stored token is a whole word of the line');
  assert.equal(out, a.slice(0, out.length));
  assert.ok(a[out.length] === ' ', 'the cut sits on a word boundary');
  // a lone word longer than 400 characters has no boundary to cut at: its first 400 characters are kept
  assert.equal(wordsOf('x'.repeat(450)).length, 400);
});

test('two 450-character lines that share their first 400 characters compare as similar (accepted: only the tail differs)', () => {
  const head = Array.from({ length: 56 }, (_, i) => `w${String(i).padStart(5, '0')}`).join(' '); // 391 characters
  const a = `${head} alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi`;
  const b = `${head} one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen`;
  assert.ok(a.length >= 450 && b.length >= 450);
  assert.equal(wordsOf(a).slice(0, 391), wordsOf(b).slice(0, 391));
  assert.notEqual(lineHash(a), lineHash(b));
  assert.equal(wordsSimilar(wordsOf(a), wordsOf(b)), true);
});

test('wordsSimilar: a small edit is similar, another sentence is not, empty is never similar', () => {
  assert.equal(wordsSimilar(wordsOf('Ye tool free hai'), wordsOf('Ye tool bilkul free hai')), true);
  assert.equal(wordsSimilar(wordsOf('Ye tool free hai'), wordsOf('Aaj hum agents samjhenge')), false);
  assert.equal(wordsSimilar('', ''), false);
  assert.equal(wordsSimilar('a b c', ''), false);
  assert.equal(wordsSimilar('a b c', 'a b c'), true);
});

test('same id and same hash: the saved look is valid', () => {
  const [out] = resolve([scene('s1', 'Open the app.')], [row('s1', 'Open the app.', { rev: 3, reason: 'A real page backs this line.' })]);
  assert.deepEqual({ ...out }, { lineId: 's1', look: 'screen', source: 'ai', reason: 'A real page backs this line.', rev: 3, planned: true });
});

test("the words changed and the row is the AI's: ignored (shows no look), the rev is still the row's", () => {
  const [out] = resolve([scene('s1', 'A different sentence.')], [row('s1', 'Open the app.', { rev: 4 })]);
  assert.deepEqual({ ...out }, { lineId: 's1', look: null, source: null, reason: '', rev: 4, planned: false });
});

test('an AI row for a SIMILAR sentence is still ignored (only his pick survives a small edit)', () => {
  const [out] = resolve([scene('s1', 'Ye tool bilkul free hai')], [row('s1', 'Ye tool free hai')]);
  assert.equal(out.look, null);
  assert.equal(out.planned, false);
});

test('a small edit keeps his pick: "Ye tool free hai" -> "Ye tool bilkul free hai"', () => {
  const [out] = resolve([scene('s3', 'Ye tool bilkul free hai')], [owner('s3', 'Ye tool free hai', { rev: 2 })]);
  assert.deepEqual({ ...out }, { lineId: 's3', look: 'riso', source: 'owner', reason: '', rev: 2, planned: true });
});

test('his pick does NOT stay on a different sentence that reuses the id, whatever version came after the rewrite', () => {
  // He picked a look on s3; the script was regenerated (the AI reused s3 for another sentence); a Storyboard, Takes or hook
  // version came later. Nothing here knows about versions: only the words decide.
  const [out] = resolve([scene('s3', 'Aaj hum agents samjhenge')], [owner('s3', 'Pehla tool bilkul free hai', { rev: 5 })]);
  assert.equal(out.look, null);
  assert.equal(out.planned, false);
  assert.equal(out.rev, 5);
});

test('AI muqabla: a whole other script picked into the video does not inherit his looks', () => {
  const mine = ['Ye tool free hai', 'Pehle app kholo', 'Phir settings me jao', 'Yahan token dalo', 'Bas ho gaya'];
  const rows = mine.map((t, i) => owner(`s${i + 1}`, t));
  const picked = ['Agents ab kaam khud karte hain', 'Teen cheezein yaad rakho', 'Pehli cheez memory hai', 'Doosri cheez tools hain', 'Teesri cheez plan hai'];
  assert.ok(resolve(picked.map((t, i) => scene(`s${i + 1}`, t)), rows).every((o) => o.look === null && !o.planned));
});

test('Restored version N: the older script has other words, so looks written for the newer one are not carried over', () => {
  const newer = ['Naya hook yahan hai', 'Dekho ye screen par', 'Number sirf 40 hai'];
  const rows = newer.map((t, i) => owner(`s${i + 1}`, t));
  const restored = ['Purana hook alag tha', 'Pehle ye karna', 'Fir wo karna'];
  assert.ok(resolve(restored.map((t, i) => scene(`s${i + 1}`, t)), rows).every((o) => !o.planned));
});

test('a line that stayed the same keeps its look next to lines that changed', () => {
  const rows = [row('s1', 'Old one.'), row('s2', 'Old two.', { look: 'text' }), owner('s3', 'Same three.', { look: 'clip' })];
  const out = resolve([scene('s1', 'New one.'), scene('s2', 'New two.'), scene('s3', 'Same three.')], rows);
  assert.deepEqual(out.map((o) => [o.lineId, o.look]), [['s1', null], ['s2', null], ['s3', 'clip']]);
});

test('an owner row with no saved words is only valid for the exact same hash', () => {
  const [out] = resolve([scene('s1', 'Ye tool bilkul free hai')], [owner('s1', 'Ye tool free hai', { words: '' })]);
  assert.equal(out.look, null);
});

test('a line that was removed: no output for it, and the input rows are untouched', () => {
  const rows = Object.freeze([Object.freeze(row('s1', 'One.')), Object.freeze(row('s9', 'Gone.'))]);
  const out = resolve([scene('s1', 'One.')], rows);
  assert.equal(out.length, 1);
  assert.equal(rows.length, 2);
});

test('the output follows the script order, not the order of the rows', () => {
  const scenes = [scene('s3', 'c.'), scene('s1', 'a.'), scene('s2', 'b.')];
  const rows = [row('s1', 'a.'), row('s2', 'b.'), row('s3', 'c.')];
  assert.deepEqual(resolve(scenes, rows).map((o) => o.lineId), ['s3', 's1', 's2']);
});

test('no rows at all: every line is unplanned with rev 0', () => {
  const out = resolve([scene('s1', 'a.'), scene('s2', 'b.')], []);
  assert.deepEqual(out.map((o) => [o.look, o.planned, o.rev]), [[null, false, 0], [null, false, 0]]);
  assert.ok(Object.isFrozen(out) && Object.isFrozen(out[0]));
});
