// Drift test for the vendored reel engine (R3-PORT-1).
// src/reels/engine/** is a byte-exact copy of the outside runner (AI-PopUp-work/reels/_kit3d/runner, v1.3b).
// The rule: fix upstream, then re-copy (node test/engine/sync-from-upstream.mjs). This test fails when
//   1. a vendored file is changed, added or removed here without updating the sha256 manifest in VENDOR.md, or
//   2. the outside runner folder exists and one of its files no longer matches the manifest (the two copies differ).
// Part 2 is skipped when the outside folder is absent (another PC, CI).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = path.join(ROOT, 'src', 'reels', 'engine');
const THREE = path.join(ENGINE, 'vendor', 'three-r186');
const TESTS = path.join(ROOT, 'test', 'engine');
const VENDOR_MD = path.join(ENGINE, 'VENDOR.md');
// files in test/engine that are ours, not copies (listed so the "nothing unlisted" check is exact)
const OUR_TEST_FILES = new Set(['run.mjs', 'preload.mjs', 'sync-from-upstream.mjs', '.gitattributes']);

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).replace(/\\/g, '/')]))
  .sort();

/** the lines between <!-- manifest:NAME --> and <!-- /manifest:NAME --> as arrays of whitespace-split columns */
function section(md, name) {
  const m = new RegExp(`<!-- manifest:${name} -->\\r?\\n([\\s\\S]*?)<!-- /manifest:${name} -->`).exec(md);
  assert.ok(m, `VENDOR.md has no <!-- manifest:${name} --> block`);
  return m[1].split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/));
}
const load = () => {
  assert.ok(fs.existsSync(VENDOR_MD), 'src/reels/engine/VENDOR.md is missing: the engine has not been vendored yet');
  const md = fs.readFileSync(VENDOR_MD, 'utf8');
  const engine = section(md, 'engine').map(([sha, rel]) => ({ sha, rel }));
  const three = section(md, 'three').map(([sha, rel]) => ({ sha, rel }));
  const tests = section(md, 'tests').map(([adapted, upstream, rel]) => ({ adapted, upstream, rel }));
  const written = /^Source: (.+)$/m.exec(md)?.[1].trim(), version = /^Version: (\S+)$/m.exec(md)?.[1];
  // VENDOR.md writes the work folder as "~/..." (no user name in this public repo); REEL_UPSTREAM overrides it
  const source = process.env.REEL_UPSTREAM || (written?.startsWith('~/') ? path.join(os.homedir(), written.slice(2)) : written);
  return { md, engine, three, tests, source, written, version };
};

test('VENDOR.md names the source folder and the version, and states the rule', () => {
  const v = load();
  assert.equal(v.version, 'v1.3b');
  assert.ok(v.written && /_kit3d[\\/]runner$/.test(v.written), `Source line must end with _kit3d/runner, got ${v.written}`);
  assert.doesNotMatch(v.written, /^[A-Za-z]:|^\/Users\/|^\/home\//, 'the Source line holds no user folder: write it as ~/... (this repo is public)');
  assert.match(v.md, /fix upstream in AI-PopUp-work\\reels\\_kit3d\\runner, then re-copy/i);
});

test('every manifest entry is a well-formed sha256 and a relative path with no escape', () => {
  const v = load();
  const all = [...v.engine, ...v.three, ...v.tests.map((t) => ({ sha: t.adapted, rel: t.rel })), ...v.tests.map((t) => ({ sha: t.upstream, rel: t.rel }))];
  const rels = new Set(v.engine.map((e) => e.rel));
  for (const f of ['render.mjs', 'assemble.mjs', 'lint-spec.mjs', 'lib/result.mjs', 'lib/lock.mjs', 'lib/paths.mjs', 'page/engine.js']) assert.ok(rels.has(f), `${f} not in the engine manifest`);
  for (const { sha, rel } of all) {
    assert.match(sha, /^[0-9a-f]{64}$/, `bad sha for ${rel}`);
    assert.ok(!path.isAbsolute(rel) && !rel.split('/').includes('..'), `bad path ${rel}`);
  }
});

test('the docs the app keeps are present: README, CHANGELOG-v1.2-p0, CHANGELOG-v1.3b, AUTHORING, BAR', () => {
  const rels = new Set(load().engine.map((e) => e.rel));
  for (const f of ['README.md', 'CHANGELOG-v1.2-p0.md', 'CHANGELOG-v1.3b.md', 'AUTHORING.md', 'BAR.md']) assert.ok(rels.has(f), `${f} not in the manifest`);
});

test('the third-party licence files are present (three MIT, helvetiker, Poly Haven note)', () => {
  const rels = new Set(load().three.map((e) => e.rel));
  for (const f of ['three/LICENSE', 'fonts/LICENSE', 'SOURCE.txt']) assert.ok(rels.has(f), `${f} not in the three manifest`);
});

test('every engine file on disk matches its sha256 in VENDOR.md', () => {
  const bad = load().engine.filter(({ sha, rel }) => !fs.existsSync(path.join(ENGINE, rel)) || sha256(path.join(ENGINE, rel)) !== sha);
  assert.deepEqual(bad.map((b) => b.rel), [], 'files missing or changed since the copy');
});

test('every three.js vendor file matches its sha256 in VENDOR.md', () => {
  const bad = load().three.filter(({ sha, rel }) => !fs.existsSync(path.join(THREE, rel)) || sha256(path.join(THREE, rel)) !== sha);
  assert.deepEqual(bad.map((b) => b.rel), [], 'files missing or changed since the copy');
});

test('every adapted test file matches the adapted sha256 in VENDOR.md', () => {
  const bad = load().tests.filter(({ adapted, rel }) => !fs.existsSync(path.join(TESTS, rel)) || sha256(path.join(TESTS, rel)) !== adapted);
  assert.deepEqual(bad.map((b) => b.rel), [], 'test files missing or changed since the copy');
});

test('git keeps the copied bytes: a .gitattributes with `* -text` sits in src/reels/engine and test/engine (upstream files have CRLF; a checkout must not change a hash)', () => {
  for (const dir of [ENGINE, TESTS]) {
    const f = path.join(dir, '.gitattributes');
    assert.ok(fs.existsSync(f), `${f} is missing`);
    assert.match(fs.readFileSync(f, 'utf8'), /^\* -text\s*$/m);
  }
});

test('nothing is unlisted: every file under src/reels/engine and test/engine is in the manifest', () => {
  const v = load();
  const listedEngine = new Set([...v.engine.map((e) => e.rel), ...v.three.map((e) => `vendor/three-r186/${e.rel}`), 'VENDOR.md', '.gitattributes']);
  const extraEngine = walk(ENGINE).filter((f) => !listedEngine.has(f));
  assert.deepEqual(extraEngine, [], 'files under src/reels/engine that VENDOR.md does not list');
  const listedTests = new Set(v.tests.map((t) => t.rel));
  const extraTests = walk(TESTS).filter((f) => !listedTests.has(f) && !OUR_TEST_FILES.has(f));
  assert.deepEqual(extraTests, [], 'files under test/engine that VENDOR.md does not list');
});

test('the outside runner (when present) still matches the manifest: same files, same sha256', (t) => {
  const v = load(), upstream = v.source;
  if (!upstream || !fs.existsSync(upstream)) return t.skip(`outside runner folder not found (${upstream}); drift against upstream not checked`);
  const drift = [];
  for (const { sha, rel } of v.engine) {
    const f = path.join(upstream, rel);
    if (!fs.existsSync(f)) drift.push(`${rel}: missing upstream`);
    else if (sha256(f) !== sha) drift.push(`${rel}: upstream differs`);
  }
  for (const { upstream: sha, rel } of v.tests) {
    const f = path.join(upstream, 'test', rel);
    if (!fs.existsSync(f)) drift.push(`test/${rel}: missing upstream`);
    else if (sha256(f) !== sha) drift.push(`test/${rel}: upstream differs`);
  }
  const vendorSrc = path.resolve(upstream, '..', 'vendor-r186');
  if (fs.existsSync(vendorSrc)) {
    for (const { sha, rel } of v.three) {
      const f = path.join(vendorSrc, rel);
      if (!fs.existsSync(f)) drift.push(`vendor/three-r186/${rel}: missing upstream`);
      else if (sha256(f) !== sha) drift.push(`vendor/three-r186/${rel}: upstream differs`);
    }
  }
  assert.deepEqual(drift, [], 'the two copies differ: fix upstream, then re-copy (node test/engine/sync-from-upstream.mjs)');
});
