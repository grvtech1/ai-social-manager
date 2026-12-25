// Slice 6 (heavy: a real FFmpeg join and one real render; run behind the builders' browser lock, one at a time).
// A video of the synthetic recording whose picture shows a red strip while "OpenAI released another model" is spoken. His
// corrected caption for those words is saved, the points are reordered and a part before it is sped up, the takes are joined and the
// video is rendered. Then the frame where the caption appears is compared with the frame where the strip appears.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { applyPresenter } from '../src/content/presenter.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { storyPlan } from '../src/content/story-plan.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { newId, nowIso } from '../src/core/util.js';
import { skipUnlessFfmpeg, traceSettings, writeChecked, frameCount } from './insert-trace-fixture.js';
import { SENTENCES, SECONDS, TAKE, WORDS, wordIndex } from './caption-anchors-helpers.js';

const skip = skipUnlessFfmpeg();
const W = 180;
const H = 320;
const FPS = 30;
const IDS = ['hook', 's1', 's2', 's3', 's4', 'cta'];
const ROLES = ['hook', 'context', 'explanation', 'explanation', 'takeaway', 'cta'];
const finishJobs = (db) => db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running', 'paused')");

/** The take: a flat picture, a red strip on the left edge exactly while the span's words are said, a 330 Hz tone on every word. */
async function takeFile(dir, span) {
  const file = path.join(dir, 'take.mp4');
  const on = WORDS.map((w) => `between(t,${w.start},${w.end})`).join('+');
  const strip = `drawbox=x=0:y=0:w=${Math.round(W * 0.04)}:h=${H}:color=red:t=fill:enable='between(t,${span.from},${span.to})'`;
  return writeChecked(file, (part) => ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `color=c=0x2a2a2a:size=${W}x${H}:rate=${FPS}:duration=${SECONDS}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*330*t)*(${on})':s=48000:d=${SECONDS}`, '-vf', `${strip},format=yuv420p`, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', '-f', 'mp4', part], { timeoutMs: 120_000 }),
    async (part) => { if (Math.abs(await frameCount(part) - Math.round(SECONDS * FPS)) > 1) throw new Error('the take has the wrong number of frames'); });
}

/** Raw frames of a crop of the master: gray (1 byte) or rgb (3 bytes) per pixel. */
async function decodeCrop(file, dir, name, { crop, size, pix }) {
  const raw = path.join(dir, `${name}.raw`);
  await writeChecked(raw, (part) => ffmpeg(['-v', 'error', '-i', file, '-vf', `crop=${crop},scale=${size[0]}:${size[1]}:flags=area`, '-pix_fmt', pix, '-f', 'rawvideo', part], { timeoutMs: 300_000 }), () => {});
  const buf = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  const bytes = size[0] * size[1] * (pix === 'gray' ? 1 : 3);
  return { buf, bytes, count: buf.length / bytes };
}
const runs = (flags) => flags.reduce((out, on, k) => (on && !flags[k - 1] ? [...out, [k, k + 1]] : on ? [...out.slice(0, -1), [out.at(-1)[0], k + 1]] : out), []);

test('render: after a reorder and a speed change the caption appears on the frame its words appear (within one frame)', { skip, timeout: 900_000 }, async (t) => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'caption-anchor-render-'));
  try {
    const db = freshDb('caption-anchors-render');
    const settings = settingsFor(db, traceSettings({ cards: false }));
    const item = createContentItem(db, { title: 'Caption anchors', series: 'ai-in-30', pillar: 'news' });
    const span = { from: WORDS[wordIndex('OpenAI')].start, to: WORDS[wordIndex('model')].end };
    const put = (id, kind, file, meta) => db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, kind, file, path.basename(file), `sha-${id}`, item.id, nowIso(), JSON.stringify(meta));
    put(TAKE, 'take_video', await takeFile(dir, span), { transcript: { source: 'test', method: 'asr', clock: 'file', words: WORDS }, takeLook: { seconds: SECONDS, offset: 0, lufs: -20 } });
    const stand = path.join(dir, 'joined-stand-in.mp4');
    fs.writeFileSync(stand, 'joined');
    const joinedId = newId('ast');
    put(joinedId, 'presenter_video', stand, { joinedFrom: { engine: 'lines', tight: true } });
    const base = packageFromIdea(getIdea('token-basics'), settings);
    const scenes = IDS.map((id, i) => {
      const { beats: _b, delivery: _d, ...s } = base.scenes[i];
      return { ...s, id, role: ROLES[i], narration: SENTENCES[i].join(' '), claimIds: [] };
    });
    const plan = storyPlan({ scenes, takes: [{ id: TAKE, words: WORDS }] });
    const pkg = { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: SENTENCES[0].join(' ') })), takePlan: { ...plan, madeAt: nowIso(), by: 'test' } };
    const withPresenter = applyPresenter(pkg, { mode: 'camera', assetId: joinedId, layout: 'face', background: 'original', focusY: 0.6 });
    const v1 = addVersion(db, item.id, withPresenter, { createdBy: 'test' });

    // 1. the first join: the clip the captions are read from
    const first = await joinPlannedTakes({ db, settings, contentId: item.id, editorVersionId: v1.id });
    finishJobs(db);
    const heard = JSON.parse(db.get('SELECT meta_json FROM assets WHERE id = ?', first.assetId).meta_json).transcript.words;
    const at = (text) => heard.find((w) => w.text === text);
    const cue = (a, b, text) => ({ start: at(a).start, end: at(b).end, text });

    // 2. his captions (the middle one corrected), saved: each is tied to its words
    let rev = getEditorDraft(db, item.id).rev;
    const step = (command) => { rev = commandEditorDraft(db, item.id, rev, command).rev; };
    step({ type: 'captions.set', cues: [cue('Water', 'root.', 'Water reaches every hungry root'), cue('OpenAI', 'model', 'OpenAI released another model'), cue('Gardens', 'always.', 'Gardens need patience always')] });
    const saved = getEditorDraft(db, item.id).project.package.editSettings.captions.cues;
    assert.deepEqual(saved.map((c) => c.anchor?.sceneId), ['s1', 's2', 's3']);

    // 3. the points are reordered and the part before his caption plays faster
    step({ type: 'point.move', sceneId: 's2', toIndex: 4 });
    step({ type: 'speed.range', takeId: TAKE, firstWord: wordIndex('Water'), lastWord: wordIndex('root'), speed: 1.25 });
    const applied = applyEditorDraft(db, settings, item.id, rev);
    assert.equal(applied.rejoining, true);
    await joinPlannedTakes({ db, settings, contentId: item.id, editorVersionId: applied.version.id });
    finishJobs(db);
    assert.deepEqual(currentVersion(db, item.id).package.scenes.map((s) => s.id), ['hook', 's1', 's3', 's4', 's2', 'cta']);

    // 4. one real render
    const logs = [];
    const made = await renderContent({ db, secrets: null, settings: getSettings(db), contentId: item.id, force: true, log: (m, _d, level) => logs.push(`${level ?? 'info'}: ${m}`) });
    const master = db.get('SELECT video_path FROM renders WHERE id = ?', made.renderId).video_path;
    const tail = `\nrender log (last 30 lines):\n${logs.slice(-30).join('\n')}`;
    assert.ok(!logs.some((l) => /^warn: caption:/.test(l)), `no caption was left out or marked${tail}`);
    const issues = JSON.parse(db.get('SELECT timings_json FROM renders WHERE id = ?', made.renderId).timings_json).captionIssues ?? [];
    assert.deepEqual(issues.filter((i) => i.kind), [], 'the render has nothing to tell about hand-made captions');

    // 5. read the picture back: the red strip (the words), the caption (bright pixels in the lower half)
    const strip = await decodeCrop(master, dir, 'strip', { crop: 'iw*0.04:ih*0.3:iw*0.005:ih*0.35', size: [4, 4], pix: 'rgb24' });
    const band = await decodeCrop(master, dir, 'band', { crop: 'iw*0.84:ih*0.4:iw*0.08:ih*0.55', size: [168, 128], pix: 'gray' });
    assert.equal(strip.count, band.count);
    const frames = strip.count;
    const red = Array.from({ length: frames }, (_, k) => { const o = k * strip.bytes; return strip.buf[o] > 180 && strip.buf[o + 1] < 90 && strip.buf[o + 2] < 90; });
    const bright = Array.from({ length: frames }, (_, k) => { let n = 0; for (let i = 0; i < band.bytes; i += 1) if (band.buf[k * band.bytes + i] > 170) n += 1; return n; });
    const floor = Math.min(...bright);
    const shown = bright.map((n) => n > floor + 40);
    const redRuns = runs(red);
    const capRuns = runs(shown);
    t.diagnostic(`frames ${frames}; strip runs ${JSON.stringify(redRuns)}; caption runs ${JSON.stringify(capRuns)}; bright floor ${floor}, max ${Math.max(...bright)}`);
    assert.equal(redRuns.length, 1, `the words' strip shows once${tail}`);
    const [r0, r1] = redRuns[0];
    const mine = capRuns.filter(([a, b]) => a < r1 + 6 && b > r0 - 6);
    assert.ok(mine.length >= 1, `a caption is on screen with the words${tail}`);
    const onset = mine[0][0];
    const offset = mine.at(-1)[1];
    t.diagnostic(`MEASURED caption onset ${onset} vs words ${r0} (${onset - r0} frames); caption end ${offset} vs words end ${r1} (${offset - r1} frames)`);
    assert.ok(Math.abs(onset - r0) <= 1, `the caption appears at frame ${onset}, its words at ${r0}`);
    assert.ok(Math.abs(offset - r1) <= 1, `the caption leaves at frame ${offset}, its words end at ${r1}`);
    // and it is not where the words were before the reorder
    const before = Math.round(span.from * FPS);
    assert.ok(Math.abs(r0 - before) > 15, 'the reorder really moved the words');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
