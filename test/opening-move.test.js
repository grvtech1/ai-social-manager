// The editor command opening.use: a sentence of his goes to the start of the video, or the greeting leaves it. Everything that names a sentence goes with it,
// one Undo gives the draft back, and what cannot go is refused in one sentence.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCRIPT, TALK, scriptShop, shop, spoken } from './opening-helpers.js';
import { planned } from './real-clock-helpers.js';
import { shape } from './recording-points-helpers.js';
import { addFile } from './over-words-fixture.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { applyEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { AI_KINDS } from '../src/content/edit-propose/schema.js';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { withoutEmptyPoints } from '../src/content/empty-points.js';
import { REFUSED } from '../src/content/opening-move.js';
import { contentChecks } from '../src/qc/checks.js';

const row = (v) => ({ ...v.db.get('SELECT project_json, base_json FROM edit_drafts WHERE content_id = ?', v.id) });
const hookCheck = (v, pkg) => contentChecks(pkg, { settings: v.settings }).filter((c) => ['hook.matches', 'content.takeaway'].includes(c.id)).map((c) => c.status);
const words = ({ places }) => places.map((p) => `${p.takeId}:${p.word}`).sort();

test('a sentence of a recording opens the video: the same words from the same places, each once', async () => {
  const v = shop();
  const before = v.pkg();
  const said = spoken(before);
  assert.deepEqual(shape(before), ['hook hook: in in in', 'p1 explanation: in', 'p2 takeaway: in in in']);
  const id = v.idOf('chai');
  v.use('chai');
  const after = v.pkg();
  assert.deepEqual(shape(after), ['hook hook: in in in in', 'p1 explanation: in', 'p2 takeaway: in in']);
  assert.deepEqual(spoken(after), [said[5], ...said.filter((_, i) => i !== 5)]);
  assert.deepEqual(after.takePlan.lines.map((l) => l.id), ['hook:1', 'hook:2', 'hook:3', 'hook:4', 'p1:1', 'p2:1', 'p2:2']);
  assert.ok(after.scenes[0].narration.startsWith('chai garam rakhna mat bhoolo. Namaste'));
  assert.equal(after.scenes[0].visual.headline, before.scenes[0].visual.headline, 'the title stays');
  assert.deepEqual(after.hooks, before.hooks, 'the hook of a recording is written when it is saved');
  const [then, now] = [await planned(v, before), await planned(v, after)].map((p) => p.edit);
  assert.deepEqual(words(now), words(then));
  const place = (pkg, l) => { const { takeId, start, end } = pkg.takePlan.lines.find((x) => x.id === l); return [takeId, start, end]; };
  assert.deepEqual(place(after, 'hook:1'), place(before, id));
});

test('saved, the version opens with it: its hook is what he says first', () => {
  const v = shop();
  v.use('chai');
  applyEditorDraft(v.db, v.settings, v.id, v.draft().rev);
  const { package: saved } = v.version();
  assert.deepEqual([saved.hooks[0].text, spoken(saved)[0]], ['chai garam rakhna mat bhoolo.', 'chai garam rakhna mat bhoolo.']);
  assert.deepEqual(hookCheck(v, saved), ['pass', 'pass']);
});

test('the AI chat has no such command', () => assert.equal(AI_KINDS.includes('opening.use'), false));

test('one Undo gives the draft back exactly', () => {
  for (const v of [shop(), scriptShop()]) {
    const { text } = v.pkg().takePlan.lines.at(4);
    const before = row(v);
    v.use(text);
    assert.notEqual(row(v).project_json, before.project_json);
    undoEditorDraft(v.db, v.id, v.draft().rev);
    assert.deepEqual(row(v), before);
  }
});

test('the only sentence of a plain point: the point leaves the video, and the last one closes it', () => {
  const v = shop();
  v.use('maine purani');
  assert.deepEqual(shape(v.pkg()), ['hook hook: in in in in', 'p2 takeaway: in in in']);
  const single = shop([TALK[0], ['naya board kal yahan laga diya hai aaj hi subah']]);
  const last = single.pkg().takePlan.lines.at(-1).id;
  single.send({ type: 'opening.use', kind: 'own', lineId: last });
  assert.equal(single.pkg().scenes.at(-1).role, single.pkg().scenes.length === 1 ? 'hook' : 'takeaway');
});

test('a point whose other sentences he cut keeps them for later', () => {
  const v = shop();
  for (const start of ['yeh dekho', 'naya']) v.send({ type: 'line.decision', lineId: v.idOf(start), decision: 'drop' });
  v.use('chai');
  assert.deepEqual(shape(v.pkg()), ['hook hook: in in in in', 'p1 explanation: in', 'p2 takeaway: out out']);
  const saved = withoutEmptyPoints(v.pkg());
  assert.deepEqual(shape(saved), ['hook hook: in in in in', 'p1 takeaway: in out out']);
  assert.equal(saved.hooks[0].text, 'chai garam rakhna mat bhoolo.');
  assert.deepEqual(hookCheck(v, saved), ['pass', 'pass']);
});

test('what he put on a sentence goes with it: an effect, an insert, a word cut, a faster part, its caption', async () => {
  const v = shop();
  const at = v.wordsOf('yeh dekho');
  const { takeId, firstWord } = at;
  v.send({ type: 'effect.set', effect: 'zoom', takeId, firstWord: firstWord + 1, lastWord: firstWord + 3 });
  v.send({ type: 'insert.set', takeId, fromWord: firstWord + 4, toWord: firstWord + 6, look: 'text', text: 'ek minute' });
  v.send({ type: 'words.cut', takeId, ranges: [{ firstWord, lastWord: firstWord }], cut: true });
  v.send({ type: 'speed.range', ...at, speed: 1.25 });
  v.send({ type: 'caption.line', lineId: v.idOf('yeh dekho'), text: 'Poora hisaab, ek minute' });
  v.send({ type: 'caption.line', lineId: v.idOf('printer'), text: 'Printer band' });
  const before = v.pkg();
  v.use('yeh dekho', 'result');
  const after = v.pkg();
  assert.deepEqual(after.editSettings.effects, before.editSettings.effects.map((e) => ({ ...e, anchor: { ...e.anchor, sceneId: 'hook' } })));
  assert.deepEqual(after.editSettings.inserts, before.editSettings.inserts);
  assert.deepEqual([after.takePlan.wordCuts, after.takePlan.speedRanges], [before.takePlan.wordCuts, before.takePlan.speedRanges]);
  const shown = Object.fromEntries(captionLinesFor(after, v.wordsByTake).lines.map((l) => [l.id, l.text]));
  assert.deepEqual([shown['hook:1'], shown['hook:3']], ['Poora hisaab, ek minute', 'Printer band']);
  const [then, now] = [await planned(v, before), await planned(v, after)].map((p) => p.edit);
  assert.deepEqual(words(now), words(then));
});

test('a clip over the words goes with them, but not where it would not be seen: the first second is his', () => {
  const over = (from, to) => {
    const v = shop();
    addFile(v.db, v.id, 'ast_clip', 'stock_video', { seconds: 10 });
    const { takeId, firstWord } = v.wordsOf('yeh dekho');
    v.send({ type: 'insert.set', takeId, fromWord: firstWord + from, toWord: firstWord + to, look: 'file', file: { assetId: 'ast_clip', start: 0, place: 'full' } });
    return v;
  };
  const seen = over(4, 6);
  const { inserts } = seen.pkg().editSettings;
  seen.use('yeh dekho');
  assert.deepEqual(seen.pkg().editSettings.inserts, inserts);
  const hidden = over(0, 2);
  const before = hidden.pkg();
  assert.throws(() => hidden.use('yeh dekho'), (err) => err.details.opening === 'over' && /would not be seen/.test(err.message));
  assert.deepEqual(hidden.pkg(), before);
});

/** A recording's package with a note of every kind on two sentences, and a command run on it without a database. */
function noted() {
  const v = shop();
  const pkg = v.pkg();
  const [a, b] = [v.idOf('chai'), v.idOf('printer')];
  const [ofA, ofB] = [a, b].map((id) => pkg.takePlan.lines.find((l) => l.id === id));
  const telling = (l) => ({ lineId: l.id, takeId: l.takeId, firstWord: 0, lastWord: 1 });
  const plan = {
    ...pkg.takePlan,
    marks: [{ lineId: a, ask: 'again', like: b, kept: true }, { lineId: b, ask: 'side' }],
    cuts: [{ lineId: b, why: 'again', like: a }],
    tellings: [[telling(ofA), telling(ofB)]],
    leftOut: [{ lineId: b, takeId: ofB.takeId, start: 0, end: 1, why: 'a retake not used' }],
    short: { out: [{ lineId: a }, { lineId: b, once: true }] },
  };
  const cue = (id, l) => ({ id, start: 1, end: 2, text: id, anchor: { takeId: l.takeId, sceneId: l.sceneId, firstWord: 0, lastWord: 1, from: l.start, to: l.end, heard: 'x', lead: 0, lag: 0 } });
  const editSettings = { ...pkg.editSettings, captions: { cues: [cue('cq1', ofA), cue('cq2', ofB)] } };
  const run = (of, command) => applyEditorCommand({ package: of }, { type: 'opening.use', kind: 'own', ...command }, { takeSources: Object.entries(v.wordsByTake).map(([id, words]) => ({ id, words, exclude: [], marked: [] })) }).project.package;
  return { pkg: { ...pkg, takePlan: plan, editSettings }, a, run };
}

test('every note about a sentence has its new name', () => {
  const { pkg, a, run } = noted();
  const { takePlan, editSettings } = run(pkg, { lineId: a });
  assert.deepEqual(editSettings.captions.cues.map((c) => [c.id, c.anchor.sceneId, c.anchor.review]), [['cq1', 'hook', undefined], ['cq2', 'hook', undefined]], 'a caption he made stands on its sentence');
  assert.deepEqual(takePlan.marks, [{ lineId: 'hook:1', ask: 'again', like: 'hook:3', kept: true }, { lineId: 'hook:3', ask: 'side' }]);
  assert.deepEqual(takePlan.cuts, [{ lineId: 'hook:3', why: 'again', like: 'hook:1' }]);
  assert.deepEqual(takePlan.tellings[0].map((t) => t.lineId), ['hook:1', 'hook:3']);
  assert.deepEqual(takePlan.leftOut.map((t) => t.lineId), ['hook:3']);
  assert.deepEqual(takePlan.short, { out: [{ lineId: 'hook:3', once: true }] }, 'the short version does not cut the new opening');
  assert.deepEqual(new Set(takePlan.lineChoices.map((c) => c.lineId)), new Set(takePlan.lines.map((l) => l.id)), 'every sentence is held where it is said');
  assert.equal(run({ ...pkg, takePlan: { ...pkg.takePlan, short: { out: [{ lineId: a }] } } }, { lineId: a }).takePlan.short, undefined);
});

test('straight in: the greeting is cut as his own word cut, or as a whole sentence', () => {
  const v = shop();
  v.use('namaste', 'straight');
  assert.deepEqual(v.pkg().takePlan.wordCuts.map((c) => c.ranges.map((r) => [r.firstWord, r.lastWord])), [[[0, 1]]]);
  const whole = shop([['namaste dosto', ...TALK[0].slice(1)], TALK[1]]);
  const [first] = whole.pkg().takePlan.lines;
  assert.deepEqual([first.text, first.status], ['namaste dosto.', 'kept'], 'the greeting is a sentence of its own');
  whole.send({ type: 'opening.use', kind: 'straight', lineId: first.id });
  assert.deepEqual([whole.pkg().takePlan.lines[0].status, spoken(whole.pkg())[0]], ['dropped', 'printer subah chalta hi nahi tha.']);
  assert.throws(() => v.use('namaste', 'straight'), { message: REFUSED.none }, 'there is no greeting left');
});

test('a script with two takes: the sentence opens it, the hook is true, and what he wrote is not lost', async () => {
  const choice = (pkg) => ({ ...pkg, experiment: { id: 'x1', variable: 'hook_style', variant: 'fayda' }, hooks: pkg.hooks.map((h, i) => (i ? h : { ...h, offerId: 'hk_0123456789ab' })), hookChoice: { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: pkg.hooks[0].text, answerRef: null, contentRevision: 1, format: 'video', angle: pkg.hooks[0].angle } });
  const v = scriptShop();
  const before = choice(v.pkg());
  const takeSources = Object.entries(v.wordsByTake).map(([id, words]) => ({ id, words, exclude: [], marked: [] }));
  assert.equal(new Set(before.takePlan.lines.map((l) => l.takeId)).size, 2);
  const run = (pkg, kind, lineId) => applyEditorCommand({ package: pkg }, { type: 'opening.use', kind, lineId }, { takeSources }).project.package;
  const after = run(before, 'result', v.idOf('This small'));
  assert.deepEqual(shape(after), ['hook hook: in in in', 'why context: in in', 'how demo: in in', 'keep takeaway: in', 'cta cta: in']);
  assert.deepEqual(after.hooks[0], { text: SCRIPT[2].narration, angle: before.hooks[0].angle, rationale: 'The first thing you say in this video', angleDropped: true });
  assert.deepEqual(after.hooks.slice(1), before.hooks.slice(1));
  assert.ok(after.scenes[0].narration.includes(before.hooks[0].text), 'his hook is still said');
  assert.deepEqual([after.experiment, after.hookChoice], [null, undefined], 'nothing is learned about a hook nobody hears');
  assert.deepEqual(after.platforms, before.platforms);
  assert.deepEqual(hookCheck(v, after), ['pass', 'pass']);
  assert.equal(after.scenes[0].delivery.cue.replace(/[/*]/g, '').replace(/\s+/g, ' ').trim(), after.scenes[0].narration);
  const [then, now] = [await planned(v, before), await planned(v, after)].map((p) => p.edit);
  assert.deepEqual(words(now), words(then));
  const own = { ...before, hookChoice: null, hooks: before.hooks.map((h, i) => (i ? h : { ...h, text: 'A hook he typed himself' })) };
  assert.deepEqual(run(own, 'result', v.idOf('This small')).hooks, own.hooks, 'a hook the video never opened with stays his');
});

test('straight in on a script leaves its greeting out, and the hook is true again', () => {
  const greeting = 'Hello everyone.';
  const v = scriptShop((pkg) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, narration: `${greeting} ${s.narration}` })), hooks: pkg.hooks.map((h, i) => (i ? h : { ...h, text: greeting })) }));
  v.use('Hello', 'straight');
  assert.equal(v.pkg().takePlan.lines[0].status, 'dropped');
  assert.equal(v.pkg().hooks[0].text, 'Your shop loses one hour every day.');
  assert.deepEqual(hookCheck(v, v.pkg()), ['pass', 'pass']);
});
