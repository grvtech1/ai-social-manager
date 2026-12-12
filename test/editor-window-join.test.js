// Editor 2c with real FFmpeg on two tiny made-up takes (a test picture, a tone exactly where each word is said): the
// window joined on its own lasts exactly its planned frames, and every word in it sounds where the full join has it
// (within one frame), at his faster pace too. Then the whole section preview, planned, joined and rendered for real.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, locateFfmpeg, probe, runBinary } from '../src/media/ffmpeg.js';
import { joinTakes } from '../src/media/assemble.js';
import { takeLevels } from '../src/edit/levels.js';
import { FPS } from '../src/edit/cut.js';
import { sliceEdit, windowOf } from '../src/edit/window.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { takesOf } from '../src/content/takes-job.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { savedTranscript } from '../src/media/transcript.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { newId } from '../src/core/util.js';
import { LINES, windowFixture } from './editor-window-fixture.js';

/** Transcript words said one after another from t0: 0.3 s each with 0.12 s between. */
const said = (text, t0) => text.replace(/[.,]/g, '').split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.42) * 1000) / 1000, end: Math.round((t0 + i * 0.42 + 0.3) * 1000) / 1000 }));

/** A tiny take: a moving test picture, a tone exactly where each word is. */
async function takeFile(words, seconds) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('take')}.mp4`);
  const on = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=180x320:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*330*t)*(${on})':s=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file], { timeoutMs: 120_000 });
  return file;
}

async function frameCount(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { timeoutMs: 120_000 });
  return Number(stdout.trim());
}

/** When the tone starts at or after `t` (s), from 10 ms levels. */
const onset = (levels, t) => {
  for (let k = Math.max(0, Math.floor(t * 100)); k < levels.length; k += 1) if (levels[k] > -30) return k / 100;
  return Number.NaN;
};

test('window join: exact frames; every word within one frame of the full join; then the section preview made for real', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 600_000 }, async (t) => {
  // Take A slips in the middle point ("test test", cut out): the window crosses the joins around the slip.
  const wordsA = [...said(LINES[0], 0.5), ...said('July 18 ko test test mein ye hua. Aur kisi ko pata nahi chala.', 5), ...said(LINES[2], 12)];
  const wordsB = said(LINES[1], 0.6);
  const a = { file: await takeFile(wordsA, 16), words: wordsA, sha: 'sha-real-a' };
  const b = { file: await takeFile(wordsB, 7), words: wordsB, sha: 'sha-real-b' };
  const f = windowFixture({ files: { a, b }, settingsPatch: { production: { voice: { provider: 'upload' }, motion: 'none' }, hardware: { x264Preset: 'ultrafast' } } });
  const work = fs.mkdtempSync(path.join(paths.tmp, 'window-join-test-'));
  try {
    // His pace a touch faster: the hardest case for exact frames.
    const rev = commandEditorDraft(f.db, f.item.id, f.rev, { type: 'pace.set', speed: 1.04 }).rev;
    const pkg = getEditorDraft(f.db, f.item.id).project.package;
    const takeRows = Object.fromEntries(takesOf(f.db, f.item.id).map((t) => [t.id, t]));
    const { edit } = await planStoryJoin({ db: f.db, settings: f.settings, pkg, takeRows, transcriptOf: savedTranscript });
    assert.equal(edit.speed, 1.04);
    const win = windowOf(edit, 1, 8);
    const part = sliceEdit(edit, win);
    assert.ok(part.segments.length >= 2, `a window over a join: ${JSON.stringify(part.segments)}`);
    const files = (segs) => segs.map((s) => ({ file: takeRows[s.takeId].path, in: s.in, out: s.out, f0: s.f0, f1: s.f1, frames: s.frames }));
    const full = await joinTakes({ segments: files(edit.segments), out: path.join(work, 'full.mp4'), preset: 'ultrafast', speed: edit.speed });
    const one = await joinTakes({ segments: files(part.segments), out: path.join(work, 'window.mp4'), preset: 'ultrafast', speed: part.speed });
    assert.equal(await frameCount(one.file), win.f1 - win.f0, 'the window lasts exactly its frames');
    assert.equal(await frameCount(full.file), edit.segments.reduce((t, s) => t + s.frames, 0));
    const t0 = win.f0 / FPS;
    const [lvFull, lvWin] = [await takeLevels(full.file), await takeLevels(one.file)];
    assert.ok(part.words.length >= 5, `${part.words.length} words`);
    for (const w of part.words) {
      const inFull = onset(lvFull, w.start + t0 - 0.06);
      const inWin = onset(lvWin, Math.max(0, w.start - 0.06));
      assert.ok(Math.abs(inWin + t0 - inFull) <= 1 / FPS + 0.01, `"${w.text}": window ${(inWin + t0).toFixed(3)} s vs full ${inFull.toFixed(3)} s`);
      const planned = edit.words.find((x) => x.text === w.text && Math.abs(x.start - (w.start + t0)) < 0.002);
      assert.ok(planned, `"${w.text}" is where the full plan has it`);
    }
    // The whole section preview: planned, joined from the original takes and rendered at preview size.
    const started = Date.now();
    const logs = [];
    const out = await renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev, from: 1, length: 8, log: (m, _d, level) => logs.push(`${level ?? 'info'}: ${m}`) });
    const kept = path.join(paths.media, f.item.id, 'window-preview', `${out.key}.mp4`);
    const info = await probe(kept);
    const video = info.streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([video.width, video.height], [540, 960]);
    assert.ok(info.streams.some((s) => s.codec_type === 'audio'));
    assert.ok(Math.abs(Number(info.format.duration) - out.seconds) < 0.15, `${info.format.duration} s vs ${out.seconds} s`);
    assert.deepEqual([out.from, out.to], [win.start, win.end]);
    // The render read the window as a clip joined line by line: captions are the window's own lines, timed by his
    // words, and each point after the first starts at its marker.
    assert.ok(logs.some((l) => /each timed by what you were heard saying \(joined line by line\)/.test(l)), logs.join('\n'));
    if (new Set(part.lines.map((l) => l.sceneId)).size > 1) assert.ok(logs.some((l) => /timing: markers/.test(l)), logs.join('\n'));
    t.diagnostic(`section preview of ${out.seconds} s made in ${Math.round((Date.now() - started) / 1000)} s`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    for (const x of [a.file, b.file]) fs.rmSync(x, { force: true });
  }
});
