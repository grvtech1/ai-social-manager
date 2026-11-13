// Post templates in storage: a post remembers the template it was made in, "Auto" picks one that suits the post
// and differs from the last posts, and an edit can never switch a post's template underneath it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createImagePost, getImagePost, listImagePosts, setRender, updateSpec } from '../src/imageposts/store.js';
import { chooseTemplate, prepareImagePost } from '../src/imageposts/generate.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

function writeSlides(id, n) {
  const dir = path.join(paths.media, 'image-posts', id, '20261017T100000Z');
  fs.mkdirSync(dir, { recursive: true });
  return Array.from({ length: n }, (_, i) => {
    const png = path.join(dir, `0${i + 1}.png`);
    const jpg = path.join(dir, `0${i + 1}.jpg`);
    fs.writeFileSync(png, `png ${id} ${i}`);
    fs.writeFileSync(jpg, `jpg ${id} ${i}`);
    return { png, jpg, type: 'x' };
  });
}

test('a post remembers its template; posts made before templates read as classic', () => {
  const db = freshDb('templates-store-1');
  assert.ok(db.all('PRAGMA table_info(image_posts)').some((c) => c.name === 'template'), 'migration adds image_posts.template');
  const made = createImagePost(db, { kind: 'work', title: 'Tricky email', theme: 'email ka professional reply', template: 'mistake' });
  assert.equal(getImagePost(db, made.id).template, 'mistake');
  const old = createImagePost(db, { kind: 'work', title: 'Old style', theme: 'excel' });
  assert.equal(getImagePost(db, old.id).template, 'classic');
  db.run('UPDATE image_posts SET template = NULL WHERE id = ?', old.id);
  assert.equal(getImagePost(db, old.id).template, 'classic');
  assert.deepEqual(listImagePosts(db).map((p) => p.template).sort(), ['classic', 'mistake']);
});

test('Auto picks a template that suits the kind and that the last two posts did not use', () => {
  const db = freshDb('templates-store-2');
  assert.equal(chooseTemplate(db, 'work', 'auto'), 'mistake');
  assert.equal(chooseTemplate(db, 'news', 'auto'), 'newsroom');
  assert.equal(chooseTemplate(db, 'daily', 'auto'), 'chat');
  createImagePost(db, { kind: 'work', title: 'a', theme: 'x', template: 'mistake' });
  assert.equal(chooseTemplate(db, 'work', 'auto'), 'chat');
  createImagePost(db, { kind: 'daily', title: 'b', theme: 'y', template: 'chat' });
  assert.equal(chooseTemplate(db, 'work', 'auto'), 'top3');
  assert.equal(chooseTemplate(db, 'news', 'auto'), 'newsroom');
  // a rejected or failed post does not count
  const r = createImagePost(db, { kind: 'daily', title: 'c', theme: 'z', template: 'top3' });
  db.run("UPDATE image_posts SET state = 'rejected' WHERE id = ?", r.id);
  assert.equal(chooseTemplate(db, 'work', 'auto'), 'top3');
  // a named template is used as it is when it suits the kind
  assert.equal(chooseTemplate(db, 'news', 'quiz'), 'quiz');
  assert.equal(chooseTemplate(db, 'news', null), 'newsroom');
});

test('a template that does not suit the kind is refused when the post is made', () => {
  const db = freshDb('templates-store-3');
  const settings = settingsFor(db);
  assert.throws(() => prepareImagePost(db, settings, { kind: 'work', theme: 'email ka professional reply', template: 'breaking' }), /breaking/);
  assert.throws(() => chooseTemplate(db, 'daily', 'magazine'), /template/);
  const p = prepareImagePost(db, settings, { kind: 'work', theme: 'email ka professional reply', template: 'mistake' });
  assert.equal(p.template, 'mistake');
});

test('the drawn spec carries the post\'s template, and an edit cannot switch it', async () => {
  const db = freshDb('templates-store-4');
  const post = createImagePost(db, { kind: 'work', title: 'Tricky email', theme: 'email', template: 'mistake' });
  const spec = clone(TEMPLATE_SAMPLES.mistake);
  await assert.rejects(setRender(db, post.id, { spec: { ...spec, template: 'chat' }, files: writeSlides(post.id, 4) }), /template/);
  const stored = await setRender(db, post.id, { spec, files: writeSlides(post.id, 4) });
  assert.equal(stored.spec.template, 'mistake');
  const edited = updateSpec(db, post.id, { ...spec, template: 'classic', slides: spec.slides.map((s, i) => (i === 0 ? { ...s, hook: 'Gusse wala email? *Aise* jawab do' } : s)) });
  assert.equal(edited.spec.template, 'mistake');
  assert.equal(edited.spec.slides[0].hook, 'Gusse wala email? *Aise* jawab do');
});
