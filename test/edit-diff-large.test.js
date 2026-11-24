import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, withPackage, takeWords, SCENE_CLOCK } from './edit-diff-helpers.js';

// The plan's caps: 400 caption cues and 3,000 take words in one proposal.
const CUES = 400;
const WORDS = 3000;
const cueList = (edit = {}) => Array.from({ length: CUES }, (_, i) => ({ id: `c${i}`, start: i * 0.1, end: i * 0.1 + 0.09, text: edit[i] ?? `cue number ${i} says words` }));

function largePair() {
  const before = withPackage(baseProject(), (p) => { p.editSettings.captions.cues = cueList(); });
  const after = withPackage(before, (p) => {
    p.editSettings.captions.cues = cueList({ 7: 'cue number 7 says wurds', 250: 'a different cue', 399: 'last one changed' });
    p.takePlan.takeExcludes = [{ takeId: 'tk_a', ranges: [{ from: 100, to: 130 }, { from: 400, to: 410 }] }];
    p.takePlan.speed = 1.03;
    p.editSettings.music.volumeDb = -30;
  });
  return { before, after, ctx: { scenes: SCENE_CLOCK, duration: 48, takeWords: { tk_a: takeWords(WORDS) } } };
}

// Generous bounds: they catch an accidental O(n^2) over 400 cues and 3,000 words, not a slow or loaded machine.
const COLD_LIMIT_MS = 1000;
const WARM_LIMIT_MS = 500;

test('400 cues and 3,000 words diff within generous time bounds, and twice gives the same result', () => {
  const { before, after, ctx } = largePair();
  const cold = process.hrtime.bigint();
  const items = diffProjects(before, after, ctx);
  const coldMs = Number(process.hrtime.bigint() - cold) / 1e6;
  const warm = process.hrtime.bigint();
  const again = diffProjects(before, after, ctx);
  const warmMs = Number(process.hrtime.bigint() - warm) / 1e6;
  assert.deepEqual(again, items);
  assert.ok(warmMs < WARM_LIMIT_MS, `${warmMs} ms`);
  assert.ok(coldMs < COLD_LIMIT_MS, `first call ${coldMs} ms`);
});

test('the large diff finds exactly the three cue edits, two cuts, the pace and the music level', () => {
  const { before, after, ctx } = largePair();
  const items = diffProjects(before, after, ctx);
  const count = (kind) => items.filter((i) => i.kind === kind).length;
  assert.equal(count('captions_text'), 3);
  assert.equal(count('cut'), 2);
  assert.equal(count('timing'), 1);
  assert.equal(count('audio'), 1);
  assert.equal(count('length'), 1);
  assert.equal(items.length, 8);
  const cut = items.find((i) => i.kind === 'cut');
  assert.equal(cut.words.length, 60);
});
