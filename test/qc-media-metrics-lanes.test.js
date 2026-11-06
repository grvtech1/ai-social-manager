// Where the lane of a video is decided and written (timings.lane), that the QC numbers row uses that lane's limits,
// and that the row's lines stay on separate lines on screen. A = full-AI engine reel, C = his own recording,
// B = everything else (AI voice with other pictures, the animated presenter, an AI twin).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';
import { laneForRender, laneOf, mediaMetricChecks } from '../src/qc/media-metrics.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// ── 1. the numbers stay on separate lines ─────────────────────────────────────────────────────────

test('app.css keeps line breaks in the QC detail and fix text, in the review list and in the tick list', () => {
  const css = read('public/css/app.css');
  const rule = css.match(/([^{}]*)\{\s*white-space:\s*pre-line;?\s*\}/g)?.find((r) => /qc-item/.test(r));
  assert.ok(rule, 'one pre-line rule for the QC lists');
  for (const sel of ['.qc-item .small', '.qc-item .help', '.check .small', '.check .help']) assert.ok(rule.includes(sel), `${sel} in ${rule}`);
});

// ── 2. who decides the lane ───────────────────────────────────────────────────────────────────────

const pkgOf = (over = {}) => ({ disclosures: { aiTwin: false }, presenter: { mode: 'none' }, ...over });

test('laneForRender: his own recording is C, anything else is B (an AI twin speaking a clone of his voice is not his recording)', () => {
  for (const tts_provider of ['upload', 'camera', 'avatar']) assert.equal(laneForRender({ tts_provider }, pkgOf()), 'C', tts_provider);
  assert.equal(laneForRender({ tts_provider: 'avatar' }, pkgOf({ disclosures: { aiTwin: true } })), 'B');
  assert.equal(laneForRender({ tts_provider: 'indicf5-clone' }, pkgOf()), 'B');
  assert.equal(laneForRender({ tts_provider: 'upload' }, pkgOf({ presenter: { mode: 'animated' } })), 'B', 'the animated presenter is B whatever voice');
  assert.equal(laneForRender({ tts_provider: 'elevenlabs' }, pkgOf()), 'B');
});

test('the in-app render writes timings.lane from laneForRender, using the voice it actually used', () => {
  const src = read('src/media/render.js');
  assert.match(src, /import \{ laneForRender \} from '\.\.\/qc\/media-metrics\.js';/);
  assert.match(src, /scenes: timings, lane: laneForRender\(\{ tts_provider: audio\.provider \}, pkg\), captionCues: cues\.length,/);
});

// ── 3. the engine reel is stamped A, and QC uses lane A's limits for it ───────────────────────────

const runInJob = (fn) => {
  const ctrl = new AbortController();
  let released = false;
  const out = withJobContext({ signal: ctrl.signal, active: true, ownsLease: () => !released }, fn);
  return out.finally(() => { released = true; });
};

test('reelsRenderJob stamps timings.lane = A; QC then judges that reel by the engine bar (6), not the face-video bar (4)',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { freshDb, settingsFor } = await import('./helpers.js');
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const { packageFromIdea } = await import('../src/scripting/template.js');
    const { getIdea } = await import('../src/research/ideas.js');
    const db = freshDb();
    const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-lanes-'));
    try {
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voice = path.join(projectDir, 'assets', 'vo.wav');
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=2', '-af', 'loudnorm=I=-14:TP=-1:LRA=11', '-ac', '1', '-c:a', 'pcm_s16le', voice], { timeoutMs: 30_000 }));
      const renderer = async (proj) => {
        const out = path.join(proj, 'out', 'render.mp4');
        fs.mkdirSync(path.dirname(out), { recursive: true });
        await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0x4080c0:s=360x640:r=30:d=2', '-i', voice, '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-shortest', out], { timeoutMs: 30_000 }));
        return { outFile: out };
      };
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify({
        package: packageFromIdea(getIdea('agents-explained'), settings), ttsProvider: 'indicf5-clone', coverAt: 0.5, costUsd: 0,
        assets: [{ kind: 'tts_voice', name: 'AI clone voice (IndicF5)', origin: 'generated', license: 'IndicF5 MIT', usage_rights: 'owned' }],
      }));
      const result = await runInJob(() => reelsRenderJob({
        db, settings, projectDir, voiceFile: voice, specFile, renderer, log: () => {}, signal: new AbortController().signal,
        _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }), _snapshotProject: (src) => src,
      }));
      const render = db.get('SELECT * FROM renders WHERE id = ?', result.renderId);
      const timings = JSON.parse(render.timings_json);
      assert.equal(timings.lane, 'A');
      assert.equal(laneOf({ timings, recorded: false }), 'A');
      const [row] = await mediaMetricChecks({ render, lane: laneOf({ timings, recorded: false }) });
      assert.match(row.detail, /Average motion is 0\.0 \(wanted: 6 or more\)/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

// ── 4. a stamp beats the guess; each lane has its own limits in the finished report ──────────────

test('the stamped lane decides the limits: B and A use the engine bar even for his voice, C uses the face-video bar', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-lanes-'));
  try {
    const video = path.join(dir, 'still.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x4080c0:s=180x320:r=30:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video], { timeoutMs: 30_000 });
    const wanted = async (lane) => (await mediaMetricChecks({ render: { video_path: video }, lane }))[0].detail.match(/Average motion is [\d.]+ \(wanted: (\d+) or more\)/)[1];
    assert.equal(await wanted(laneOf({ timings: { lane: 'B' }, recorded: true })), '6', 'stamped B wins over the recorded-voice guess');
    assert.equal(await wanted(laneOf({ timings: { lane: 'C' }, recorded: false })), '4');
    assert.equal(await wanted(laneOf({ timings: { lane: 'A' }, recorded: false })), '6');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
