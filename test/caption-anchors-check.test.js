// The check before approval names the hand-made captions that need a look, that are not shown, or that could not be placed
// (the render's captionIssues, read by src/qc/checks.js: the rows of the v5 Check screen and the old video page).
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { checkClass } from '../src/qc/check-classes.js';
import { CHECK_NAMES } from '../public/v5/strings/checks.js';

const issue = (kind, text, reason, severity = 'warn') => ({ kind, text, reason, severity });

test('QC captions.followed names every caption that needs a look, is not shown, or could not be placed; the other caption checks do not count them', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { renderChecks } = await import('../src/qc/checks.js');
  const settings = settingsFor(freshDb());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-qccap-'));
  try {
    const video = path.join(dir, 'final.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x606060:s=1080x1920:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:d=4', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', video]);
    const render = (captionIssues) => ({ video_path: video, dir, duration_s: 4, probe_json: '{}', assets_json: '[]', timings_json: JSON.stringify({ scenes: [], captionIssues, captionCues: 3, slideIssues: [] }) });
    const checks = async (captionIssues) => await renderChecks(render(captionIssues), { settings });
    const row = async (captionIssues) => (await checks(captionIssues)).find((c) => c.id === 'captions.followed');

    assert.equal(await row([]), undefined, 'no hand-made captions to look at: no row');
    const review = await row([issue('review', 'OpenAI released another model', 'The caption "OpenAI released another model" runs across the split. Check where it should be.')]);
    assert.equal(review.status, 'warn');
    assert.match(review.detail, /"OpenAI released another model" runs across the split/);
    const hidden = await row([issue('hidden', 'Roots wake', 'The caption "Roots wake" is not shown: its words are not in the video any more.')]);
    assert.equal(hidden.status, 'warn');
    assert.match(hidden.detail, /"Roots wake" is not shown/);
    const lost = await row([issue('not_placed', 'Compost feeds soil', 'The caption "Compost feeds soil" is not shown: it could not be placed on this preview.')]);
    assert.equal(lost.status, 'fail', 'a caption left out of a preview must be seen before it is approved');
    assert.match(lost.detail, /"Compost feeds soil" is not shown/);
    assert.match(lost.fix, /Apply|rebuilt|caption list/);

    const all = await checks([issue('review', 'a', 'A.'), issue('hidden', 'b', 'B.'), issue('not_placed', 'c', 'C.')]);
    assert.match(all.find((c) => c.id === 'captions.followed').detail, /A\..*B\..*C\./);
    const fit = all.find((c) => c.id === 'captions.fit');
    assert.equal(fit.status, 'pass', 'they are not "shown very briefly"');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the new check has a class and a plain label for the screens', () => {
  assert.equal(checkClass('captions.followed').kind, 'hard');
  assert.match(CHECK_NAMES['captions.followed'], /captions/i);
});
