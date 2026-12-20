// A5 step 1: the files-only check of an imported carousel. Synthetic pictures only; no database, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildImportManifest } from '../src/imageposts/import-manifest.js';
import { flatPng, minimalJpeg, pngFromRaw, rawSize, t4Post, t4WithPhoto, writeArt } from './import-fixture.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const scratch = () => fs.mkdtempSync(path.join(process.env.TEMP ?? os.tmpdir(), 'a5-manifest-'));
const codes = (r) => r.errors.map((e) => e.code);

test('T4: nine slides plus the Sources slide resolve to ten pictures, in order, with their hashes', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const r = await buildImportManifest({ post: t4Post(), art });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.manifest.slides.length, 10);
  assert.deepEqual(r.manifest.slides.map((s) => s.type).slice(7), ['point', 'sources', 'cta']);
  assert.equal(r.manifest.slides[8].type, 'sources');
  assert.match(r.manifest.slides[0].pngSha, /^[0-9a-f]{64}$/);
  assert.match(r.manifest.slides[0].jpgSha, /^[0-9a-f]{64}$/);
  assert.equal(r.manifest.slides[3].caption, 'Picture 4');
  assert.deepEqual(r.manifest.slides[0].sourceIds, []);
  assert.deepEqual(r.manifest.slides[1].sourceIds, ['s1']);
  assert.match(r.manifest.payloadDigest, /^[0-9a-f]{64}$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nine pictures for ten slides: slide_count_mismatch says the Sources slide counts', async () => {
  const dir = scratch();
  const r = await buildImportManifest({ post: t4Post(), art: writeArt(dir, 9) });
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['slide_count_mismatch']);
  assert.match(r.errors[0].detail, /9 pictures for 10 slides.*Sources/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('slide 5 shows a fourth item, "grocery", that its text does not: a flag, the art stays', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  art[4] = { ...art[4], visible: ['milk', 'bread', 'eggs', 'grocery'] };
  const r = await buildImportManifest({ post: t4Post(), art });
  assert.equal(r.ok, true);
  assert.deepEqual(r.flags, [{ code: 'untracked_item', slide: 5, item: 'grocery', detail: 'Slide 5 shows "grocery", which is not in this slide\'s text.' }]);
  assert.equal(r.manifest.slides[4].png, art[4].png, 'the art is kept as it is');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a bad last PNG: bad_png on slide 10, no manifest', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const whole = fs.readFileSync(art[9].png);
  fs.writeFileSync(art[9].png, whole.subarray(0, whole.length - 20)); // cut off before the end marker
  const r = await buildImportManifest({ post: t4Post(), art });
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => [e.code, e.slide]), [['bad_png', 10]]);
  assert.equal(r.manifest, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a PNG with a wrong size or a broken checksum is bad_png', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const png = fs.readFileSync(art[2].png);
  png[100] ^= 0xff; // inside the picture data
  fs.writeFileSync(art[2].png, png);
  fs.writeFileSync(art[3].png, flatPng([1, 2, 3]).subarray(0, 8)); // only the signature
  const r = await buildImportManifest({ post: t4Post(), art });
  assert.deepEqual(r.errors.map((e) => [e.code, e.slide]), [['bad_png', 3], ['bad_png', 4]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a JPEG cut short (interrupted encoding) or missing is jpg_incomplete', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const whole = fs.readFileSync(art[5].jpg);
  fs.writeFileSync(art[5].jpg, whole.subarray(0, whole.length - 2)); // no end marker
  fs.rmSync(art[6].jpg);
  const r = await buildImportManifest({ post: t4Post(), art });
  assert.deepEqual(r.errors.map((e) => [e.code, e.slide]), [['jpg_incomplete', 6], ['jpg_incomplete', 7]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a file that changed after the check is source_changed, for that slide only', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const first = await buildImportManifest({ post: t4Post(), art });
  fs.writeFileSync(art[2].png, flatPng([9, 9, 9]));
  const again = await buildImportManifest({ post: t4Post(), art, expected: first.manifest });
  assert.deepEqual(again.errors.map((e) => [e.code, e.slide]), [['source_changed', 3]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('one changed final PNG changes only that slide\'s hash (and the digest)', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const a = await buildImportManifest({ post: t4Post(), art });
  fs.writeFileSync(art[6].png, flatPng([5, 6, 7]));
  const b = await buildImportManifest({ post: t4Post(), art });
  const changed = a.manifest.slides.flatMap((s, i) => (s.pngSha !== b.manifest.slides[i].pngSha ? [i + 1] : []));
  assert.deepEqual(changed, [7]);
  assert.deepEqual(a.manifest.slides.map((s) => s.jpgSha), b.manifest.slides.map((s) => s.jpgSha));
  assert.notEqual(a.manifest.payloadDigest, b.manifest.payloadDigest);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a web address as a picture path is network_forbidden and nothing is read', async () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  art[0] = { ...art[0], png: 'https://example.com/1.png' };
  art[1] = { ...art[1], jpg: '\\\\server\\share\\2.jpg' };
  const r = await buildImportManifest({ post: t4Post(), art });
  assert.deepEqual(r.errors.map((e) => [e.code, e.slide]), [['network_forbidden', 1], ['network_forbidden', 2]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an invalid post is post_invalid with the app\'s own reasons', async () => {
  const dir = scratch();
  const r = await buildImportManifest({ post: { ...t4Post(), sources: [] }, art: writeArt(dir, 10) });
  assert.deepEqual(codes(r), ['post_invalid']);
  assert.match(r.errors[0].detail, /needs at least one source/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the same pictures give the same digest wherever the files lie', async () => {
  const [d1, d2] = [scratch(), scratch()];
  const a = await buildImportManifest({ post: t4Post(), art: writeArt(d1, 10) });
  const b = await buildImportManifest({ post: t4Post(), art: writeArt(d2, 10) });
  assert.equal(a.manifest.payloadDigest, b.manifest.payloadDigest);
  for (const d of [d1, d2]) fs.rmSync(d, { recursive: true, force: true });
});

// Walks the real import statements from the module and fails on anything that opens a database, reads the config
// (data folder) or can reach the network.
test('the files-only check never reaches config.js, db/, node:sqlite or the network', () => {
  const FORBIDDEN_NODE = /^node:(sqlite|http|https|http2|net|tls|dns|dgram|child_process)$/;
  const seen = new Set();
  const offenders = [];
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8');
    const specs = [...text.matchAll(/\bfrom\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    for (const spec of specs) {
      if (FORBIDDEN_NODE.test(spec)) offenders.push(`${path.basename(file)} imports ${spec}`);
      if (!spec.startsWith('.')) continue;
      const next = path.resolve(path.dirname(file), spec);
      const rel = path.relative(path.join(HERE, '..', 'src'), next).split(path.sep).join('/');
      if (rel === 'config.js' || rel.startsWith('db/')) offenders.push(`${path.basename(file)} imports ${rel}`);
      walk(next);
    }
    if (/\bfetch\(|XMLHttpRequest|WebSocket\(/.test(text)) offenders.push(`${path.basename(file)} can call the network`);
  };
  walk(path.join(HERE, '..', 'src', 'imageposts', 'import-manifest.js'));
  assert.deepEqual(offenders, []);
  assert.ok(seen.size >= 5, `walked ${seen.size} files`);
  assert.ok([...seen].some((f) => f.endsWith('slides.js')), 'it uses the pure slides module');
});

test('minimalJpeg fixture is what the app reads as a 1080 x 1350 JPEG', async () => {
  const { imageInfo } = await import('../src/imageposts/image-info.js');
  const dir = scratch();
  const file = path.join(dir, 'x.jpg');
  fs.writeFileSync(file, minimalJpeg(1));
  assert.deepEqual(imageInfo(file), { width: 1080, height: 1350, mime: 'image/jpeg' });
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- fix pass: hostile paths, hostile files, a missing entry, a wrong earlier check ----
test('paths that turn into a network or device path are network_forbidden, before and after resolving', () => {
  const dir = scratch();
  const evil = ['\\/evil.host/share/x.png', '/\\evil.host\\share\\x.png', '\\/./pipe/x', '//evil.host/share/x.png', '\\\\evil.host\\share\\x.png', 'file:///C:/x.png', 'data:image/png;base64,AAAA', 'ftp://h/x.png'];
  for (const bad of evil) {
    const art = writeArt(dir, 10);
    art[2] = { ...art[2], png: bad };
    const r = buildImportManifest({ post: t4Post(), art });
    assert.deepEqual(r.errors.map((e) => [e.code, e.slide]), [['network_forbidden', 3]], bad);
  }
  const art = writeArt(dir, 10); // a drive-letter path is a local file, not a scheme
  assert.equal(buildImportManifest({ post: t4Post(), art: art.map((a) => ({ ...a, png: path.resolve(a.png) })) }).ok, true);
  const photo = t4WithPhoto(dir);
  photo.assets.photo.file = '\\/evil.host/share/p.png';
  assert.deepEqual(buildImportManifest({ post: photo, art }).errors.map((e) => e.code), ['network_forbidden']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a huge file, a picture that unpacks bigger or shorter than its header says, or an oversize header is bad_png', () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  fs.truncateSync(art[0].png, 41 * 1024 * 1024); // valid PNG followed by zeros: over the 40 MB cap
  fs.writeFileSync(art[1].png, pngFromRaw(Buffer.alloc(rawSize() + 5_000_000))); // unpacks 5 MB too big
  fs.writeFileSync(art[2].png, pngFromRaw(Buffer.alloc(rawSize() - 10))); // a short stream
  fs.writeFileSync(art[3].png, pngFromRaw(Buffer.alloc(10), 20000, 20000)); // a header far past the slide size
  const r = buildImportManifest({ post: t4Post(), art });
  assert.deepEqual(r.errors.map((e) => [e.code, e.slide]), [['bad_png', 1], ['bad_png', 2], ['bad_png', 3], ['bad_png', 4]]);
  assert.match(r.errors[0].detail, /too big/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a photo gets the same care as a slide: cut-off, oversize header and a cut-off JPEG are bad_asset', () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const whole = flatPng([10, 20, 30]);
  const cases = [['cut-off PNG', 'p.png', whole.subarray(0, whole.length - 20)], ['9000 px PNG', 'p.png', pngFromRaw(Buffer.alloc(10), 9000, 9000)], ['cut-off JPEG', 'p.jpg', minimalJpeg(1).subarray(0, 20)]];
  for (const [name, file, bytes] of cases) {
    const post = t4WithPhoto(dir, bytes);
    post.assets.photo.file = path.join(dir, file);
    fs.writeFileSync(post.assets.photo.file, bytes);
    assert.deepEqual(buildImportManifest({ post, art }).errors.map((e) => e.code), ['bad_asset'], name);
  }
  const ok = buildImportManifest({ post: t4WithPhoto(dir), art });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a missing or empty art entry is a plain refusal, not a crash', () => {
  const dir = scratch();
  for (const entry of [null, undefined, {}, { png: 5, jpg: null }, 'x.png']) {
    const art = writeArt(dir, 10);
    art[4] = entry;
    const r = buildImportManifest({ post: t4Post(), art });
    assert.equal(r.ok, false);
    assert.ok(r.errors.every((e) => typeof e.code === 'string' && e.slide === 5), JSON.stringify(entry));
  }
  assert.equal(buildImportManifest({ post: t4Post(), art: null }).errors[0].code, 'slide_count_mismatch');
  assert.equal(buildImportManifest({ post: null, art: [] }).errors[0].code, 'post_invalid');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an earlier check that is not a manifest, or has another count or digest, proves nothing: source_changed', () => {
  const dir = scratch();
  const art = writeArt(dir, 10);
  const first = buildImportManifest({ post: t4Post(), art });
  const same = buildImportManifest({ post: t4Post(), art, expected: first.manifest });
  assert.equal(same.ok, true);
  for (const bad of [{}, { slides: 'x' }, { slides: first.manifest.slides.slice(0, 9), payloadDigest: first.manifest.payloadDigest }, { ...first.manifest, payloadDigest: 'f'.repeat(64) }]) {
    const r = buildImportManifest({ post: t4Post(), art, expected: bad });
    assert.ok(r.errors.some((e) => e.code === 'source_changed'), JSON.stringify(Object.keys(bad)));
  }
  const edited = buildImportManifest({ post: { ...t4Post(), title: 'A different title' }, art, expected: first.manifest });
  assert.deepEqual(edited.errors.map((e) => e.code), ['source_changed'], 'same pictures, other text');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the public manifest keeps hashes and captions and drops local paths and the duplicate post', async () => {
  const { publicManifest } = await import('../src/imageposts/import-manifest.js');
  const dir = scratch();
  const r = buildImportManifest({ post: t4WithPhoto(dir), art: writeArt(dir, 10) });
  const pub = publicManifest(r.manifest);
  const text = JSON.stringify(pub);
  assert.ok(!text.includes(dir.replace(/\\/g, '\\\\')) && !text.includes(dir.replace(/\\/g, '/')), 'no local path');
  assert.equal(pub.post, undefined);
  assert.equal(pub.payloadDigest, r.manifest.payloadDigest);
  assert.equal(pub.slides[0].pngSha, r.manifest.slides[0].pngSha);
  assert.equal(pub.assets[0].sha, r.manifest.assets[0].sha);
  assert.equal(pub.slides[0].png, undefined);
  assert.equal(pub.assets[0].file, undefined);
  assert.equal(buildImportManifest({ post: t4WithPhoto(dir), art: writeArt(dir, 10), expected: pub }).ok, true, 'a public manifest still proves nothing changed');
  fs.rmSync(dir, { recursive: true, force: true });
});
