// Real encoding through the uploaded-camera route, using deterministic test media rather
// than a person's recording. This test does not depend on Windows TTS or download models.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { renderContent } from '../src/media/render.js';
import { ffmpeg, probe, isFastStart } from '../src/media/ffmpeg.js';
import { nowIso, sha256File } from '../src/core/util.js';

test('uploaded camera/audio renders a captioned 1080p split reel and code card without TTS', { timeout: 120_000 }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
  const clip = path.join(paths.uploads, 'camera-fixture.mp4');
  await ffmpeg(['-f','lavfi','-i','color=c=0x445566:s=720x1280:r=30:d=6','-f','lavfi','-i','sine=frequency=220:duration=6','-pix_fmt','yuv420p','-c:a','aac','-shortest',clip]);
  const item = createContentItem(db, { title: 'Recorded tutorial', series: 'ai-in-30', pillar: 'tutorial' });
  db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,created_at) VALUES ('ast_camera_fixture','presenter_video',?,'camera.mp4',?,'user_upload','owned',1,1,?,?)", clip, await sha256File(clip), item.id, nowIso());
  let pkg = packageFromIdea(getIdea('token-basics'), settings);
  pkg.scenes[1].visual = { type: 'code', label: 'Python', lines: ['if True:', '    print("Hello")'] };
  pkg = applyPresenter(pkg, { mode: 'camera', assetId: 'ast_camera_fixture', layout: 'split', background: 'original' });
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  const result = await renderContent({ db, secrets: null, settings, contentId: item.id });
  const render = db.get('SELECT * FROM renders WHERE id=?', result.renderId);
  const info = await probe(render.video_path);
  const video = info.streams.find(s => s.codec_type === 'video'), audio = info.streams.find(s => s.codec_type === 'audio');
  assert.deepEqual([video.codec_name,video.width,video.height,video.pix_fmt], ['h264',1080,1920,'yuv420p']);
  assert.equal(audio.codec_name, 'aac');
  assert.equal(render.tts_provider, 'camera');
  assert.ok(Math.abs(render.duration_s - 6) < 0.3);
  assert.equal(JSON.parse(render.timings_json).layout, 'split');
  assert.deepEqual(JSON.parse(render.timings_json).slideIssues, []);
  assert.ok(isFastStart(render.video_path));
  assert.match(fs.readFileSync(render.srt_path, 'utf8'), /-->/);
});
