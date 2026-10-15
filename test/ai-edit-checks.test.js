// AI Edit's checks and guidance: how each chosen take says its line (and what to record again),
// ★ only for facts found in the source (its sentence shown), the hook said within 3 seconds, the
// call to action heard, no stray frame at a cut, and the 7-day retention curve for learning.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { missingWords, planTakes } from '../src/content/take-plan.js';
import { switchAttempt } from '../src/web/api-takes.js';
import { takePlanSchema } from '../src/content/package-schema.js';
import { recordingCard, recordingCardMarkdown } from '../src/scripting/recording-card.js';
import { hookLengthCheck } from '../src/qc/hook.js';
import { unheardCta } from '../src/media/facts.js';
import { strayFrames, strayFramesIn } from '../src/qc/cut-frames.js';
import { kindSignals } from '../src/analytics/edit-learning.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso } from '../src/core/util.js';

/** Words said one after another from t0, 0.3 s each with 0.08 s between. */
const speak = (text, t0 = 0) => text.split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.38) * 1000) / 1000, end: Math.round((t0 + i * 0.38 + 0.3) * 1000) / 1000 }));
const LINE = 'Claude ne police ko ek fake tip bhej di';

test('planTakes: each point keeps how its take says the line — the share said, finished, fillers, the script words it misses', async () => {
  const scenes = [{ id: 'hook', narration: LINE }];
  const takes = [{ id: 'A', words: speak('Claude ne police ko um fake tip bhej di'), look: null }, { id: 'B', words: speak(LINE, 10), look: null }];
  const plan = await planTakes({ scenes, takes });
  const p = plan.points[0];
  assert.equal(p.takeId, 'B', 'the clean take');
  assert.deepEqual(p.said, { coverage: 1, ended: true, fillers: 0, repeats: 0, missing: [] });
  const alt = p.alternatives[0];
  assert.equal(alt.takeId, 'A');
  assert.deepEqual(alt.said.missing, ['ek'], 'the other take skips "ek"');
  assert.equal(alt.said.fillers, 1);
  assert.ok(takePlanSchema.safeParse({ madeAt: nowIso(), by: 'machine', points: plan.points }).success, 'kept by the schema');
  const { said: _s, ...old } = p;
  assert.ok(takePlanSchema.safeParse({ madeAt: nowIso(), by: 'machine', points: [{ ...old, alternatives: [] }] }).success, 'an older plan without it still reads');
  // Switching to the other attempt brings its own measures along.
  const next = switchAttempt(p, { takeId: 'A', start: alt.start, end: alt.end });
  assert.deepEqual(next.said.missing, ['ek']);
  assert.deepEqual(next.alternatives[0].said.missing, [], 'and the old choice keeps its own');
});

test('missingWords: a misheard first or last word next to the attempt stands for the script word; a word skipped inside is missing', () => {
  const narration = 'Claude ne police ko ek fake tip bhej di';
  // Pairs cover script words 1..7 ("ne".."bhej"); the attempt was widened over one said word at each end.
  const pairs = [[1, 1], [2, 2], [3, 3], [5, 4], [6, 5], [7, 6]];
  assert.deepEqual(missingWords(narration, { pairs, from: 0, to: 7, core: [1, 6] }), ['ek'], '"Claude" and "di" were said, misheard');
  assert.deepEqual(missingWords(narration, { pairs, from: 1, to: 6, core: [1, 6] }), ['Claude', 'ek', 'di'], 'not widened: missing');
  assert.deepEqual(missingWords('a b', { pairs: [] }), ['a', 'b']);
});

function cardPkg() {
  const settings = settingsFor(freshDb());
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = base.scenes.slice(0, 3).map((s, i) => {
    const { beats: _b, delivery: _d, ...rest } = s;
    return { ...rest, narration: ['Claude ne police ko fake tip bheji.', 'July 18 ko test mein ye hua.', 'Anthropic ne 2 mahine baad bataya.'][i], claimIds: i === 1 ? ['c1'] : i === 2 ? ['c2'] : [] };
  });
  return {
    ...base, scenes,
    sources: [{ id: 's1', url: 'https://example.com/r', publisher: 'Anthropic report', title: 'Report', publishedAt: null, retrievedAt: null, evidenceId: 'ev1', verifiedAt: null }],
    claims: [{ id: 'c1', text: 'On July 18 Claude submitted a tip', type: 'confirmed_fact', sourceIds: ['s1'] }, { id: 'c2', text: 'Anthropic told police 2 months later', type: 'confirmed_fact', sourceIds: ['s1'] }],
  };
}

test('recordingCard: ★ only where the fact was found in the source, with the source\'s sentence; a fact not found is named', () => {
  const pkg = cardPkg();
  const proof = [
    { claimId: 'c1', status: 'quoted', found: ['July 18'], missing: [], quote: 'On July 18, during an automated test, Claude submitted a tip.', sourceId: 's1' },
    { claimId: 'c2', status: 'partial', found: [], missing: ['2 months'], quote: null, sourceId: null },
  ];
  const card = recordingCard(pkg, { proof });
  const [, july, later] = card.shots;
  assert.equal(july.exact, true);
  assert.deepEqual(july.quote, { text: 'On July 18, during an automated test, Claude submitted a tip.', publisher: 'Anthropic report' });
  assert.equal(later.exact, false, 'no sentence of the source has it: not ★');
  assert.deepEqual(later.unproven, ['2 months']);
  const md = recordingCardMarkdown(card);
  assert.match(md, /Source \(Anthropic report\): "On July 18, during an automated test/);
  assert.match(md, /⚠ Not found in the source: 2 months — check it before you say it\./);
  // Without the proof (no sources read), any sourced claim is ★ as before.
  assert.equal(recordingCard(pkg).shots[2].exact, true);
});

test('hookLengthCheck: a hook of about 8 words passes; a long one is said past the first 3 seconds', () => {
  const pkg = (text) => ({ hooks: [{ text }], recommendedHook: 0 });
  assert.equal(hookLengthCheck(pkg('Claude ne police ko fake tip bhej di')).status, 'pass');
  const long = hookLengthCheck(pkg('Aaj main aapko bataunga ki kaise Claude ne ek test ke dauraan police ko fake tip bhej di'));
  assert.equal(long.status, 'warn');
  assert.match(long.detail, /18 words: about 6\.9 s/);
});

test('unheardCta: the call to action is heard (or not) in its point or the one before; a script without one is never flagged', () => {
  const pkg = { scenes: [{ id: 'a', role: 'hook', narration: 'Claude ne police ko tip bheji' }, { id: 'b', role: 'explanation', narration: 'Ye test tha' }, { id: 'c', role: 'cta', narration: 'Comment mein batao aap kya karte' }] };
  assert.equal(unheardCta(pkg, [speak('Claude ne police ko tip bheji'), speak('Ye test tha comment mein batao aap kya karte'), []]), null, 'said, a point early');
  assert.deepEqual(unheardCta(pkg, [speak('Claude ne police ko tip bheji'), speak('Ye test tha'), speak('bas itna hi')]), { scene: 2, sceneId: 'c' });
  assert.equal(unheardCta({ scenes: [{ id: 'a', role: 'hook', narration: 'x y z' }] }, [[]]), null);
});

test('strayFrames: one frame unlike both its neighbours at a cut, or a black one, is found; a plain cut and the punch-in are not', () => {
  const SIZE = 32 * 56;
  const frames = (values) => Buffer.concat(values.map((v) => Buffer.alloc(SIZE, v)));
  // 0..9: grey 100, a flash of 220 at frame 5, then grey 100 again.
  assert.deepEqual(strayFrames(frames([100, 100, 100, 100, 100, 220, 100, 100, 100, 100]), [5 / 30]), [{ t: 0.167, kind: 'flash' }]);
  assert.deepEqual(strayFrames(frames([120, 120, 120, 5, 120, 120]), [3 / 30]), [{ t: 0.1, kind: 'black' }]);
  assert.deepEqual(strayFrames(frames([100, 100, 100, 180, 180, 180]), [3 / 30]), [], 'a cut to another shot that stays is a cut, not a stray frame');
  assert.deepEqual(strayFrames(frames([100, 100, 220, 100, 100]), [10]), [], 'only at the cuts');
});

test('strayFramesIn: a real video with one stray frame at a cut', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-stray-'));
  try {
    const file = path.join(dir, 'v.mp4');
    // 2 s of grey with frame 30 (1.0 s) white: a flash at the cut at 1 s.
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x606060:s=180x320:r=30:d=2', '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='eq(n,30)'", '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', file]);
    assert.deepEqual(await strayFramesIn(file, [1.0]), [{ t: 1, kind: 'flash' }]);
    assert.deepEqual(await strayFramesIn(file, [0.5]), []);
    assert.deepEqual(await strayFramesIn(file, []), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('QC cuts.frames reads the render\'s own frame-by-frame check: a stray frame warns, a clean check passes, no check (no cuts) says nothing', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { renderChecks } = await import('../src/qc/checks.js');
  const settings = settingsFor(freshDb());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-qccuts-'));
  try {
    const video = path.join(dir, 'final.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x606060:s=1080x1920:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:d=4', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', video]);
    const render = (timings) => ({ video_path: video, dir, duration_s: 4, probe_json: '{}', assets_json: '[]', timings_json: JSON.stringify({ scenes: [], captionIssues: [], slideIssues: [], ...timings }) });
    const cutsCheck = async (timings) => (await renderChecks(render(timings), { settings })).find((c) => c.id === 'cuts.frames');
    const warn = await cutsCheck({ cutTimes: [1, 2], cutFrames: { checked: 2, stray: [{ t: 2, kind: 'black' }] } });
    assert.equal(warn.status, 'warn');
    assert.match(warn.detail, /a black frame at 2\.00 s/);
    assert.equal((await cutsCheck({ cutTimes: [1, 2], cutFrames: { checked: 2, stray: [] } })).status, 'pass');
    assert.equal(await cutsCheck({ cutTimes: [], cutFrames: { checked: 0, stray: [] } }), undefined);
    assert.equal(await cutsCheck({ cutTimes: [1] }), undefined, 'an older render without the check: nothing claimed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('kindSignals: the 7-day retention curve is read when there is one, else the 3-day one; a first-day curve alone is too early', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Learn', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = base.scenes.slice(0, 3).map((s, i) => {
    const { broll: _b, ...rest } = s;
    return { ...rest, id: ['hook', 'card', 'face'][i], ...(i === 1 ? { broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } } : {}) };
  });
  const v = addVersion(db, item.id, { ...base, scenes }, { createdBy: 'test' });
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', 30, ?, ?)", newId('rnd'), item.id, v.id, JSON.stringify({ scenes: [{ sceneId: 'hook', start: 0, end: 10 }, { sceneId: 'card', start: 10, end: 20 }, { sceneId: 'face', start: 20, end: 30 }] }), nowIso());
  const postId = newId('pst');
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', ?, 'apr_x', 'published', 'api', ?, ?, ?)", postId, item.id, v.id, nowIso(), nowIso(), nowIso());
  const curve = (end) => Array.from({ length: 11 }, (_, i) => ({ ratio: i / 10, audienceWatchRatio: 1 - (i / 10) * (1 - end) }));
  const observe = (age, end, at) => db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source, raw_json) VALUES (?, 'youtube', 'retention_curve', 11, ?, ?, 'api', ?)", postId, at, age, JSON.stringify(curve(end)));
  observe(24, 0.9, '2026-10-01T10:00:00Z');
  assert.equal(kindSignals(db).videos, 0, 'the first day alone is too early');
  observe(72, 0.5, '2026-10-03T10:00:00Z');
  const three = kindSignals(db).byKind.big.lostPerSecond;
  observe(168, 0.2, '2026-10-07T10:00:00Z');
  observe(30, 0.95, '2026-10-08T10:00:00Z'); // collected later, but a first-day curve: never preferred
  const week = kindSignals(db).byKind.big.lostPerSecond;
  assert.ok(week > three, `the 7-day curve (more viewers left, ${week}) is read over the 3-day one (${three})`);
  db.close();
});
