import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem, getItem, reject, verifyIntegrity, packageHash } from '../src/content/store.js';
import { validatePackage } from '../src/content/package-schema.js';
import { packageFromIdea, packageFromNews, skeletonPackage } from '../src/scripting/template.js';
import { loadIdeas, getIdea } from '../src/research/ideas.js';
import { sceneSvg } from '../src/media/slides.js';
import { contentChecks } from '../src/qc/checks.js';
import { heuristicExtract } from '../src/research/extract.js';

test('every idea-bank entry produces a valid package whose slides fit the safe area', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const ideas = loadIdeas();
  assert.ok(ideas.length >= 20, 'idea bank has enough ideas for a month');
  for (const idea of ideas) {
    const pkg = packageFromIdea(idea, settings);
    const v = validatePackage(pkg);
    assert.ok(v.ok, `${idea.id}: ${JSON.stringify(v.issues)}`);
    pkg.scenes.forEach((s, i) => {
      const r = sceneSvg({ visual: s.visual, settings, index: i, total: pkg.scenes.length });
      assert.deepEqual(r.overflow, [], `${idea.id} scene ${i} overflows: ${r.overflow}`);
    });
    // Ideas whose narration depends on a live recording are blocked until it is added — by design.
    const failures = contentChecks(pkg, { settings }).filter((c) => c.status === 'fail' && !(idea.demoEssential && c.id === 'demo.present'));
    assert.deepEqual(failures.map((f) => `${f.id}: ${f.detail}`), [], `${idea.id} has blocking QC failures`);
  }
});

test('approval is bound to the exact version and video; edits revoke it', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Token basics', series: 'ai-in-30', pillar: 'tutorial' });
  const v1 = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const { video } = await fakeRenderAndQc(db, item.id, v1.id);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v1.id, acknowledged: [] }), /acknowledged/);
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: v1.id, acknowledged: ['disclosure.ai'] });
  assert.equal(a.content_hash, v1.content_hash);
  assert.equal(getItem(db, item.id).state, 'approved');
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, created_at, updated_at) VALUES ('p1', ?, 'youtube', ?, ?, 'scheduled', 'publish', ?, ?, ?)", item.id, v1.id, a.id, new Date().toISOString(), new Date().toISOString(), new Date().toISOString());

  const edited = structuredClone(v1.package);
  edited.platforms.youtube.title = 'A different title';
  const v2 = addVersion(db, item.id, edited, { createdBy: 'user' });
  assert.notEqual(v2.content_hash, v1.content_hash);
  const after = getItem(db, item.id);
  assert.equal(after.approved_version_id, null);
  assert.equal(after.state, 'scripted');
  assert.ok(db.get('SELECT revoked_at FROM approvals WHERE id = ?', a.id).revoked_at, 'old approval revoked');
  assert.equal(db.get("SELECT state FROM posts WHERE id = 'p1'").state, 'cancelled', 'scheduled post for the old version cancelled');

  const r = db.get('SELECT * FROM renders WHERE version_id = ?', v1.id);
  fs.appendFileSync(video, 'tampered');
  await assert.rejects(verifyIntegrity(db, v1.id, r), /changed on disk/);
});

test('approval is refused when QC has failures or a newer version exists', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'x', series: 'ai-in-30', pillar: 'tutorial' });
  const v1 = addVersion(db, item.id, packageFromIdea(getIdea('rag-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v1.id, { qcResult: 'fail', checks: [{ id: 'claims.sourced', status: 'fail', label: 'x', group: 'g', detail: '' }] });
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v1.id, acknowledged: [] }), /blocking failures/);
  reject(db, item.id, { reason: 'Needs a clearer example' });
  assert.equal(getItem(db, item.id).state, 'rejected');
  assert.throws(() => reject(db, item.id, { reason: '' }), /reason/);
});

test('package hashing is stable and invalid packages are rejected', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const pkg = packageFromIdea(getIdea('context-window'), settings);
  assert.equal(packageHash(pkg), packageHash(JSON.parse(JSON.stringify(pkg))));
  const broken = structuredClone(pkg);
  broken.claims[0].sourceIds = ['s9'];
  assert.equal(validatePackage(broken).ok, false);
  const noHook = structuredClone(pkg);
  noHook.scenes = noHook.scenes.slice(1);
  assert.equal(validatePackage(noHook).ok, false);
});

test('QC blocks unsourced facts, rumours, hype, placeholders, invented experience and leaked data', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const fails = (pkg) => contentChecks(pkg, { settings }).filter((c) => c.status === 'fail').map((c) => c.id);

  const unsourced = structuredClone(base);
  unsourced.claims[0].sourceIds = [];
  assert.ok(fails(unsourced).includes('claims.sourced'));

  const rumor = structuredClone(base);
  rumor.claims[0].type = 'rumor';
  assert.ok(fails(rumor).includes('claims.rumor'));

  const hype = structuredClone(base);
  hype.scenes[1].narration = 'This guaranteed trick works every time.';
  assert.ok(fails(hype).includes('language.hype'));

  assert.ok(fails(skeletonPackage('My idea', settings)).includes('content.placeholders'));

  const fake = structuredClone(base);
  fake.scenes[2].narration = 'I tested this and my results were amazing.';
  assert.ok(fails(fake).includes('content.no_fake_experience'));

  const leak = structuredClone(base);
  leak.platforms.youtube.description += '\nkey: sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAA';
  assert.ok(fails(leak).includes('privacy.text'));
});

test('news template attributes claims and labels rumours from untrusted feed text', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const vendor = { url: 'https://openai.com/x', publisher: 'OpenAI', title: 'Introducing a new study mode', summary: 'Available today for Plus users in the US.', trust_tier: 'primary', is_vendor: true };
  const x = heuristicExtract(vendor);
  assert.equal(x.claims[0].type, 'vendor_claim');
  assert.match(x.availability, /Available today/);
  const rumor = heuristicExtract({ ...vendor, is_vendor: false, trust_tier: 'reputable', title: 'OpenAI reportedly planning a phone', summary: 'Sources say…' });
  assert.equal(rumor.claims[0].type, 'rumor');
  const ev = [{ id: 'e1', ...vendor, claims: x.claims, open_questions: x.open_questions, published_at: new Date().toISOString(), retrieved_at: new Date().toISOString(), status: 'active' }];
  const general = { ...ev[0], id: 'e2', publisher: 'Reporting outlet', url: 'https://example.com/story', trust_tier: 'reputable' };
  const pkg = packageFromNews({ title: vendor.title }, [general, ...ev], settings);
  assert.ok(validatePackage(pkg).ok);
  assert.match(pkg.scenes[1].narration, /^OpenAI says/);
  assert.equal(pkg.sources.find((s) => s.id === pkg.claims[0].sourceIds[0]).url, vendor.url);
  assert.equal(pkg.timeSensitive, true);
  const checks = contentChecks(pkg, { settings });
  assert.equal(checks.find((c) => c.id === 'content.original_value').status, 'warn', 'template news needs original value');
});
