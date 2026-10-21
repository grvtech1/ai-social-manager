// #7: Facebook version rebuilt after approval.
// An active (not revoked) approval ties a specific render to a specific version; the FB version is
// part of that render's package. Re-making it after approval silently changes an approved video.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';

function setupApprovedRender(db) {
  const contentId = newId('cnt');
  const versionId = newId('ver');
  const renderId = newId('rnd');
  const now = nowIso();
  db.run(
    "INSERT INTO content_items (id, title, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Test', 'en', 'approved', '[\"facebook\"]', ?, ?)",
    contentId, now, now
  );
  // Minimal valid package so getVersion does not throw when called before the approval check.
  const pkg = { language: 'en', presenter: null, scenes: [{ id: 'h', role: 'hook', narration: 'hi', claimIds: [] }], claims: [], sources: [], publishing: { platforms: ['facebook'] } };
  db.run(
    "INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'hash', 'test', ?)",
    versionId, contentId, JSON.stringify(pkg), now
  );
  // Render is longer than 90 s but has no scene timings, so makeFbVersion would return null
  // (fbParts returns null for empty scenes) and the job returns the "it fits" skip message —
  // NOT 'render already approved'.  That difference is what the test catches before the fix.
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, duration_s, created_at) VALUES (?, ?, ?, 'succeeded', 120, ?)",
    renderId, contentId, versionId, now
  );
  // Active approval whose render_id points at this render.
  db.run(
    "INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'hash', 'approved', 'owner', '[]', ?)",
    newId('apr'), contentId, versionId, renderId, now
  );
  db.run('UPDATE content_items SET current_version_id = ?, approved_version_id = ? WHERE id = ?', versionId, versionId, contentId);
  return { contentId, versionId, renderId };
}

test('#7: fbVersionJob skips when an active (not revoked) approval exists for that render', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { renderId } = setupApprovedRender(db);

  const result = await fbVersionJob({ db, settings, renderId });
  assert.deepEqual(result, { skipped: 'render already approved' });
  db.close();
});

test('#7: fbVersionJob proceeds normally when the approval belongs to a different render', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { contentId, versionId } = setupApprovedRender(db);
  // A second render — not approved — should not be skipped (it falls through to 'it fits a Facebook Reel'
  // because its timings are empty, but it must NOT be blocked by the approval of the other render).
  const renderId2 = newId('rnd');
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, duration_s, created_at) VALUES (?, ?, ?, 'succeeded', 120, ?)",
    renderId2, contentId, versionId, nowIso()
  );
  const result = await fbVersionJob({ db, settings, renderId: renderId2 });
  // The unapproved render is processed; since its timings are empty makeFbVersion returns null.
  assert.notDeepEqual(result, { skipped: 'render already approved' });
  db.close();
});

test('#7: fbVersionJob proceeds normally when the approval is revoked', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { contentId, versionId, renderId } = setupApprovedRender(db);
  // Revoke the approval.
  db.run("UPDATE approvals SET revoked_at = ? WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", nowIso(), contentId);
  db.run('UPDATE content_items SET approved_version_id = NULL WHERE id = ?', contentId);
  const result = await fbVersionJob({ db, settings, renderId });
  // A revoked approval must not block the job.
  assert.notDeepEqual(result, { skipped: 'render already approved' });
  db.close();
});
