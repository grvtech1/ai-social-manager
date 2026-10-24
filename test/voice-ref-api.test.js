// Integration tests for src/web/api-voice-ref.js:
//   POST /api/settings/voice-ref  — upload a reference clip and store it in settings
//   GET  /api/settings/voice-ref  — return current ref status (no file path)
//   DELETE /api/settings/voice-ref — clear the reference from settings
//
// Uses the same lightweight createRouter pattern as screen-api.test.js and
// ai-provider-health.test.js; no real server process is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRouter, fail } from '../src/web/http.js';
import { getSettings, updateSettings } from '../src/core/settings.js';

// ── Minimal 12-byte WAV header (RIFF + WAVE magic) so sniffMedia returns 'wav' ──
const FAKE_WAV = Buffer.concat([
  Buffer.from('RIFF', 'latin1'),
  Buffer.from([0x04, 0x00, 0x00, 0x00]),  // chunk size
  Buffer.from('WAVE', 'latin1'),
]);

// ── Fake Readable request that pipes FAKE_WAV bytes ──────────────────────────
function fakeUploadReq(buffer = FAKE_WAV, extraHeaders = {}) {
  const req = new Readable({ read() {} });
  Object.assign(req, {
    method: 'POST',
    headers: { 'content-type': 'audio/wav', 'content-length': String(buffer.length), ...extraHeaders },
  });
  process.nextTick(() => {
    req.push(buffer);
    req.push(null);
  });
  return req;
}

// ── Fake res/req for non-streaming routes ────────────────────────────────────
function fakeRes() {
  const res = { _status: 200, _body: null, _headers: {} };
  res.writeHead = (s, h) => { res._status = s; res._headers = { ...res._headers, ...(h ?? {}) }; };
  res.end = (b) => { res._body = b; };
  return res;
}

function fakeJsonReq(method = 'GET') {
  return { method, headers: { 'content-type': 'application/json' }, on() {} };
}

// ── Build router + context ────────────────────────────────────────────────────
async function buildRouter(db) {
  const { registerVoiceRef } = await import('../src/web/api-voice-ref.js');
  const router = createRouter();
  const ctx = {
    db,
    getSettings: () => getSettings(db),
    updateSettings: (patch) => updateSettings(db, patch, 'test'),
    log: { info: () => {}, warn: () => {} },
  };
  registerVoiceRef(router, ctx);
  return { router, ctx };
}

async function handle(router, req, url) {
  const parsed = new URL(url, 'http://localhost');
  return new Promise((resolve) => {
    const res = fakeRes();
    res.end = (b) => { res._body = b; resolve(res); };
    const match = router.match(req.method, parsed.pathname);
    if (!match) {
      res._status = 404;
      res.end(JSON.stringify({ ok: false, error: { code: 'not_found' } }));
      return;
    }
    const onErr = (e) => { fail(res, e); resolve(res); };
    try {
      const result = match.handler(req, res, match.params, parsed);
      if (result && typeof result.then === 'function') result.then(() => {}, onErr);
    } catch (e) {
      onErr(e);
    }
  });
}

function body(res) {
  return JSON.parse(res._body);
}

// ── tests ─────────────────────────────────────────────────────────────────────

test('GET /api/settings/voice-ref: returns ready:false when nothing is configured', async () => {
  const db = freshDb('voice-ref-get-empty');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const res = await handle(router, fakeJsonReq('GET'), '/api/settings/voice-ref');
  const b = body(res);

  assert.equal(res._status, 200, `expected 200, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, true);
  assert.equal(b.data.ready, false);
  assert.equal(b.data.assetId, null);
  assert.equal(b.data.name, null);
  assert.equal(b.data.transcript, '');
});

test('POST /api/settings/voice-ref: saves voice_ref asset and updates settings', async () => {
  const db = freshDb('voice-ref-post');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const req = fakeUploadReq(FAKE_WAV);
  const res = await handle(router, req, '/api/settings/voice-ref?filename=ref.wav&voice_consent=1&transcript=Mera+naam+Gaurav+hai+aur+main+AI+sikhata+hoon');
  const b = body(res);

  assert.equal(res._status, 201, `expected 201, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, true);
  assert.ok(b.data.assetId?.startsWith('ast_'), `assetId should start with ast_: ${b.data.assetId}`);
  assert.equal(b.data.name, 'ref.wav');
  assert.ok(b.data.transcript.includes('Gaurav'), 'transcript should be returned');

  // Settings should be updated
  const settings = getSettings(db);
  assert.equal(settings.production.voice.indicf5RefAssetId, b.data.assetId);
  assert.ok(settings.production.voice.indicf5RefText.includes('Gaurav'));

  // Asset row should exist in DB
  const asset = db.get('SELECT * FROM assets WHERE id = ?', b.data.assetId);
  assert.equal(asset?.kind, 'voice_ref');
  assert.equal(asset?.voice_consent, 1);
  assert.equal(asset?.origin, 'user_upload');
  assert.ok(!asset?.path.includes('/../'), 'path must not traverse directories');
});

test('POST /api/settings/voice-ref: requires voice_consent=1', async () => {
  const db = freshDb('voice-ref-no-consent');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const req = fakeUploadReq(FAKE_WAV);
  // No voice_consent param
  const res = await handle(router, req, '/api/settings/voice-ref?filename=ref.wav&transcript=Hello');
  const b = body(res);

  assert.equal(res._status, 422, `expected 422, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, false);
  assert.match(b.error.message, /consent/i);
});

test('POST /api/settings/voice-ref: requires non-empty transcript', async () => {
  const db = freshDb('voice-ref-no-transcript');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const req = fakeUploadReq(FAKE_WAV);
  const res = await handle(router, req, '/api/settings/voice-ref?filename=ref.wav&voice_consent=1&transcript=');
  const b = body(res);

  assert.equal(res._status, 422, `expected 422, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, false);
  assert.match(b.error.message, /transcript/i);
});

test('POST /api/settings/voice-ref: rejects transcript longer than 500 chars', async () => {
  const db = freshDb('voice-ref-long-transcript');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const req = fakeUploadReq(FAKE_WAV);
  const longText = 'a'.repeat(501);
  const res = await handle(router, req, `/api/settings/voice-ref?filename=ref.wav&voice_consent=1&transcript=${encodeURIComponent(longText)}`);
  const b = body(res);

  assert.equal(res._status, 422, `expected 422, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, false);
  assert.match(b.error.message, /transcript/i);
});

test('POST /api/settings/voice-ref: rejects non-audio file extensions', async () => {
  const db = freshDb('voice-ref-bad-ext');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const req = fakeUploadReq(FAKE_WAV);
  const res = await handle(router, req, '/api/settings/voice-ref?filename=evil.exe&voice_consent=1&transcript=Hello');
  const b = body(res);

  assert.equal(res._status, 422, `expected 422, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, false);
});

test('GET /api/settings/voice-ref: returns ready:true with name and transcript after upload', async () => {
  const db = freshDb('voice-ref-get-after-upload');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // Upload first
  const uploadReq = fakeUploadReq(FAKE_WAV);
  const uploadRes = await handle(router, uploadReq, '/api/settings/voice-ref?filename=my-voice.wav&voice_consent=1&transcript=Mera+naam+hai');
  assert.equal(uploadRes._status, 201, `Upload failed: ${uploadRes._body}`);

  // Now GET
  const getRes = await handle(router, fakeJsonReq('GET'), '/api/settings/voice-ref');
  const b = body(getRes);

  assert.equal(getRes._status, 200);
  assert.equal(b.ok, true);
  assert.equal(b.data.ready, true);
  assert.ok(b.data.assetId?.startsWith('ast_'));
  assert.equal(b.data.name, 'my-voice.wav');
  assert.ok(b.data.transcript.includes('naam'));

  // Response must NOT contain file path
  const serialised = JSON.stringify(b.data);
  assert.ok(!serialised.includes(':\\'), 'no Windows absolute path in GET response');
  assert.ok(!serialised.includes(paths.data), 'no data dir in GET response');
});

test('DELETE /api/settings/voice-ref: clears assetId and transcript in settings', async () => {
  const db = freshDb('voice-ref-delete');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // Set up settings with a fake assetId
  const fakeAssetId = newId('ast');
  updateSettings(db, {
    production: {
      voice: { indicf5RefAssetId: fakeAssetId, indicf5RefText: 'Some transcript' },
    },
  }, 'test');

  const req = fakeJsonReq('DELETE');
  req.method = 'DELETE';
  const res = await handle(router, req, '/api/settings/voice-ref');
  const b = body(res);

  assert.equal(res._status, 200, `expected 200, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, true);
  assert.equal(b.data.cleared, true);

  const settings = getSettings(db);
  assert.equal(settings.production.voice.indicf5RefAssetId, null);
  assert.equal(settings.production.voice.indicf5RefText, '');
});

test('GET /api/settings/voice-ref: returns ready:false when assetId is set but asset row is gone', async () => {
  const db = freshDb('voice-ref-orphan-id');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // Settings reference an assetId that doesn't exist in the DB
  const phantomId = newId('ast');
  updateSettings(db, { production: { voice: { indicf5RefAssetId: phantomId, indicf5RefText: 'Ghost' } } }, 'test');

  const res = await handle(router, fakeJsonReq('GET'), '/api/settings/voice-ref');
  const b = body(res);

  assert.equal(res._status, 200);
  assert.equal(b.ok, true);
  // Asset not in DB → ready:false but assetId is still returned (so caller knows settings are stale)
  assert.equal(b.data.ready, false);
  assert.equal(b.data.assetId, phantomId);
  assert.equal(b.data.name, null);
});

test('POST /api/settings/voice-ref: rejects file whose bytes do not match its .wav extension', async () => {
  const db = freshDb('voice-ref-wrong-content');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // Send PNG magic bytes but claim it is a .wav file
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
  const req = fakeUploadReq(pngBytes);
  const res = await handle(router, req, '/api/settings/voice-ref?filename=not-audio.wav&voice_consent=1&transcript=Hello+there');
  const b = body(res);

  assert.equal(res._status, 422, `expected 422, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, false);
  assert.match(b.error.message, /does not match/i);
});

test('POST /api/settings/voice-ref: accepts .mp3 extension with real MP3 magic bytes', async () => {
  const db = freshDb('voice-ref-mp3');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // MP3 magic: ID3 header (0x49 0x44 0x33)
  const fakeId3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const req = fakeUploadReq(fakeId3);
  const res = await handle(router, req, '/api/settings/voice-ref?filename=ref.mp3&voice_consent=1&transcript=Ye+meri+awaaz+hai');
  const b = body(res);

  assert.equal(res._status, 201, `expected 201, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, true);
  assert.ok(b.data.assetId?.startsWith('ast_'));

  // Settings updated
  const settings = getSettings(db);
  assert.equal(settings.production.voice.indicf5RefAssetId, b.data.assetId);
});

test('POST /api/settings/voice-ref: rejects .mp3 file with WAV magic bytes', async () => {
  const db = freshDb('voice-ref-mp3-wrong-content');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // RIFF/WAVE magic bytes but claiming .mp3
  const req = fakeUploadReq(FAKE_WAV);
  const res = await handle(router, req, '/api/settings/voice-ref?filename=ref.mp3&voice_consent=1&transcript=Test+transcript');
  const b = body(res);

  assert.equal(res._status, 422, `expected 422, got ${res._status}: ${res._body}`);
  assert.equal(b.ok, false);
  assert.match(b.error.message, /does not match/i);
});

test('GET response never exposes asset file path', async () => {
  const db = freshDb('voice-ref-no-path');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // Insert an asset manually with a known path
  const assetId = newId('ast');
  const destPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.writeFileSync(destPath, FAKE_WAV);
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, rights_note,
       platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at)
     VALUES (?, 'voice_ref', ?, 'ref.wav', 'abc', 'user_upload', 'owned', NULL,
             '["youtube","instagram"]', 1, 0, 1, NULL, ?)`,
    assetId, destPath, nowIso(),
  );
  updateSettings(db, { production: { voice: { indicf5RefAssetId: assetId, indicf5RefText: 'Test' } } }, 'test');

  const res = await handle(router, fakeJsonReq('GET'), '/api/settings/voice-ref');
  const b = body(res);
  const serialised = JSON.stringify(b.data);

  assert.ok(!serialised.includes(destPath), 'file path must not appear in GET response');
  assert.ok(!serialised.includes(paths.uploads), 'uploads dir must not appear in GET response');
});

// ── Fix 10: voice_ref asset hygiene ─────────────────────────────────────────

test('POST /api/settings/voice-ref: new asset has platforms_allowed_json=[] and privacy_checked=0 (Fix 10)', async () => {
  // A voice reference clip is personal audio — it must NOT be marked for publishing on any platform
  // and must NOT be privacy-checked (it is never included in a published video).
  const db = freshDb('voice-ref-privacy');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const req = fakeUploadReq(FAKE_WAV);
  const res = await handle(router, req, '/api/settings/voice-ref?filename=ref.wav&voice_consent=1&transcript=Ye+meri+awaaz+hai');
  assert.equal(res._status, 201, `Upload failed: ${res._body}`);
  const b = body(res);

  const asset = db.get('SELECT * FROM assets WHERE id = ?', b.data.assetId);
  assert.equal(asset.platforms_allowed_json, '[]', 'voice_ref must not be allowed on any platform');
  assert.equal(asset.privacy_checked, 0, 'voice_ref must not be marked as privacy_checked');
});

test('POST /api/settings/voice-ref: replacing existing ref deletes old asset row and file (Fix 10)', async () => {
  // Uploading a new ref clip must clean up the old one — orphaned audio files accumulate otherwise.
  const db = freshDb('voice-ref-replace');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // First upload
  const req1 = fakeUploadReq(FAKE_WAV);
  const res1 = await handle(router, req1, '/api/settings/voice-ref?filename=old.wav&voice_consent=1&transcript=Old+ref');
  assert.equal(res1._status, 201, `First upload failed: ${res1._body}`);
  const oldAssetId = body(res1).data.assetId;
  const oldRow = db.get('SELECT path FROM assets WHERE id = ?', oldAssetId);
  assert.ok(oldRow, 'old asset row should exist');
  // Write a placeholder file so we can verify it is deleted
  if (!fs.existsSync(oldRow.path)) fs.writeFileSync(oldRow.path, FAKE_WAV);

  // Second upload — should replace the first
  const req2 = fakeUploadReq(FAKE_WAV);
  const res2 = await handle(router, req2, '/api/settings/voice-ref?filename=new.wav&voice_consent=1&transcript=New+ref');
  assert.equal(res2._status, 201, `Second upload failed: ${res2._body}`);

  // Old asset row must be gone from DB
  const stillInDb = db.get('SELECT id FROM assets WHERE id = ?', oldAssetId);
  assert.ok(!stillInDb, 'old asset row must be deleted from DB on replace');

  // Old file must be removed from disk
  assert.ok(!fs.existsSync(oldRow.path), 'old asset file must be deleted from disk on replace');
});

test('DELETE /api/settings/voice-ref: deletes asset row from DB and file from disk (Fix 10)', async () => {
  // DELETE must not just clear settings — it must also remove the file to avoid orphaned audio.
  const db = freshDb('voice-ref-delete-file');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  // Upload first
  const req = fakeUploadReq(FAKE_WAV);
  const uploadRes = await handle(router, req, '/api/settings/voice-ref?filename=ref.wav&voice_consent=1&transcript=Meri+awaaz');
  assert.equal(uploadRes._status, 201, `Upload failed: ${uploadRes._body}`);
  const assetId = body(uploadRes).data.assetId;
  const assetRow = db.get('SELECT path FROM assets WHERE id = ?', assetId);

  // DELETE
  const delReq = fakeJsonReq('DELETE');
  delReq.method = 'DELETE';
  const delRes = await handle(router, delReq, '/api/settings/voice-ref');
  assert.equal(delRes._status, 200, `DELETE failed: ${delRes._body}`);
  assert.equal(body(delRes).data.cleared, true);

  // Asset row must be gone from DB
  const stillInDb = db.get('SELECT id FROM assets WHERE id = ?', assetId);
  assert.ok(!stillInDb, 'asset row must be deleted from DB on DELETE');

  // File must be removed from disk
  assert.ok(!fs.existsSync(assetRow.path), 'asset file must be deleted from disk on DELETE');
});

test('POST /api/settings/voice-ref: transcript is stored in asset meta_json.refText (Fix 10)', async () => {
  // dispatchVoiceRun reads meta_json.refText from the asset so the transcript is always
  // co-located with the clip, not spread across settings and the DB.
  const db = freshDb('voice-ref-meta-reftext');
  const { router } = await buildRouter(db);
  fs.mkdirSync(paths.uploads, { recursive: true });

  const transcript = 'Mera naam Gaurav hai aur main yahan hoon.';
  const req = fakeUploadReq(FAKE_WAV);
  const res = await handle(router, req, `/api/settings/voice-ref?filename=ref.wav&voice_consent=1&transcript=${encodeURIComponent(transcript)}`);
  assert.equal(res._status, 201, `Upload failed: ${res._body}`);
  const b = body(res);

  const asset = db.get('SELECT meta_json FROM assets WHERE id = ?', b.data.assetId);
  const meta = JSON.parse(asset.meta_json ?? '{}');
  assert.equal(meta.refText, transcript, 'transcript must be stored in asset meta_json.refText');
});
