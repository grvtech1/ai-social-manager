// The "needs review" mark of an anchored caption: it is derived from the caption's own record (no editNotes entry that can fill up),
// it goes when the words come back or when he saves the caption again on purpose, and it is set whenever a caption stands on only
// some of its words (also when a cut was only partly taken off, and when one line of a caption's point changed take).
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { TAKE, anchoredProject, made, context, cuesOf, openDb, wordIndex } from './caption-anchors-helpers.js';

before(() => openDb('caption-anchors-review'));

const go = (project, command, ctx = context()) => applyEditorCommand(project, command, ctx).project;
const byText = (project, text) => cuesOf(project).find((c) => c.text === text);
const OPENAI = 'OpenAI released another model';
const cut = (project, first, last = first, on = true) => go(project, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: first, lastWord: last }], cut: on });
const asSent = (cues) => cues.map(({ id, start, end, text }) => ({ id, start, end, text }));
const lineWords = (texts, start = 100) => texts.map((text, i) => ({ text, start: start + i * 0.4, end: start + i * 0.4 + 0.3 }));

test('a mark carries its own sentence, and no editNotes entry is written for it (a full note list can never block a split)', async () => {
  const { project } = await anchoredProject();
  const marked = cut(project, wordIndex('released'));
  const cue = byText(marked, OPENAI);
  assert.equal(cue.anchor.review, true);
  assert.match(cue.anchor.why, /"OpenAI released another model"/);
  assert.equal((marked.package.editNotes ?? []).filter((n) => n.code === 'caption_review').length, 0);
  assert.ok(marked.notices.some((n) => n.includes('"OpenAI released another model"')), 'the draft still says it in its notices');
  const full = structuredClone(marked);
  full.package.editNotes = Array.from({ length: 40 }, (_, i) => ({ code: 'reused_visual', sceneId: 's1', message: `note ${i}` }));
  assert.doesNotThrow(() => go(full, { type: 'point.split', sceneId: 's5', wordIndex: 1 }), '40 other notes and a mark on a caption: the split still fits');
});

test('restoring the cut words clears the mark and its sentence; a cut that is only partly taken off keeps it', async () => {
  const { project } = await anchoredProject();
  const a = wordIndex('released');
  const b = wordIndex('another');
  const marked = cut(cut(project, a), b);
  assert.equal(byText(marked, OPENAI).anchor.review, true);
  const half = cut(marked, a, a, false);
  assert.equal(byText(half, OPENAI).anchor.review, true, 'one word is still cut');
  const back = cut(half, b, b, false);
  assert.equal(Object.hasOwn(byText(back, OPENAI).anchor, 'review'), false);
  assert.equal(Object.hasOwn(byText(back, OPENAI).anchor, 'why'), false);
  assert.equal((back.notices ?? []).some((n) => n.includes('OpenAI released')), false);
  assert.deepEqual(cuesOf(back), cuesOf(project), 'the caption is exactly as it was');
});

test('a caption whose words were all cut and then only partly restored is marked', async () => {
  const { project } = await anchoredProject();
  const first = wordIndex('OpenAI');
  const last = wordIndex('model');
  const gone = cut(project, first, last);
  assert.equal(Object.hasOwn(byText(gone, OPENAI).anchor, 'review'), false, 'all words gone: it is hidden, not marked');
  const some = cut(gone, first, first + 1, false);
  const cue = byText(some, OPENAI);
  assert.equal(cue.anchor.review, true);
  assert.match(cue.anchor.why, /"OpenAI released another model"/);
  const all = cut(some, first + 2, last, false);
  assert.equal(Object.hasOwn(byText(all, OPENAI).anchor, 'review'), false, 'every word is back: no mark');
});

test('saving a marked caption again with a new text or time (on purpose) clears its mark; saving it unchanged does not', async () => {
  const { project, anchoring } = await anchoredProject();
  const marked = cut(project, wordIndex('released'));
  const sent = asSent(cuesOf(marked));
  const same = go(marked, { type: 'captions.set', cues: sent }, { captionAnchoring: anchoring });
  assert.equal(byText(same, OPENAI).anchor.review, true, 'the list was sent back as it was: he has not looked at this caption');
  const fixed = sent.map((c) => (c.text === OPENAI ? { ...c, text: 'OpenAI released a new model' } : c));
  const out = go(marked, { type: 'captions.set', cues: fixed }, { captionAnchoring: anchoring });
  const cue = byText(out, 'OpenAI released a new model');
  assert.equal(Object.hasOwn(cue.anchor, 'review'), false);
  assert.equal(Object.hasOwn(cue.anchor, 'why'), false);
  assert.equal((out.notices ?? []).some((n) => n.includes('OpenAI released')), false);
});

test('a caption over two lines of one point is marked when only one of the lines takes another take', async () => {
  const { project, anchoring } = await anchoredProject();
  const { cues } = await made();
  const wide = { start: cues[1].start, end: cues[1].end + 3.2, text: 'OpenAI and then developers tried it' };
  const both = go(project, { type: 'captions.set', cues: [wide] }, { captionAnchoring: anchoring });
  assert.ok(cuesOf(both)[0].anchor);
  const words = lineWords(['Today', 'OpenAI', 'released', 'another', 'model', 'for', 'everyone.']);
  const out = go(both, { type: 'line.take', lineId: 's3:1', takeId: 'tk_b', firstWord: 0, lastWord: 6 }, { takeWords: words });
  const cue = cuesOf(out)[0];
  assert.equal(cue.anchor.review, true, 'half of its words are now in another take');
  assert.match(cue.anchor.why, /two lines/);
  assert.equal(cue.anchor.takeId, TAKE, 'it is not moved to words it may not be on');
});

test('a per-caption time edit (caption.override) is not tied to words: structure commands stay refused while one is stored over hand-made captions', async () => {
  const { project } = await anchoredProject();
  const pinned = structuredClone(project);
  pinned.package.editSettings.captionOverride = [{ cueIndex: 1, startMs: 11000, endMs: 13000, text: 'OpenAI released another model' }];
  for (const command of [{ type: 'point.move', sceneId: 's3', toIndex: 4 }, { type: 'point.remove', sceneId: 's5' }, { type: 'point.split', sceneId: 's3', wordIndex: 1 }, { type: 'point.duplicate', sceneId: 's3' }]) {
    assert.throws(() => go(pinned, command), /Reset custom caption timings/, command.type);
  }
  assert.doesNotThrow(() => go(project, { type: 'point.move', sceneId: 's3', toIndex: 4 }), 'without it the same move is allowed');
  const plain = structuredClone(pinned);
  delete plain.package.editSettings.captions;
  assert.doesNotThrow(() => go(plain, { type: 'point.move', sceneId: 's3', toIndex: 4 }), 'no hand-made captions: nothing to guard, as before');
});
