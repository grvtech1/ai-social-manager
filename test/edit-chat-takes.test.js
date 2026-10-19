// Editor plan Phase 4.4: the AI Edit chat understands his pace, his pauses and a line no take holds for a video
// joined from his takes, without any AI. "tez karo" (make it fast) and "tez lag raha hai" (it feels fast) go opposite
// ways; a request that could go either way is asked back; what chat cannot do is said plainly.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { chatChange } from '../src/content/edit-chat.js';
import { parseTakesRequest, TAKE_PACE, TAKE_PAUSES, withTakesOps } from '../src/content/edit-chat-takes.js';
import { newId, nowIso } from '../src/core/util.js';

const PLAN = {
  engine: 'lines', madeAt: 'x', by: 'lines', points: [], pieces: [], leftOut: [],
  lines: [
    { id: 'hook:1', sceneId: 'hook', text: 'AI ne police ko tip di.', status: 'kept', takeId: 'ast_a', start: 1, end: 3, coverage: 1, why: 'the only telling' },
    { id: 'when:1', sceneId: 'when', text: 'October 8 ko bataya.', status: 'kept', takeId: 'ast_a', start: 4, end: 6, coverage: 1, why: 'the only telling' },
    { id: 'cta:1', sceneId: 'cta', text: 'Comment mein batao.', status: 'missing', why: 'not said in any take' },
  ],
};
const PKG = { scenes: [{ id: 'hook' }, { id: 'when' }, { id: 'cta' }], takePlan: PLAN };
const AS_RECORDED = { speed: 1, pauseScale: 1 };

test('his words, read the way he means them: asked faster or slower, told it feels fast or slow, unsure, a number', () => {
  const read = (text, now = AS_RECORDED) => parseTakesRequest(text, PKG, now);
  const pace = (text, now) => read(text, now)?.ops?.[0]?.speed;
  assert.equal(pace('thoda tez karo'), 1.02);
  assert.equal(pace('speed badhao'), 1.02);
  assert.equal(pace('slow lag raha hai'), 1.02, 'it feels slow: faster');
  assert.equal(pace('तेज़ करो'), 1.02, 'in Devanagari too');
  assert.equal(pace('1.03x'), 1.03);
  assert.equal(pace('thoda dheema karo', { speed: 1.04, pauseScale: 1 }), 1.02);
  assert.equal(pace('bahut tez lag raha hai', { speed: 1.04, pauseScale: 1 }), 1.02, 'it feels fast: slower');
  assert.match(read('speed thodi off hai').ask, /Tez ya dheema/);
  assert.match(read('tez karo... nahi, dheema karo').ask, /Tez ya dheema/, 'changed his mind mid-sentence: asked');
  assert.match(read('aur tez karo', { speed: TAKE_PACE.max, pauseScale: 1 }).refuse, /Already as fast as it goes \(1\.05x\)/);
  assert.match(read('bahut tez lag raha hai').refuse, /Already as recorded \(1x\).*pause thode lambe karo/, 'cannot go slower than recorded: the pauses can help');
  assert.match(read('1.2x').refuse, /from 1x \(as recorded\) to 1\.05x/);
  // "Don't" is never read as "do": every negation is asked back (the polite "karo na" is not one).
  for (const text of ['tez karo nahi', 'speed badhao nahi', 'tez mat karo', "don't make it faster", 'speed theek nahi lagi']) assert.ok(read(text, { speed: 1.02, pauseScale: 1 })?.ask, `${text}: asked`);
  assert.equal(pace('thoda tez karo na'), 1.02);
});

test('the pauses: asked longer or shorter, told they are too long or too short; never past their limits', () => {
  const scale = (text, now = AS_RECORDED) => parseTakesRequest(text, PKG, now)?.ops?.[0]?.pauseScale;
  assert.equal(scale('pause thode lambe karo'), 1.1);
  assert.equal(scale('pause kam hai'), 1.1, 'too little pause: longer');
  assert.equal(scale('pause kam karo'), 0.9);
  assert.equal(scale('pause bahut lambe hain'), 0.9, 'too long: shorter');
  assert.match(parseTakesRequest('pause chhote karo', PKG, { speed: 1, pauseScale: TAKE_PAUSES.min }).refuse, /already as short as they go/);
  assert.deepEqual(parseTakesRequest('pause badhao aur speed kam karo', PKG, { speed: 1.04, pauseScale: 1 }).ops, [{ op: 'pace', speed: 1.02 }, { op: 'pauses', layout: 'all', pauseScale: 1.1, was: 1 }], 'both in one request');
  for (const text of ['pause badhao nahi', 'pause kam nahi hai', 'pause mat badhao']) assert.ok(parseTakesRequest(text, PKG, AS_RECORDED)?.ask, `${text}: asked`);
});

test('a line no take holds: left out, or back to waiting; a line in a take, trimming, and other videos are said plainly', () => {
  const read = (text, pkg = PKG) => parseTakesRequest(text, pkg, AS_RECORDED);
  assert.deepEqual(read('point 3 ki line chhod do').ops, [{ op: 'line', lineIds: ['cta:1'], decision: 'leave', what: 'leave', label: 'Point 3, line 1' }]);
  assert.match(read('point 1 ki line hata do').refuse, /only line of point 1 in your takes/);
  const left = { ...PKG, takePlan: withTakesOps(PLAN, [{ op: 'line', lineIds: ['cta:1'], decision: 'leave', what: 'leave', label: 'Point 3, line 1' }]) };
  assert.equal(left.takePlan.lines[2].decision, 'leave');
  assert.match(read('point 3 ki line chhod do', left).refuse, /already left out/);
  assert.deepEqual(read('point 3 ki line record karunga', left).ops, [{ op: 'line', lineIds: ['cta:1'], decision: null, what: 'wait', label: 'Point 3, line 1' }]);
  assert.match(read('point 9 ki line chhod do').refuse, /There is no point 9/);
  assert.match(read('trim the start').refuse, /Trimming works by lines here: say which line to leave out/);
  assert.match(parseTakesRequest('shuru se kaat do', { scenes: PKG.scenes }, AS_RECORDED).refuse, /cannot trim a single recording/);
  assert.match(parseTakesRequest('thoda tez karo', { scenes: PKG.scenes }, AS_RECORDED).refuse, /joined from your takes/);
  assert.equal(read('point 2 full screen karo'), null, 'a layout request: for the layout parser');
  assert.equal(read('drop the b-roll on point 3'), null, 'no "line" in it: not a line request');
  assert.equal(read('point 3 skip karo'), null);
  assert.ok(read('point 3 ki line mat chhodo').ask, '"don\'t leave it out": asked, never left out');
  assert.deepEqual(read('thoda tez karo aur point 3 ki line chhod do').ops, [{ op: 'pace', speed: 1.02 }, { op: 'line', lineIds: ['cta:1'], decision: 'leave', what: 'leave', label: 'Point 3, line 1' }], 'both done, neither dropped');
  assert.deepEqual(withTakesOps(PLAN, [{ op: 'pace', speed: 1.03 }, { op: 'pauses', pauseScale: 0.8 }]), { ...PLAN, speed: 1.03, pauseScale: 0.8 });
});

// Point 2 holds two lines, both in his takes.
const PLAN2 = {
  ...PLAN,
  lines: [PLAN.lines[0],
    { id: 'when:1', sceneId: 'when', text: 'October 8 ko bataya.', status: 'kept', takeId: 'ast_a', start: 4, end: 6, coverage: 1, why: 'the only telling' },
    { id: 'when:2', sceneId: 'when', text: 'Kisi ko pata nahi chala.', status: 'kept', takeId: 'ast_a', start: 6.4, end: 8, coverage: 1, why: 'the only telling' },
    PLAN.lines[2]],
  pieces: [{ takeId: 'ast_a', start: 1, end: 8, lineIds: ['hook:1', 'when:1', 'when:2'], cutouts: [] }],
};
const PKG2 = { scenes: PKG.scenes, takePlan: PLAN2 };

test('a line in a take: left out by its number, its place or its words, and put back; never a point\'s only line; asked when unclear', () => {
  const read = (text, pkg = PKG2) => parseTakesRequest(text, pkg, AS_RECORDED);
  const drop2 = [{ op: 'line', lineIds: ['when:2'], decision: 'drop', what: 'drop', label: 'Point 2, line 2' }];
  assert.deepEqual(read('point 2 ki line 2 hata do').ops, drop2);
  assert.deepEqual(read('point 2 ki doosri line hata do').ops, drop2, 'Hindi order words');
  assert.deepEqual(read('point 2 ki aakhri line nikaal do').ops, drop2);
  assert.deepEqual(read('2nd point ki last line remove karo').ops, drop2);
  assert.deepEqual(read('point 2 ki pehli line hata do').ops, [{ op: 'line', lineIds: ['when:1'], decision: 'drop', what: 'drop', label: 'Point 2, line 1' }]);
  assert.deepEqual(read('ye line hata do: "kisi ko pata nahi chala"').ops, drop2, 'by its words, quoted');
  assert.match(read('ye line hata do: "bilkul alag baat hai yeh"').refuse, /No line of the script says/);
  // Which one? Asked, with the lines to choose from; never guessed.
  const ask = read('point 2 ki line hata do').ask;
  assert.match(ask, /Point 2 has 2 lines in your takes: 1\) "October 8 ko bataya\." 2\) "Kisi ko pata nahi chala\."/);
  assert.match(ask, /point 2 ki line 2 hata do/);
  assert.match(read('point 2 ki line 3 hata do').refuse, /Point 2 has 2 lines/);
  assert.match(read('point 0 ki line hata do').refuse, /There is no point 0/, 'points start at 1: refused, never a crash');
  assert.match(read('point 0 ki line wapas daalo').refuse, /There is no point 0/);
  assert.match(read('point 1 ki line hata do').refuse, /only line of point 1 in your takes/, 'a point keeps a line: take the point out instead');
  assert.ok(read('point 2 ki line 2 mat hatao').ask, '"don\'t": asked, never dropped');
  // Put back.
  const dropped = { ...PKG2, takePlan: withTakesOps(PLAN2, drop2) };
  assert.deepEqual([dropped.takePlan.lines[2].status, dropped.takePlan.lines[2].decision], ['dropped', 'drop']);
  assert.match(read('point 2 ki line 2 hata do', dropped).refuse, /already left out/);
  assert.match(read('point 2 ki line 1 hata do', dropped).refuse, /only line of point 2 in your takes/, 'the last one left of the point stays');
  const back = [{ op: 'line', lineIds: ['when:2'], decision: null, what: 'back', label: 'Point 2, line 2' }];
  assert.deepEqual(read('point 2 ki line wapas daalo', dropped).ops, back, 'the one left out comes back');
  assert.deepEqual(read('point 2 ki line 2 wapas rakho', dropped).ops, back);
  assert.match(read('point 2 ki line 1 wapas daalo', dropped).refuse, /not left out/);
  assert.equal(withTakesOps(dropped.takePlan, back).lines[2].status, 'kept');
  // Two left out: asked which, and the way to say "all" is one the chat understands.
  const twoOut = { ...PKG2, takePlan: { ...PLAN2, lines: PLAN2.lines.map((l) => (l.sceneId === 'when' ? { ...l, status: 'dropped', decision: 'drop' } : l)) } };
  const askBack = read('point 2 ki line wapas daalo', twoOut).ask;
  assert.match(askBack, /point 2 ki saari lines wapas daalo/);
  assert.deepEqual(read('point 2 ki saari lines wapas daalo', twoOut).ops, [{ op: 'line', lineIds: ['when:1', 'when:2'], decision: null, what: 'back', label: 'Point 2, lines 1 and 2' }], 'and it works as said');
});

test('pauses over his face and over B-roll, each on its own; both at once; all together moves both', () => {
  const read = (text, now = { ...AS_RECORDED, pauseScales: { face: 1, broll: 1 } }) => parseTakesRequest(text, PKG, now);
  assert.deepEqual(read('b-roll pe pause chhote karo').ops, [{ op: 'pauses', layout: 'broll', pauseScale: 0.9 }]);
  assert.deepEqual(read('face pe pause thode lambe karo').ops, [{ op: 'pauses', layout: 'face', pauseScale: 1.1 }]);
  assert.deepEqual(read('chehre wale pause lambe karo').ops, [{ op: 'pauses', layout: 'face', pauseScale: 1.1 }]);
  assert.deepEqual(read('face pe pause lambe karo aur b-roll pe chhote karo').ops, [{ op: 'pauses', layout: 'face', pauseScale: 1.1 }, { op: 'pauses', layout: 'broll', pauseScale: 0.9 }], 'the second clause is still about pauses');
  assert.deepEqual(read('pause thode lambe karo').ops, [{ op: 'pauses', layout: 'all', pauseScale: 1.1, was: 1 }]);
  assert.match(read('face pe pause lambe karo', { ...AS_RECORDED, pauseScales: { face: 1.4, broll: 1 } }).refuse, /over your face are already as long as they go \(x1\.4\)/);
  assert.ok(read('face pe pause lambe karo aur face pe pause chhote karo').ask, 'both ways for one layout: asked');
  // One verb for both ("face pe lambe aur b-roll pe chhote karo", 19 Oct): neither half is lost.
  assert.deepEqual(read('face pe pause lambe aur b-roll pe chhote karo').ops, [{ op: 'pauses', layout: 'face', pauseScale: 1.1 }, { op: 'pauses', layout: 'broll', pauseScale: 0.9 }]);
  assert.deepEqual(read('pause thode lambe').ops, [{ op: 'pauses', layout: 'all', pauseScale: 1.1, was: 1 }], 'no verb at all');
  assert.equal(read('pause kam hai').ops[0].pauseScale, 1.1, 'told "too little": still longer');
  // All longer, B-roll shorter: the layout he names gets what he said for it; the rest moves with "all".
  const mixed = read('pause lambe karo aur b-roll pe chhote karo').ops;
  assert.deepEqual(mixed, [{ op: 'pauses', layout: 'all', pauseScale: 1.1, was: 1 }, { op: 'pauses', layout: 'broll', pauseScale: 0.9 }]);
  const done = withTakesOps({ ...PLAN, pauseScale: 1 }, mixed);
  assert.deepEqual([done.pauseScale, done.pauseScales], [1.1, { broll: 0.9 }], 'his face 1.1 (the base), B-roll 0.9');
  // Saved per video: a layout's own scale; "all" moves the base and keeps each layout's difference.
  assert.deepEqual(withTakesOps(PLAN, [{ op: 'pauses', layout: 'broll', pauseScale: 0.8 }]).pauseScales, { broll: 0.8 });
  const both = withTakesOps({ ...PLAN, pauseScale: 1, pauseScales: { face: 1.2, broll: 1.4 } }, [{ op: 'pauses', layout: 'all', pauseScale: 1.1, was: 1 }]);
  assert.deepEqual([both.pauseScale, both.pauseScales], [1.1, { face: 1.3, broll: 1.4 }], 'never past x1.4');
});

/** A video joined from his takes (its clip says so), on the lines engine. */
function joinedVideo(plan = PLAN) {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'when', 'cta'].map((id, i) => {
    const { beats: _b, delivery: _d, broll: _r, layout: _l, shot: _s, ...s } = base.scenes[i];
    return { ...s, id, role: ['hook', 'explanation', 'cta'][i], narration: plan.lines.filter((l) => l.sceneId === id).map((l) => l.text).join(' '), claimIds: [] };
  });
  const assetId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at, meta_json) VALUES (?, 'presenter_video', 'clip.mp4', 'clip.mp4', 'x', 'user_upload', 'owned', 1, ?, ?, ?)",
    assetId, item.id, nowIso(), JSON.stringify({ joinedFrom: { madeAt: nowIso(), segments: [] } }));
  addVersion(db, item.id, { ...base, scenes, claims: [], presenter: { mode: 'camera', assetId, focusY: 0.4 }, takePlan: plan }, { createdBy: 'test' });
  return { db, settings, item };
}

test('in the chat: a line in a take left out and put back, pauses per layout; each a new version joined again; kept as values', async () => {
  const { db, settings, item } = joinedVideo(PLAN2);
  const say = (text) => chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text, call: noAi });
  try {
    assert.equal((await say('point 2 ki line 2 hata do')).reply, 'Point 2, line 2 left out: joining your takes again.');
    assert.equal(currentVersion(db, item.id).package.takePlan.lines[2].status, 'dropped');
    assert.equal((await say('point 2 ki line wapas daalo')).reply, 'Point 2, line 2 put back: joining your takes again.');
    assert.equal(currentVersion(db, item.id).package.takePlan.lines[2].status, 'kept');
    assert.equal((await say('b-roll pe pause chhote karo')).reply, 'Pauses over B-roll x0.9: joining your takes again.');
    assert.equal((await say('pause thode lambe karo')).reply, 'Pauses x1.1: joining your takes again.');
    const plan = currentVersion(db, item.id).package.takePlan;
    assert.deepEqual([plan.pauseScale, plan.pauseScales], [1.1, { broll: 1 }]);
    const ops = db.all("SELECT detail_json FROM edit_decisions WHERE content_id = ? AND kind = 'chat' ORDER BY created_at", item.id).flatMap((r) => JSON.parse(r.detail_json).ops);
    assert.deepEqual(ops, ['line.drop', 'line.back', 'pauses.broll', 'pauses']);
  } finally {
    db.close();
  }
});

const noAi = async () => { throw new Error('the AI must not be asked'); };

test('in the chat: his pace changed as a new version and joined again from his takes, no AI; asked back when unsure', async () => {
  const { db, settings, item } = joinedVideo();
  try {
    const before = currentVersion(db, item.id).version_no;
    const r = await chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'thoda tez karo', call: noAi });
    assert.equal(r.by, 'rules');
    assert.equal(r.reply, 'Pace 1.02x: joining your takes again.');
    assert.equal(r.rejoining, true);
    const v = currentVersion(db, item.id);
    assert.equal(v.version_no, before + 1);
    assert.equal(v.package.takePlan.speed, 1.02);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'takes.join'").n, 1);
    // Unsure: asked back, nothing changed, and the question is remembered as his decision to ask.
    const ask = await chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'speed thodi off lagi', call: noAi });
    assert.match(ask.reply, /Tez ya dheema/);
    assert.equal(currentVersion(db, item.id).version_no, before + 1);
    // The pauses and a line in one go each.
    await chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'pause thode lambe karo', call: noAi });
    const leave = await chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'point 3 ki line chhod do', call: noAi });
    assert.equal(leave.reply, 'Point 3, line 1 left out: joining your takes again.');
    const plan = currentVersion(db, item.id).package.takePlan;
    assert.deepEqual([plan.speed, plan.pauseScale, plan.lines[2].decision], [1.02, 1.1, 'leave']);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE content_id = ? AND kind = 'chat'", item.id).n, 4);
  } finally {
    db.close();
  }
});
