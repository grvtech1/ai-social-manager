// Real render (FFmpeg + local Windows voice). Slow (~30-60 s). Skips when FFmpeg is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { renderContent } from '../src/media/render.js';
import { runQc } from '../src/qc/run.js';
import { ffmpegVersion, probe, isFastStart } from '../src/media/ffmpeg.js';

// ---------------------------------------------------------------------------
// Item 6: renderContent raises conflict for animated-mode packages
// ---------------------------------------------------------------------------

test('renderContent: package with presenter.mode="animated" raises conflict (wrong path)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { review: { humanOnly: false } });
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  // Build a package with mode='animated' via spread — minimal override
  const basePkg = packageFromIdea(idea, settings);
  const animatedPkg = { ...basePkg, presenter: { ...(basePkg.presenter ?? {}), mode: 'animated' } };
  addVersion(db, item.id, animatedPkg, { createdBy: 'test' });
  await assert.rejects(
    () => renderContent({ db, secrets: null, settings, contentId: item.id }),
    (err) => {
      assert.ok(
        err.code === 'conflict' || err.status === 409,
        `expected conflict(409) for animated mode, got code="${err.code}" status=${err.status}: ${err.message}`,
      );
      // Error must be user-friendly (Hinglish or clear English) and not expose internal paths
      assert.ok(
        /animated/i.test(err.message),
        `error message must mention "animated", got: ${err.message}`,
      );
      return true;
    },
  );
});

test('renders a 1080×1920 H.264/AAC master with captions and passes automatic QC', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 420_000 }, async () => {
  const db = freshDb();
  // A Windows voice is synthetic, so Human-only (default on) is switched off for this test.
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const r = await renderContent({ db, secrets: null, settings, contentId: item.id });
  const render = db.get('SELECT * FROM renders WHERE id = ?', r.renderId);
  assert.ok(fs.existsSync(render.video_path));
  const p = await probe(render.video_path);
  const v = p.streams.find((s) => s.codec_type === 'video');
  const a = p.streams.find((s) => s.codec_type === 'audio');
  assert.deepEqual([v.codec_name, v.width, v.height, v.pix_fmt, v.r_frame_rate], ['h264', 1080, 1920, 'yuv420p', '30/1']);
  assert.deepEqual([a.codec_name, Number(a.sample_rate)], ['aac', 48000]);
  assert.ok(isFastStart(render.video_path));
  assert.ok(fs.readFileSync(render.srt_path, 'utf8').includes('-->'));
  const timings = JSON.parse(render.timings_json);
  assert.deepEqual(timings.slideIssues, []);
  // 18 Oct: a whoosh on each cut to a new point in every layout, not only face-first.
  assert.ok(timings.sfx >= 1, `whooshes on the cuts of a full-screen video (${timings.sfx})`);
  const qc = await runQc({ db, settings, contentId: item.id });
  assert.notEqual(qc.result, 'fail', qc.counts);
  assert.equal(getItem(db, item.id).state, 'review_required');
  const choice = JSON.stringify({ run: '20261014T010203Z', id: '1A', look: 'pro' });
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', choice, r.renderId);
  const again = await renderContent({ db, secrets: null, settings, contentId: item.id });
  assert.equal(again.reused, true, 'unchanged render inputs reuse the previous render instead of re-encoding');
  const reused = db.get("SELECT cover_choice_json FROM renders WHERE reused_from = ? ORDER BY created_at DESC LIMIT 1", r.renderId);
  assert.equal(reused?.cover_choice_json, choice, 'the same video keeps the cover he chose');
});
