// IndicF5 voice reference clip: upload, get status, and clear.
// POST /api/settings/voice-ref  — upload a reference clip (laptop-only via PHONE_BLOCKED settings rule)
// GET  /api/settings/voice-ref  — return current ref status (no file paths exposed)
// DELETE /api/settings/voice-ref — clear the reference from settings
//
// Security:
//   - voice_consent=1 is required on upload (the creator is the speaker)
//   - Only .wav and .mp3 are accepted; the file is sniffed after writing
//   - File paths and the uploads directory are never returned to the client
//   - The reference clip goes ONLY to his own Kaggle dataset (enforced in voice-runs.js)
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { ok, streamToFile, sniffMedia } from './http.js';
import { partPath } from './upload-part.js';
import { renameHeld } from '../core/rename-held.js';
import { invalid } from '../core/errors.js';
import { newId, nowIso, sha256File, safeFilename } from '../core/util.js';
import { updateSettings } from '../core/settings.js';

const ALLOWED_EXTS = new Set(['.wav', '.mp3']);
const MAX_BYTES = 30 * 1024 * 1024;  // 30 MB
const TRANSCRIPT_MAX = 500;
const SNIFF_TO_EXT = { wav: '.wav', mp3: '.mp3' };

export function registerVoiceRef(router, ctx) {
  const { db, getSettings } = ctx;

  // ── GET /api/settings/voice-ref ───────────────────────────────────────────
  // Returns the current ref status without any file paths.
  router.get('/api/settings/voice-ref', (_req, res) => {
    const settings = getSettings();
    const assetId = settings.production.voice.indicf5RefAssetId ?? null;
    const transcript = settings.production.voice.indicf5RefText ?? '';

    if (!assetId) {
      return ok(res, { ready: false, assetId: null, name: null, createdAt: null, transcript });
    }

    const asset = db.get('SELECT original_name, created_at FROM assets WHERE id = ? AND kind = ?', assetId, 'voice_ref');
    if (!asset) {
      // Asset was deleted from disk/DB but settings still reference it — treat as not ready
      return ok(res, { ready: false, assetId, name: null, createdAt: null, transcript });
    }

    return ok(res, {
      ready: true,
      assetId,
      name: asset.original_name,
      createdAt: asset.created_at,
      transcript,
    });
  });

  // ── POST /api/settings/voice-ref ─────────────────────────────────────────
  // Upload a new reference clip. Query params:
  //   filename    — original file name (used for extension check and display)
  //   transcript  — text of what is said in the clip (max 500 chars, stored in settings)
  //   voice_consent — must be '1'
  router.post('/api/settings/voice-ref', async (req, _res, _params, url) => {
    const q = Object.fromEntries((url ?? new URL(`http://localhost${req.url ?? ''}`)).searchParams);

    if (q.voice_consent !== '1') {
      throw invalid('Confirm that this is your own voice (voice_consent=1 is required)');
    }

    const transcript = String(q.transcript ?? '').trim();
    if (!transcript) {
      throw invalid('A transcript of the reference clip is required (transcript must not be empty)');
    }
    if (transcript.length > TRANSCRIPT_MAX) {
      throw invalid(`Transcript is too long (max ${TRANSCRIPT_MAX} characters; got ${transcript.length})`);
    }

    const name = safeFilename(q.filename ?? 'ref.wav');
    const ext = path.extname(name).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      throw invalid(`Voice reference must be a .wav or .mp3 file (got: ${ext || 'no extension'})`);
    }

    const id = newId('ast');
    const file = path.join(paths.uploads, `${id}${ext}`);
    const part = partPath(id, ext);
    fs.mkdirSync(paths.uploads, { recursive: true });

    await streamToFile(req, part, MAX_BYTES);

    const sniffed = sniffMedia(part);
    const expectedSniff = ext === '.wav' ? 'wav' : 'mp3';
    if (sniffed !== expectedSniff) {
      fs.rmSync(part, { force: true });
      throw invalid('The file content does not match its extension');
    }

    // Delete the previous reference clip (row + file) before inserting the new one.
    // If no old clip exists this is a no-op.
    const prevSettings = getSettings();
    const prevAssetId = prevSettings.production?.voice?.indicf5RefAssetId ?? null;
    if (prevAssetId) {
      const prevRow = db.get('SELECT path FROM assets WHERE id = ? AND kind = ?', prevAssetId, 'voice_ref');
      if (prevRow) {
        db.run('DELETE FROM assets WHERE id = ?', prevAssetId);
        fs.rmSync(prevRow.path, { force: true });
      }
    }

    const sha = await sha256File(part);
    renameHeld(part, file);
    const createdAt = nowIso();
    // Store the transcript in meta_json so dispatchVoiceRun can read it from the asset directly.
    const metaJson = JSON.stringify({ refText: transcript });

    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution,
         usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked,
         content_id, created_at, meta_json)
       VALUES (?, 'voice_ref', ?, ?, ?, 'user_upload', NULL, NULL,
               'owned', NULL, '[]', 1, 0, 0, NULL, ?, ?)`,
      id, file, name, sha, createdAt, metaJson,
    );

    updateSettings(db, { production: { voice: { indicf5RefAssetId: id, indicf5RefText: transcript } } }, 'owner');

    return ok(_res, { assetId: id, name, createdAt, transcript }, 201);
  }, { raw: true });

  // ── DELETE /api/settings/voice-ref ────────────────────────────────────────
  // Clear the voice reference: removes settings, DB row, and file from disk.
  router.del('/api/settings/voice-ref', (_req, res) => {
    const settings = getSettings();
    const assetId = settings.production?.voice?.indicf5RefAssetId ?? null;
    if (assetId) {
      const row = db.get('SELECT path FROM assets WHERE id = ? AND kind = ?', assetId, 'voice_ref');
      if (row) {
        db.run('DELETE FROM assets WHERE id = ?', assetId);
        fs.rmSync(row.path, { force: true });
      }
    }
    updateSettings(db, { production: { voice: { indicf5RefAssetId: null, indicf5RefText: '' } } }, 'owner');
    return ok(res, { cleared: true });
  });
}
