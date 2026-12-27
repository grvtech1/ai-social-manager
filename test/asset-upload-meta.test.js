// Fix 1 (M2 slice 3 review): three meta_json UPDATEs in api-content.js upload handler
// overwrite the whole field, losing durationS set by the probe block.
// Tests: ai_video upload stores both durationS and generator; relink rejects 3 s into 45 s.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { prepareEditorCommand } from '../src/content/edit-drafts.js';
import { createRouter, ok, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { sha256File } from '../src/core/util.js';

/** Inserts a stub asset used as replacement in relink tests. */
function insertAsset(db, id, contentId, kind, filePath, hash, meta = null) {
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, content_id, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owned', ?, datetime('now'))",
    id, kind, filePath, hash, contentId,
  );
  if (meta) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify(meta), id);
}

test('fix1-upload: ai_video upload stores durationS alongside generator in meta_json', { skip: !ffmpegVersion() && 'ffmpeg not installed' }, async (t) => {
  const db = freshDb('upload-meta-aivideo');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Meta merge test', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  addVersion(db, item.id, base, { createdBy: 'test' });

  // Create a real 1-second mp4 so the probe can measure its duration.
  const clip = path.join(paths.uploads, `meta-merge-test-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=360x640:r=24:d=1', '-pix_fmt', 'yuv420p', '-t', '1', clip]);
  t.after(() => { try { fs.rmSync(clip, { force: true }); } catch { /* ignore */ } });

  // Minimal HTTP server using registerContent directly (no CSRF guard needed in tests).
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: {} });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

  const port = server.address().port;
  const qs = new URLSearchParams({
    kind: 'ai_video',
    usage_rights: 'owned',
    filename: 'clip.mp4',
    content_id: item.id,
    rules_ok: '1',
    generator: 'Google Veo 3.1',
  });

  const res = await fetch(`http://127.0.0.1:${port}/api/assets?${qs}`, {
    method: 'POST',
    headers: { 'Content-Type': 'video/mp4' },
    body: fs.readFileSync(clip),
  });

  const body = await res.json().catch(async () => ({ error: await res.text().catch(() => '(unreadable)') }));
  assert.equal(res.status, 201, `upload must return 201, got ${res.status}: ${JSON.stringify(body)}`);
  const { data: asset } = body;
  const meta = JSON.parse(asset.meta_json);

  // RED: before the fix, meta only has { generator } — durationS is overwritten.
  assert.equal(meta.generator, 'Google Veo 3.1', 'generator must be stored');
  assert.ok(typeof meta.durationS === 'number' && meta.durationS > 0,
    `durationS must be stored from the probe after the generator UPDATE, got ${JSON.stringify(meta)}`);
});

test('fix1-relink: ai_video with durationS=45 in meta rejects a 3 s replacement clip', async () => {
  // Proves that once the upload correctly stores durationS, the relink duration check fires.
  const db = freshDb('relink-45-to-3');
  const item = createContentItem(db, { title: 'Relink 45 to 3', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), settingsFor(db, { production: { voice: { provider: 'sapi' } } }));
  const scenes = base.scenes.map((s, i) => i === 0 ? { ...s, broll: { kind: 'ai', assetId: 'ast_45s' } } : s);
  addVersion(db, item.id, { ...base, scenes }, { createdBy: 'test' });

  // Original: ai_video, missing file, durationS=45 (as stored by the fixed upload handler).
  insertAsset(db, 'ast_45s', item.id, 'ai_video',
    path.join(paths.uploads, 'missing_45s.mp4'), 'deadbeef45',
    { generator: 'Google Veo 3.1', durationS: 45 });

  // Replacement: real file on disk.
  fs.mkdirSync(paths.uploads, { recursive: true });
  const repFile = path.join(paths.uploads, `repl-3s-${Date.now()}.mp4`);
  fs.writeFileSync(repFile, Buffer.from('fake mp4 for 3s relink test'));
  const repHash = await sha256File(repFile);
  insertAsset(db, 'ast_3s_rep', item.id, 'ai_video', repFile, repHash);

  const command = { type: 'asset.relink', assetId: 'ast_45s', replacementAssetId: 'ast_3s_rep' };

  // Probe returns 3 s — way outside the ±15% tolerance of 45 s (tolerance = max(2, 45*0.15) = 6.75 s).
  await assert.rejects(
    prepareEditorCommand(db, item.id, command, {
      probeMedia: async () => ({ format: { duration: '3' } }),
    }),
    /duration/i,
    '3 s clip into a 45 s slot must be rejected with a duration error',
  );
});

test('a clip that holds only sound is refused when it comes in, in words; its file does not stay', { skip: !ffmpegVersion() && 'ffmpeg not installed' }, async (t) => {
  const db = freshDb('upload-sound-only');
  const settings = settingsFor(db);
  const sound = path.join(paths.uploads, `sound-only-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-vn', '-c:a', 'aac', sound]);
  t.after(() => fs.rmSync(sound, { force: true }));
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: {} });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const match = router.match(req.method, url.pathname);
    try { await match.handler(req, res, match.params, url); } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const files = () => fs.readdirSync(paths.uploads).filter((f) => f.startsWith('ast_'));
  const before = files();
  for (const kind of ['screen_recording', 'ai_video']) {
    const q = new URLSearchParams({ kind, usage_rights: 'owned', filename: 'clip.mp4', rules_ok: '1', generator: 'Google Veo 3.1' });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/assets?${q}`, { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: fs.readFileSync(sound) });
    const answer = await res.json();
    assert.equal(res.ok, false, kind);
    assert.match(answer.error.message, /only sound, no picture/, kind);
  }
  assert.deepEqual(files(), before);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM assets').n, 0);
});
