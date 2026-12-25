// Slice 3: what each editor command does with anchored captions. Anchors are kept true; times are projected (slice 1).
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { followedLineWords } from '../src/content/caption-follow.js';
import { TAKE, anchoredProject, made, context, cuesOf, openDb, wordIndex } from './caption-anchors-helpers.js';

before(() => openDb('caption-anchors-follow'));

const go = (project, command, ctx = context()) => applyEditorCommand(project, command, ctx);
const notes = (project) => cuesOf(project).filter((c) => c.anchor?.review).map((c) => ({ message: c.anchor.why }));
const byText = (project, text) => cuesOf(project).find((c) => c.text === text);
const OPENAI = 'OpenAI released another model';

test('point.move: the cues do not change (they are tied to their point), and nothing needs review', async () => {
  const { project } = await anchoredProject();
  const moved = go(project, { type: 'point.move', sceneId: 's3', toIndex: 4 }).project;
  assert.deepEqual(cuesOf(moved), cuesOf(project));
  assert.equal(notes(moved).length, 0);
});

test('point.remove: the captions of that point go with it; the others stay', async () => {
  const { project } = await anchoredProject();
  const out = go(project, { type: 'point.remove', sceneId: 's3' }).project;
  assert.deepEqual(cuesOf(out).map((c) => c.anchor.sceneId), ['s2', 's4']);
  const all = go(go(project, { type: 'point.remove', sceneId: 's2' }).project, { type: 'point.remove', sceneId: 's3' }).project;
  const last = go(all, { type: 'point.remove', sceneId: 's4' }).project;
  assert.equal(Object.hasOwn(last.package.editSettings.captions, 'cues'), false, 'no empty list: that would hide every generated caption');
});

test('point.duplicate: the copy has its own captions (new ids, its own point, no shared object)', async () => {
  const { project } = await anchoredProject();
  const out = go(project, { type: 'point.duplicate', sceneId: 's3' }).project;
  const copyScene = out.package.scenes.find((s) => !['hook', 's2', 's3', 's4', 's5', 'cta'].includes(s.id)).id;
  const cues = cuesOf(out).filter((c) => c.text === OPENAI);
  assert.equal(cues.length, 2);
  const [orig, copy] = [cues.find((c) => c.anchor.sceneId === 's3'), cues.find((c) => c.anchor.sceneId === copyScene)];
  assert.ok(orig && copy);
  assert.notEqual(orig.id, copy.id);
  assert.notEqual(orig.anchor, copy.anchor);
  assert.deepEqual({ ...copy.anchor, sceneId: 's3' }, orig.anchor);
  assert.equal(new Set(cuesOf(out).map((c) => c.id)).size, cuesOf(out).length);
  assert.equal(cuesOf(out).length, 4);
});

test('point.split: a caption wholly in one part goes with it; one across the split stays, is marked, and is named', async () => {
  const { project } = await anchoredProject();
  const before = go(project, { type: 'point.split', sceneId: 's3', wordIndex: 1 }).project; // "Today | OpenAI released ..."
  const right = before.package.scenes.find((s) => s.narration.startsWith('OpenAI')).id;
  assert.equal(byText(before, OPENAI).anchor.sceneId, right);
  assert.equal(Object.hasOwn(byText(before, OPENAI).anchor, 'review'), false);
  const across = go(project, { type: 'point.split', sceneId: 's3', wordIndex: 3 }).project; // "Today OpenAI released | another model ..."
  const cue = byText(across, OPENAI);
  assert.equal(cue.anchor.review, true);
  assert.equal(cue.anchor.sceneId, 's3');
  assert.equal(notes(across).length, 1);
  assert.match(notes(across)[0].message, /"OpenAI released another model"/);
  assert.match(across.notices.join(' '), /across the split/);
  const other = byText(across, 'Water reaches every hungry root');
  assert.equal(Object.hasOwn(other.anchor, 'review'), false);
});

test('words.cut: a cut inside a caption names the cut words; beside it or on other words changes nothing', async () => {
  const { project } = await anchoredProject();
  const cut = (first, last = first) => go(project, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: first, lastWord: last }], cut: true }).project;
  const inside = cut(wordIndex('released'));
  assert.equal(byText(inside, OPENAI).anchor.review, true);
  assert.match(notes(inside)[0].message, /"OpenAI released another model" are not in the video|are not in the video/);
  const edge = cut(wordIndex('OpenAI'));
  assert.equal(byText(edge, OPENAI).anchor.review, true, 'the first word of the caption');
  const beside = cut(wordIndex('Today'));
  assert.equal(notes(beside).length, 0);
  assert.deepEqual(cuesOf(beside), cuesOf(project));
  const away = cut(wordIndex('OpenAI'), wordIndex('model'));
  assert.equal(notes(away).length, 0, 'every word of the caption cut: it goes with them (hidden in the projection)');
  assert.equal(cuesOf(away).length, 3, 'and comes back if the cut is taken off');
  const back = go(inside, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: wordIndex('released'), lastWord: wordIndex('released') }], cut: false }).project;
  assert.equal(back.package.takePlan.wordCuts, undefined);
});

const lineWords = (texts, start = 100) => texts.map((text, i) => ({ text, start: start + i * 0.4, end: start + i * 0.4 + 0.3 }));
const second = { id: 'tk_b' };

test('line.take: the caption goes to the same words in the new take when they are there exactly once', async () => {
  const { project } = await anchoredProject();
  const words = lineWords(['Today', 'OpenAI', 'released', 'another', 'model', 'for', 'everyone.']);
  const out = go(project, { type: 'line.take', lineId: 's3:1', takeId: second.id, firstWord: 0, lastWord: 6 }, { takeWords: words }).project;
  const cue = byText(out, OPENAI);
  assert.equal(cue.anchor.takeId, second.id);
  assert.deepEqual([cue.anchor.firstWord, cue.anchor.lastWord], [1, 4]);
  assert.equal(cue.anchor.from, words[1].start);
  assert.equal(cue.anchor.to, words[4].end);
  assert.equal(Object.hasOwn(cue.anchor, 'review'), false);
  assert.equal(cue.text, OPENAI, 'his spelling is kept');
  assert.deepEqual(cuesOf(out).filter((c) => c.anchor.sceneId !== 's3'), cuesOf(project).filter((c) => c.anchor.sceneId !== 's3'));
});

test('line.take: words that do not match without doubt keep the caption, marked and named', async () => {
  const { project } = await anchoredProject();
  const words = lineWords(['Today', 'Open', 'AI', 'released', 'another', 'model', 'for', 'everyone.']);
  const out = go(project, { type: 'line.take', lineId: 's3:1', takeId: second.id, firstWord: 0, lastWord: 7 }, { takeWords: words }).project;
  const cue = byText(out, OPENAI);
  assert.equal(cue.anchor.review, true);
  assert.equal(cue.anchor.takeId, TAKE, 'not moved to words it may not be on');
  assert.match(notes(out)[0].message, /"OpenAI released another model"/);
  assert.match(notes(out)[0].message, /new take/);
  const twice = lineWords(['Today', 'OpenAI', 'released', 'another', 'model', 'OpenAI', 'released', 'another', 'model', 'everyone.']);
  const doubt = go(project, { type: 'line.take', lineId: 's3:1', takeId: second.id, firstWord: 0, lastWord: 9 }, { takeWords: twice }).project;
  assert.equal(byText(doubt, OPENAI).anchor.review, true, 'the same words twice: which one is his?');
});

test('a cue whose caption is not on the changed line is not touched by that line\'s take change', async () => {
  const { project } = await anchoredProject();
  const words = lineWords(['Water', 'reaches', 'every', 'hungry', 'root.']);
  const out = go(project, { type: 'line.take', lineId: 's2:1', takeId: second.id, firstWord: 0, lastWord: 4 }, { takeWords: words }).project;
  assert.deepEqual(byText(out, OPENAI), byText(project, OPENAI));
  assert.equal(byText(out, 'Water reaches every hungry root').anchor.takeId, second.id);
});


test('words of a line written again: the captions of that point are marked and named, a copy is returned, the input is not changed', async () => {
  const { project } = await anchoredProject();
  const before = structuredClone(project.package);
  const out = followedLineWords(project.package, 's3');
  assert.deepEqual(project.package, before);
  assert.equal(byText(out === project.package ? null : { package: out }, OPENAI).anchor.review, true);
  assert.equal(out.editSettings.captions.cues.filter((c) => c.anchor.review).length, 1);
  assert.match(out.editSettings.captions.cues.find((c) => c.anchor.review).anchor.why, /The words of this line changed. Check the caption "OpenAI released another model"/);
});

test('a line left out: a caption that loses only some of its words is marked and named; one on other lines is not touched', async () => {
  const { project } = await anchoredProject();
  const { cues, anchoring } = await made();
  // a caption over the end of line 1 and the start of line 2 of point s3 loses half its words when line 2 goes
  const wide = { start: cues[1].start, end: cues[1].end + 3.2, text: 'OpenAI and then developers tried it' };
  const both = applyEditorCommand({ package: structuredClone(project.package) }, { type: 'captions.set', cues: [wide] }, { captionAnchoring: anchoring }).project;
  assert.ok(both.package.editSettings.captions.cues[0].anchor, 'one caption over two lines of the same point');
  const out = go(both, { type: 'line.decision', lineId: 's3:2', decision: 'drop' }).project;
  assert.equal(out.package.editSettings.captions.cues[0].anchor.review, true);
  assert.match(notes(out)[0].message, /not in the video any more/);
  const other = go(project, { type: 'line.decision', lineId: 's4:2', decision: 'drop' }).project;
  assert.ok(cuesOf(other).every((c) => !c.anchor.review));
});

test('a package with no hand-made captions is left exactly as it was by every follow rule', async () => {
  const { followRemoved, followDuplicate, followSplit, followLineTake, settleCues } = await import('../src/content/caption-follow.js');
  for (const base of [{ scenes: [] }, { scenes: [], editSettings: {} }, { scenes: [], editSettings: { captions: { style: 'pop' } } }]) {
    const pkg = structuredClone(base);
    followRemoved(pkg);
    followDuplicate(pkg, 'a', 'b');
    followSplit(pkg, 'a', 'b', 'c');
    followLineTake(pkg, { sceneId: 'a', lineId: 'l' }, { takeId: 't', firstWord: 0, words: [] });
    settleCues(base, pkg);
    assert.deepEqual(pkg, base);
  }
});
