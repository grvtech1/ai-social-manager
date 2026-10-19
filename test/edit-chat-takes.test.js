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
  assert.deepEqual(parseTakesRequest('pause badhao aur speed kam karo', PKG, { speed: 1.04, pauseScale: 1 }).ops, [{ op: 'pace', speed: 1.02 }, { op: 'pauses', pauseScale: 1.1 }], 'both in one request');
  for (const text of ['pause badhao nahi', 'pause kam nahi hai', 'pause mat badhao']) assert.ok(parseTakesRequest(text, PKG, AS_RECORDED)?.ask, `${text}: asked`);
});

test('a line no take holds: left out, or back to waiting; a line in a take, trimming, and other videos are said plainly', () => {
  const read = (text, pkg = PKG) => parseTakesRequest(text, pkg, AS_RECORDED);
  assert.deepEqual(read('point 3 ki line chhod do').ops, [{ op: 'line', lineIds: ['cta:1'], decision: 'leave' }]);
  assert.match(read('point 1 ki line hata do').refuse, /Every line of point 1 is in your takes/);
  const left = { ...PKG, takePlan: withTakesOps(PLAN, [{ op: 'line', lineIds: ['cta:1'], decision: 'leave' }]) };
  assert.equal(left.takePlan.lines[2].decision, 'leave');
  assert.match(read('point 3 ki line chhod do', left).refuse, /already left out/);
  assert.deepEqual(read('point 3 ki line record karunga', left).ops, [{ op: 'line', lineIds: ['cta:1'], decision: null }]);
  assert.match(read('point 9 ki line chhod do').refuse, /There is no point 9/);
  assert.match(read('trim the start').refuse, /Trimming .* not something chat can do yet/);
  assert.match(parseTakesRequest('thoda tez karo', { scenes: PKG.scenes }, AS_RECORDED).refuse, /joined from your takes/);
  assert.equal(read('point 2 full screen karo'), null, 'a layout request: for the layout parser');
  assert.equal(read('drop the b-roll on point 3'), null, 'no "line" in it: not a line request');
  assert.equal(read('point 3 skip karo'), null);
  assert.ok(read('point 3 ki line mat chhodo').ask, '"don\'t leave it out": asked, never left out');
  assert.deepEqual(read('thoda tez karo aur point 3 ki line chhod do').ops, [{ op: 'pace', speed: 1.02 }, { op: 'line', lineIds: ['cta:1'], decision: 'leave' }], 'both done, neither dropped');
  assert.deepEqual(withTakesOps(PLAN, [{ op: 'pace', speed: 1.03 }, { op: 'pauses', pauseScale: 0.8 }]), { ...PLAN, speed: 1.03, pauseScale: 0.8 });
});

/** A video joined from his takes (its clip says so), on the lines engine. */
function joinedVideo() {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'when', 'cta'].map((id, i) => {
    const { beats: _b, delivery: _d, broll: _r, layout: _l, shot: _s, ...s } = base.scenes[i];
    return { ...s, id, role: ['hook', 'explanation', 'cta'][i], narration: PLAN.lines[i].text, claimIds: [] };
  });
  const assetId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at, meta_json) VALUES (?, 'presenter_video', 'clip.mp4', 'clip.mp4', 'x', 'user_upload', 'owned', 1, ?, ?, ?)",
    assetId, item.id, nowIso(), JSON.stringify({ joinedFrom: { madeAt: nowIso(), segments: [] } }));
  addVersion(db, item.id, { ...base, scenes, claims: [], presenter: { mode: 'camera', assetId, focusY: 0.4 }, takePlan: PLAN }, { createdBy: 'test' });
  return { db, settings, item };
}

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
    assert.equal(leave.reply, '1 line(s) left out: joining your takes again.');
    const plan = currentVersion(db, item.id).package.takePlan;
    assert.deepEqual([plan.speed, plan.pauseScale, plan.lines[2].decision], [1.02, 1.1, 'leave']);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE content_id = ? AND kind = 'chat'", item.id).n, 4);
  } finally {
    db.close();
  }
});
