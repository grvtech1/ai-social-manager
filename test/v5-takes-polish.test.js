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

test('chosen takes that are not in the video come before the other ways on', () => {
  const take = { id: 'ast_a', name: 'a.mp4', url: '/files/uploads/a.mp4', proxyUrl: null, createdAt: '2026-12-20T10:00:00.000Z', seconds: 4, clipped: false, measured: true, transcript: { words: 1, source: 'Whisper', text: 'x' }, exclude: [], unheard: null };
  const plan = { engine: 'lines', madeAt: '2026-12-21T10:00:00.000Z', points: [], lines: [{ id: 'hook:1', status: 'kept', takeId: 'ast_a', start: 0, end: 2 }], pieces: [], leftOut: [] };
  const model = takesModel({ answer: { takes: [take], total: 1, maxTakes: 30, plan, joined: null, jobs: {}, kaggle: false, offlineSpeech: false }, words: { lines: 1, takes: [] }, jobs: [], video: {}, changed: null });
  assert.ok(model.notInVideo, 'made-up data: the choice is not in the video yet');
  const out = String(bodyView(model, { id: 'cnt_1', open: null, ask: null, busy: false, marking: null, said: null }));
  assert.ok(out.indexOf('data-act="join"') < out.indexOf('class="tk-ways"'), 'the decision first');
});
