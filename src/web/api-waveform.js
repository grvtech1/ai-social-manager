// Waveform peaks for the transcript editor: decode a clip's audio on request (fast at 4 kHz)
// and return normalised peaks 0..1 per bucket for the canvas in studio-transcript.js.
import fs from 'node:fs';
import { invalid, notFound } from '../core/errors.js';
import { ok } from './http.js';
import { sharedPeaks } from '../media/waveform-peaks.js';

// Mirror the same three kinds that POST /api/assets/:id/transcript accepts (api-content.js), plus his takes (P1C: the
// v5 Edit screen draws the waveform of his recording).
const TRANSCRIPT_KINDS = new Set(['presenter_video', 'avatar_video', 'audio_narration','voice_narration', 'take_video']);

/**
 * Register GET /api/assets/:id/waveform.
 * Returns { peaks: number[], duration: number } for the transcript-eligible kinds.
 * 404 for an unknown asset id or a clip whose file is gone; 422 for other kinds; 429 while another clip's waveform
 * is being read (one decode at a time, a clip already read comes from memory: sharedPeaks).
 */
export function registerWaveform(router, ctx) {
  const { db } = ctx;

  router.get('/api/assets/:id/waveform', async (req, res, { id }) => {
    const asset = db.get('SELECT id, kind, path FROM assets WHERE id = ?', id);
    if (!asset) throw notFound('Asset');
    if (!TRANSCRIPT_KINDS.has(asset.kind)) {
      throw invalid(`Waveform is only available for camera clips, avatar clips, recordings, or voice recordings (got: ${asset.kind})`);
    }
    if (!asset.path || !fs.existsSync(asset.path)) throw notFound('The clip file');
    ok(res, await sharedPeaks(asset.path));
  });
}
