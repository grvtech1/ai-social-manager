// Pictures in image posts come only from the app's own assets, by id: his creator cut-out (the right kind, inside
// data/uploads) and his screenshots (checked for personal details before the post can be approved). No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { nowIso } from '../src/core/util.js';
import { svgToPng } from '../src/media/slides.js';
import { creatorFor, shotsFor, imageInfo } from '../src/imageposts/media.js';
import { createImagePost, setRender, approveImagePost, getImagePost } from '../src/imageposts/store.js';

const db = freshDb('imageposts-media');

function png(name, w, h) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, name);
  fs.writeFileSync(file, svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 3}" r="${w / 5}" fill="#C68642"/></svg>`));
  return file;
}

function asset(id, kind, file, { meta = null, privacy = 0 } = {}) {
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
    VALUES (?, ?, ?, 'x.png', 'x', 'user_upload', '', '', 'owned', '', '["youtube","instagram"]', 1, 0, ?, NULL, ?, ?)`, id, kind, file, privacy, nowIso(), meta ? JSON.stringify(meta) : null);
}

test('his creator photo is used only when it is a creator cut-out inside data/uploads with a face position', () => {
  const file = png('me-cutout.png', 300, 600);
  asset('ast_creator01', 'creator_cutout', file, { meta: { face: { cx: 150, cy: 200, h: 140 } } });
  asset('ast_wrongkind1', 'presenter_photo', file, { meta: { face: { cx: 150, cy: 200, h: 140 } } });
  asset('ast_noface0001', 'creator_cutout', file);
  const outside = path.join(paths.data, 'elsewhere.png');
  fs.copyFileSync(file, outside);
  asset('ast_outside001', 'creator_cutout', outside, { meta: { face: { cx: 150, cy: 200, h: 140 } } });

  const use = (assetId, onCover = true) => creatorFor(db, settingsFor(db, { imagePosts: { creator: { assetId, onCover } } }));
  const c = use('ast_creator01');
  assert.deepEqual({ w: c.width, h: c.height, mime: c.mime, face: c.face, onCover: c.onCover }, { w: 300, h: 600, mime: 'image/png', face: { cx: 150, cy: 200, h: 140 }, onCover: true });
  assert.equal(use('ast_creator01', false).onCover, false);
  assert.equal(c.aiMade, false);
  asset('ast_aiphoto001', 'creator_cutout', file, { meta: { face: { cx: 150, cy: 200, h: 140 }, aiMade: true } });
  assert.equal(use('ast_aiphoto001').aiMade, true);
  assert.equal(use('ast_wrongkind1'), null, 'his AI presenter photo is never used');
  assert.equal(use('ast_noface0001'), null);
  assert.equal(use('ast_outside001'), null, 'only files the app stores in data/uploads');
  assert.equal(creatorFor(db, settingsFor(db, { imagePosts: { creator: { assetId: null, onCover: true } } })), null);
});

test('screenshots are found by id; a missing one stops the render with a clear message', () => {
  const file = png('shot-a.png', 400, 860);
  asset('ast_shotaaaa01', 'screenshot', file, { privacy: 1 });
  const spec = { slides: [{ type: 'cover' }, { type: 'shot', assetId: 'ast_shotaaaa01' }, { type: 'cta' }] };
  const shots = shotsFor(db, spec);
  // a screenshot (not a photo, not AI-made); photos and news cut-outs are covered in imageposts-templates-render
  assert.deepEqual({ ...shots.ast_shotaaaa01, file: undefined }, { file: undefined, ...imageInfo(file), privacyChecked: true, photo: false, aiMade: false });
  assert.throws(() => shotsFor(db, { slides: [{ type: 'shot', assetId: 'ast_notthere01' }] }), /gone/);
});

test('a post with an unchecked screenshot cannot be approved until he ticks it', async () => {
  const file = png('shot-b.png', 400, 860);
  asset('ast_shotbbbb01', 'screenshot', file, { privacy: 0 });
  const spec = {
    kind: 'work', language: 'hinglish', title: 'Meeting notes',
    slides: [
      { type: 'cover', badge: 'OFFICE HACK', hook: 'Meeting ke *notes* 2 minute mein', sub: null },
      { type: 'shot', assetId: 'ast_shotbbbb01', heading: 'Aisa dikhta hai', caption: null },
      { type: 'prompt', label: 'Copy karo', prompt: 'Is meeting ka 5 point summary banao, owner aur deadline ke saath.', note: null },
      { type: 'cta', headline: 'Save karo', sub: null },
    ],
    caption: 'Meeting notes ka sabse aasaan tareeka, prompt slide 3 par.',
    hashtags: ['#AI'], sources: [],
  };
  const post = createImagePost(db, { kind: 'work', title: 'Meeting notes', theme: 'meeting notes' });
  const dir = path.join(paths.media, 'image-posts', post.id, 'r1');
  fs.mkdirSync(dir, { recursive: true });
  const files = [1, 2, 3, 4].map((i) => {
    const p = path.join(dir, `0${i}.png`);
    const j = path.join(dir, `0${i}.jpg`);
    fs.writeFileSync(p, `png ${i}`);
    fs.writeFileSync(j, `jpg ${i}`);
    return { png: p, jpg: j, type: 'x' };
  });
  await setRender(db, post.id, { spec, files, renderDir: dir });
  await assert.rejects(approveImagePost(db, post.id), /not checked for personal details/);
  db.run('UPDATE assets SET privacy_checked = 1 WHERE id = ?', 'ast_shotbbbb01');
  await approveImagePost(db, post.id);
  assert.equal(getImagePost(db, post.id).state, 'approved');
});
