// P1B B1: the text hash of a line, and which saved look still belongs to which line of the current script. Pure.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-resolve.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { lineHash } from '../src/looks/text-hash.js';
import { resolveLooks, isRewrite } from '../src/looks/resolve.js';

const scene = (id, narration) => ({ id, narration });
const row = (lineId, narration, over = {}) => ({ content_id: 'c1', line_id: lineId, version_id: 'v1', look: 'screen', source: 'ai', reason: 'why', text_hash: lineHash(narration), rev: 1, updated_at: 'x', ...over });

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

test('lineHash: empty, missing and non-text input still give a hash, never throw', () => {
  for (const v of ['', null, undefined, 42]) assert.match(lineHash(v), /^[0-9a-f]{16}$/);
  assert.equal(lineHash(null), lineHash(''));
});

test('same id and same hash: the saved look is valid', () => {
  const scenes = [scene('s1', 'Open the app.')];
  const [out] = resolveLooks({ scenes, rows: [row('s1', 'Open the app.', { rev: 3, reason: 'A real page backs this line.' })], rewritten: false });
  assert.deepEqual({ ...out }, { lineId: 's1', look: 'screen', source: 'ai', reason: 'A real page backs this line.', rev: 3, planned: true });
});

test('the words changed and the row is the AI: ignored (shows no look), the rev is still the row\'s', () => {
  const [out] = resolveLooks({ scenes: [scene('s1', 'A different sentence.')], rows: [row('s1', 'Open the app.', { rev: 4 })], rewritten: false });
  assert.deepEqual({ ...out }, { lineId: 's1', look: null, source: null, reason: '', rev: 4, planned: false });
});

test('the words changed a little, the row is his, nothing was rewritten: his pick is kept', () => {
  const [out] = resolveLooks({ scenes: [scene('s1', 'Open the app now.')], rows: [row('s1', 'Open the app.', { source: 'owner', look: 'riso' })], rewritten: false });
  assert.equal(out.look, 'riso');
  assert.equal(out.source, 'owner');
  assert.equal(out.planned, true);
});

test('the words changed, the row is his, and the script was rewritten: ignored', () => {
  const [out] = resolveLooks({ scenes: [scene('s1', 'Brand new words.')], rows: [row('s1', 'Open the app.', { source: 'owner' })], rewritten: true });
  assert.equal(out.look, null);
  assert.equal(out.planned, false);
});

test('a rewrite that reuses ids does not hand old looks to new sentences, but a line that stayed the same keeps its look', () => {
  const rows = [row('s1', 'Old one.'), row('s2', 'Old two.', { look: 'text' }), row('s3', 'Same three.', { look: 'clip', source: 'owner' })];
  const scenes = [scene('s1', 'New one.'), scene('s2', 'New two.'), scene('s3', 'Same three.')];
  const out = resolveLooks({ scenes, rows, rewritten: true });
  assert.deepEqual(out.map((o) => [o.lineId, o.look]), [['s1', null], ['s2', null], ['s3', 'clip']]);
});

test('a line that was removed: no output for it, and the input rows are untouched', () => {
  const rows = Object.freeze([Object.freeze(row('s1', 'One.')), Object.freeze(row('s9', 'Gone.'))]);
  const out = resolveLooks({ scenes: [scene('s1', 'One.')], rows, rewritten: false });
  assert.equal(out.length, 1);
  assert.equal(rows.length, 2);
});

test('the output follows the script order, not the order of the rows', () => {
  const scenes = [scene('s3', 'c.'), scene('s1', 'a.'), scene('s2', 'b.')];
  const rows = [row('s1', 'a.'), row('s2', 'b.'), row('s3', 'c.')];
  assert.deepEqual(resolveLooks({ scenes, rows, rewritten: false }).map((o) => o.lineId), ['s3', 's1', 's2']);
});

test('no rows at all: every line is unplanned with rev 0', () => {
  const out = resolveLooks({ scenes: [scene('s1', 'a.'), scene('s2', 'b.')], rows: [], rewritten: false });
  assert.deepEqual(out.map((o) => [o.look, o.planned, o.rev]), [[null, false, 0], [null, false, 0]]);
  assert.ok(Object.isFrozen(out) && Object.isFrozen(out[0]));
});

test('isRewrite: only a drafted or regenerated version rewrites the script', () => {
  assert.equal(isRewrite({ change_note: 'Script drafted from the idea' }), true);
  assert.equal(isRewrite({ change_note: 'Regenerated: shorter' }), true);
  assert.equal(isRewrite({ change_note: 'Hook changed to option 2' }), false);
  assert.equal(isRewrite({ change_note: '' }), false);
  assert.equal(isRewrite({}), false);
  assert.equal(isRewrite(null), false);
});
