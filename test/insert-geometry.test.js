// B1 / S2: the cut geometry the clip keeps so an editor insert can be placed on it later (src/edit/insert-spans.js reads it):
// planStoryJoin returns each take's clock shift and the parts' kept-word cores; the joined clip and the section clip
// store them as clip meta (joinedFrom.segments gain f0, f1, wordsIn, wordsOut; joinedFrom.shifts). Old clips lack them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { joinPlannedTakes, planJoins } from '../src/content/takes-job.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import * as windowPreview from '../src/content/editor-window-preview.js';
import { insertSpans } from '../src/edit/insert-spans.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { windowFixture, handEdit } from './editor-window-fixture.js';
import { INSERTS, scenario } from './insert-draw-scenarios.js';

const LINES = ['Claude ne police ko ek fake tip bhej di.', 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.', 'Comment mein batao aap kya karte ho.'];
const SHIFT = 0.12; // the take's transcript runs this early (no clock tag; takeLook.offset)
const none = { has: () => false };
const captured = {}; // the clip metas the two tests below write, read by the old-reader test at the end

/** Transcript words ({ text, start, end }) said one after another from t0, 0.3 s each with 0.12 s between. */
function said(text, t0) {
  return text.replace(/[.,]/g, '').split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.42) * 1000) / 1000, end: Math.round((t0 + i * 0.42 + 0.3) * 1000) / 1000 }));
}
/** The take as the transcript has it: hook:1 words 0-8, then the middle point, then the last line. */
const WORDS = [...said(LINES[0], 0.5), ...said(LINES[1], 4.5), ...said(LINES[2], 11)];
const SECONDS = 16;

/** 10 ms levels on the FILE clock (the transcript shifted): his voice on each word, the room between. */
function levelsFor(words, shift) {
  const levels = new Float64Array(SECONDS * 100).fill(-60);
  for (const w of words) levels.fill(-20, Math.round((w.start + shift) * 100), Math.round((w.end + shift) * 100));
  return levels;
}

function setup() {
  const db = freshDb('insert-geometry');
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' } });
  const item = createContentItem(db, { title: 'Geometry', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  return { db, settings, item };
}

/** planStoryJoin on the take above with stubbed sound (no ffmpeg); `wordCuts`: [{ firstWord, lastWord }] on take 't1'. */
async function plan({ wordCuts = [] } = {}) {
  const { db, settings, item } = setup();
  const base = currentVersion(db, item.id).package;
  const cuts = wordCuts.map((r) => ({ ...r, from: WORDS[r.firstWord].start, to: WORDS[r.lastWord].end }));
  const pkg = { ...base, takePlan: { madeAt: nowIso(), by: 'test', engine: 'lines', points: [], ...(cuts.length ? { wordCuts: [{ takeId: 't1', ranges: cuts }] } : {}) } };
  const takeRows = { t1: { id: 't1', path: 't1.mp4', original_name: 'take.mp4', meta: { takeLook: { seconds: SECONDS, offset: SHIFT } } } };
  const levels = levelsFor(WORDS, SHIFT);
  const result = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: () => ({ words: WORDS }), levelsOf: async () => levels, shiftOf: async () => SHIFT });
  db.close();
  return result;
}
const insertOf = (a, b) => ({ takeId: 't1', fromWord: a, toWord: b, from: WORDS[a].start, to: WORDS[b].end, look: 'text', by: 'owner', text: 'Card' });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---- planStoryJoin: the shifts and the kept-word cores ----

test('planStoryJoin returns each take\'s shift (transcript clock to file clock) beside story and edit', async () => {
  const r = await plan();
  assert.deepEqual(r.shifts, { t1: SHIFT });
  assert.ok(r.story && r.edit, 'story and edit are still returned');
});

test('planStoryJoin geometry: every part has its source frames and a kept-word core inside it', async () => {
  const { edit, geometry } = await plan();
  assert.equal(geometry.segments.length, edit.segments.length);
  assert.equal(geometry.speed, edit.speed);
  assert.deepEqual(geometry.shifts, { t1: SHIFT });
  geometry.segments.forEach((g, k) => {
    const s = edit.segments[k];
    assert.deepEqual([g.takeId, g.in, g.out, g.f0, g.f1, g.frames], [s.takeId, s.in, s.out, s.f0, s.f1, s.frames], `part ${k} is the plan's part`);
    assert.ok(g.in <= g.wordsIn && g.wordsIn <= g.wordsOut && g.wordsOut <= g.out, `part ${k}: in <= wordsIn <= wordsOut <= out`);
  });
});

test('planStoryJoin geometry: the core is the first kept word\'s start to the last one\'s end, on the file clock; the cut\'s padding lies outside it', async () => {
  const { geometry } = await plan();
  const first = geometry.segments[0];
  const last = geometry.segments.at(-1);
  assert.ok(near(first.wordsIn, WORDS[0].start + SHIFT), `first word starts at ${first.wordsIn}`);
  assert.ok(first.in < first.wordsIn, 'the lead before his first sound is padding');
  assert.ok(near(last.wordsOut, WORDS.at(-1).end + SHIFT), `last word ends at ${last.wordsOut}`);
  assert.ok(last.out > last.wordsOut, 'the tail after his last word is padding');
});

test('planStoryJoin geometry: a cut word is in no core; the parts around it are next to each other', async () => {
  const { geometry } = await plan({ wordCuts: [{ firstWord: 4, lastWord: 4 }] });
  const before = geometry.segments.findIndex((g) => near(g.wordsOut, WORDS[3].end + SHIFT));
  assert.ok(before >= 0, 'a part ends on word 3');
  const after = geometry.segments[before + 1];
  assert.ok(near(after.wordsIn, WORDS[5].start + SHIFT), 'the next part starts on word 5');
  for (const g of geometry.segments) assert.ok(!(g.wordsIn < WORDS[4].end + SHIFT && g.wordsOut > WORDS[4].start + SHIFT), 'the cut word (4) is in no core');
});

test('the mapper puts an insert where the planner put its words (the shift is what makes it so)', async () => {
  const { edit, geometry } = await plan();
  const insert = insertOf(4, 6);
  const [span] = insertSpans(geometry, [insert]);
  assert.ok(Math.abs(span.startFrame - edit.words[4].start * 30) <= 1, `start ${span.startFrame} vs the planner's ${edit.words[4].start * 30}`);
  assert.ok(Math.abs(span.endFrame - edit.words[6].end * 30) <= 1, `end ${span.endFrame} vs the planner's ${edit.words[6].end * 30}`);
  const [unshifted] = insertSpans({ ...geometry, shifts: {} }, [insert]);
  assert.ok(span.startFrame - unshifted.startFrame >= 3, `without the shift it would start ${span.startFrame - unshifted.startFrame} frames early`);
});

test('the mapper draws one span over an insert that has a cut word inside it', async () => {
  const { geometry } = await plan({ wordCuts: [{ firstWord: 4, lastWord: 4 }] });
  const spans = insertSpans(geometry, [insertOf(3, 5)]);
  assert.equal(spans.length, 1, 'the two parts around the cut are one run');
  assert.equal(spans[0].dropped, undefined, 'and it is drawn');
});

// ---- the joined clip (a real join of tiny takes) ----

async function takeFile(words, seconds) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('ast')}.mp4`);
  const on = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=gray:s=160x284:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*(${on})':s=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return file;
}

test('joinPlannedTakes keeps the cut geometry on the clip: f0, f1 and the core of each part, and the takes\' shifts', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { db, settings, item } = setup();
  const file = await takeFile(WORDS.map((w) => ({ ...w, start: w.start + SHIFT, end: w.end + SHIFT })), SECONDS);
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'take.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, item.id, nowIso(), JSON.stringify({ transcript: { source: 'test', method: 'asr', words: WORDS }, takeLook: { seconds: SECONDS, offset: SHIFT, lufs: -20 } }));
  try {
    await planJoins({ db, secrets: none, settings, contentId: item.id });
    const r = await joinPlannedTakes({ db, settings, contentId: item.id });
    const meta = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', r.assetId).meta_json, {});
    const joined = meta.joinedFrom;
    captured.clipMeta = meta;
    assert.deepEqual(joined.shifts, { [id]: SHIFT });
    assert.ok(joined.segments.length >= 1);
    for (const s of joined.segments) {
      for (const key of ['f0', 'f1', 'wordsIn', 'wordsOut', 'frames', 'in', 'out']) assert.ok(Number.isFinite(s[key]), `${key} is stored`);
      assert.ok(s.in <= s.wordsIn && s.wordsIn <= s.wordsOut && s.wordsOut <= s.out);
    }
    // The stored geometry is the mapper's input as it stands: an insert on the first three words lands on them.
    const geometry = { segments: joined.segments, speed: joined.speed, shifts: joined.shifts };
    const [span] = insertSpans(geometry, [{ ...insertOf(0, 2), takeId: id }]);
    const lead = meta.transcript.words[0].start * 30;
    assert.ok(Math.abs(span.startFrame - lead) <= 1, `span starts at ${span.startFrame}, his first word at frame ${lead}`);
  } finally {
    fs.rmSync(file, { force: true });
    db.close();
  }
});

// ---- the section clip ----

/** What a planner stub returns for handEdit: the plan, plus its cut geometry (a core inside each part) and the takes' shifts. */
function planWithGeometry(f) {
  const edit = handEdit(f.takeA, f.takeB);
  const shifts = { [f.takeA]: 0, [f.takeB]: SHIFT };
  return { story: { pieces: [] }, edit, shifts, geometry: { segments: edit.segments.map((s) => ({ ...s, wordsIn: s.in + 0.03, wordsOut: s.out - 0.1 })), speed: edit.speed, shifts } };
}

test('windowGeometry: the plan\'s geometry cut to the window\'s frames, each core held inside its trimmed part', () => {
  const g = { segments: [{ takeId: 'a', in: 1, out: 4, wordsIn: 1.2, wordsOut: 3.8, f0: 30, f1: 120, frames: 90 }, { takeId: 'a', in: 6, out: 8, wordsIn: 6.1, wordsOut: 7.9, f0: 180, f1: 240, frames: 60 }], speed: 1, shifts: { a: 0.1 } };
  const w = windowPreview.windowGeometry(g, { f0: 60, f1: 120 });
  assert.deepEqual(w.shifts, { a: 0.1 });
  assert.deepEqual(w.segments.map((s) => [s.f0, s.f1, s.frames]), [[90, 120, 30], [180, 210, 30]]);
  assert.deepEqual(w.segments.map((s) => [s.in, s.out]), [[3, 4], [6, 7]]);
  assert.deepEqual(w.segments.map((s) => [s.wordsIn, s.wordsOut]), [[3, 3.8], [6.1, 7]], 'a core is held inside its part: the head cut off the first part, the tail the second');
});

test('windowGeometry: a part cut so that no kept word is left in it has an empty core (its pieces are padding only)', () => {
  const g = { segments: [{ takeId: 'a', in: 1, out: 4, wordsIn: 1.2, wordsOut: 1.9, f0: 30, f1: 120, frames: 90 }], speed: 1, shifts: {} };
  const [s] = windowPreview.windowGeometry(g, { f0: 60, f1: 90 }).segments;
  assert.ok(s.in <= s.wordsIn && s.wordsIn === s.wordsOut && s.wordsOut <= s.out, `core [${s.wordsIn}, ${s.wordsOut}] in [${s.in}, ${s.out}]`);
});

const run = (f, deps) => windowPreview.renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from: 3.5, length: 10, deps });
function stubs(f, planned) {
  const calls = { join: [], render: [] };
  return {
    calls,
    deps: {
      plan: async () => planned(f),
      match: async () => ({ nudged: { gain: 1, du: 0, dv: 0, db: 0 } }),
      join: async (args) => { calls.join.push(args); fs.writeFileSync(args.out, 'window join'); return { file: args.out, seconds: 5, matched: {}, batches: 1 }; },
      render: async (args) => {
        calls.render.push(args);
        const renderId = newId('rnd');
        const dir = path.join(paths.media, args.contentId, renderId);
        fs.mkdirSync(dir, { recursive: true });
        const video = path.join(dir, 'final.mp4');
        fs.writeFileSync(video, 'preview');
        f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, created_at) VALUES (?, ?, 'ver_stub', 'range_preview', ?, ?, 5, ?)", renderId, args.contentId, dir, video, nowIso());
        return { renderId, reused: false, durationSeconds: 5 };
      },
    },
  };
}

test('the section clip carries the same geometry as the parts it was joined from, on its own clock', async () => {
  const f = windowFixture();
  const { calls, deps } = stubs(f, planWithGeometry);
  await run(f, deps);
  captured.windowMeta = parseJson(calls.render[0].presenterOverride.meta_json, {});
  const joined = captured.windowMeta.joinedFrom;
  assert.deepEqual(joined.shifts, { [f.takeA]: 0, [f.takeB]: SHIFT });
  assert.deepEqual(joined.segments.map((s) => [s.f0, s.f1, s.frames]), calls.join[0].segments.map((s) => [s.f0, s.f1, s.frames]), 'the frames the window was joined from');
  for (const s of joined.segments) assert.ok(s.in <= s.wordsIn && s.wordsIn <= s.wordsOut && s.wordsOut <= s.out, 'a core inside its part');
});

test('guard (green before and after): a planner without geometry (an older stub, a clip made before) leaves the section clip as it was: no f0, f1, cores or shifts', async () => {
  const f = windowFixture();
  const { calls, deps } = stubs(f, (x) => ({ story: { pieces: [] }, edit: handEdit(x.takeA, x.takeB) }));
  await run(f, deps);
  const joined = parseJson(calls.render[0].presenterOverride.meta_json, {}).joinedFrom;
  assert.equal('shifts' in joined, false);
  for (const s of joined.segments) for (const key of ['f0', 'f1', 'wordsIn', 'wordsOut']) assert.equal(key in s, false, `${key} is not written`);
});

// ---- OR1: the build before B1 reads what this one writes ----

const OLD_BUILD = 'c2ca95d2'; // main with P01 (the base of B1): a clip, a section clip and a draft written now are read by it
const repoRoot = path.resolve(import.meta.dirname, '..');

test('OR1: the build before B1 reads a joined clip and a section clip with the new geometry, an insert-only draft and the new setting: nothing throws, the fingerprint does not move', async (t) => {
  assert.ok(captured.clipMeta?.joinedFrom?.shifts && captured.windowMeta?.joinedFrom?.shifts, 'both clips carry the new geometry (the two tests above)');
  try {
    execFileSync('git', ['cat-file', '-e', `${OLD_BUILD}^{commit}`], { cwd: repoRoot, stdio: 'ignore' });
  } catch {
    return t.skip(`the commit ${OLD_BUILD} is not in this repository`);
  }
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'old-reader-'));
  try {
    execFileSync('git', ['archive', '--format=tar', `--output=${path.join(dir, 'old.tar')}`, OLD_BUILD], { cwd: repoRoot });
    fs.mkdirSync(path.join(dir, 'old'));
    execFileSync('tar', ['-xf', 'old.tar', '-C', 'old'], { cwd: dir });
    fs.copyFileSync(path.join(repoRoot, 'test', 'insert-old-reader-probe.mjs'), path.join(dir, 'old', 'test', 'insert-old-reader-probe.mjs'));
    const stand = path.join(dir, 'camera.mp4');
    fs.writeFileSync(stand, 'camera');
    const input = path.join(dir, 'input.json');
    fs.writeFileSync(input, JSON.stringify({ clipMeta: captured.clipMeta, windowMeta: captured.windowMeta, pkg: scenario({ inserts: INSERTS, editorCards: true }).pkg, stand }));
    const scratch = path.join(dir, 'tmp');
    fs.mkdirSync(scratch);
    const { ASM_DATA_DIR: _d, ASM_TEST_RUN_DIR: _r, NODE_TEST_CONTEXT: _c, ...env } = process.env;
    const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', './test/env.mjs', 'test/insert-old-reader-probe.mjs'], { cwd: path.join(dir, 'old'), env: { ...env, TEMP: scratch, TMP: scratch, TMPDIR: scratch, ASM_REELS_PROJECTS_ROOT: scratch, OLD_READER_INPUT: input }, encoding: 'utf8', maxBuffer: 1 << 24 });
    const { checks } = JSON.parse(out.split(/\r?\n/).find((line) => line.startsWith('{"checks"')));
    assert.ok(checks.length >= 10, `${checks.length} checks ran`);
    assert.deepEqual(checks.filter((c) => !c.ok), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(fs.existsSync(dir), false, 'the old copy is removed');
});
