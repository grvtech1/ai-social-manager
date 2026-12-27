// The pure rules of src/content/draft-carry.js: what another screen changed goes under Edit's draft and its undo log;
// a thing both changed, or two that depend on each other, stops it. Made-up fixtures only, no network.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { carry } from '../src/content/draft-carry.js';
import { createEditProject, sameProject } from '../src/content/edit-project.js';
import { fixture } from './edit-history-helpers.js';

const plain = createEditProject(fixture().version.package);
const edit = (project, ...changes) => {
  const pkg = structuredClone(project.package);
  for (const change of changes) change(pkg);
  return createEditProject(pkg);
};
const step = (before, after) => ({ command: { type: 'style.set', cardStyle: 'neo' }, before, after, at: '2026-12-27T00:00:00.000Z' });
/** A draft that made `changes` one after the other on `base`. */
function drafted(base, changes) {
  let project = base;
  const entries = changes.map((change) => {
    const before = project;
    project = edit(project, change);
    return step(before, project);
  });
  return { project, entries };
}
function run(changes, outside, base = plain) {
  const draft = drafted(base, changes);
  return carry(base, draft.project, draft.entries, edit(base, outside));
}
const conflictOf = (...args) => run(...args).conflict;
const statesOf = (r) => [r.base, r.project, ...r.entries.flatMap((e) => [e.before, e.after])];

const caption = (text) => (p) => { p.platforms.instagram.caption = text; };
const title = (text) => (p) => { p.topic.title = text; };
const card = (style) => (p) => { p.cardStyle = style; };
const setting = (key, more) => (p) => { p.editSettings = { ...p.editSettings, [key]: { ...p.editSettings?.[key], ...more } }; };
const music = (volumeDb) => setting('music', { volumeDb });
const captions = (more) => setting('captions', more);
const speed = (value) => (p) => { p.takePlan.speed = value; };
const pauses = (face) => (p) => { p.takePlan.pauseScales = { face }; };
const focus = (focusY) => (p) => { p.presenter.focusY = focusY; };
const picture = (i) => (p) => { p.scenes[i].broll = { kind: 'stock', assetId: `ast_${i}` }; };
const layout = (i) => (p) => { p.scenes[i].layout = 'face'; };
const reword = (i, text) => (p) => { p.scenes[i].narration = text; delete p.scenes[i].delivery; };
const drop = (id) => (p) => { p.takePlan.lines = p.takePlan.lines.map((l) => (l.id === id ? { ...l, status: 'dropped', decision: 'drop' } : l)); };
const moveLine = (from, to) => (p) => { const [s] = p.scenes.splice(from, 1); p.scenes.splice(to, 0, s); };
const copyLine = (i) => (p) => { p.scenes.splice(i + 1, 0, { ...p.scenes[i], id: 'p9' }); };
const CUES = [{ start: 0, end: 1, text: 'Point one' }];

test('a change elsewhere that Edit never touched goes into the draft, the base and every step', () => {
  const r = run([music(-12), music(-20)], caption('New words for the post'));
  assert.deepEqual([r.keys, r.moved, r.clean], [['platforms'], false, false]);
  for (const state of statesOf(r)) assert.equal(state.package.platforms.instagram.caption, 'New words for the post');
  assert.equal(r.project.package.editSettings.music.volumeDb, -20, 'his change stays');
  assert.ok(sameProject(r.entries[0].before, r.base), 'Undo to the bottom is the new version');
  assert.ok(sameProject(r.entries.at(-1).after, r.project), 'Redo to the top is the draft');
});

test('both changed the same thing: a conflict that names it, and nothing else', () => {
  assert.deepEqual(conflictOf([card('neo')], card('pink')), ['the card colour']);
  assert.deepEqual(conflictOf([music(-12)], music(-30)), ['the music']);
  assert.deepEqual(conflictOf([card('neo')], card('neo')), ['the card colour'], 'the same value twice is not guessed at');
});

test('a step he undid counts as touched: Redo would bring it back', () => {
  const back = (p) => { delete p.cardStyle; };
  assert.deepEqual(conflictOf([card('neo'), back, music(-12)], card('pink')), ['the card colour']);
});

test('the edit settings are taken apart: captions against music; the same one twice is a conflict', () => {
  const r = run([music(-12)], captions({ fontSize: 50 }));
  assert.deepEqual([r.project.package.editSettings.music.volumeDb, r.project.package.editSettings.captions.fontSize], [-12, 50]);
  assert.equal(r.entries[0].before.package.editSettings.captions.fontSize, 50);
  assert.equal(r.entries[0].before.package.editSettings.music, undefined);
  assert.deepEqual(conflictOf([captions({ fontSize: 40 })], captions({ style: 'kinetic' })), ['the captions']);
});

test('the pace and the pauses are apart from the cuts', () => {
  const r = run([speed(1.03)], drop('p2:2'));
  assert.equal(r.project.package.takePlan.speed, 1.03);
  assert.equal(r.project.package.takePlan.lines.find((l) => l.id === 'p2:2').status, 'dropped');
  assert.equal(run([drop('p2:2')], pauses(0.8)).project.package.takePlan.pauseScales.face, 0.8);
  assert.deepEqual(conflictOf([drop('p2:2')], drop('p3:2')), ['your takes and cuts']);
});

test('line by line: a picture on another line goes under his change, on the same line it is a conflict', () => {
  const r = run([moveLine(2, 1)], picture(3));
  assert.deepEqual(r.project.package.scenes.map((s) => s.id), ['p1', 'p3', 'p2', 'p4', 'p5']);
  assert.equal(r.project.package.scenes[3].broll.assetId, 'ast_3');
  assert.equal(r.entries[0].before.package.scenes[3].broll.assetId, 'ast_3');
  assert.equal(run([layout(1)], picture(2)).project.package.scenes[1].layout, 'face');
  assert.deepEqual(conflictOf([layout(1)], picture(1)), ['line 2']);
});

test('lines added, removed or moved elsewhere: taken when Edit changed no line, else a conflict', () => {
  const r = run([music(-12)], moveLine(2, 1));
  assert.deepEqual(r.project.package.scenes.map((s) => s.id), ['p1', 'p3', 'p2', 'p4', 'p5']);
  assert.equal(r.moved, true);
  assert.deepEqual(conflictOf([layout(1)], moveLine(2, 1)), ['the line order']);
});

test('a line Edit copied keeps lines and labels from changing under it', () => {
  assert.deepEqual(conflictOf([copyLine(1)], picture(1)), ['line 2']);
  assert.deepEqual(conflictOf([copyLine(1)], (p) => { p.disclosures.aiGeneratedVisuals = true; }), ['the text for posting']);
  assert.equal(run([copyLine(1)], title('Another title')).project.package.topic.title, 'Another title');
});

test('his words and what is built on them never mix', () => {
  assert.deepEqual(conflictOf([drop('p2:2')], reword(2, 'Other words here.')), ['line 3']);
  assert.deepEqual(conflictOf([reword(2, 'Other words here.')], drop('p2:2')), ['your takes and cuts']);
  assert.deepEqual(conflictOf([drop('p2:2')], captions({ cues: CUES })), ['the captions']);
  assert.deepEqual(conflictOf([captions({ cues: CUES })], reword(2, 'Other words here.')), ['line 3']);
  assert.equal(run([drop('p2:2')], captions({ style: 'kinetic' })).project.package.editSettings.captions.style, 'kinetic');
});

test('the voice and the words never mix', () => {
  const base = edit(plain, (p) => { p.voice = { engine: 'sapi' }; });
  const voice = (more) => (p) => { p.voice = { engine: 'sapi', ...more }; };
  assert.deepEqual(conflictOf([voice({ pickedSeeds: [{ unitId: 'u1', seed: 1 }] })], reword(2, 'Other words.'), base), ['line 3']);
  assert.deepEqual(conflictOf([reword(2, 'Other words.')], voice({ narrationAssetId: 'ast_voice' }), base), ['the voice']);
});

test('the AI labels and the text for posting never mix', () => {
  assert.deepEqual(conflictOf([(p) => { p.disclosures.aiGeneratedVisuals = true; }], caption('New')), ['the text for posting']);
});

test('a picture plan: his step still takes its OK back, the note of another line goes in', () => {
  const base = edit(plain, (p) => {
    p.storyboard = { madeAt: '2026-12-01T00:00:00.000Z', by: 'rules', approvedAt: '2026-12-02T00:00:00.000Z', scenes: p.scenes.map((s) => ({ sceneId: s.id, kind: 'face', by: 'rules', why: 'Your face.', notes: [] })) };
  });
  const mine = (p) => { layout(1)(p); p.storyboard.approvedAt = null; };
  const theirs = (p) => { picture(3)(p); p.storyboard.scenes[3] = { ...p.storyboard.scenes[3], by: 'owner', why: 'Changed by you.' }; };
  const r = run([mine], theirs, base);
  assert.equal(r.project.package.storyboard.approvedAt, null);
  assert.equal(r.entries[0].before.package.storyboard.approvedAt, '2026-12-02T00:00:00.000Z');
  for (const state of statesOf(r)) assert.equal(state.package.storyboard.scenes[3].by, 'owner');
  const revoked = run([mine], (p) => { p.storyboard.approvedAt = null; }, base);
  assert.equal(revoked.entries[0].before.package.storyboard.approvedAt, null, 'an OK taken back elsewhere never comes back with Undo');
});

const board = (approvedAt) => (p) => {
  p.storyboard = { madeAt: '2026-12-01T00:00:00.000Z', by: 'rules', approvedAt, scenes: p.scenes.map((s) => ({ sceneId: s.id, kind: 'face', by: 'rules', why: 'Your face.', notes: [] })) };
};

test('an OK given on another screen never lands on pictures he changed here', () => {
  const base = edit(plain, board(null));
  const ok = '2026-12-03T00:00:00.000Z';
  const r = run([layout(1)], (p) => { p.storyboard.approvedAt = ok; }, base);
  assert.equal(r.project.package.storyboard.approvedAt, null);
  assert.equal(r.entries[0].before.package.storyboard.approvedAt, ok, 'the step back shows the pictures he approved');
  assert.equal(run([music(-12)], (p) => { p.storyboard.approvedAt = ok; }, base).project.package.storyboard.approvedAt, ok);
});

test('fixed caption times never mix with a change of pace', () => {
  const timed = (p) => { p.editSettings = { ...p.editSettings, captionOverride: [{ cueIndex: 0, startMs: 0, endMs: 900, text: 'Point one' }] }; };
  assert.deepEqual(conflictOf([timed], speed(1.03)), ['the pace']);
  assert.deepEqual(conflictOf([speed(1.03)], timed), ['the captions']);
  assert.deepEqual(conflictOf([captions({ cues: CUES })], pauses(0.8)), ['the pace']);
});

test('a merge the app itself would refuse is a conflict', () => {
  const base = edit(plain, (p) => { p.claims = [{ id: 'c1', text: 'A made-up claim.', type: 'prediction', sourceIds: [] }]; });
  assert.deepEqual(conflictOf([(p) => { p.scenes[2].claimIds = ['c1']; }], (p) => { p.claims = []; }, base), ['this video']);
});

test('something that now points at a line Edit removed is a conflict', () => {
  assert.deepEqual(conflictOf([(p) => { p.scenes.splice(2, 1); }], (p) => { p.coldOpen = { sceneId: 'p3' }; }), ['line 3']);
});

test('a draft without a change of its own follows with an empty log, undone steps too', () => {
  const { entries } = drafted(plain, [card('neo')]);
  const next = edit(plain, card('pink'));
  const r = carry(plain, plain, entries, next);
  assert.deepEqual([r.clean, r.entries, r.conflict], [true, [], undefined]);
  assert.ok(sameProject(r.project, next) && sameProject(r.base, next));
});

test('moved says whether lines, words or what sits on them changed', () => {
  assert.equal(run([music(-12)], reword(2, 'Other words.')).moved, true);
  assert.equal(run([music(-12)], drop('p2:2')).moved, true);
  assert.equal(run([music(-12)], picture(2)).moved, false);
  assert.deepEqual(run([music(-12)], picture(2)).replaced, ['p3']);
  assert.deepEqual(run([music(-12)], caption('New')).replaced, []);
  assert.equal(run([music(-12)], caption('New')).moved, false);
});

/** Small seeded generator, so a failure can be repeated. */
const random = (seed) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

test('random changes to different things, inside and outside, in both orders give the same package', () => {
  const pool = [card('neo'), music(-12), setting('sfx', { volumeDb: -20 }), captions({ fontSize: 50 }), speed(1.02), pauses(0.9), title('Made-up title'),
    caption('Made-up caption'), picture(1), picture(2), picture(3), focus(0.7)];
  const next = random(7);
  for (let round = 0; round < 60; round += 1) {
    const mixed = pool.map((change) => [next(), change]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const mine = mixed.slice(0, 1 + Math.floor(next() * 4));
    const theirs = mixed.slice(mine.length, mine.length + 1 + Math.floor(next() * 4));
    const all = edit(plain, ...mine, ...theirs);
    const one = run(mine, (p) => theirs.forEach((change) => change(p)));
    const other = run(theirs, (p) => mine.forEach((change) => change(p)));
    assert.ok(sameProject(one.project, all) && sameProject(other.project, all), `round ${round}: ${JSON.stringify(one.conflict ?? other.conflict)}`);
    assert.ok(sameProject(one.base, edit(plain, ...theirs)), `round ${round}: the base`);
    one.entries.forEach((entry, i) => {
      assert.ok(sameProject(entry.before, edit(plain, ...theirs, ...mine.slice(0, i))), `round ${round}: before step ${i + 1}`);
      assert.ok(sameProject(entry.after, edit(plain, ...theirs, ...mine.slice(0, i + 1))), `round ${round}: after step ${i + 1}`);
    });
  }
});
