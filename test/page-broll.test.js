// Page B-roll in a video: the scene's clip is a real web page (captured once) with the lines he
// talks about highlighted as he says them. Schema, the Studio action, the render (split clip half,
// full-screen cutaway, no presenter) and QC (privacy look, highlights not on the page).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter, setBroll, withDisclosures } from '../src/content/presenter.js';
import { onAssetUploaded, setSceneClip, setScenePage } from '../src/content/presenter-actions.js';
import { validatePackage } from '../src/content/package-schema.js';
import { renderContent, sceneLayouts } from '../src/media/render.js';
import { runQc } from '../src/qc/run.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';

// A captured page: white, with dark bars where its words are (so a highlight shows yellow on the gaps).
const WORDS = [
  ['Claude', 40, 60, 70, 24, 0], ['submitted', 120, 60, 110, 24, 0], ['a', 240, 60, 14, 24, 0], ['fake', 264, 60, 50, 24, 0], ['tip', 324, 60, 36, 24, 0],
  ['The', 40, 120, 40, 22, 1], ['tip', 90, 120, 36, 22, 1], ['was', 136, 120, 44, 22, 1], ['flagged', 190, 120, 80, 22, 1], ['as', 280, 120, 24, 22, 1], ['spam.', 314, 120, 60, 22, 1],
];
const META = {
  url: 'https://example.com/news/claude-tip', finalUrl: 'https://www.example.com/news/claude-tip', title: 'Claude submitted a fake tip',
  css: { w: 450, h: 300 }, scale: 2, y0: 0, docHeight: 1200, truncated: false, words: WORDS,
  blocks: [[30, 50, 380, 40], [30, 110, 380, 40]], images: [], fields: [], pii: [],
};
// The same page with a tip form under it: a text box and its Submit button.
const FORM = { ...META, css: { w: 450, h: 300 }, fields: [[40, 160, 360, 80, 'textarea', false]], buttons: [[40, 250, 90, 30, 'Submit']] };

async function pageStill(db, { contentId = null, checked = false, meta = META } = {}) {
  fs.mkdirSync(path.join(paths.uploads, 'pages'), { recursive: true });
  const bars = WORDS.map(([, x, y, w, h]) => `<rect x="${x * 2}" y="${(y + 5) * 2}" width="${w * 2}" height="${(h - 10) * 2}" fill="#111"/>`).join('');
  const file = path.join(paths.uploads, 'pages', `still-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
  fs.writeFileSync(file, new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#fff"/>${bars}</svg>`).render().asPng());
  const id = newId('ast');
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
          VALUES (?, 'page_still', ?, 'example.com (2026-10-15).png', ?, 'web_capture', '', 'Example — https://www.example.com/news/claude-tip', 'quoted', 'Screenshot of a public web page', '["youtube","instagram","facebook"]', 0, 0, ?, ?, ?, ?)`,
  id, file, await sha256File(file), checked ? 1 : 0, contentId, nowIso(), JSON.stringify(meta));
  return id;
}

const pageBroll = (assetId, extra = {}) => ({ kind: 'page', assetId, page: { marks: [{ text: 'The tip was flagged as spam' }], stamps: [{ text: 'Spam folder', kind: 'ok' }], ...extra } });

test('schema: a page clip needs its capture; its spoken words must be in the narration; limits hold', () => {
  const settings = { ...settingsFor(freshDb()) };
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const withPage = (broll) => ({ ...base, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, broll } : s)) });
  assert.equal(validatePackage(withPage(pageBroll('ast_x'))).ok, true);
  assert.equal(validatePackage(withPage({ kind: 'page', page: { marks: [{ text: 'The tip was flagged' }] } })).ok, false, 'no capture');
  assert.equal(validatePackage(withPage({ kind: 'page', assetId: 'ast_x' })).ok, false, 'nothing to show');
  const word = base.scenes[1].narration.split(/\s+/)[1];
  assert.equal(validatePackage(withPage(pageBroll('ast_x', { marks: [{ text: 'The tip was flagged', word }] }))).ok, true, 'a highlight timed on a word he says');
  const bad = validatePackage(withPage(pageBroll('ast_x', { marks: [{ text: 'The tip was flagged', word: 'zebra' }] })));
  assert.equal(bad.ok, false);
  assert.match(JSON.stringify(bad.issues), /not in this point's narration/);
  assert.equal(validatePackage(withPage(pageBroll('ast_x', { marks: Array.from({ length: 5 }, () => ({ text: 'The tip' })) }))).ok, false, 'at most 4 highlights');
  assert.equal(validatePackage(withPage(pageBroll('ast_x', { stamps: [{ text: 'x', kind: 'maybe' }] }))).ok, false, 'stamp kinds: ok, no, warn');
  // A re-creation alone (typing into a field, a button pressed) is a page clip too; its words are his.
  assert.equal(validatePackage(withPage({ kind: 'page', assetId: 'ast_x', page: { type: { field: 0, text: 'I saw someone' }, click: { text: 'Submit', stamp: { text: 'Submitted' } } } })).ok, true);
  const offWord = validatePackage(withPage({ kind: 'page', assetId: 'ast_x', page: { type: { field: 0, text: 'I saw someone', word: 'zebra' } } }));
  assert.equal(offWord.ok, false);
  assert.match(JSON.stringify(offWord.issues), /zebra.*not in this point's narration/);
  assert.equal(validatePackage(withPage({ kind: 'page', assetId: 'ast_x', page: { type: { field: 0, text: 'x' } } })).ok, false, 'typed text of at least 2 letters');
});

test('setBroll keeps the page spec; back to the visual drops it', () => {
  const settings = settingsFor(freshDb());
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  const id = pkg.scenes[1].id;
  const withPage = setBroll(pkg, id, pageBroll('ast_x'));
  assert.deepEqual(withPage.scenes[1].broll.page.marks, [{ text: 'The tip was flagged as spam' }]);
  assert.equal(setBroll(withPage, id, { kind: 'visual' }).scenes[1].broll, undefined);
});

test('setScenePage: only a captured page; every highlight must be on it; saves, renders, takes AI labels off', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Tip', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  addVersion(db, item.id, { ...base, scenes: base.scenes.map((s, i) => (i === 2 ? { ...s, role: 'demo' } : s)) }, { createdBy: 'template' });
  const pkg0 = currentVersion(db, item.id).package;
  const stillId = await pageStill(db, { contentId: item.id });
  const notStill = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, created_at) VALUES (?, 'stock_video', 'x.mp4', 'x.mp4', 'h', 'pexels', 'licensed', ?)", notStill, nowIso());
  assert.throws(() => setScenePage(db, settings, item.id, { sceneId: pkg0.scenes[1].id, assetId: notStill, page: { marks: [{ text: 'The tip' }] } }), /page still|captured page/i);
  assert.throws(() => setScenePage(db, settings, item.id, { sceneId: pkg0.scenes[1].id, assetId: stillId, page: { marks: [{ text: 'not on that page' }] } }), /not on the page.*not on that page/s);
  const r = setScenePage(db, settings, item.id, { sceneId: pkg0.scenes[2].id, assetId: stillId, page: { marks: [{ text: 'the TIP was “flagged” as spam' }], stamps: [{ text: 'Spam folder', kind: 'ok' }] } });
  assert.equal(r.queued, true, 'a demo point may show a real page');
  const saved = currentVersion(db, item.id).package.scenes[2].broll;
  assert.equal(saved.kind, 'page');
  assert.equal(saved.assetId, stillId);
  assert.equal(saved.page.marks[0].text, 'the TIP was “flagged” as spam');
  assert.equal(currentVersion(db, item.id).package.disclosures.syntheticVideo, false);
  assert.throws(() => setSceneClip(db, settings, item.id, { sceneId: pkg0.scenes[1].id, kind: 'page', assetId: stillId }), /highlight/i, 'a page clip is set with what it highlights');
  // Typing and a click: only into a field and on a button the capture has.
  const formId = await pageStill(db, { contentId: item.id, meta: FORM });
  assert.throws(() => setScenePage(db, settings, item.id, { sceneId: pkg0.scenes[2].id, assetId: formId, page: { type: { field: 3, text: 'I saw someone' } } }), /form field is not on the captured page/);
  assert.throws(() => setScenePage(db, settings, item.id, { sceneId: pkg0.scenes[2].id, assetId: formId, page: { click: { text: 'Pay now' } } }), /"Pay now" is not on the page/);
  const typed = setScenePage(db, settings, item.id, { sceneId: pkg0.scenes[2].id, assetId: formId, page: { type: { field: 0, text: 'I saw someone' }, click: { text: 'submit', stamp: { text: 'Submitted', kind: 'warn' } } } });
  assert.equal(typed.queued, true);
  assert.deepEqual(currentVersion(db, item.id).package.scenes[2].broll.page.click, { text: 'submit', stamp: { text: 'Submitted', kind: 'warn' } });
});

test('layout: a page clip plays split beside the face (it moves), like a screen recording', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const stillId = await pageStill(db);
  const pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId: 'ast_cam' });
  const withPage = setBroll(pkg, pkg.scenes[1].id, pageBroll(stillId));
  assert.equal(sceneLayouts(db, settings, withPage)[1], 'split');
});

async function lumaRgbAt(file, t, x, y) {
  const out = path.join(paths.tmp, `px-${Date.now()}-${Math.random().toString(36).slice(2)}.rgb`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  // A 16×16 patch, averaged (a 1×1 crop is not possible in 4:2:0 video).
  await ffmpeg(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},format=rgb24`, '-f', 'rawvideo', out]);
  const buf = fs.readFileSync(out);
  fs.rmSync(out, { force: true });
  const avg = [0, 1, 2].map((c) => {
    let sum = 0;
    for (let i = c; i < buf.length; i += 3) sum += buf[i];
    return Math.round(sum / (buf.length / 3));
  });
  return avg;
}

test('renders a page clip for real: split under a photo, then full screen in a face-first camera video; QC asks for the privacy look', { skip: !ffmpegVersion() }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const photo = path.join(paths.uploads, `face-${Date.now()}.png`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x8899aa:s=900x1200', '-frames:v', '1', photo]);
  const photoId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, privacy_checked, created_at) VALUES (?, 'presenter_photo', ?, 'me.png', ?, 'user_upload', 'owned', 1, 1, ?)", photoId, photo, await sha256File(photo), nowIso());
  const item = createContentItem(db, { title: 'Tip', series: 'ai-in-30', pillar: 'news' });
  const stillId = await pageStill(db, { contentId: item.id });
  let pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'photo', assetId: photoId });
  pkg = setBroll(pkg, pkg.scenes[1].id, pageBroll(stillId, { marks: [{ text: 'The tip was flagged as spam' }, { text: 'not on this page' }] }));
  addVersion(db, item.id, pkg, { createdBy: 'template' });
  await renderContent({ db, secrets: null, settings, contentId: item.id });
  const r = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item.id);
  const t = JSON.parse(r.timings_json);
  assert.equal(t.layout, 'split');
  const scene = t.scenes[1];
  assert.equal(scene.clip, 'page');
  assert.deepEqual(t.pageNotes, [{ sceneId: scene.sceneId, missing: ['not on this page'] }]);
  // The page card fills the clip half: white at the card's middle, from start to end of the point.
  const presH = Math.round(settings.presenter.presenterHeight / 2) * 2;
  const [cr, cg, cb] = await lumaRgbAt(r.video_path, scene.end - 0.3, 540, presH + 700);
  assert.ok(cr > 200 && cg > 200 && cb > 200, `the page card is on screen (${cr},${cg},${cb})`);
  const assets = JSON.parse(r.assets_json);
  assert.ok(assets.some((a) => a.kind === 'page_still' && a.usage_rights === 'quoted'));
  const qc = await runQc({ db, settings, contentId: item.id, recheck: false });
  const checks = JSON.parse(db.get('SELECT checks_json FROM qc_reports WHERE id = ?', qc.qcId).checks_json);
  assert.equal(checks.find((c) => c.id === 'privacy.media').status, 'fail', 'a captured page needs his privacy look');
  assert.equal(checks.find((c) => c.id === 'pages.highlights')?.status, 'warn');
  assert.match(checks.find((c) => c.id === 'pages.highlights').detail, /not on this page/);
  db.run('UPDATE assets SET privacy_checked = 1 WHERE id = ?', stillId);
  const qc2 = await runQc({ db, settings, contentId: item.id, recheck: false });
  const checks2 = JSON.parse(db.get('SELECT checks_json FROM qc_reports WHERE id = ?', qc2.qcId).checks_json);
  assert.equal(checks2.find((c) => c.id === 'privacy.media').status, 'pass');

  // Face-first camera video: point 2 is a full-screen cutaway of the page, point 3 the page split.
  const settings2 = settingsFor(db, { review: { humanOnly: true } });
  const cam = path.join(paths.uploads, `cam-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x223344:s=720x1280:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', cam]);
  const item2 = createContentItem(db, { title: 'Tip 2', series: 'ai-in-30', pillar: 'news' });
  const still2 = await pageStill(db, { contentId: item2.id, checked: true, meta: FORM });
  const tokens = packageFromIdea(getIdea('token-basics'), settings2);
  let pkg2 = { ...tokens, scenes: tokens.scenes.map((s, i) => (i === 1 ? { ...s, shot: 'cutaway' } : s)) };
  pkg2 = setBroll(pkg2, pkg2.scenes[1].id, pageBroll(still2, { type: { field: 0, text: 'I saw someone there' }, click: { text: 'Submit' } }));
  pkg2 = setBroll(pkg2, pkg2.scenes[2].id, pageBroll(still2, { marks: [{ text: 'Claude submitted a fake tip' }], stamps: [] }));
  addVersion(db, item2.id, withDisclosures(pkg2, {}), { createdBy: 'template' });
  const camId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, privacy_checked, content_id, created_at) VALUES (?, 'presenter_video', ?, 'cam.mp4', ?, 'user_upload', 'owned', 1, 1, ?, ?)", camId, cam, await sha256File(cam), item2.id, nowIso());
  onAssetUploaded(db, settings2, db.get('SELECT * FROM assets WHERE id = ?', camId));
  await renderContent({ db, secrets: null, settings: settings2, contentId: item2.id });
  const r2 = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item2.id);
  const v = (await probe(r2.video_path)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height], [1080, 1920]);
  const t2 = JSON.parse(r2.timings_json);
  assert.equal(t2.layout, 'mixed');
  const [cut, split] = [t2.scenes[1], t2.scenes[2]];
  assert.equal(cut.clip, 'page');
  assert.equal(cut.shot, 'cutaway');
  assert.equal(split.layout, 'split');
  // The cutaway covers the face: the page card is white where his (dark) clip would show.
  const [fr, fg, fb] = await lumaRgbAt(r2.video_path, cut.end - 0.25, 540, 900);
  assert.ok(fr > 200 && fg > 200 && fb > 200, `the page fills the screen during the cutaway (${fr},${fg},${fb})`);
  assert.ok(t2.sfx >= 1, 'a whoosh as the page comes in');
  assert.ok(t2.pageSounds.keys >= 1 && t2.pageSounds.clicks >= 1, `typing ticks and clicks are heard (${JSON.stringify(t2.pageSounds)})`);
  assert.deepEqual(fs.readdirSync(r2.dir).filter((f) => /\.wav$|^page_\d+\.mp4$/.test(f)), [], 'its sound effects and page clips are cleaned up after the render');
  assert.ok(fs.existsSync(path.join(r2.dir, 'voice_16k.flac')), 'the voice alone is kept for the critic');
});
