// R5 P3a: what the model is told (src/content/edit-propose/inputs.js): an allow-list of facts, hard caps, no images.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-inputs.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInputs, shownCues, visibleTakes } from '../src/content/edit-propose/inputs.js';
import { MAX_CUES, MAX_LINES, MAX_WORDS } from '../src/content/edit-propose/policy.js';
import { CUE_TEXTS, TAKE_ID, deepFreeze, keptLines, makeCtx, makeProject, makeWords } from './edit-propose-fixture.js';

const REQUEST = 'cut the slips in point 2 and fix caption spelling';
const build = (patch = {}, request = REQUEST) => buildInputs(patch.project ?? makeProject(), patch.ctx ?? makeCtx(), request);

test('the inputs hold the script, the word timings, the point list and the current state, under aliases', () => {
  const inputs = build();
  assert.equal(inputs.request, REQUEST);
  assert.deepEqual(inputs.points.map((p) => [p.alias, p.sceneIndex, p.role]), [['p1', 0, 'hook'], ['p2', 1, 'context'], ['p3', 2, 'explanation'], ['p4', 3, 'explanation'], ['p5', 4, 'takeaway'], ['p6', 5, 'cta']]);
  assert.equal(inputs.points[1].narration, 'Point 2 says something about tokens. It ends here.');
  assert.deepEqual([inputs.points[1].layout, inputs.points[1].take, inputs.points[1].from, inputs.points[1].to], ['face', 't1', 10, 20]);
  assert.equal(inputs.lines.length, 12);
  assert.deepEqual(inputs.lines[3], { alias: 'l4', point: 'p2', status: 'kept', text: 'Line 2 of point 2.' });
  assert.equal(inputs.takes.length, 1);
  assert.deepEqual([inputs.takes[0].alias, inputs.takes[0].total, inputs.takes[0].shown], ['t1', 120, 120]);
  assert.deepEqual(inputs.takes[0].words[25], { i: 25, text: 'matlab', start: 12.5, end: 12.9 });
  assert.deepEqual(inputs.cues, [], 'the video says none of these captions');
  assert.deepEqual(build({ ctx: makeCtx({ cues: [{ start: 1, end: 2.2, text: CUE_TEXTS[0] }, { start: 2.6, end: 3.8, text: 'So today we look' }] }) }).cues, [{ i: 1, startMs: 2600, endMs: 3800, text: 'So today we look' }], 'the one it says, under its own number');
  assert.deepEqual(inputs.state, { pace: 1, pauseFace: 1, pauseBroll: 1, musicVolumeDb: -20, sfxEnabled: true, sfxVolumeDb: -15 });
  assert.deepEqual(inputs.truncated, { words: false, cues: false, lines: false });
});

test('no real id, file, source or setting reaches the inputs', () => {
  const project = makeProject();
  const text = JSON.stringify(build({ project }));
  const forbidden = [TAKE_ID, ...project.package.takePlan.lines.map((l) => l.id), ...project.package.sources.map((s) => s.url), 'ast_', project.package.topic.title, project.package.platforms.youtube.description.slice(0, 40), project.package.hooks[0].text];
  for (const bad of forbidden) assert.ok(!text.includes(bad), `leaked: ${bad}`);
  assert.deepEqual(Object.keys(build()).sort(), ['cues', 'lines', 'moveAllowed', 'points', 'request', 'state', 'takes', 'truncated']);
});

test('a take the project does not use is never read, whatever the caller passed', () => {
  const ctx = makeCtx({ takes: { [TAKE_ID]: { words: makeWords(), limitS: 60 }, other_take: { words: [{ text: 'SMUGGLED', start: 0, end: 1 }], limitS: 5 } } });
  const takes = visibleTakes(makeProject(), ctx);
  assert.deepEqual(takes.map((t) => t.id), [TAKE_ID]);
  assert.ok(!JSON.stringify(buildInputs(makeProject(), ctx, REQUEST)).includes('SMUGGLED'));
});

test('words are capped at 3000 in all, and the cut is reported', () => {
  const many = Array.from({ length: 12000 }, (_, k) => ({ text: `w${k}`, start: k * 0.005, end: k * 0.005 + 0.004 }));
  const inputs = build({ ctx: makeCtx({ takes: { [TAKE_ID]: { words: many, limitS: 60 } } }) });
  assert.equal(inputs.takes[0].shown, MAX_WORDS);
  assert.equal(inputs.takes[0].total, 12000);
  assert.equal(inputs.takes[0].words.length, MAX_WORDS);
  assert.equal(inputs.takes[0].words.at(-1).i, MAX_WORDS - 1);
  assert.equal(inputs.truncated.words, true);
});

test('cues are capped at 400, lines at 200, narration at 400 letters', () => {
  const cues = Array.from({ length: 1000 }, (_, i) => ({ start: i * 2, end: i * 2 + 1.5, text: 'a line' }));
  const project = structuredClone(makeProject());
  const { lines, takes } = keptLines(500);
  project.package.takePlan.lines = lines;
  project.package.scenes[0].narration = 'long '.repeat(200);
  const inputs = build({ project, ctx: makeCtx({ cues, takes }) });
  assert.equal(inputs.cues.length, MAX_CUES);
  assert.equal(inputs.lines.length, MAX_LINES);
  assert.deepEqual(inputs.lines[7], { alias: 'l8', point: 'p1', status: 'kept', text: 'a line' });
  assert.ok(inputs.points[0].narration.length <= 400);
  assert.deepEqual([inputs.truncated.cues, inputs.truncated.lines], [true, true]);
});

test('a malformed word list or cue list is left out, never half-used', () => {
  const badWords = [...makeWords().slice(0, 5), { text: 'x', start: 'now', end: 2 }];
  assert.deepEqual(visibleTakes(makeProject(), makeCtx({ takes: { [TAKE_ID]: { words: badWords, limitS: 60 } } })), []);
  assert.deepEqual(visibleTakes(makeProject(), makeCtx({ takes: { [TAKE_ID]: { words: 'nope', limitS: 60 } } })), []);
  assert.deepEqual(visibleTakes(makeProject(), makeCtx({ takes: null })), []);
  assert.deepEqual(shownCues({ cues: [{ start: 2, end: 1, text: 'backwards' }] }), []);
  assert.deepEqual(shownCues({ cues: [{ start: 0, end: 1, text: 7 }] }), []);
  assert.deepEqual(shownCues({ cues: null }), []);
  assert.deepEqual(shownCues({}), []);
});

test('there is no image, frame or picture input of any kind', () => {
  const project = structuredClone(makeProject());
  project.package.presenter = { mode: 'camera', assetId: 'data:image/png;base64,AAAA', focusY: 0.4, frame: 'data:image/jpeg;base64,/9j/AAAA' };
  project.package.scenes[1].broll = { kind: 'page', assetId: 'page.png', thumbnail: 'data:image/png;base64,iVBOR' };
  project.package.cover = { text: 'cover.png', image: 'data:image/png;base64,AAA' };
  const ctx = makeCtx({ frames: ['data:image/png;base64,AAAA'], faceFrames: [Buffer.from('x')], images: ['a.png'] });
  const inputs = build({ project, ctx });
  const text = JSON.stringify(inputs);
  assert.ok(!/data:|base64|image|frame|thumbnail|\.png|\.jpe?g|buffer/i.test(text), text.slice(0, 200));
  for (const key of Object.keys(inputs)) assert.ok(!/image|frame|picture|photo|face/i.test(key), key);
});

test('every spoken or typed text is scrubbed of emails, links, paths and tokens', () => {
  const project = structuredClone(makeProject());
  project.package.scenes[1].narration = 'mail me@canary.example or open https://canary.example/x or C:\\Users\\someone\\CANARY.mp4 key sk-CANARYTOKEN123456789 ok';
  const words = makeWords();
  words[3] = { ...words[3], text: 'me@canary.example' };
  const cues = [{ start: 0, end: 1, text: 'see www.canary.example now' }];
  const inputs = build({ project, ctx: makeCtx({ cues, takes: { [TAKE_ID]: { words, limitS: 60 } } }) }, 'send it to boss@canary.example please');
  const text = JSON.stringify(inputs);
  assert.ok(!/canary|CANARY/i.test(text), text);
  assert.match(inputs.points[1].narration, /\[removed\]/);
  assert.equal(inputs.request, 'send it to [removed] please');
});

test('a request must be 3 to 400 letters, and is tidied', () => {
  assert.equal(build({}, '  cut   the\n slips  ').request, 'cut the slips');
  for (const bad of ['', '  ', 'ab', 'x '.repeat(250), null, undefined, 42, {}]) {
    assert.throws(() => buildInputs(makeProject(), makeCtx(), bad), { code: 'validation_failed' }, String(bad).slice(0, 20));
  }
});

test('nothing is built for a baked version, the main AI, or a project that cannot be read', () => {
  assert.throws(() => build({ ctx: makeCtx({ createdBy: 'import' }) }), /Made in Stage\/3D/);
  assert.throws(() => build({ ctx: makeCtx({ createdBy: 'reels.render' }) }), /Made in Stage\/3D/);
  assert.throws(() => build({ ctx: makeCtx({ aiMode: 'main' }) }), /only free AI/);
  for (const project of [null, undefined, {}, { package: {} }, { package: { scenes: 'x' } }, 'text']) {
    assert.throws(() => buildInputs(project, makeCtx(), REQUEST), { code: 'validation_failed' });
  }
});

test('the inputs are pure: frozen arguments work, nothing is changed, the same arguments give the same inputs', () => {
  const project = deepFreeze(makeProject());
  const ctx = deepFreeze(makeCtx());
  const a = buildInputs(project, ctx, REQUEST);
  const b = buildInputs(project, ctx, REQUEST);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.throws(() => { a.points[0].role = 'cta'; }, TypeError, 'the result is frozen too');
});
