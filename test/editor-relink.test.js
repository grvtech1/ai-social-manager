// Slice 3 (M2): relink verify and render-side behaviour.
// Tests: wrong type rejected, wrong duration rejected, correct accepted, render uses replacement,
// fingerprint unchanged when nothing changed. Safety: draft-only, approval revoked, audit sha256.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { commandEditorDraft, getEditorDraft, prepareEditorCommand, applyEditorDraft } from '../src/content/edit-drafts.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { paths } from '../src/config.js';
import { sha256File, newId } from '../src/core/util.js';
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

// ── Task 1 safety tests ────────────────────────────────────────────────────

test('relink safety (a): commandEditorDraft only mutates the draft — stored version package is unchanged', async () => {
  const db = freshDb('relink-draft-only');
  const item = createContentItem(db, { title: 'Relink draft only', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  const scenes = base.scenes.map((s, i) => i === 0 ? { ...s, broll: { kind: 'ai', assetId: 'ast_orig_do' } } : s);
  const pkg = { ...base, scenes };
  addVersion(db, item.id, pkg, { createdBy: 'test' });

  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-draft-only.mp4');
  fs.writeFileSync(repFile, 'fake bytes draft-only test');
  const repHash = await sha256File(repFile);
  insertAsset(db, 'ast_orig_do', item.id, 'ai_video', path.join(paths.uploads, 'missing_do.mp4'), 'deadbeef_do');
  insertAsset(db, 'ast_rep_do', item.id, 'ai_video', repFile, repHash);

  const draft0 = getEditorDraft(db, item.id);
  const command = { type: 'asset.relink', assetId: 'ast_orig_do', replacementAssetId: 'ast_rep_do' };
  const prepared = await prepareEditorCommand(db, item.id, command, {
    probeMedia: async () => ({ format: { duration: '10' } }),
  });
  const draft1 = commandEditorDraft(db, item.id, draft0.rev, command, prepared);

  assert.ok(draft1.dirty, 'draft must be dirty after relink command');

  // The stored version's package must NOT contain the replacement assetId yet.
  const stored = currentVersion(db, item.id);
  const storedJson = JSON.stringify(stored.package);
  assert.ok(storedJson.includes('ast_orig_do'), 'stored version must still reference the original assetId');
  assert.ok(!storedJson.includes('ast_rep_do'), 'stored version must NOT reference the replacement until Apply is called');
});

test('relink safety (b): applying a relink draft creates a new version and revokes any existing approval', async () => {
  const db = freshDb('relink-revoke-approval');
  const settings = buildSettings(db);
  const item = createContentItem(db, { title: 'Relink approval revoke', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = base.scenes.map((s, i) => i === 0 ? { ...s, broll: { kind: 'ai', assetId: 'ast_orig_rv' } } : s);
  const pkg = { ...base, scenes };
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  const v1 = currentVersion(db, item.id);

  // Directly plant an approval so the item looks approved (skips full QC pipeline).
  const aprId = newId('apr');
  db.run(
    "INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, cover_sha256, decision, reviewer, note, acknowledged_json, overrides_json, minutes_spent, created_at) VALUES (?, ?, ?, null, 'hash', 'sha', null, 'approved', 'test', null, '[]', '[]', null, datetime('now'))",
    aprId, item.id, v1.id,
  );
  db.run('UPDATE content_items SET approved_version_id = ?, state = ? WHERE id = ?', v1.id, 'approved', item.id);

  // Confirm the item is in approved state before editing.
  const beforeItem = db.get('SELECT * FROM content_items WHERE id = ?', item.id);
  assert.equal(beforeItem.approved_version_id, v1.id, 'item should be approved before relink');

  // Build a relink draft and apply it.
  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-revoke.mp4');
  fs.writeFileSync(repFile, 'fake bytes revoke test');
  const repHash = await sha256File(repFile);
  insertAsset(db, 'ast_orig_rv', item.id, 'ai_video', path.join(paths.uploads, 'missing_rv.mp4'), 'deadbeef_rv');
  insertAsset(db, 'ast_rep_rv', item.id, 'ai_video', repFile, repHash);

  const draft0 = getEditorDraft(db, item.id);
  const command = { type: 'asset.relink', assetId: 'ast_orig_rv', replacementAssetId: 'ast_rep_rv' };
  const prepared = await prepareEditorCommand(db, item.id, command, {
    probeMedia: async () => ({ format: { duration: '10' } }),
  });
  const draft1 = commandEditorDraft(db, item.id, draft0.rev, command, prepared);
  applyEditorDraft(db, settings, item.id, draft1.rev);

  // After apply: approval must be revoked and a new version must exist.
  const afterItem = db.get('SELECT * FROM content_items WHERE id = ?', item.id);
  assert.equal(afterItem.approved_version_id, null, 'approval must be revoked after apply');

  const v2 = currentVersion(db, item.id);
  assert.notEqual(v2.id, v1.id, 'a new version must have been created on apply');
  assert.ok(v2.version_no > v1.version_no, 'new version number must be higher');

  const revokedApr = db.get("SELECT revoked_at FROM approvals WHERE id = ?", aprId);
  assert.ok(revokedApr.revoked_at, 'the approval row must have a revoked_at timestamp');
});

test('relink safety (c): audit log entry for asset.relink includes both sha256 values and asset ids', async () => {
  const db = freshDb('relink-audit-sha');
  const item = createContentItem(db, { title: 'Relink audit sha', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  // Put the missing assetId into the package so applyEditorCommand can find it to replace.
  const scenes = base.scenes.map((s, i) => i === 0 ? { ...s, broll: { kind: 'ai', assetId: 'ast_orig_audit' } } : s);
  addVersion(db, item.id, { ...base, scenes }, { createdBy: 'test' });

  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-audit-sha.mp4');
  fs.writeFileSync(repFile, 'fake bytes audit sha test');
  const repHash = await sha256File(repFile);
  const origHash = 'deadbeef_audit';
  insertAsset(db, 'ast_orig_audit', item.id, 'ai_video', path.join(paths.uploads, 'missing_audit.mp4'), origHash);
  insertAsset(db, 'ast_rep_audit', item.id, 'ai_video', repFile, repHash);

  const draft0 = getEditorDraft(db, item.id);
  const command = { type: 'asset.relink', assetId: 'ast_orig_audit', replacementAssetId: 'ast_rep_audit' };
  const prepared = await prepareEditorCommand(db, item.id, command, {
    probeMedia: async () => ({ format: { duration: '10' } }),
  });
  commandEditorDraft(db, item.id, draft0.rev, command, prepared);

  const log = db.get("SELECT details_json FROM audit_log WHERE action = 'editor.command' ORDER BY id DESC LIMIT 1");
  assert.ok(log, 'audit_log must have an editor.command entry');
  const details = JSON.parse(log.details_json);
  assert.equal(details.type, 'asset.relink', 'audit detail must record command type');
  assert.equal(details.assetId, 'ast_orig_audit', 'audit detail must include original assetId');
  assert.equal(details.replacementAssetId, 'ast_rep_audit', 'audit detail must include replacement assetId');
  assert.equal(details.originalSha256, origHash, 'audit detail must include original asset sha256');
  assert.equal(details.replacementSha256, repHash, 'audit detail must include replacement asset sha256');
});

test('relink safety (d): rejects a replacement asset owned by a different content item', async () => {
  const db = freshDb('relink-cross-item');
  const item1 = createContentItem(db, { title: 'Item 1', series: 'ai-in-30', pillar: 'tutorial' });
  const item2 = createContentItem(db, { title: 'Item 2', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), buildSettings(db));
  addVersion(db, item1.id, base, { createdBy: 'test' });
  addVersion(db, item2.id, base, { createdBy: 'test' });

  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, 'relink-cross.mp4');
  fs.writeFileSync(repFile, 'fake bytes cross-item test');
  const repHash = await sha256File(repFile);

  // Original is missing and belongs to item1; replacement belongs to item2 (cross-item!).
  insertAsset(db, 'ast_orig_cross', item1.id, 'ai_video', path.join(paths.uploads, 'missing_cross.mp4'), 'deadbeef_cross');
  insertAsset(db, 'ast_rep_cross', item2.id, 'ai_video', repFile, repHash);

  const command = { type: 'asset.relink', assetId: 'ast_orig_cross', replacementAssetId: 'ast_rep_cross' };
  await assert.rejects(
    prepareEditorCommand(db, item1.id, command),
    /same kind.*owned|owned.*same kind|owned by this project|same kind of media owned/i,
    'replacement from a different content item must be rejected',
  );
});
