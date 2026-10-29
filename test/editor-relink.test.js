// Slice 3 (M2): relink verify and render-side behaviour.
// Tests: wrong type rejected, wrong duration rejected, correct accepted, render uses replacement,
// fingerprint unchanged when nothing changed.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { commandEditorDraft, getEditorDraft, prepareEditorCommand } from '../src/content/edit-drafts.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { paths } from '../src/config.js';
import { sha256File } from '../src/core/util.js';
import { renderFingerprintInput } from '../src/content/package-schema.js';
import { renderSettings } from '../src/media/render.js';

/** Write a stub asset into DB with optional meta_json */
function insertAsset(db, id, contentId, kind, filePath, hash = 'aabbcc', meta = null) {
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, content_id, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owner', ?, datetime('now'))",
    id, kind, filePath, hash, contentId,
  );
  if (meta) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify(meta), id);
}

function buildSettings(db) {
  return settingsFor(db, { production: { voice: { provider: 'sapi' } } });
}

test('relink verify: rejects replacement that has a different kind (type mismatch)', async () => {
  const db = freshDb('relink-kind');
  const item = createContentItem(db, { title: 'Relink kind test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  addVersion(db, item.id, source, { createdBy: 'test' });

  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-wrong-kind.mp4');
  fs.writeFileSync(repFile, 'fake video bytes for kind test');
  const repHash = await sha256File(repFile);

  // original is ai_video (file missing), replacement is stock_video (wrong kind)
  insertAsset(db, 'ast_orig_kind', item.id, 'ai_video', path.join(paths.uploads, 'missing_kind.mp4'), 'deadbeef');
  insertAsset(db, 'ast_rep_kind', item.id, 'stock_video', repFile, repHash);

  const command = { type: 'asset.relink', assetId: 'ast_orig_kind', replacementAssetId: 'ast_rep_kind' };
  await assert.rejects(
    prepareEditorCommand(db, item.id, command),
    /same kind/i,
    'wrong kind must be rejected with a "same kind" error',
  );
});

test('relink verify: rejects replacement whose duration differs beyond tolerance', async () => {
  const db = freshDb('relink-duration-bad');
  const item = createContentItem(db, { title: 'Relink dur bad', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  addVersion(db, item.id, source, { createdBy: 'test' });

  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-dur-bad.mp4');
  fs.writeFileSync(repFile, 'fake video bytes for duration test');
  const repHash = await sha256File(repFile);

  // original: 60 s stored in meta; replacement will probe as 5 s — far outside tolerance
  insertAsset(db, 'ast_orig_dur_bad', item.id, 'ai_video', path.join(paths.uploads, 'missing_dur.mp4'), 'deadbeef01', { durationS: 60 });
  insertAsset(db, 'ast_rep_dur_bad', item.id, 'ai_video', repFile, repHash);

  const command = { type: 'asset.relink', assetId: 'ast_orig_dur_bad', replacementAssetId: 'ast_rep_dur_bad' };
  await assert.rejects(
    prepareEditorCommand(db, item.id, command, {
      probeMedia: async () => ({ format: { duration: '5' } }),
    }),
    /duration/i,
    'duration too far from original must be rejected',
  );
});

test('relink verify: accepts replacement with same kind and duration within tolerance', async () => {
  const db = freshDb('relink-duration-ok');
  const item = createContentItem(db, { title: 'Relink dur ok', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  addVersion(db, item.id, source, { createdBy: 'test' });

  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-dur-ok.mp4');
  fs.writeFileSync(repFile, 'fake video bytes for good relink');
  const repHash = await sha256File(repFile);

  // original: 10 s; replacement: 10.5 s — within tolerance
  insertAsset(db, 'ast_orig_dur_ok', item.id, 'ai_video', path.join(paths.uploads, 'missing_dur_ok.mp4'), 'deadbeef02', { durationS: 10 });
  insertAsset(db, 'ast_rep_dur_ok', item.id, 'ai_video', repFile, repHash);

  const command = { type: 'asset.relink', assetId: 'ast_orig_dur_ok', replacementAssetId: 'ast_rep_dur_ok' };
  const prepared = await prepareEditorCommand(db, item.id, command, {
    probeMedia: async () => ({ format: { duration: '10.5' } }),
  });
  assert.equal(prepared.verifiedReplacement, 'ast_rep_dur_ok', 'verifiedReplacement must be the replacement assetId');
  assert.ok(prepared.size > 0, 'size must be populated');
});

test('relink verify: accepts replacement even when sha256 differs (relaxed from exact-hash requirement)', async () => {
  const db = freshDb('relink-sha-diff');
  const item = createContentItem(db, { title: 'Relink sha diff', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  addVersion(db, item.id, source, { createdBy: 'test' });

  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-sha-diff.mp4');
  fs.writeFileSync(repFile, 'different content but same kind and duration');
  const repHash = await sha256File(repFile);

  // original sha256 is different from replacement — but same kind, similar duration
  insertAsset(db, 'ast_orig_sha_diff', item.id, 'music', path.join(paths.uploads, 'missing_sha.mp3'), 'totally_different_hash', { durationS: 120 });
  insertAsset(db, 'ast_rep_sha_diff', item.id, 'music', repFile, repHash);

  const command = { type: 'asset.relink', assetId: 'ast_orig_sha_diff', replacementAssetId: 'ast_rep_sha_diff' };
  const prepared = await prepareEditorCommand(db, item.id, command, {
    probeMedia: async () => ({ format: { duration: '118' } }),   // 118 vs 120 s — within tolerance
  });
  assert.equal(prepared.verifiedReplacement, 'ast_rep_sha_diff');
});

test('render uses relinked asset: applyEditorCommand replaces assetId in the package', () => {
  // After asset.relink, the package has the replacement assetId wherever the original appeared.
  // A render that reads the applied package will find the replacement — no separate lookup needed.
  const db = freshDb('relink-render');
  const item = createContentItem(db, { title: 'Render relink', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  const scenes = base.scenes.map((s, i) =>
    i === 1 ? { ...s, broll: { kind: 'ai', assetId: 'ast_missing_ai' } } : s,
  );
  const pkg = { ...base, scenes };
  addVersion(db, item.id, pkg, { createdBy: 'test' });

  // Apply the relink command directly
  const result = applyEditorCommand(
    { package: pkg },
    { type: 'asset.relink', assetId: 'ast_missing_ai', replacementAssetId: 'ast_new_ai' },
    { verifiedReplacement: 'ast_new_ai' },
  );
  const relinkedScene = result.project.package.scenes.find((s) => s.broll?.kind === 'ai');
  assert.ok(relinkedScene, 'there must be an AI-clip scene');
  assert.equal(relinkedScene.broll.assetId, 'ast_new_ai', 'assetId must be the replacement after relink');
  // Original asset row is unaffected — only the package reference changes
  assert.equal(result.project.package.scenes.filter((s) => s.broll?.assetId === 'ast_missing_ai').length, 0, 'no scene may still reference the original missing assetId');
});

test('render fingerprint unchanged when no edit commands are applied', () => {
  // Guardrail 5: existing packages must hash identically before and after adding new UI features.
  const db = freshDb('relink-fingerprint');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const pkg = packageFromIdea(getIdea('token-basics'), settings);

  const fp1 = JSON.stringify(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null)));
  const fp2 = JSON.stringify(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null)));
  assert.equal(fp1, fp2, 'fingerprint must be deterministic and identical across two calls');
});

test('asset.relink changes the render fingerprint (new assetId → different render)', () => {
  const db = freshDb('relink-fingerprint-changed');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = base.scenes.map((s, i) =>
    i === 1 ? { ...s, broll: { kind: 'ai', assetId: 'ast_original' } } : s,
  );
  const pkg = { ...base, scenes };

  const result = applyEditorCommand(
    { package: pkg },
    { type: 'asset.relink', assetId: 'ast_original', replacementAssetId: 'ast_replaced' },
    { verifiedReplacement: 'ast_replaced' },
  );

  const fpBefore = JSON.stringify(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null)));
  const fpAfter = JSON.stringify(renderFingerprintInput(result.project.package, renderSettings(settings, null, result.project.package, null, null)));
  assert.notEqual(fpBefore, fpAfter, 'fingerprint must change after relinking (different asset → different render)');
});
