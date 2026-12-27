// Presenter / split screen: alignment of your voice to the script, disclosures, waiting for
// recordings, stock clips (simulated Pexels), word-timed captions, and real split renders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea, loadIdeas } from '../src/research/ideas.js';
import { alignScript } from '../src/media/align.js';
import { timeRecording } from '../src/media/timing.js';
import { applyPresenter, setBroll, withDisclosures } from '../src/content/presenter.js';
import { applyStockPicks, onAssetUploaded, recordingNeededFor, setPresenter, setSceneClip, waitingFor } from '../src/content/presenter-actions.js';
import { downloadStock, searchStock, stockCredit } from '../src/media/stock.js';
import { buildAss, wordTimedCues } from '../src/media/captions.js';
import { FACE_FULL_AT, faceFrame, facePlacement, floatingCardSvg, hookBoxSvg, sceneSvg, splitFrame, svgToPng } from '../src/media/slides.js';
import { validatePackage } from '../src/content/package-schema.js';
import { chooseLayout, renderContent, sceneLayouts } from '../src/media/render.js';
import { humanChecks, runQc } from '../src/qc/run.js';
import { contentChecks } from '../src/qc/checks.js';
import { veoPrompt } from '../src/content/veo-prompt.js';
import { backdropImage, composeStudio, studioBackdropSvg, studioClip } from '../src/media/matte.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';

const scenes = [{ narration: 'AI does not read words.' }, { narration: 'It reads about thirty tokens, then stops.' }, { narration: 'Save this for later.' }];
const said = (list) => list.map(([text, start, end]) => ({ text, start, end }));

test('alignment: your spoken words time each scene; numbers, slips and a missing ending are handled', () => {
  const words = said([['AI', 0.1, 0.3], ['does', 0.3, 0.5], ['not', 0.5, 0.7], ['read', 0.7, 0.9], ['words.', 0.9, 1.3], ['It', 1.8, 1.9], ['reads', 1.9, 2.2], ['about', 2.2, 2.5], ['30', 2.5, 2.9], ['tokens,', 2.9, 3.3], ['um', 3.3, 3.5], ['then', 3.5, 3.7], ['stops.', 3.7, 4.2], ['Save', 4.8, 5.0], ['this', 5.0, 5.2], ['for', 5.2, 5.4], ['later.', 5.4, 5.9]]);
  const a = alignScript(scenes, words, 6.2);
  assert.equal(a.coverage, 1);
  assert.equal(a.scenes[0].start, 0);
  assert.equal(a.scenes[1].start, 1.8, 'scene 2 starts when its first word is said');
  assert.equal(a.scenes[2].start, 4.8);
  assert.equal(a.scenes[2].end, 6.2, 'the last scene runs to the end of the recording');
  assert.equal(a.scenes[1].words.find((w) => w.text === 'thirty').start, 2.5, '"thirty" matches "30"');
  const short = alignScript(scenes, words.slice(0, 13), 4.3);
  assert.ok(short.heardPerScene[2] < 0.34, 'a recording that stops early marks the last scene unheard');
  for (let i = 1; i < short.scenes.length; i += 1) assert.ok(short.scenes[i].start >= short.scenes[i - 1].start);
});

test('timing: Whisper alignment when it matches, word-count estimate otherwise (never fails the render)', async () => {
  const db = freshDb();
  const settings = { ...settingsFor(db), production: { ...settingsFor(db).production, timing: { method: 'whisper', whisperModel: 'x' } } };
  const prev = process.env.ASM_DISABLE_WHISPER;
  process.env.ASM_DISABLE_WHISPER = '0';
  try {
    const good = await timeRecording({ wav: 'x', total: 6.2, scenes, language: 'en', settings, transcribe: async () => ({ text: '', words: said([['AI', 0.1, 0.3], ['does', 0.3, 0.5], ['not', 0.5, 0.7], ['read', 0.7, 0.9], ['words', 0.9, 1.3], ['It', 1.8, 1.9], ['reads', 1.9, 2.2], ['about', 2.2, 2.5], ['30', 2.5, 2.9], ['tokens', 2.9, 3.3], ['then', 3.5, 3.7], ['stops', 3.7, 4.2], ['Save', 4.8, 5], ['this', 5, 5.2], ['for', 5.2, 5.4], ['later', 5.4, 5.9]]) }) });
    assert.equal(good.method, 'whisper_aligned');
    assert.equal(good.words.length, 3);
    const off = await timeRecording({ wav: 'x', total: 6, scenes, language: 'en', settings, transcribe: async () => ({ text: 'something else entirely', words: said([['something', 0, 1], ['else', 1, 2]]) }) });
    assert.equal(off.method, 'estimated_from_word_count');
    assert.match(off.note, /heard/);
    const broken = await timeRecording({ wav: 'x', total: 6, scenes, language: 'en', settings, transcribe: async () => { throw new Error('model download failed'); } });
    assert.equal(broken.method, 'estimated_from_word_count');
  } finally {
    process.env.ASM_DISABLE_WHISPER = prev;
  }
});

test('disclosures follow the presenter: avatar is labelled as AI everywhere; own voice drops the AI-voice line', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  assert.equal(pkg.disclosures.syntheticVoice, true);
  const avatar = applyPresenter(pkg, { mode: 'avatar', assetId: 'ast_x' });
  assert.ok(validatePackage(avatar).ok);
  assert.equal(avatar.platforms.youtube.containsSyntheticMedia, true);
  assert.equal(avatar.platforms.instagram.isAiGenerated, true);
  assert.match(avatar.platforms.youtube.description, /AI-animated avatar/);
  assert.doesNotMatch(avatar.platforms.youtube.description, /synthetic \(text-to-speech\)/, 'your own voice is not called synthetic');
  const camera = applyPresenter(avatar, { mode: 'camera', assetId: 'ast_y' });
  assert.equal(camera.platforms.youtube.containsSyntheticMedia, false);
  assert.equal(camera.platforms.instagram.isAiGenerated, false);
  assert.doesNotMatch(camera.platforms.youtube.description, /avatar/);
  const back = applyPresenter(camera, { mode: 'none' });
  assert.equal(back.disclosures.syntheticVoice, true, 'back to the synthetic voice: disclosed again');
  const stocked = withDisclosures(setBroll(back, back.scenes[1].id, { kind: 'stock', assetId: 'ast_s' }), { stockFootage: 'Pexels (pexels.com) — Jane' });
  assert.match(stocked.platforms.instagram.caption, /Stock video: Pexels/);
  // A description at the platform limit is shortened — never the disclosure.
  const long = { ...pkg, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, description: 'x'.repeat(4895) }, instagram: { ...pkg.platforms.instagram, caption: 'y'.repeat(2195) } } };
  const full = applyPresenter(long, { mode: 'avatar', assetId: 'ast_x' });
  assert.ok(full.platforms.youtube.description.length <= 4900);
  assert.ok(full.platforms.youtube.description.split('\n').includes('The presenter is an AI-animated avatar made from my own photo, speaking my recorded voice.'), 'the avatar disclosure is kept whole');
  assert.ok(full.platforms.youtube.description.endsWith('unless labelled "Real screen recording".'), 'the whole disclosure block survives');
  assert.ok(full.platforms.instagram.caption.length <= 2200 && full.platforms.instagram.caption.includes('AI-animated avatar made from my own photo, speaking my recorded voice.'));
});

test('waiting for your recording: held instead of failing; uploading the clip switches the video over', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Tokens', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const r = setPresenter(db, settings, item.id, { mode: 'camera' });
  assert.match(r.waitingFor, /camera clip/);
  assert.match(getItem(db, item.id).state_reason, /Waiting for your camera clip/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0);

  const file = path.join(paths.uploads, `cam-${Date.now()}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'x');
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at) VALUES (?, 'presenter_video', ?, 'me.mp4', 'h', 'user_upload', 'owned', 1, ?, ?)", id, file, item.id, nowIso());
  const applied = onAssetUploaded(db, settings, db.get('SELECT * FROM assets WHERE id = ?', id));
  assert.equal(applied.queued, true);
  const pkg = currentVersion(db, item.id).package;
  assert.deepEqual([pkg.presenter.mode, pkg.presenter.assetId], ['camera', id]);
  assert.equal(waitingFor(db, settings, item.id, pkg), null);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1);

  const demo = pkg.scenes.find((s) => s.role !== 'hook' && s.role !== 'cta');
  const demoPkg = { ...pkg, scenes: pkg.scenes.map((s) => (s.id === demo.id ? { ...s, role: 'demo' } : s)) };
  addVersion(db, item.id, demoPkg, { createdBy: 'owner' });
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, created_at) VALUES ('ast_stock', 'stock_video', ?, 'pexels-1.mp4', 'h', 'pexels', 'licensed', ?)", file, nowIso());
  assert.throws(() => setSceneClip(db, settings, item.id, { sceneId: demo.id, kind: 'stock', assetId: 'ast_stock' }), /real thing/);
});

test('a finished video imported from outside the app waits for no recording, so it can be reviewed and approved', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Finished elsewhere', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  const camera = { ...pkg, presenter: { ...(pkg.presenter ?? {}), mode: 'camera', assetId: null } };
  addVersion(db, item.id, camera, { createdBy: 'template' });
  assert.match(recordingNeededFor(db, settings, item.id, currentVersion(db, item.id)), /camera clip/);
  // tools/app/import-finished.mjs files the edited video as a version made by 'import': picture and sound are final
  addVersion(db, item.id, camera, { createdBy: 'import' });
  assert.equal(recordingNeededFor(db, settings, item.id, currentVersion(db, item.id)), null);
  assert.equal(recordingNeededFor(db, settings, item.id, null), null);
});

test('stock clips: search, server-side re-lookup, host allow-list, size cap and credits (simulated Pexels)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { stock: { maxClipMB: 5 } });
  const mp4 = path.join(paths.tmp, `pex-${Date.now()}.mp4`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10:duration=1', '-pix_fmt', 'yuv420p', mp4]);
  const video = (id, host = 'videos.pexels.com') => ({ id, url: `https://www.pexels.com/video/${id}/`, image: 'https://images.pexels.com/x.jpg', duration: 8, width: 1080, height: 1920, user: { name: 'Asha R', url: 'https://www.pexels.com/@asha' }, video_files: [{ file_type: 'video/mp4', quality: 'hd', width: 1080, height: 1920, link: `https://${host}/video-files/${id}/file.mp4` }] });
  const calls = [];
  const fake = async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    if (u.pathname.endsWith('/search')) return { ok: true, status: 200, json: async () => ({ videos: [video(11), video(12)] }) };
    if (u.pathname.includes('/videos/66')) return { ok: true, status: 200, json: async () => video(66, 'evil.example.com') };
    if (u.hostname === 'videos.pexels.com' && u.pathname.includes('/77/')) return { ok: false, status: 302, headers: { get: (h) => (h === 'location' ? 'https://evil.example.com/x.mp4' : null) }, body: null };
    if (u.hostname === 'videos.pexels.com' && u.pathname.includes('/88/')) return { ok: true, status: 200, headers: { get: () => '20' }, body: (async function* gen() { yield Buffer.from('#EXTM3U not a video'); })() };
    if (u.pathname.match(/\/videos\/\d+$/)) return { ok: true, status: 200, json: async () => video(Number(u.pathname.split('/').pop())) };
    const buf = fs.readFileSync(mp4);
    return { ok: true, status: 200, headers: { get: () => String(buf.length) }, body: (async function* gen() { yield buf; })() };
  };
  const results = await searchStock({ apiKey: 'k', query: 'student laptop', fetchImpl: fake });
  assert.equal(results.length, 2);
  const asset = await downloadStock({ db, settings, apiKey: 'k', videoId: '11', fetchImpl: fake });
  assert.equal(asset.kind, 'stock_video');
  assert.equal(asset.attribution, 'Video by Asha R on Pexels');
  assert.ok(JSON.parse(asset.meta_json).durationS > 0.5, 'the length is stored: a clip without one cannot be said to fit a missing one');
  assert.ok(calls.some((c) => c.endsWith('/videos/11')), 'the pick is looked up again by id on the server');
  const again = await downloadStock({ db, settings, apiKey: 'k', videoId: '11', fetchImpl: fake });
  assert.equal(again.id, asset.id, 'downloaded once, reused after');
  await assert.rejects(downloadStock({ db, settings, apiKey: 'k', videoId: '66', fetchImpl: fake }), /Refusing to download/);
  await assert.rejects(downloadStock({ db, settings, apiKey: 'k', videoId: '../etc', fetchImpl: fake }), /Unknown stock video/);
  await assert.rejects(downloadStock({ db, settings, apiKey: 'k', videoId: '77', fetchImpl: fake }), /Refusing to download from evil/, 'redirects are re-checked on every hop');
  await assert.rejects(downloadStock({ db, settings, apiKey: 'k', videoId: '88', fetchImpl: fake }), /not an MP4/, 'only real MP4s reach FFmpeg');
  assert.equal(fs.readdirSync(path.join(paths.uploads, 'stock')).filter((f) => f.endsWith('.part')).length, 0, 'no partial files left behind');
  await assert.rejects(searchStock({ apiKey: null, query: 'x y', fetchImpl: fake }), /Pexels API key/);
  const pkg = setBroll(packageFromIdea(getIdea('token-basics'), settings), 's1', { kind: 'stock', assetId: asset.id });
  assert.equal(stockCredit(db, pkg), 'Pexels (pexels.com) — Asha R');
});

test('split layout: every idea scene fits the clip half; seam captions use real word times', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const frame = splitFrame(settings);
  for (const idea of loadIdeas()) {
    for (const s of packageFromIdea(idea, settings).scenes) assert.deepEqual(sceneSvg({ visual: s.visual, settings, frame }).overflow, [], `${idea.id}/${s.visual.type}`);
  }
  const cues = wordTimedCues(['AI does not', 'read words.'], said([['AI', 0.1, 0.3], ['does', 0.3, 0.5], ['not', 0.5, 0.7], ['read', 0.9, 1.1], ['words.', 1.1, 1.5]]), 2);
  assert.deepEqual(cues.map((c) => [c.start, c.end]), [[0.1, 0.9], [0.9, 2]]);
  // popScale: false keeps the exact \c colour format this test checks (no \fscx scale tags)
  const cap = { ...settings, production: { ...settings.production, captions: { ...settings.production.captions, maxLines: 1, popScale: false } } };
  const { ass } = buildAss(cues, { settings: cap, frame });
  assert.match(ass, /Dialogue: 0,0:00:00\.50,0:00:00\.90,Caption,,0,0,0,,AI does \{\\c&H00/, 'the third word lights up exactly when it is said');
  assert.match(ass, new RegExp(`,${1920 - frame.captionBottom},1\\n`), 'captions sit on the seam');
});

test('face-first geometry: a high face pushes the picture down (capped), a low face is cropped; every idea fits the card', () => {
  const selfie = facePlacement({ iw: 1080, ih: 1920, faceY: 0.4 });
  assert.deepEqual([selfie.cropY, selfie.shift], [0, Math.round(((FACE_FULL_AT - 0.4) * 1920) / 2) * 2], 'face at 40 %: pushed down to 56 %');
  assert.equal(facePlacement({ iw: 1080, ih: 1920, faceY: 0.05 }).shift, 480, 'never more than a quarter of the height');
  assert.deepEqual(facePlacement({ iw: 2160, ih: 4096, faceY: 0.7 }), { scale: 0.5, cropY: 128, shift: 0 }, 'a low face in a tall clip is cropped, not pushed');
  assert.equal(facePlacement({ iw: 1280, ih: 720, faceY: 0.45 }).shift, 212, 'a landscape webcam clip fills the height and is pushed');

  const db = freshDb();
  const settings = settingsFor(db);
  const frame = faceFrame(settings);
  assert.ok(frame.card.y > settings.production.safeArea.top, 'cards stay below the platform buttons');
  assert.ok(frame.card.y + frame.card.h < FACE_FULL_AT * 1920 - 180, 'the card ends above your eyes');
  for (const idea of loadIdeas()) {
    for (const s of packageFromIdea(idea, settings).scenes) assert.deepEqual(sceneSvg({ visual: s.visual, settings, frame }).overflow, [], `${idea.id}/${s.visual.type}`);
  }
  const hook = hookBoxSvg('AI ko credit card doge?');
  assert.equal(hook.overflow, false);
  assert.ok(hook.w < 1080 - 2 * settings.production.safeArea.left, 'the hook box fits inside the safe area');
  assert.equal(hookBoxSvg('ek bahut lamba hook jo do lines mein kabhi fit nahi hoga '.repeat(3)).overflow, true, 'a hook longer than two lines is reported');
  const card = floatingCardSvg(sceneSvg({ visual: { type: 'title', headline: 'Chatbot vs agent' }, settings, frame }).svg, frame.card);
  assert.match(card.svg, new RegExp(`<svg x="${card.pad}" y="${card.pad}" `), 'the slide is nested inside the card, not re-encoded');
  assert.ok(svgToPng(card.svg).length > 1000);
});

test('layout: face-first keeps still screenshots as cards; moving footage makes that point split', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const base = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId: 'ast_cam' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const png = path.join(paths.uploads, `shot-${Date.now()}.png`);
  fs.writeFileSync(png, svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>'));
  const rec = path.join(paths.uploads, `rec-${Date.now()}.mp4`);
  fs.writeFileSync(rec, 'not decoded here');
  const shotId = await assetRow(db, 'screenshot', png);
  const recId = await assetRow(db, 'screen_recording', rec);
  const withMedia = (assetId, label) => ({ ...base, scenes: base.scenes.map((sc, i) => (i === 1 ? { ...sc, visual: { type: 'media', assetId, label } } : sc)) });
  assert.equal(chooseLayout(db, settings, base), 'face');
  assert.equal(chooseLayout(db, settings, withMedia(shotId, 'Real screenshot')), 'face', 'a still screenshot fits a floating card');
  // A screen recording needs the clip half: that point is split, the others keep your face full frame.
  assert.equal(chooseLayout(db, settings, withMedia(recId, 'Real screen recording')), 'mixed');
  assert.deepEqual(sceneLayouts(db, settings, withMedia(recId, 'Real screen recording')).slice(0, 3), ['face', 'split', 'face']);
  // A point may ask for either layout; your face always opens the video.
  const asked = { ...base, scenes: base.scenes.map((sc, i) => (i === 0 || i === 2 ? { ...sc, layout: 'split' } : sc)) };
  assert.deepEqual(sceneLayouts(db, settings, asked).slice(0, 3), ['face', 'face', 'split']);
  // A realistic AI clip plays in the clip half with you on top; a point may still ask for your face full frame.
  const aiId = await assetRow(db, 'ai_video', rec, { origin: 'generated' });
  const withAiClip = (layout) => ({ ...base, scenes: base.scenes.map((sc, i) => (i === 1 ? { ...sc, broll: { kind: 'ai', assetId: aiId }, ...(layout ? { layout } : {}) } : sc)) });
  assert.deepEqual(sceneLayouts(db, settings, withAiClip()).slice(0, 3), ['face', 'split', 'face']);
  assert.deepEqual(sceneLayouts(db, settings, withAiClip('face')).slice(0, 3), ['face', 'face', 'face']);
  assert.equal(chooseLayout(db, settings, { ...base, presenter: { ...base.presenter, layout: 'split' } }), 'split', 'your choice per video wins');
  assert.equal(chooseLayout(db, settings, applyPresenter(base, { mode: 'photo', assetId: 'ast_photo' })), 'split', 'a photo presenter stays split');
  assert.equal(chooseLayout(db, settings, applyPresenter(base, { mode: 'none' })), 'full');
});

/** Average brightness (0–255) of a 16×16 patch of one video frame. */
async function lumaAt(file, t, x, y) {
  const raw = path.join(paths.tmp, `px-${newId('px')}.raw`);
  await ffmpeg(['-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},format=gray`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  return b.reduce((a, v) => a + v, 0) / b.length;
}

async function assetRow(db, kind, file, extra = {}) {
  const id = newId('ast');
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, voice_consent, illustrative, privacy_checked, content_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'owned', 1, 0, 1, ?, ?)`, id, kind, file, path.basename(file), await sha256File(file), extra.origin ?? 'user_upload', extra.license ?? '', extra.attribution ?? '', extra.contentId ?? null, nowIso());
  return id;
}

test('renders split-screen videos for real: photo + stock clip, and a camera clip with its own audio', { skip: !ffmpegVersion() }, async () => {
  const db = freshDb();
  // Photo part uses a Windows voice, so Human-only is off here; the camera part turns it on.
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const photo = path.join(paths.uploads, `face-${Date.now()}.png`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x8899aa:s=900x1200', '-frames:v', '1', photo]);
  const stock = path.join(paths.uploads, `stock-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=3', '-pix_fmt', 'yuv420p', stock]);
  const photoId = await assetRow(db, 'presenter_photo', photo);
  const stockId = await assetRow(db, 'stock_video', stock, { origin: 'pexels', license: 'Pexels License', attribution: 'Video by T on Pexels' });
  // A stand-in for a Veo clip: bright yellow, 2 s (shorter than its point, so it loops).
  const veo = path.join(paths.uploads, `veo-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xeeee22:s=720x1280:r=24:d=2', '-pix_fmt', 'yuv420p', veo]);
  const aiId = await assetRow(db, 'ai_video', veo, { origin: 'generated' });
  const withAi = (p, i) => withDisclosures(setBroll(p, p.scenes[i].id, { kind: 'ai', assetId: aiId, prompt: 'test' }), { syntheticVideo: true });

  const item = createContentItem(db, { title: 'Tokens', series: 'ai-in-30', pillar: 'tutorial' });
  let pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'photo', assetId: photoId });
  pkg = withDisclosures(setBroll(pkg, pkg.scenes[1].id, { kind: 'stock', assetId: stockId }), { stockFootage: 'Pexels (pexels.com) — T' });
  pkg = withAi(pkg, 3);
  addVersion(db, item.id, pkg, { createdBy: 'template' });
  await renderContent({ db, secrets: null, settings, contentId: item.id });
  const r = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item.id);
  const v = (await probe(r.video_path)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height], [1080, 1920]);
  const t1 = JSON.parse(r.timings_json);
  assert.equal(t1.layout, 'split');
  // Split: the AI clip plays in the clip half while its point is on, shown whole (never cropped,
  // so a generator's corner watermark stays) over a darker soft fill of itself.
  const aiScene = t1.scenes[3];
  assert.equal(aiScene.clip, 'ai');
  const half = splitFrame(settings).presH + 500;
  const aiMid = (aiScene.start + aiScene.end) / 2;
  const clipCentre = await lumaAt(r.video_path, aiMid, 540, half);
  assert.ok(clipCentre > 170, 'the AI clip plays in the clip half');
  const clipSide = await lumaAt(r.video_path, aiMid, 20, half);
  assert.ok(clipCentre - clipSide > 25, `the upright clip is fitted whole, its sides are the darker fill (centre ${clipCentre.toFixed(0)} vs side ${clipSide.toFixed(0)})`);
  assert.ok(fs.existsSync(r.cover_path));
  const qc = await runQc({ db, settings, contentId: item.id, recheck: false });
  assert.notEqual(qc.result, 'fail', JSON.stringify(qc));
  const checks1 = JSON.parse(db.get('SELECT checks_json FROM qc_reports WHERE id = ?', qc.qcId).checks_json);
  assert.equal(checks1.find((c) => c.id === 'presenter.review')?.status, 'manual', 'people on screen always get a human look');
  assert.equal(checks1.find((c) => c.id === 'content.repeat_story')?.status, 'pass', 'QC asks whether the story was posted already');

  // Camera clip: video + its own audio becomes the narration (timing estimated in tests).
  const cam = path.join(paths.uploads, `cam-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=720x1280:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', cam]);
  const item2 = createContentItem(db, { title: 'Tokens 2', series: 'ai-in-30', pillar: 'tutorial' });
  // The third point is a cutaway: its visual full screen while the voice goes on.
  // The fourth is an AI clip asked to play full screen (tagged), the fourth point of a face-first video.
  const tokens = packageFromIdea(getIdea('token-basics'), settings);
  // The second point shows a prompt to copy: something the narration does not say, so it stays a card.
  const promptCard = { type: 'prompt', label: 'Try this', text: 'Count the tokens in: Hello world' };
  addVersion(db, item2.id, withAi({ ...tokens, scenes: tokens.scenes.map((s, i) => (i === 2 ? { ...s, shot: 'cutaway' } : i === 1 ? { ...s, visual: promptCard } : i === 3 ? { ...s, layout: 'face' } : s)) }, 3), { createdBy: 'template' });
  const camId = await assetRow(db, 'presenter_video', cam, { contentId: item2.id });
  onAssetUploaded(db, settings, db.get('SELECT * FROM assets WHERE id = ?', camId));
  await renderContent({ db, secrets: null, settings, contentId: item2.id });
  const r2 = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item2.id);
  assert.equal(r2.tts_provider, 'camera');
  assert.ok(Math.abs(r2.duration_s - 6) < 0.3, `uses the clip's own length (${r2.duration_s})`);
  // Face-first (the default for camera clips): your clip full frame, pushed down so the face
  // clears the cards; the hook scene shows the white-box line, later points a floating card.
  const t2 = JSON.parse(r2.timings_json);
  assert.equal(t2.layout, 'face');
  assert.ok(t2.presenter.pushedDownPx > 0, 'the default face position (40 %) is pushed down');
  const card = faceFrame(settings).card;
  const [hookScene, point] = t2.scenes;
  const probeX = card.x + 20;
  const probeY = card.y + Math.round(card.h / 2);
  const clipLuma = await lumaAt(r2.video_path, hookScene.end / 2, probeX, probeY);
  const cardLuma = await lumaAt(r2.video_path, point.start + 0.5, probeX, probeY);
  // The card styles are light (24 Oct), so the card shows as a clear change from the clip, brighter or darker.
  assert.ok(Math.abs(clipLuma - cardLuma) > 25, `the card covers the top while a point is on screen (clip ${clipLuma.toFixed(0)} vs card ${cardLuma.toFixed(0)})`);
  const hookLuma = await lumaAt(r2.video_path, hookScene.end / 2, 532, faceFrame(settings).hookY + 30);
  assert.ok(hookLuma > 200, `the white hook box is on screen during the hook (${hookLuma.toFixed(0)})`);
  // The cutaway covers the face area too (a card would leave it showing the clip).
  const cut = t2.scenes[2];
  assert.equal(cut.shot, 'cutaway');
  const faceArea = await lumaAt(r2.video_path, (cut.start + cut.end) / 2, 20, 1100);
  const faceAreaOnCard = await lumaAt(r2.video_path, point.start + 0.5, 20, 1100);
  // Light card styles (24 Oct): the cutaway's slide is a clear change from the clip there, brighter or darker.
  assert.ok(Math.abs(faceAreaOnCard - faceArea) > 25, `the cutaway fills the screen (face area ${faceArea.toFixed(0)} vs ${faceAreaOnCard.toFixed(0)} under a card)`);
  assert.ok(t2.sfx >= 2, `a whoosh as each card or cutaway comes in (${t2.sfx})`);
  // The AI clip plays full screen with its "AI-generated" tag (darker than the clip around it).
  const ai2 = t2.scenes[3];
  assert.equal(ai2.clip, 'ai');
  const mid = (ai2.start + ai2.end) / 2;
  assert.ok(await lumaAt(r2.video_path, mid, 20, 1100) > 170, 'the AI clip fills the screen');
  const sa = settings.production.safeArea;
  assert.ok(await lumaAt(r2.video_path, mid, sa.left + 30, sa.top + 24 + 22) < 150, 'the "AI-generated" tag is on screen');
  const qc2 = await runQc({ db, settings: settingsFor(db, { review: { humanOnly: true } }), contentId: item2.id, recheck: false });
  const ids = (s) => JSON.parse(db.get('SELECT checks_json FROM qc_reports WHERE id = ?', qc2.qcId).checks_json).filter((c) => c.status === s).map((c) => c.id);
  assert.ok(!ids('warn').includes('disclosure.voice_match'), 'your camera audio is your own voice');
  assert.ok(!ids('fail').includes('disclosure.ai'), 'the AI clip is disclosed on both platforms');
  assert.ok(ids('pass').includes('human.only'), 'your face and voice pass Human-only');
  assert.ok(ids('pass').includes('audio.loudness'), 'the whooshes and the limiter keep the loudness on target');
  assert.ok(ids('pass').includes('human.only'), 'labelled AI B-roll is allowed under Human-only');
  assert.ok(ids('manual').includes('disclosure.ai'), 'AI clips: both platform labels on, confirmed by a person');

  // No presenter (full-screen slides): the AI clip takes the whole frame for its point.
  const item3 = createContentItem(db, { title: 'Tokens 3', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item3.id, withAi(packageFromIdea(getIdea('token-basics'), settings), 2), { createdBy: 'template' });
  await renderContent({ db, secrets: null, settings, contentId: item3.id });
  const r3 = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item3.id);
  const ai3 = JSON.parse(r3.timings_json).scenes[2];
  assert.equal(ai3.clip, 'ai');
  assert.ok(await lumaAt(r3.video_path, (ai3.start + ai3.end) / 2, 540, 1000) > 170, 'the AI clip fills a full-screen video');
});

test('studio background: you over the designed studio through the matte; a per-video choice, disclosed', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = path.join(paths.tmp, `studio-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  // A "camera clip" (flat grey-blue, with sound) and a matte that keeps only a centre rectangle.
  const clip = path.join(dir, 'cam.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=720x1280:r=30:d=2', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  const matte = path.join(dir, 'matte.mkv');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=256x448:r=15:d=2', '-vf', 'drawbox=x=64:y=112:w=128:h=224:color=white:t=fill,format=gray', '-c:v', 'ffv1', matte]);
  const backdrop = path.join(dir, 'backdrop.png');
  fs.writeFileSync(backdrop, svgToPng(studioBackdropSvg(settings)));
  const out = await composeStudio({ dir, video: clip, matte, backdrop, out: path.join(dir, 'studio.mp4') });
  const p = await probe(out);
  assert.ok(p.streams.some((x) => x.codec_type === 'audio'), 'your sound is kept');
  const you = await lumaAt(out, 1, 352, 632);
  const room = await lumaAt(out, 1, 20, 300);
  assert.ok(you > 70 && room < 55, `inside the matte: you (${you.toFixed(0)}); outside: the studio (${room.toFixed(0)})`);
  // A real studio photo of your own (any shape): filled to the frame, softly out of focus behind you.
  const photo = path.join(dir, 'my-studio.png');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xe8d8a0:s=720x1280', '-frames:v', '1', photo]);
  const plate = await backdropImage({ dir, settings, file: photo });
  const ps = (await probe(plate)).streams.find((x) => x.codec_type === 'video');
  assert.deepEqual([ps.width, ps.height], [1080, 1920]);
  const inPhoto = await composeStudio({ dir, video: clip, matte, backdrop: plate, out: path.join(dir, 'studio-photo.mp4') });
  assert.ok(await lumaAt(inPhoto, 1, 20, 300) > 170, 'the room is your photo');
  assert.ok(Math.abs(await lumaAt(inPhoto, 1, 352, 632) - you) < 12, 'you stay as you were');
  const designed = await backdropImage({ dir, settings });
  assert.ok(await lumaAt(designed, 0, 20, 300) < 55, 'no photo: the designed studio');
  // The choice lives in the video's package and is disclosed; an AI avatar never gets it.
  const pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId: 'ast_c', background: 'studio', layout: 'face' });
  assert.deepEqual([pkg.presenter.background, pkg.presenter.layout, pkg.disclosures.virtualBackground], ['studio', 'face', true]);
  assert.match(pkg.platforms.youtube.description, /studio background is added digitally; the video and voice are real/);
  const again = applyPresenter(pkg, { mode: 'camera', assetId: 'ast_c2' });
  assert.deepEqual([again.presenter.background, again.presenter.layout], ['studio', 'face'], 'a new clip keeps the choices made for this video');
  // Your own studio photo stays with the video while it is in the studio, and goes with the room as recorded.
  const inPhotoStudio = applyPresenter(pkg, { mode: 'camera', assetId: 'ast_c', backdrop: { assetId: 'ast_photo' } });
  assert.deepEqual(applyPresenter(inPhotoStudio, { mode: 'camera', assetId: 'ast_c3' }).presenter.backdrop, { assetId: 'ast_photo' });
  assert.equal(applyPresenter(inPhotoStudio, { mode: 'camera', assetId: 'ast_c3', background: 'original' }).presenter.backdrop, undefined);
  const avatar = applyPresenter(pkg, { mode: 'avatar', assetId: 'ast_a' });
  assert.equal(avatar.presenter.background, undefined);
  assert.equal(avatar.disclosures.virtualBackground, false);
  assert.doesNotMatch(avatar.platforms.youtube.description, /added digitally/);
  // No model here (tests never download it): the room stays as recorded, and the render goes on.
  const notes = [];
  assert.equal(await studioClip({ dir, video: clip, settings, log: (m) => notes.push(m) }), null);
  assert.match(notes.join(' '), /skipped: the cut-out model is not downloaded/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AI clips (Veo): prompts, the demo rule, labels on both platforms, and QC', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('agents-explained'), settings);
  const pkg0 = { ...base, scenes: base.scenes.map((s, i) => (i === 2 ? { ...s, role: 'demo' } : i === 1 ? { ...s, aiPrompt: 'Hands slide a credit card towards a laptop at a café table.' } : s)) };
  addVersion(db, item.id, pkg0, { createdBy: 'template' });
  // Prompts: Veo-ready rules, the scene's own prompt when written, else a template on the topic.
  // The clip's shape follows where it plays: landscape for the half under your face, vertical full frame.
  assert.match(veoPrompt(pkg0.scenes[1], pkg0), /^SHOT: Hands slide a credit card.*Vertical 9:16.*Text, letters, numbers.*No real or famous people/s, 'no presenter: full frame');
  const withFace = applyPresenter(pkg0, { mode: 'camera', assetId: 'ast_cam' });
  assert.match(veoPrompt(withFace.scenes[1], withFace), /Landscape 16:9.*subject centred and large/s, 'the clip half under your face');
  assert.match(veoPrompt({ ...withFace.scenes[1], layout: 'face' }, withFace), /Vertical 9:16/, 'a point set to full frame');
  assert.match(veoPrompt(pkg0.scenes[3], pkg0), new RegExp(`about "${pkg0.topic.title}"`));
  // A full shot brief: the action lands inside the time the point is on screen, then the shot holds;
  // continuity rules against the usual faults (extra hands, objects that duplicate or morph).
  const brief = veoPrompt(withFace.scenes[1], withFace);
  for (const part of ['SHOT:', 'TIMING:', 'CAMERA:', 'LIGHT:', 'CONTINUITY:', 'KEEP OUT:', 'SOUND:']) assert.ok(brief.includes(part), `the brief has ${part}`);
  const said = withFace.scenes[1].narration.split(/\s+/).length;
  const secs = Number(brief.match(/first (\d+) seconds/)?.[1]);
  assert.equal(secs, Math.min(8, Math.max(3, Math.round(said / 2.3))), `the action fits the point, within the 8-second clip (${secs} s for ${said} words)`);
  assert.match(brief, /no extra hands or people/);
  assert.match(brief, /never duplicate or morph/);
  assert.ok(brief.length <= 2000, 'the brief fits the stored prompt limit');
  const file = path.join(paths.uploads, `veo-${Date.now()}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'not decoded here');
  const aiId = await assetRow(db, 'ai_video', file, { origin: 'generated', contentId: item.id });
  assert.throws(() => setSceneClip(db, settings, item.id, { sceneId: pkg0.scenes[2].id, kind: 'ai', assetId: aiId }), /real thing/, 'a demo point never shows an AI clip');
  setSceneClip(db, settings, item.id, { sceneId: pkg0.scenes[1].id, kind: 'ai', assetId: aiId, prompt: 'Hands slide a credit card towards a laptop.' });
  const withClip = currentVersion(db, item.id).package;
  assert.deepEqual(withClip.scenes[1].broll, { kind: 'ai', assetId: aiId, prompt: 'Hands slide a credit card towards a laptop.' });
  assert.equal(withClip.disclosures.syntheticVideo, true);
  assert.equal(withClip.platforms.youtube.containsSyntheticMedia, true, 'YouTube "altered or synthetic content" on');
  assert.equal(withClip.platforms.instagram.isAiGenerated, true, 'Instagram "AI info" on');
  assert.match(withClip.platforms.youtube.description, /Some video clips are AI-generated and labelled on screen/);
  assert.doesNotMatch(withClip.platforms.youtube.description, /Google Veo/, 'no engine is named: the clip may be LTX-2.5 or MiniMax H3');
  assert.equal(chooseLayout(db, settings, applyPresenter(withClip, { mode: 'camera', assetId: 'ast_cam' })), 'mixed', 'an AI clip plays in the clip half beside your face in face-first videos');
  // Labels removed by hand → QC fails; your own voice and face still pass Human-only.
  const tampered = { ...withClip, platforms: { ...withClip.platforms, instagram: { ...withClip.platforms.instagram, isAiGenerated: false } } };
  assert.equal(contentChecks(tampered, { settings, evidence: [] }).find((c) => c.id === 'disclosure.ai').status, 'fail');
  assert.equal(contentChecks(withClip, { settings, evidence: [] }).find((c) => c.id === 'disclosure.ai').status, 'manual');
  const human = humanChecks({ db, settings: settingsFor(db, { review: { humanOnly: true } }), pkg: withClip, render: {}, recorded: true }).find((c) => c.id === 'human.only');
  assert.equal(human.status, 'pass');
  assert.match(human.detail, /AI clips as labelled B-roll/);
  // Back to the animated visual: the AI labels come off again.
  setSceneClip(db, settings, item.id, { sceneId: pkg0.scenes[1].id, kind: 'visual' });
  const back = currentVersion(db, item.id).package;
  assert.equal(back.disclosures.syntheticVideo, false);
  assert.equal(back.platforms.youtube.containsSyntheticMedia, false);
  assert.doesNotMatch(back.platforms.youtube.description, /Google Veo/);
  // A stock clip replacing an AI clip takes the AI labels off too.
  setSceneClip(db, settings, item.id, { sceneId: pkg0.scenes[1].id, kind: 'ai', assetId: aiId });
  const stockFile = path.join(paths.uploads, `stock-${Date.now()}.mp4`);
  fs.writeFileSync(stockFile, 'not decoded here');
  const stockId = await assetRow(db, 'stock_video', stockFile, { origin: 'pexels', license: 'Pexels License', attribution: 'Video by T on Pexels' });
  applyStockPicks(db, settings, item.id, { [pkg0.scenes[1].id]: stockId });
  const stocked = currentVersion(db, item.id).package;
  assert.equal(stocked.scenes[1].broll.kind, 'stock');
  assert.deepEqual([stocked.disclosures.syntheticVideo, stocked.platforms.youtube.containsSyntheticMedia], [false, false]);
  assert.equal(stocked.platforms.instagram.isAiGenerated, Boolean(stocked.disclosures.syntheticVoice), 'only the (template) synthetic voice still needs the Instagram AI label');
});

test('teleprompter: one sentence at a time, and the start of each new point is marked for a pause', async () => {
  const { prompterLines } = await import('../public/js/views/teleprompter.js');
  const lines = prompterLines({ scenes: [{ narration: 'Notes padh liye. Par yaad kitna hai?' }, { narration: 'Apne notes ko AI quiz bana do.' }, { narration: 'Gemini Notebook kholo! Notes paste karo.' }] });
  assert.deepEqual(lines.map((l) => l.text), ['Notes padh liye.', 'Par yaad kitna hai?', 'Apne notes ko AI quiz bana do.', 'Gemini Notebook kholo!', 'Notes paste karo.']);
  assert.deepEqual(lines.map((l) => l.startsPoint), [false, false, true, true, false]);
  assert.deepEqual(lines.map((l) => l.point), [0, 0, 1, 2, 2]);
});
