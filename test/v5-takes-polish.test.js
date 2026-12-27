// Polish round, the Takes screen: the step bar of the other screens with 2 lit, and what waits for him stands before the other ways on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyView, topView } from '../public/v5/features/takes/takes.view.js';
import { takesModel } from '../public/v5/features/takes/takes.model.js';

test('the step bar stands on Takes with step 2 lit; Script and Edit are ways there', () => {
  const top = String(topView({ title: 'Made up video', lang: 'en', id: 'cnt_1' }));
  assert.match(top, /<li class="st now" aria-current="step"><b>2<\/b>/);
  assert.match(top, /<a class="st-link" href="#\/script\/cnt_1">/);
  assert.match(top, /<a class="st-link" href="#\/edit\/cnt_1">/);
  assert.match(top, /href="#\/videos"/);
});

test('with no take the black button says "Record a take", and nothing is said about playing takes', () => {
  const model = takesModel({ answer: { takes: [], total: 0, maxTakes: 30, plan: null, joined: null, jobs: {}, kaggle: false, offlineSpeech: false }, words: { lines: 1, takes: [] }, jobs: [], video: {}, changed: null });
  const out = String(bodyView(model, { id: 'cnt_1', open: null, ask: null, busy: false, marking: null, said: null }));
  assert.match(out, /<a class="btn k" href="#\/record\/cnt_1">Record a take<\/a>/);
  assert.doesNotMatch(out, /Record another/);
  assert.doesNotMatch(String(topView({ title: 'Made up video', lang: 'en', id: 'cnt_1', empty: true })), /tk-intro/);
  assert.match(String(topView({ title: 'Made up video', lang: 'en', id: 'cnt_1' })), /<p class="tk-intro">Play a take, or leave out what is not good\.<\/p>/);
});

test('chosen takes that are not in the video come before the other ways on', () => {
  const take = { id: 'ast_a', name: 'a.mp4', url: '/files/uploads/a.mp4', proxyUrl: null, createdAt: '2026-12-20T10:00:00.000Z', seconds: 4, clipped: false, measured: true, transcript: { words: 1, source: 'Whisper', text: 'x' }, exclude: [], unheard: null };
  const plan = { engine: 'lines', madeAt: '2026-12-21T10:00:00.000Z', points: [], lines: [{ id: 'hook:1', status: 'kept', takeId: 'ast_a', start: 0, end: 2 }], pieces: [], leftOut: [] };
  const model = takesModel({ answer: { takes: [take], total: 1, maxTakes: 30, plan, joined: null, jobs: {}, kaggle: false, offlineSpeech: false }, words: { lines: 1, takes: [] }, jobs: [], video: {}, changed: null });
  assert.ok(model.notInVideo, 'made-up data: the choice is not in the video yet');
  const out = String(bodyView(model, { id: 'cnt_1', open: null, ask: null, busy: false, marking: null, said: null }));
  assert.ok(out.indexOf('data-act="join"') < out.indexOf('class="tk-ways"'), 'the decision first');
});

test('the takes stand before the lines table; a line with no take puts the table first', () => {
  const take = { id: 'ast_a', name: 'a.mp4', url: '/files/uploads/a.mp4', proxyUrl: null, createdAt: '2026-12-20T10:00:00.000Z', seconds: 4, clipped: false, measured: true, transcript: null };
  const model = takesModel({ answer: { takes: [take], total: 1, maxTakes: 30, plan: null, joined: null, jobs: {}, kaggle: false, offlineSpeech: false }, words: { lines: 1, takes: [] }, jobs: [], video: {}, changed: null });
  const lines = { missing: 0, summary: 'Every line is in your video.', points: [], pointOnly: false, stale: false, chooser: null };
  const ui = { id: 'cnt_1', open: null, ask: null, busy: false, marking: null, said: null };
  const at = (out) => [out.indexOf('class="tk-sheet"'), out.indexOf('class="tk-lines"')];
  const [sheet, table] = at(String(bodyView({ ...model, lines }, ui)));
  assert.ok(sheet >= 0 && sheet < table, 'the takes first');
  const [late, early] = at(String(bodyView({ ...model, lines: { ...lines, missing: 1 } }, ui)));
  assert.ok(early >= 0 && early < late, 'a line with no take is what to act on');
});
