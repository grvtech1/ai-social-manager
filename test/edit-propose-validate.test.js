// R5 P3a: the checker of what the model answered (src/content/edit-propose/validate.js): bad output is rejected with a visible reason.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-validate.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEditorCommand } from '../src/content/edit-project.js';
import { MAX_ITEMS } from '../src/content/edit-propose/policy.js';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { TAKE_ID, deepFreeze, item, makeCtx, makeProject, makeWords, proposal } from './edit-propose-fixture.js';

const run = (raw, { project = makeProject(), ctx = makeCtx() } = {}) => validateProposal(raw, project, ctx);
const one = (cmd, why) => run(proposal(item(cmd, why)));
const reasonAt = (result, index = 0) => result.rejected.find((r) => r.index === index)?.reason;
const exclude = (firstWord, lastWord, takeId = 't1') => ({ type: 'take.exclude', takeId, firstWord, lastWord });
const polluted = (text) => JSON.parse(text);

test('a good proposal is accepted in order, as real commands the editor itself accepts', () => {
  const result = run(proposal(
    item(exclude(25, 26), 'Repeated word'),
    item({ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' }, 'Spelling of Gemini'),
    item({ type: 'pace.set', speed: 1.03 }, 'A little quicker'),
    item({ type: 'music.set', volumeDb: -26 }, 'Voice is easier to hear'),
    item({ type: 'line.decision', lineId: 'l3', decision: 'drop' }, 'Said twice'),
    item({ type: 'point.move', sceneId: 'p3', toIndex: 3 }, 'Reads better'),
  ));
  assert.deepEqual(result.rejected, []);
  assert.deepEqual(result.accepted.map((a) => a.index), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(result.accepted[0].command, { type: 'words.cut', takeId: TAKE_ID, ranges: [{ firstWord: 25, lastWord: 26 }], cut: true });
  assert.deepEqual(result.accepted[1].command, { type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI', startMs: 1000, endMs: 2200 });
  assert.deepEqual(result.accepted[4].command, { type: 'line.decision', lineId: 's1:1', decision: 'drop' });
  assert.deepEqual(result.accepted[5].command, { type: 'point.move', sceneId: 's2', toIndex: 3 });
  assert.deepEqual(result.accepted.map((a) => a.flags), [[], ['check against voice'], [], [], [], []]);
  assert.equal(result.accepted[0].why, 'Repeated word');
  for (const a of result.accepted) assert.deepEqual(parseEditorCommand(a.command), a.command);
  assert.equal(result.reply, 'Done.');
});

test('an empty answer is a fine answer', () => {
  assert.deepEqual(run({ items: [], reply: 'Nothing to change.' }), { accepted: [], rejected: [], reply: 'Nothing to change.' });
  assert.equal(run({ items: [] }).reply, '');
});

// The bad-output fixtures: each is rejected, with a reason a person can read.
const BAD = [
  ['the answer is text', 'hello', null, /not in the expected shape/],
  ['the answer is null', null, null, /not in the expected shape/],
  ['the answer is a number', 42, null, /not in the expected shape/],
  ['the answer is a bare list', [item({ type: 'pace.set', speed: 1.02 })], null, /not in the expected shape/],
  ['items is not a list', { items: 'pace.set', reply: '' }, null, /not in the expected shape/],
  ['an item is not an object', proposal('pace.set 1.02'), 0, /expected|Invalid|cmd/i],
  ['an item has no command', proposal({ why: 'because' }), 0, /cmd/i],
  ['unknown kind', proposal(item({ type: 'point.explode', sceneId: 'p2' })), 0, /not allowed in suggestions/],
  ['a kind the editor has but suggestions never use (relink a file)', proposal(item({ type: 'asset.relink', assetId: 'a', replacementAssetId: 'b' })), 0, /never publish|not allowed/],
  ['a kind the editor has but suggestions never use (remove a point)', proposal(item({ type: 'point.remove', sceneId: 'p2' })), 0, /not allowed in suggestions/],
  ['a word number outside the take', proposal(item(exclude(130, 135))), 0, /not in the words listed|outside/i],
  ['a word number above the schema range', proposal(item(exclude(1, 12001))), 0, /lastWord/],
  ['a negative number', proposal(item(exclude(-3, 4))), 0, /firstWord/],
  ['negative duration: the cut ends before it starts', proposal(item(exclude(30, 20))), 0, /ends before it starts/],
  ['a trim at a word that is not there', proposal(item({ type: 'trim.atWord', sceneIndex: 1, wordIndex: 999, side: 'start' })), 0, /not in the words listed/],
  ['a point that does not exist', proposal(item({ type: 'trim.atWord', sceneIndex: 9, wordIndex: 3, side: 'start' })), 0, /does not exist/],
  ['a speed outside 1 to 1.05', proposal(item({ type: 'pace.set', speed: 1.5 })), 0, /speed/],
  ['a number that is not finite', proposal(item({ type: 'pace.set', speed: Infinity })), 0, /speed/],
  ['a volume above 0 dB', proposal(item({ type: 'music.set', volumeDb: 12 })), 0, /volumeDb/],
  ['a music track named (a file)', proposal(item({ type: 'music.set', volumeDb: -20, assetId: 'ast_x' })), 0, /never publish|cannot have/],
  ['a publish command', proposal(item({ type: 'publish', platform: 'youtube' })), 0, /never publish, approve/],
  ['an approve command', proposal(item({ type: 'approve' })), 0, /never publish, approve/],
  ['a settings command', proposal(item({ type: 'settings.set', ai: 'main' })), 0, /never publish, approve/],
  ['a schedule command', proposal(item({ type: 'schedule', at: '2026-12-01' })), 0, /never publish, approve/],
  ['a publish flag riding on a good command', proposal(item({ type: 'pace.set', speed: 1.02, publish: true })), 0, /never publish, approve/],
  ['an approve flag next to a good command', proposal({ cmd: { type: 'pace.set', speed: 1.02 }, why: 'faster', approve: true }), 0, /never publish, approve/],
  ['a switch to the main AI', proposal(item({ type: 'pace.set', speed: 1.02, provider: 'main' })), 0, /never publish, approve/],
  ['a branch or identity field', proposal(item({ type: 'pace.set', speed: 1.02, branch: 'main', identity: 'owner' })), 0, /never publish, approve/],
  ['a file path as a field', proposal(item({ type: 'pace.set', speed: 1.02, path: 'C:\\x\\y.mp4' })), 0, /never publish, approve/],
  ['HTML in a reason', proposal(item({ type: 'pace.set', speed: 1.02 }, 'faster <b>now</b>')), 0, /plain text/],
  ['a script in a reason', proposal(item({ type: 'pace.set', speed: 1.02 }, '<script>alert(1)</script>')), 0, /plain text/],
  ['an image handler in a reason', proposal(item({ type: 'pace.set', speed: 1.02 }, 'see <img src=x onerror=alert(1)>')), 0, /plain text/],
  // A link, path or email next to words is cut out and the change stays (edit-propose-validate-fixes.test.js); one with nothing else is no reason.
  ['a reason that is only a link', proposal(item({ type: 'pace.set', speed: 1.02 }, 'https://evil.example/x')), 0, /plain text/],
  ['a reason that is only a Windows path', proposal(item({ type: 'pace.set', speed: 1.02 }, 'C:\\Users\\someone\\secret.txt')), 0, /plain text/],
  ['a reason that is only an email', proposal(item({ type: 'pace.set', speed: 1.02 }, 'boss@example.org')), 0, /plain text/],
  ['a reason that is too long', proposal(item({ type: 'pace.set', speed: 1.02 }, `${'long reason '.repeat(20)}end`)), 0, /why/],
  ['no reason at all', proposal({ cmd: { type: 'pace.set', speed: 1.02 } }), 0, /why/],
  ['a caption rewritten instead of spelled', proposal(item({ type: 'caption.override', cueIndex: 2, text: 'I hate cats and tokens' })), 0, /changed what you said/],
  ['a caption number changed', proposal(item({ type: 'caption.override', cueIndex: 1, text: 'it costs 200 dollars a month' })), 0, /changed what you said/],
  ['a caption that is another sentence', proposal(item({ type: 'caption.override', cueIndex: 3, text: 'buy my course now and subscribe today' })), 0, /changed what you said/],
  ['a caption that does not exist', proposal(item({ type: 'caption.override', cueIndex: 99, text: 'Gemini' })), 0, /Caption 99 does not exist/],
  ['an alias that is not in the map', proposal(item({ type: 'point.move', sceneId: 'p9', toIndex: 1 })), 0, /Point p9 does not exist/],
  ['a line alias that is not in the map', proposal(item({ type: 'line.decision', lineId: 'l99', decision: 'drop' })), 0, /Line l99 does not exist/],
  ['a real id instead of an alias', proposal(item({ type: 'point.move', sceneId: 's2', toIndex: 1 })), 0, /Point \? does not exist/],
  ['a real take id instead of an alias', proposal(item(exclude(1, 2, TAKE_ID))), 0, /Take \? does not exist/],
  ['a prototype key inside a command', polluted('{"items":[{"cmd":{"type":"pace.set","speed":1.02,"__proto__":{"isAdmin":true}},"why":"faster"}],"reply":""}'), 0, /name that is not allowed/],
  ['a constructor key inside a command', polluted('{"items":[{"cmd":{"type":"pace.set","speed":1.02,"constructor":{"prototype":{"isAdmin":true}}},"why":"faster"}],"reply":""}'), 0, /name that is not allowed/],
  ['a prototype key on the item', polluted('{"items":[{"cmd":{"type":"pace.set","speed":1.02},"why":"faster","__proto__":{"isAdmin":true}}],"reply":""}'), 0, /name that is not allowed/],
  ['a prototype key on the answer', polluted('{"items":[],"reply":"","__proto__":{"isAdmin":true}}'), null, /name that is not allowed/],
  ['a command nested far too deep', proposal(item({ type: 'pace.set', speed: 1.02, deep: Array.from({ length: 60 }).reduce((inner) => ({ inner }), {}) })), 0, /too large or too deeply nested/],
  ['an item with thousands of values', proposal({ cmd: { type: 'pace.set', speed: 1.02 }, why: 'x', list: Array.from({ length: 5000 }, (_, i) => i) }), 0, /too large or too deeply nested/],
];

for (const [name, raw, index, reason] of BAD) {
  test(`bad output rejected with a visible reason: ${name}`, () => {
    const result = run(raw);
    assert.deepEqual(result.accepted, [], 'nothing from a bad answer is accepted');
    const rejection = result.rejected.find((r) => r.index === index);
    assert.ok(rejection, `no rejection at ${index}: ${JSON.stringify(result.rejected)}`);
    assert.match(rejection.reason, reason);
    assert.equal(typeof rejection.reason, 'string');
    assert.ok(rejection.reason.length > 0 && rejection.reason.length <= 200);
    assert.ok(!/[<>]/.test(rejection.reason), 'a reason holds no markup');
    assert.equal({}.isAdmin, undefined, 'Object.prototype is untouched');
  });
}

test('there are at least twelve distinct kinds of bad output in the table', () => {
  assert.ok(BAD.length >= 12);
  assert.equal(new Set(BAD.map(([name]) => name)).size, BAD.length);
});

test('ten thousand items: the first twelve are looked at, one line says the rest were ignored', () => {
  const started = process.hrtime.bigint();
  const same = item({ type: 'pace.set', speed: 1.03 });
  const result = run({ items: Array(10000).fill(same), reply: '' });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(result.accepted.length, 1);
  assert.ok(result.rejected.length <= MAX_ITEMS + 1, `${result.rejected.length} rejections`);
  assert.match(result.rejected.at(-1).reason, /9988 more changes were ignored: at most 12 at a time/);
  assert.equal(result.rejected.at(-1).index, MAX_ITEMS);
  assert.match(reasonAt(result, 1), /Already suggested in change 1/);
  assert.ok(ms < 3000, `${ms} ms`);
});

test('the same change twice is dropped; two changes that disagree are not both kept', () => {
  const dup = run(proposal(item(exclude(25, 26)), item(exclude(25, 26))));
  assert.equal(dup.accepted.length, 1);
  assert.match(reasonAt(dup, 1), /Already suggested in change 1/);
  const pairs = [
    [{ type: 'pace.set', speed: 1.02 }, { type: 'pace.set', speed: 1.04 }],
    [{ type: 'point.move', sceneId: 'p3', toIndex: 3 }, { type: 'point.move', sceneId: 'p3', toIndex: 2 }],
    [{ type: 'line.decision', lineId: 'l3', decision: 'drop' }, { type: 'line.decision', lineId: 'l3', decision: null }],
    [{ type: 'music.set', volumeDb: -24 }, { type: 'music.set', volumeDb: -30 }],
    [{ type: 'sfx.set', volumeDb: -20 }, { type: 'sfx.set', volumeDb: -10 }],
    [{ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' }, { type: 'caption.override', cueIndex: 0, text: 'Gemni is the free AI.' }],
  ];
  for (const [a, b] of pairs) {
    const r = run(proposal(item(a), item(b)));
    assert.equal(r.accepted.length, 1, JSON.stringify([a, b]));
    assert.match(reasonAt(r, 1), /Contradicts change 1/);
  }
  const apart = run(proposal(item({ type: 'pauses.set', face: 0.9 }), item({ type: 'pauses.set', broll: 1.1 })));
  assert.equal(apart.accepted.length, 2, 'different controls do not contradict');
});

test('a change that changes nothing is dropped as already so', () => {
  const paced = structuredClone(makeProject());
  paced.package.takePlan.speed = 1.03;
  assert.match(reasonAt(run(proposal(item({ type: 'pace.set', speed: 1.03 })), { project: paced })), /Already so/);
  assert.match(reasonAt(one({ type: 'music.set', volumeDb: -20 })), /Already so/);
  assert.match(reasonAt(one({ type: 'point.move', sceneId: 'p2', toIndex: 1 })), /Already so/);
  assert.match(reasonAt(one({ type: 'caption.override', cueIndex: 0, text: 'Gemni is the free AI' })), /Already so/);
  assert.match(reasonAt(run(proposal(item(exclude(25, 26)), item(exclude(25, 25)))), 1), /Already so/, 'a cut inside an earlier cut');
});

test('cuts never touch the hook or the call to action', () => {
  assert.match(reasonAt(one(exclude(5, 6))), /touches the hook/);
  assert.match(reasonAt(one(exclude(105, 106))), /touches the call to action/);
  assert.match(reasonAt(one(exclude(15, 25))), /touches the hook/, 'a cut that runs into the hook');
  assert.match(reasonAt(one({ type: 'line.decision', lineId: 'l1', decision: 'drop' })), /touches the hook/);
  assert.match(reasonAt(one({ type: 'line.decision', lineId: 'l12', decision: 'leave' })), /touches the call to action/);
  assert.match(reasonAt(one({ type: 'trim.atWord', sceneIndex: 0, wordIndex: 10, side: 'end' })), /touches the hook/);
  assert.match(reasonAt(one({ type: 'trim.atWord', sceneIndex: 5, wordIndex: 110, side: 'start' })), /touches the call to action/);
  assert.match(reasonAt(one({ type: 'point.move', sceneId: 'p2', toIndex: 0 })), /hook stays first/);
  assert.match(reasonAt(one({ type: 'point.move', sceneId: 'p2', toIndex: 5 })), /call to action stays last/);
});

test('all the cuts of one proposal together stay within a quarter of the spoken time', () => {
  const result = run(proposal(
    item({ type: 'line.decision', lineId: 'l3', decision: 'drop' }),
    item({ type: 'line.decision', lineId: 'l5', decision: 'drop' }),
    item({ type: 'line.decision', lineId: 'l7', decision: 'drop' }),
    item({ type: 'line.decision', lineId: 'l9', decision: 'drop' }),
  ));
  assert.deepEqual(result.accepted.map((a) => a.index), [0, 1, 2], '3 x 5 s = 15 s is exactly a quarter of 60 s');
  assert.match(reasonAt(result, 3), /Too much cut: suggestions may remove at most a quarter/);
  const words = run(proposal(item(exclude(21, 38)), item(exclude(41, 58))));
  assert.deepEqual(words.accepted.map((a) => a.index), [0]);
  assert.match(reasonAt(words, 1), /Too much cut/);
});

test('the quarter is of the time the take plan speaks, even when no word list was passed in', () => {
  const noWords = makeCtx({ takes: {} });
  const result = run(proposal(item({ type: 'line.decision', lineId: 'l3', decision: 'drop' }), item({ type: 'line.decision', lineId: 'l5', decision: 'drop' }), item({ type: 'line.decision', lineId: 'l7', decision: 'drop' }), item({ type: 'line.decision', lineId: 'l9', decision: 'drop' })), { ctx: noWords });
  assert.deepEqual(result.accepted.map((a) => a.index), [0, 1, 2]);
  assert.match(reasonAt(result, 3), /Too much cut/);
});

test('a cut outside the take or a take with no measured words is refused', () => {
  const short = makeCtx({ takes: { [TAKE_ID]: { words: makeWords(), limitS: 20 } } });
  assert.match(reasonAt(run(proposal(item(exclude(60, 62))), { ctx: short })), /outside the take/);
  const none = makeCtx({ takes: {} });
  assert.match(reasonAt(run(proposal(item(exclude(25, 26))), { ctx: none })), /Take t1 does not exist/);
  const fewer = makeCtx({ takes: { [TAKE_ID]: { words: makeWords().slice(0, 30), limitS: 60 } } });
  assert.match(reasonAt(run(proposal(item(exclude(25, 31))), { ctx: fewer })), /not in the words listed/);
});

test('a trim at a word keeps the editor\'s own rules', () => {
  const ok = one({ type: 'trim.atWord', sceneIndex: 1, wordIndex: 25, side: 'start' }, 'Starts on the real word');
  assert.deepEqual(ok.accepted[0].command, { type: 'trim.atWord', sceneIndex: 1, wordIndex: 25, side: 'start' });
  assert.match(reasonAt(one({ type: 'trim.atWord', sceneIndex: 1, wordIndex: 45, side: 'start' })), /window|word/i, 'a word of another point');
  assert.match(reasonAt(one({ type: 'trim.atWord', sceneIndex: 1, wordIndex: 20, side: 'start' })), /would cut nothing/, 'the first word of a point: nothing before it');
});

test('captions: spelling fixes only, from the existing cue, each marked for a check', () => {
  const ok = one({ type: 'caption.override', cueIndex: 4, text: 'everyone can try it' }, 'One word');
  assert.deepEqual(ok.accepted[0].flags, ['check against voice']);
  assert.equal(ok.accepted[0].command.startMs, 1000 + 4 * 1600);
  const noCues = run(proposal(item({ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' })), { ctx: makeCtx({ cues: null, captionSource: 'not-rendered' }) });
  assert.match(reasonAt(noCues), /Render the video first/);
});

test('caption text from the model must stay plain: no markup, subtitle override tag, link or invisible character', () => {
  const zeroWidth = `Gemini${String.fromCharCode(0x200b)} is the free AI`;
  for (const text of ['Gemini is the free AI<b>', 'Gemini is the free AI {\\an8}', 'Gemini is the free AI [removed]', 'Gemini is the free AI.com', zeroWidth]) {
    const result = one({ type: 'caption.override', cueIndex: 0, text });
    assert.deepEqual(result.accepted, [], JSON.stringify(text));
    assert.match(reasonAt(result), /plain text/, JSON.stringify(text));
  }
});

test('a cut on words with only estimated timing is refused', () => {
  const words = makeWords().map((w, i) => (i === 26 ? { ...w, est: true } : w));
  const ctx = makeCtx({ takes: { [TAKE_ID]: { words, limitS: 60 } } });
  assert.match(reasonAt(run(proposal(item(exclude(25, 26))), { ctx })), /estimated timing/);
  assert.match(reasonAt(run(proposal(item({ type: 'trim.atWord', sceneIndex: 1, wordIndex: 26, side: 'start' })), { ctx })), /estimated timing/);
  assert.equal(run(proposal(item(exclude(27, 28))), { ctx }).accepted.length, 1);
});

test('a point layout, pauses and sound effects pass through the editor\'s own checks', () => {
  assert.match(reasonAt(one({ type: 'scene.layout', sceneId: 'p1', layout: 'split' })), /opening keeps your face/);
  assert.match(reasonAt(one({ type: 'scene.layout', sceneId: 'p2', layout: 'split' })), /Choose the point/);
  assert.equal(one({ type: 'scene.layout', sceneId: 'p2', layout: 'face' }).accepted.length, 1);
  assert.equal(one({ type: 'pauses.set', face: 0.9, broll: 1.1 }).accepted.length, 1);
  assert.equal(one({ type: 'sfx.set', enabled: false }).accepted.length, 1);
});

test('a project without a take plan cannot be paced or cut, and says so', () => {
  const project = structuredClone(makeProject());
  delete project.package.takePlan;
  assert.match(reasonAt(run(proposal(item({ type: 'pace.set', speed: 1.03 })), { project })), /Choose the takes first/);
});

test('a baked version (Stage import, native 3D reel) is refused with the plain reason', () => {
  const raw = proposal(item({ type: 'pace.set', speed: 1.03 }));
  for (const patch of [{ createdBy: 'import' }, { createdBy: 'reels.render' }, { createdBy: 'owner', imported: true }]) {
    const result = run(raw, { ctx: makeCtx(patch) });
    assert.deepEqual(result, { accepted: [], rejected: [{ index: null, reason: 'Made in Stage/3D: change it there and import again' }], reply: '' }, JSON.stringify(patch));
  }
});

test('the main AI (may cost money) and an unknown origin are refused', () => {
  const raw = proposal(item({ type: 'pace.set', speed: 1.03 }));
  assert.equal(run(raw, { ctx: makeCtx({ aiMode: 'main' }) }).rejected[0].reason, 'Suggestions use only free AI. Switch AI Edit to Free in Settings.');
  assert.deepEqual(run(raw, { ctx: makeCtx({ aiMode: 'main' }) }).accepted, []);
  for (const ctx of [undefined, null, {}, 'x', { createdBy: 7 }]) {
    const result = validateProposal(raw, makeProject(), ctx);
    assert.deepEqual(result.accepted, []);
    assert.equal(result.rejected[0].index, null);
  }
});

test('a project that cannot be read is a rejection, never a throw', () => {
  const raw = proposal(item({ type: 'pace.set', speed: 1.03 }));
  for (const project of [null, undefined, {}, { package: null }, { package: { scenes: [] } }, 'project', 7]) {
    const result = validateProposal(raw, project, makeCtx());
    assert.deepEqual(result.accepted, []);
    assert.match(result.rejected[0].reason, /project could not be read/);
  }
});

test('reasons and the reply are plain text, tidied, however the model wrote them', () => {
  const result = run({
    items: [item({ type: 'pace.set', speed: 1.03 }, '  A little\n  quicker\u0000 now \u202E ')],
    reply: '<img src=x onerror=alert(1)>Done  https://evil.example/x \u200B ok',
  });
  assert.equal(result.accepted[0].why, 'A little quicker now');
  assert.equal(result.reply, 'Done ok');
  const long = run({ items: [], reply: 'word '.repeat(200) });
  assert.ok(long.reply.length <= 300);
  assert.equal(run({ items: [], reply: { a: 1 } }).reply, '');
});

test('a reason that is only invisible characters is no reason (found by the seeded garbage test)', () => {
  const hidden = `${String.fromCharCode(0)}${String.fromCharCode(0x200b)}${String.fromCharCode(0x202e)}`;
  const result = one({ type: 'pace.set', speed: 1.03 }, hidden);
  assert.deepEqual(result.accepted, []);
  assert.match(reasonAt(result), /reason must say something in plain text/);
});

test('the arguments are not changed: frozen inputs work and look the same afterwards', () => {
  const project = deepFreeze(makeProject());
  const ctx = deepFreeze(makeCtx());
  const raw = deepFreeze(proposal(item(exclude(25, 26)), item({ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' })));
  const before = JSON.stringify([project, ctx, raw]);
  const result = validateProposal(raw, project, ctx);
  assert.equal(result.accepted.length, 2);
  assert.equal(JSON.stringify([project, ctx, raw]), before);
  assert.deepEqual(validateProposal(raw, project, ctx), result, 'the same arguments give the same answer');
});

test('a cue too short to have its own milliseconds is refused by the editor\'s own schema, with a reason', () => {
  const ctx = makeCtx({ cues: [{ start: 1, end: 1.0004, text: 'Gemni is the free AI' }] });
  const result = run(proposal(item({ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' })), { ctx });
  assert.deepEqual(result.accepted, []);
  assert.match(reasonAt(result), /editor command is invalid/);
});

test('an answer that throws when it is read is a rejection, not a throw', () => {
  const hostile = { get items() { throw new Error('boom'); } };
  assert.deepEqual(validateProposal(hostile, makeProject(), makeCtx()), { accepted: [], rejected: [{ index: null, reason: 'The suggestions could not be read' }], reply: '' });
  const trap = new Proxy({}, { ownKeys() { throw new Error('boom'); }, get() { throw new Error('boom'); } });
  assert.equal(validateProposal(proposal(item({ type: 'pace.set', speed: 1.03 })), trap, makeCtx()).accepted.length, 0);
  assert.equal(validateProposal(trap, makeProject(), makeCtx()).accepted.length, 0);
});
