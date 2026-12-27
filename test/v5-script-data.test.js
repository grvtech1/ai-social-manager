// App v5 P1B (PR B4): the GET /api/content/:id/looks answer -> one plain, frozen screen state. The frozen fixture
// (test/fixtures/v5-script-looks.json, written from the contract in P1B-PLAN section 3) is shared with the backend's test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8'));
const DATA = FIXTURE.data;
const deepFrozen = (o) => o === null || typeof o !== 'object' || (Object.isFrozen(o) && Object.values(o).every(deepFrozen));

test('the fixture is the envelope of the contract: { ok, data, error } with data holding every field of section 3', () => {
  assert.deepEqual(Object.keys(FIXTURE).sort(), ['data', 'error', 'ok']);
  assert.deepEqual(Object.keys(DATA).sort(), ['canWrite', 'hookPick', 'hooks', 'lang', 'lineCount', 'lineVoice', 'lines', 'looks', 'madeAs', 'recordNext', 'script', 'seconds', 'title', 'unplanned', 'versionId']);
  for (const l of DATA.lines) assert.deepEqual(Object.keys(l).sort(), ['at', 'frame', 'lineId', 'look', 'n', 'narration', 'pickId', 'reason', 'rev', 'role', 'source']);
  for (const h of DATA.hooks) assert.deepEqual(Object.keys(h).sort(), ['answer', 'checksPassed', 'checksTotal', 'chosen', 'index', 'misses', 'overTime', 'rationale', 'supported', 'text', 'why']);
});

test('the fixture maps to the screen state with no loss: every line, hook and look keeps its fields', () => {
  const s = fromLooks(DATA);
  assert.deepEqual(s.script, DATA.script);
  assert.equal(s.title, DATA.title);
  assert.equal(s.madeAs, DATA.madeAs);
  assert.equal(s.seconds, DATA.seconds);
  assert.equal(s.lineCount, DATA.lineCount);
  assert.equal(s.unplanned, DATA.unplanned);
  assert.equal(s.canWrite, true);
  assert.deepEqual(s.lines, DATA.lines);
  assert.deepEqual(s.hooks, DATA.hooks);
  assert.deepEqual(s.hookPick, DATA.hookPick);
  assert.deepEqual(s.looks, DATA.looks);
});

test('the language of his words becomes a lang attribute (Hinglish is "hi-Latn"); English has none', () => {
  assert.equal(fromLooks(DATA).lang, 'hi-Latn');
  assert.equal(fromLooks({ ...DATA, lang: 'english' }).lang, '');
  assert.equal(fromLooks({ ...DATA, lang: 'en' }).lang, '');
  assert.equal(fromLooks({ ...DATA, lang: 'hi-Latn' }).lang, 'hi-Latn');
});

test('the state is deeply frozen and the answer is left alone', () => {
  const copy = JSON.parse(JSON.stringify(DATA));
  const s = fromLooks(copy);
  assert.ok(deepFrozen(s));
  assert.deepEqual(copy, DATA);
  assert.notEqual(s.lines, copy.lines);
});

test('approval comes from the video page answer: approved and scheduled, both default to false', () => {
  assert.deepEqual(fromLooks(DATA).approval, { approved: false, scheduled: false });
  assert.deepEqual(fromLooks(DATA, { approved: true, scheduled: true }).approval, { approved: true, scheduled: true });
});

test('a damaged answer gives an empty state that says "unknown": no throw, no blank page', () => {
  for (const bad of [null, undefined, 'x', 7, {}, { script: null }]) {
    const s = fromLooks(bad);
    assert.equal(s.script.state, 'unknown');
    assert.deepEqual(s.lines, []);
    assert.deepEqual(s.hooks, []);
    assert.equal(s.canWrite, false);
  }
});

test('a look key this screen does not know is kept (planned, never "missing forever") and flagged; known looks carry no flag', () => {
  const s = fromLooks({ ...DATA, unplanned: 0, lines: [{ ...DATA.lines[0], look: 'hologram' }, { ...DATA.lines[1] }] });
  assert.equal(s.lines[0].look, 'hologram');
  assert.equal(s.lines[0].unknownLook, true);
  assert.equal('unknownLook' in s.lines[1], false);
  assert.equal(s.unplanned, 0);
  const none = fromLooks({ ...DATA, unplanned: undefined, lines: [{ ...DATA.lines[0], look: 'hologram' }, { ...DATA.lines[1], look: null }] });
  assert.equal(none.unplanned, 1, 'only a line with no look at all is still to plan');
  assert.equal(fromLooks({ ...DATA, lines: [{ ...DATA.lines[0], look: '' }] }).lines[0].look, null);
});

test('odd values are cleaned: unknown source -> null, bad numbers -> safe ones, a frame address that is not this app\'s own is dropped', () => {
  const s = fromLooks({
    ...DATA,
    lines: [
      { lineId: 's1', n: 1, role: 'hook', narration: 'a', at: 'soon', look: 'neon', source: 'bot', reason: 5, rev: -3, pickId: 7, frame: { kind: 'take', url: 'https://evil.example/x.png', text: null, real: true } },
      { lineId: 's2', n: 2, role: 'point', narration: 'b', at: 4, look: 'face', source: 'ai', reason: 'r', rev: 2, pickId: 'pck_1', frame: { kind: 'laser', url: '/v5/looks/face.jpg' } },
      { lineId: 's3', n: 3, narration: 'c', frame: { kind: 'page', url: '//evil.example/x.png' } },
      { lineId: 's4', n: 4, narration: 'd', frame: { kind: 'page', url: 'javascript:alert(1)' } },
      { lineId: 's5', n: 5, narration: 'e', frame: { kind: 'sample', url: '/v5/looks/clip.jpg' } },
    ],
  });
  const [a, b, c, d, e] = s.lines;
  assert.deepEqual({ at: a.at, look: a.look, source: a.source, reason: a.reason, rev: a.rev, pickId: a.pickId }, { at: null, look: 'neon', source: null, reason: '', rev: 0, pickId: null });
  assert.equal(a.frame.url, null);
  assert.equal(b.frame.kind, 'none');
  assert.equal(c.frame.url, null);
  assert.equal(d.frame.url, null);
  assert.equal(e.frame.url, '/v5/looks/clip.jpg');
});

test('a frame address is used only under /files/, /api/takes/ or /v5/looks/ (any other own path shows the none well)', () => {
  const url = (u) => fromLooks({ ...DATA, lines: [{ lineId: 'x', n: 1, narration: 'a', frame: { kind: 'page', url: u } }] }).lines[0].frame.url;
  assert.equal(url('/files/pages/a.png'), '/files/pages/a.png');
  assert.equal(url('/api/takes/ast_1/frame?t=1'), '/api/takes/ast_1/frame?t=1');
  assert.equal(url('/api/admin/secret'), null);
  assert.equal(url('/v5/other.png'), null);
  assert.equal(url('/files/../data/app.db'), null);
  assert.equal(url('/files/%2e%2e/x'), null);
  assert.equal(url('/filesx/a.png'), null);
  assert.equal(url('/files/%252e%252e/x'), null, 'double encoding');
});

test('lines keep the order the server gave them (script order) and a line without an id is left out', () => {
  const s = fromLooks({ ...DATA, lines: [{ lineId: 'b', n: 2, narration: 'x' }, { n: 9, narration: 'nope' }, { lineId: 'a', n: 1, narration: 'y' }] });
  assert.deepEqual(s.lines.map((l) => l.lineId), ['b', 'a']);
});

test('canWrite is true only when the server says exactly true (a missing answer means read only)', () => {
  assert.equal(fromLooks({ ...DATA, canWrite: false }).canWrite, false);
  assert.equal(fromLooks({ ...DATA, canWrite: 'yes' }).canWrite, false);
  const { canWrite, ...without } = DATA;
  assert.equal(fromLooks(without).canWrite, false);
});

test('the version the lines show and the kind of voice (what a hand edit does to the sound) come with the state', () => {
  assert.equal(fromLooks(DATA).versionId, DATA.versionId);
  assert.equal(fromLooks({ ...DATA, versionId: undefined }).versionId, null);
  assert.equal(fromLooks(DATA).voice.kind, 'free');
  for (const kind of ['baked', 'own', 'animated', 'waiting', 'stored', 'paid', 'free']) assert.equal(fromLooks({ ...DATA, lineVoice: kind }).voice.kind, kind);
  assert.equal(fromLooks({ ...DATA, lineVoice: 'new' }).voice.kind, 'unknown');
  assert.equal(fromLooks({ ...DATA, lineVoice: undefined }).voice.kind, 'unknown');
  assert.equal(fromLooks(null).versionId, null);
  assert.equal(fromLooks(null).voice.kind, 'unknown');
});
