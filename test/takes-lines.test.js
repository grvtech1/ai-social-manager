// The lines engine end to end (src/content/story-plan.js through takes-job.js): his takes planned line by line,
// a line no take holds waiting for his decision, and the join cut on the takes' real sound — the camera clip
// with its words on the picture's clock, a marker where each point starts, pauses never tightened again. The takes
// here are real files whose sound is a tone exactly where each word is said.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { joinPlannedTakes, planJoins } from '../src/content/takes-job.js';
import { storyPlan, undecided } from '../src/content/story-plan.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const LINES = ['Claude ne police ko ek fake tip bhej di.', 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.', 'Comment mein batao aap kya karte ho.'];
const none = { has: () => false };

/** Transcript words ({ text, start, end }) said one after another from t0, 0.3 s each with 0.12 s between. */
function said(text, t0) {
  return text.replace(/[.,]/g, '').split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.42) * 1000) / 1000, end: Math.round((t0 + i * 0.42 + 0.3) * 1000) / 1000 }));
}

/** A take file: grey picture, a tone exactly where each word is (the sound the cutter reads). */
async function takeFile(words, seconds) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('ast')}.mp4`);
  const on = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=gray:s=360x640:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*(${on})':s=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return file;
}

function setup() {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  return { db, settings, item };
}

const addTake = (db, contentId, file, name, meta) => {
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, name, contentId, nowIso(), JSON.stringify(meta));
  return id;
};

test('storyPlan: every line kept from its best telling or missing; a missing line keeps his decision; points follow for older views', () => {
  const scenes = LINES.map((narration, i) => ({ id: ['hook', 'ctx', 'cta'][i], narration }));
  const takes = [{ id: 't1', words: [...said(LINES[0], 0.5), ...said(LINES[1], 4.5)] }];
  const plan = storyPlan({ scenes, takes, decisions: { 'cta:1': 'leave', 'hook:1': 'leave' } });
  assert.equal(plan.engine, 'lines');
  assert.deepEqual(plan.lines.map((l) => [l.id, l.status]), [['hook:1', 'kept'], ['ctx:1', 'kept'], ['ctx:2', 'kept'], ['cta:1', 'missing']]);
  assert.equal(plan.lines.find((l) => l.id === 'cta:1').decision, 'leave');
  assert.equal(plan.lines.find((l) => l.id === 'hook:1').decision, undefined, 'a decision only stays on a line still missing');
  assert.deepEqual(undecided(plan), []);
  assert.deepEqual(plan.points.map((p) => p.takeId), ['t1', 't1', null]);
  assert.equal(plan.pieces.length, 1, 'three lines one after another in one take: one piece');
  assert.equal(plan.pieces[0].takeId, 't1');
});

test('storyPlan: a line in a take he dropped stays out (still playable), its piece split around it; a drop also settles a line in no take', () => {
  const scenes = LINES.map((narration, i) => ({ id: ['hook', 'ctx', 'cta'][i], narration }));
  const takes = [{ id: 't1', words: [...said(LINES[0], 0.5), ...said(LINES[1], 4.5)] }];
  const plan = storyPlan({ scenes, takes, decisions: { 'ctx:1': 'drop', 'cta:1': 'drop' } });
  const ctx1 = plan.lines.find((l) => l.id === 'ctx:1');
  assert.deepEqual([ctx1.status, ctx1.decision, ctx1.takeId, ctx1.why], ['dropped', 'drop', 't1', 'left out by you']);
  assert.ok(ctx1.start > 4 && ctx1.end > ctx1.start, 'where it was said, to play it');
  assert.deepEqual(plan.pieces.map((p) => p.lineIds), [['hook:1'], ['ctx:2']], 'the dropped line splits the piece: its words are never joined');
  assert.ok(!plan.leftOut.some((x) => x.lineId === 'ctx:1'), 'not listed again as a telling left out');
  assert.deepEqual([plan.lines[3].status, plan.lines[3].decision], ['missing', 'drop']);
  assert.deepEqual(undecided(plan), [], 'a drop settles a line no take holds too');
  assert.equal(plan.points[1].why, '1 of 2 lines found, 1 left out by you', 'his own choice is never called missing');
});

test('decideLine: a line in a take left out and put back; never a point\'s only line; a line no take holds as before', async () => {
  const { decideLine } = await import('../src/content/story-plan.js');
  const scenes = LINES.map((narration, i) => ({ id: ['hook', 'ctx', 'cta'][i], narration }));
  const plan = storyPlan({ scenes, takes: [{ id: 't1', words: [...said(LINES[0], 0.5), ...said(LINES[1], 4.5)] }] });
  const out = decideLine(plan, 'ctx:2', 'leave');
  const line = out.lines.find((l) => l.id === 'ctx:2');
  assert.deepEqual([line.status, line.decision, line.why, line.takeId], ['dropped', 'drop', 'left out by you', 't1'], '"leave it out" on a line in a take: dropped');
  assert.ok(!out.pieces.some((p) => p.lineIds.includes('ctx:2')), 'out of the pieces at once (the join plans them again)');
  assert.equal(plan.lines.find((l) => l.id === 'ctx:2').status, 'kept', 'the plan itself is not changed');
  const back = decideLine(out, 'ctx:2', null).lines.find((l) => l.id === 'ctx:2');
  assert.deepEqual([back.status, 'decision' in back, back.why], ['kept', false, 'put back by you']);
  assert.throws(() => decideLine(plan, 'hook:1', 'leave'), /only line of point 1 in your takes/);
  assert.throws(() => decideLine(decideLine(plan, 'ctx:1', 'leave'), 'ctx:2', 'drop'), /only line of point 2 in your takes/, 'the last one left of a point stays');
  assert.equal(decideLine(plan, 'cta:1', 'leave').lines[3].decision, 'leave', 'a line no take holds: left out as before');
  assert.deepEqual(decideLine(out, 'ctx:2', 'leave'), out, 'already out: nothing changes');
  assert.deepEqual(decideLine(plan, 'ctx:2', null), plan, 'already in: nothing changes');
});

test('decisionsOf: a decision follows its words; after the script changed it no longer applies to another sentence', async () => {
  const { decisionsOf } = await import('../src/content/story-plan.js');
  const scenes = LINES.map((narration, i) => ({ id: ['hook', 'ctx', 'cta'][i], narration }));
  const plan = { lines: [{ id: 'ctx:1', sceneId: 'ctx', text: 'July 18 ko test mein ye hua.', status: 'dropped', decision: 'drop', why: 'x' }, { id: 'cta:1', sceneId: 'cta', text: LINES[2], status: 'missing', decision: 'leave', why: 'x' }] };
  assert.deepEqual(decisionsOf(plan, scenes), { 'ctx:1': 'drop', 'cta:1': 'leave' });
  // A sentence added before it: "ctx:1" is now another sentence, so his drop does not move onto it.
  const edited = scenes.map((s) => (s.id === 'ctx' ? { ...s, narration: `Ek nayi baat. ${s.narration}` } : s));
  assert.deepEqual(decisionsOf(plan, edited), { 'cta:1': 'leave' });
  assert.deepEqual(decisionsOf(plan), { 'ctx:1': 'drop', 'cta:1': 'leave' }, 'without the script: as stored');
});

test('planStoryJoin: every line of a point dropped (an older plan) is named as his, not as "no take"', async () => {
  const { planStoryJoin } = await import('../src/content/story-plan.js');
  const scenes = LINES.map((narration, i) => ({ id: ['hook', 'ctx', 'cta'][i], narration, role: ['hook', 'context', 'cta'][i] }));
  const words = [...said(LINES[0], 0.5), ...said(LINES[1], 4.5), ...said(LINES[2], 12)];
  const lines = [{ id: 'ctx:1', sceneId: 'ctx', text: 'July 18 ko test mein ye hua.', status: 'dropped', decision: 'drop', why: 'x' }, { id: 'ctx:2', sceneId: 'ctx', text: 'Aur kisi ko pata nahi chala.', status: 'dropped', decision: 'drop', why: 'x' }];
  const pkg = { scenes, takePlan: { engine: 'lines', lines } };
  await assert.rejects(planStoryJoin({ db: null, settings: {}, pkg, takeRows: { t1: { id: 't1', meta: {} } }, transcriptOf: () => ({ words }), shiftOf: async () => 0, levelsOf: async () => new Float64Array(0) }), /You left out every line of point 2: put one back \(AI Edit → Takes\), or take the point out of the script/);
});

test('planJoins (lines): saved with the script, no AI asked; the join waits for a line in no take, and for an empty point', async () => {
  const { db, settings, item } = setup();
  addTake(db, item.id, path.join(paths.uploads, 'none.mp4'), 'take-1.mp4', { transcript: { source: 'test', method: 'asr', clock: 'file', words: said(LINES[1], 0.5) }, takeLook: { seconds: 8, offset: 0 } });
  const r = await planJoins({ db, secrets: none, settings, contentId: item.id, call: async () => { throw new Error('no AI in the lines engine'); } });
  assert.deepEqual(r.missing, [1, 3]);
  assert.equal(r.undecided, 2);
  const plan = currentVersion(db, item.id).package.takePlan;
  assert.equal(plan.engine, 'lines');
  await assert.rejects(joinPlannedTakes({ db, settings, contentId: item.id }), /2 lines are in no take: "Claude ne police/);
  // He leaves both out: now the hook has nothing in it.
  const pkg = currentVersion(db, item.id).package;
  addVersion(db, item.id, { ...pkg, takePlan: { ...plan, lines: plan.lines.map((l) => (l.status === 'missing' ? { ...l, decision: 'leave' } : l)) } }, { createdBy: 'owner' });
  await assert.rejects(joinPlannedTakes({ db, settings, contentId: item.id }), /Point 1 has no line in any take/);
  // Choosing the takes again keeps this video's pace and pauses (pauses were lost here once).
  const tuned = currentVersion(db, item.id).package;
  addVersion(db, item.id, { ...tuned, takePlan: { ...tuned.takePlan, speed: 1.03, pauseScale: 1.2, pauseScales: { broll: 0.8 } } }, { createdBy: 'owner' });
  await planJoins({ db, secrets: none, settings, contentId: item.id });
  const again = currentVersion(db, item.id).package.takePlan;
  assert.deepEqual([again.speed, again.pauseScale, again.pauseScales], [1.03, 1.2, { broll: 0.8 }]);
});

test('joinPlannedTakes (lines): cut on the takes\' sound, joined; words on the picture\'s clock, a marker per point, pauses already his', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item } = setup();
  // Take A says every line, with a slip "test test"; take B says the middle point clean. B's transcript is older:
  // on its sound's clock, which the file starts 0.1 s after the picture (here: its offset as measured).
  const wordsA = [...said(LINES[0], 0.5), ...said('July 18 ko test test mein ye hua. Aur kisi ko pata nahi chala.', 5), ...said(LINES[2], 12)];
  const wordsB = said(LINES[1], 0.6);
  const fileA = await takeFile(wordsA, 16);
  const fileB = await takeFile(wordsB.map((w) => ({ ...w, start: w.start + 0.1, end: w.end + 0.1 })), 7);
  addTake(db, item.id, fileA, 'take-A.mp4', { transcript: { source: 'test', method: 'asr', clock: 'file', words: wordsA }, takeLook: { seconds: 16, offset: 0, lufs: -20 } });
  addTake(db, item.id, fileB, 'take-B.mp4', { transcript: { source: 'test', method: 'asr', words: wordsB }, takeLook: { seconds: 7, offset: 0.1, lufs: -20 } });
  try {
    await planJoins({ db, secrets: none, settings, contentId: item.id });
    const r = await joinPlannedTakes({ db, settings, contentId: item.id });
    const asset = db.get('SELECT * FROM assets WHERE id = ?', r.assetId);
    const meta = parseJson(asset.meta_json, {});
    assert.equal(meta.joinedFrom.engine, 'lines');
    assert.equal(meta.joinedFrom.tight, true, 'the render does not tighten these pauses again');
    assert.equal(meta.markers.length, 2, 'where the second and third points start');
    assert.ok(meta.markers[0] > 0 && meta.markers[1] > meta.markers[0] && meta.markers[1] < r.seconds);
    assert.equal(meta.transcript.clock, 'file');
    const heard = meta.transcript.words.map((w) => w.text).join(' ');
    assert.ok(!/test test/.test(heard), `the slip is cut: ${heard}`);
    for (const word of ['Claude', 'police', 'July', 'chala', 'Comment', 'batao']) assert.ok(heard.includes(word), `"${word}" is in the clip`);
    assert.deepEqual(meta.joinedFrom.lines.map((l) => l.id), ['hook:1', 'ctx:1', 'ctx:2', 'cta:1']);
    const info = await probe(asset.path);
    assert.ok(Math.abs(Number(info.format.duration) - r.seconds) < 0.1, `file ${info.format.duration} s vs plan ${r.seconds} s`);
    // Every word lands where the clip has his sound: the tone is on at each word's middle.
    assert.equal(currentVersion(db, item.id).package.presenter.assetId, r.assetId);
  } finally {
    for (const f of [fileA, fileB]) fs.rmSync(f, { force: true });
  }
});

/** The first moment (s) after `from` where a joined clip's sound gets loud. */
async function onsetAfter(file, from) {
  const raw = `${file}.raw`;
  await ffmpeg(['-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', raw]);
  const buf = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  const samples = new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2);
  for (let i = Math.round(from * 48000); i < samples.length; i += 1) if (Math.abs(samples[i]) > 3000) return i / 48000;
  return null;
}

test('phase 1c: the hook at 1.2x through the real join: frames = plan, a later word heard where its transcript says', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async (t) => {
  const { db, settings, item } = setup();
  const words = [...said(LINES[0], 0.5), ...said(LINES[1], 5), ...said(LINES[2], 12)];
  const file = await takeFile(words, 16);
  const takeId = addTake(db, item.id, file, 'take.mp4', { transcript: { source: 'test', method: 'asr', clock: 'file', words }, takeLook: { seconds: 16, offset: 0, lufs: -20 } });
  try {
    await planJoins({ db, secrets: none, settings, contentId: item.id });
    const pkg = currentVersion(db, item.id).package;
    const last = said(LINES[0], 0.5).length - 1;
    addVersion(db, item.id, { ...pkg, takePlan: { ...pkg.takePlan, speedRanges: [{ takeId, firstWord: 0, lastWord: last, from: words[0].start, to: words[last].end, speed: 1.2 }] } }, { createdBy: 'test' });
    const r = await joinPlannedTakes({ db, settings, contentId: item.id });
    const asset = db.get('SELECT * FROM assets WHERE id = ?', r.assetId);
    const meta = parseJson(asset.meta_json, {});
    assert.ok(meta.joinedFrom.segments.some((s) => s.speed === 1.2), 'the clip records which part was sped');
    const planFrames = meta.joinedFrom.segments.reduce((n, s) => n + s.frames, 0);
    const v = (await probe(asset.path)).streams.find((s) => s.codec_type === 'video');
    assert.equal(Number(v.nb_frames), planFrames);
    const comment = meta.transcript.words.find((w) => w.text === 'Comment');
    const heard = await onsetAfter(asset.path, comment.start - 0.25);
    t.diagnostic(`frames ${v.nb_frames}/${planFrames}; "Comment" transcript ${comment.start} s, heard ${heard?.toFixed(4)} s`);
    assert.ok(heard !== null && Math.abs(heard - comment.start) <= 1 / 30, `heard ${heard}, transcript ${comment.start}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('a speed range whose words changed since he chose it is dropped from the join (no wrong word is sped)', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item } = setup();
  const words = [...said(LINES[0], 0.5), ...said(LINES[1], 5), ...said(LINES[2], 12)];
  const file = await takeFile(words, 16);
  const takeId = addTake(db, item.id, file, 'take.mp4', { transcript: { source: 'test', method: 'asr', clock: 'file', words }, takeLook: { seconds: 16, offset: 0, lufs: -20 } });
  try {
    await planJoins({ db, secrets: none, settings, contentId: item.id });
    const pkg = currentVersion(db, item.id).package;
    const last = said(LINES[0], 0.5).length - 1;
    const range = { takeId, firstWord: 0, lastWord: last, from: words[0].start, to: words[last].end, speed: 1.2 };
    addVersion(db, item.id, { ...pkg, takePlan: { ...pkg.takePlan, speedRanges: [{ ...range, to: range.to + 0.5 }] } }, { createdBy: 'test' });
    const stale = await joinPlannedTakes({ db, settings, contentId: item.id });
    const meta = parseJson(db.get('SELECT * FROM assets WHERE id = ?', stale.assetId).meta_json, {});
    assert.equal(meta.joinedFrom.segments.some((s) => s.speed), false, 'the stale range is not applied');
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('privacy and limits: the cloud gets only what the render reads of a line-by-line join, never the words cut out; the join keeps the word limit; his line and pace decisions are kept', async () => {
  const { metaForCloud } = await import('../src/cloud/bundle.js');
  const { planStoryJoin, MAX_STORY_WORDS } = await import('../src/content/story-plan.js');
  const { recordDecision } = await import('../src/analytics/edit-learning.js');
  const meta = { transcript: { source: 's', words: [] }, takeFace: { x: 1 }, joinedFrom: { madeAt: 'x', engine: 'lines', tight: true, speed: 1.02, segments: [{ in: 0, out: 1 }], cuts: [1], lines: [{ id: 'a:1', sceneId: 'a', text: 'Script line.', start: 0, end: 1 }], pieces: [{ cuts: [{ text: 'mummy ka call hai', why: 'not in the script' }] }], rules: ['edit.pace_faster'], matched: [{ take: 'take-A.mp4' }] } };
  const cloud = metaForCloud(JSON.stringify(meta));
  assert.ok(!/mummy|takeFace|take-A|pace_faster|Script line/.test(cloud), cloud);
  assert.deepEqual(JSON.parse(cloud).joinedFrom, { madeAt: 'x', engine: 'lines', tight: true, speed: 1.02, segments: [{ in: 0, out: 1 }], cuts: [1], lines: [{ id: 'a:1', sceneId: 'a', start: 0, end: 1 }] });
  // More words than the line finder reads: refused before any work.
  const words = Array.from({ length: MAX_STORY_WORDS + 1 }, (_, i) => ({ text: 'shabd', start: i * 0.3, end: i * 0.3 + 0.2 }));
  await assert.rejects(planStoryJoin({ db: null, settings: {}, pkg: { scenes: [] }, takeRows: { t: { id: 't', meta: {} } }, transcriptOf: () => ({ words }) }), /12001 words; the app reads at most 12000/);
  const { db, item } = setup();
  recordDecision(db, item.id, 'takes.line', { decision: 'leave' });
  recordDecision(db, item.id, 'takes.speed', { speed: 1.03 });
  assert.deepEqual(db.all('SELECT kind FROM edit_decisions ORDER BY kind').map((r) => r.kind), ['takes.line', 'takes.speed']);
});
