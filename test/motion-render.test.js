// Motion cards in a video: the schema (parts on words he says), the Studio action (half or full
// screen), and a real face-first render with one card as a full-screen cutaway and one in the clip
// half of a split point; its pops and buzzes are heard and QC sees that every line fitted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { setBroll, withDisclosures } from '../src/content/presenter.js';
import { onAssetUploaded, setSceneClip, setSceneMotion } from '../src/content/presenter-actions.js';
import { validatePackage } from '../src/content/package-schema.js';
import { renderContent } from '../src/media/render.js';
import { runQc } from '../src/qc/run.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';

const RULES = { type: 'rules', title: 'Test ke rules', items: [{ text: 'Login mat karna' }, { text: 'Account mat banana' }, { text: 'Form submit mat karna', missing: true, tag: 'Likha hi nahi tha' }] };
const TIMELINE = { type: 'timeline', events: [{ date: '18 July', what: 'Tip gayi' }, { date: '28 Sep', what: 'Pata chala' }, { date: '7 Oct', what: 'Police ko bataya' }], gap: { from: 0, to: 2, text: '~2 mahine' } };

test('schema: a motion card needs what it shows; its parts wait for words he says', () => {
  const settings = settingsFor(freshDb());
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const withClip = (broll) => ({ ...base, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, broll } : s)) });
  assert.equal(validatePackage(withClip({ kind: 'motion', motion: RULES })).ok, true);
  assert.equal(validatePackage(withClip({ kind: 'motion' })).ok, false, 'nothing to show');
  const word = base.scenes[1].narration.split(/\s+/)[1];
  assert.equal(validatePackage(withClip({ kind: 'motion', motion: { ...RULES, items: [{ ...RULES.items[0], word }, ...RULES.items.slice(1)] } })).ok, true);
  const off = validatePackage(withClip({ kind: 'motion', motion: { ...TIMELINE, gap: { ...TIMELINE.gap, word: 'zebra' } } }));
  assert.equal(off.ok, false);
  assert.match(JSON.stringify(off.issues), /zebra.*motion card/);
});

test('setSceneMotion: saved with half or full screen; a bad card is refused; it is not set as a plain clip', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Rules', series: 'ai-in-30', pillar: 'news' });
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  addVersion(db, item.id, pkg, { createdBy: 'template' });
  const sceneId = pkg.scenes[1].id;
  assert.throws(() => setSceneMotion(db, settings, item.id, { sceneId, motion: { type: 'rules', title: 'x', items: [{ text: 'only one' }] } }), /not valid/);
  assert.throws(() => setSceneMotion(db, settings, item.id, { sceneId, motion: RULES, show: 'sideways' }), /half the screen or full screen/);
  assert.throws(() => setSceneClip(db, settings, item.id, { sceneId, kind: 'motion' }), /what it shows/);
  setSceneMotion(db, settings, item.id, { sceneId, motion: RULES, show: 'full' });
  const scene = currentVersion(db, item.id).package.scenes[1];
  assert.equal(scene.broll.kind, 'motion');
  assert.equal(scene.broll.motion.items[2].missing, true);
  assert.deepEqual([scene.layout, scene.shot], ['face', 'cutaway']);
});

async function rgbAt(file, t, x, y) {
  const out = path.join(paths.tmp, `px-${Date.now()}-${Math.random().toString(36).slice(2)}.rgb`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  await ffmpeg(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},format=rgb24`, '-f', 'rawvideo', out]);
  const buf = fs.readFileSync(out);
  fs.rmSync(out, { force: true });
  return [0, 1, 2].map((c) => {
    let s = 0;
    for (let i = c; i < buf.length; i += 3) s += buf[i];
    return Math.round(s / (buf.length / 3));
  });
}

test('renders motion cards for real: a full-screen cutaway over his face and one in a split point\'s clip half', { skip: !ffmpegVersion() }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
  // His "camera clip": warm orange, so the dark cards are easy to tell from it.
  const cam = path.join(paths.uploads, `cam-${Date.now()}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xD08040:s=720x1280:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', cam]);
  const item = createContentItem(db, { title: 'Cards', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  let pkg = { ...base, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, shot: 'cutaway' } : i === 2 ? { ...s, layout: 'split' } : s)) };
  pkg = setBroll(pkg, pkg.scenes[1].id, { kind: 'motion', motion: RULES });
  pkg = setBroll(pkg, pkg.scenes[2].id, { kind: 'motion', motion: TIMELINE });
  addVersion(db, item.id, withDisclosures(pkg, {}), { createdBy: 'template' });
  const camId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, privacy_checked, content_id, created_at) VALUES (?, 'presenter_video', ?, 'cam.mp4', ?, 'user_upload', 'owned', 1, 1, ?, ?)", camId, cam, await sha256File(cam), item.id, nowIso());
  onAssetUploaded(db, settings, db.get('SELECT * FROM assets WHERE id = ?', camId));
  await renderContent({ db, secrets: null, settings, contentId: item.id });
  const r = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item.id);
  assert.ok(r, 'the render succeeded');
  const t = JSON.parse(r.timings_json);
  assert.equal(t.layout, 'mixed');
  const [cut, split] = [t.scenes[1], t.scenes[2]];
  assert.deepEqual([cut.clip, cut.motion, cut.shot], ['motion', 'rules', 'cutaway']);
  assert.deepEqual([split.clip, split.motion, split.layout], ['motion', 'timeline', 'split']);
  // The cutaway covers his (orange) face with the card; in the split point he stays on top.
  // The presenter's orange (D08040) has R-B ≈ 144; any card style has R-B < 80 (white → 0, blue → small).
  const covered = await rgbAt(r.video_path, cut.end - 0.6, 540, 1500);
  assert.ok(covered[0] - covered[2] < 80, `the card fills the cutaway (orange would have R-B > 140, got ${covered})`);
  const top = await rgbAt(r.video_path, split.end - 0.6, 540, 200);
  assert.ok(top[0] > 150 && top[2] < 120, `he stays on top in the split point (${top})`);
  assert.equal(t.motionNotes, undefined, 'every line fitted');
  assert.ok(t.sfx >= 1);
  assert.deepEqual(fs.readdirSync(r.dir).filter((f) => /^motion_\d+\.mp4$|^buzz\.wav$/.test(f)), [], 'working files are cleaned up');
  const qc = await runQc({ db, settings, contentId: item.id, recheck: false });
  const checks = JSON.parse(db.get('SELECT checks_json FROM qc_reports WHERE id = ?', qc.qcId).checks_json);
  assert.equal(checks.find((c) => c.id === 'motion.fit')?.status, 'pass');
});
