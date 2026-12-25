// Before a cloud render: offline faster-whisper runs on this PC when explicitly selected; otherwise
// his own recording (the camera or avatar clip, or his voice upload) is heard on this PC by
// Deepgram, when Setup times captions with it and its key is saved, and the words kept with the recording. The cloud
// machine gets no keys (they stay on this PC), so without this it times scenes and captions with the small Whisper
// model, which cannot follow Hinglish (20 Oct 2026: 12–36 % of the script heard; the captions were the script spread
// over his pauses). The render already prefers a transcript saved with the recording (src/media/render.js), on the
// cloud and here, so later renders of the same clip use these words too. Only the sound a render would send to
// Deepgram anyway goes there (Setup → caption timing); never his takes for AI Edit. A recording that already has a
// transcript (a clip AI Edit joined, one he saved) is left as it is. Nothing here ever fails a cloud render.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { currentVersion } from '../content/store.js';
import { promisedLimits } from './render-promise.js';
import { presenterMode } from '../content/presenter.js';
import { keytermsFrom, transcribeDeepgram } from '../media/asr-deepgram.js';
import { durationOf } from '../media/ffmpeg.js';
import { normaliseWav } from '../media/tts.js';
import { parseTranscript, savedTranscript } from '../media/transcript.js';
import { parseJson, truncate } from '../core/util.js';
import { transcribeFasterWhisper } from '../media/asr-faster-whisper.js';
import { romaniseToken } from '../media/romanise.js';

const DEEPGRAM_KEY = 'deepgram_api_key';
const CLIP_MODES = new Set(['camera', 'avatar']);
// A word the transcript keeps: plain text a caption can show (the transcript's own rule), something to say.
const WORD_MAX = 40;

// The kind of file each clip mode renders from (src/media/render.js presenterAssetFor refuses any other).
const CLIP_KIND = Object.freeze({ camera: 'presenter_video', avatar: 'avatar_video' });

/**
 * The recording a render of this version times its scenes from: the camera/avatar clip (of that mode's own kind and
 * this video's: never a take, whatever a package names), else his voice upload.
 */
export function recordingFor(db, contentId, pkg) {
  const mode = presenterMode(pkg);
  // CLIP_MODES = Set(['camera', 'avatar']): 'animated' and 'none' are not clip modes.
  // For animated presenter, the voice_narration/audio_narration asset provides prehear audio
  // (same as the 'none' full-AI path below).  CLIP_KIND['animated'] would be undefined but
  // is never accessed because CLIP_MODES.has('animated') is false.
  if (CLIP_MODES.has(mode)) {
    const rec = pkg.presenter?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', pkg.presenter.assetId) : null;
    return rec && rec.kind === CLIP_KIND[mode] && rec.content_id === contentId ? rec : null;
  }
  return db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", contentId) ?? null;
}

/** Deepgram's words as a transcript keeps them (plain, in order, on the recording's sound clock). */
export function transcriptWords(words) {
  return words
    .map((w) => ({ text: String(w.text ?? '').replace(/[<>]/g, '').trim().slice(0, WORD_MAX), start: w.start, end: w.end }))
    .filter((w) => /[\p{L}\p{N}]/u.test(w.text) && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start);
}

/** One recording heard and its transcript saved. Returns the number of words kept. */
async function hearOne({ db, secrets, rec, pkg, deepgram, offline, offlineAsr }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-prehear-'));
  try {
    // The same sound the render times from (src/media/render.js buildAudio): its words land on the render's clock.
    const wav = path.join(work, 'recording.wav');
    await normaliseWav(rec.path, wav);
    const duration = await durationOf(wav);
    const heard = offline
      ? await offlineAsr(wav, { language: pkg.language === 'en' ? 'english' : 'hindi' })
      : await deepgram(wav, { apiKey: await secrets.get(DEEPGRAM_KEY), keyterms: keytermsFrom(pkg.scenes) });
    const words = transcriptWords((heard.words ?? []).map((w) => offline ? { ...w, text: romaniseToken(w.text) } : w));
    if (!words.length) return 0;
    const transcript = parseTranscript({ source: truncate(`${heard.engine}, heard on this PC before the cloud render`, 120), method: 'asr', words }, { duration });
    // Read again just before writing: anything saved with the recording meanwhile stays.
    const now = db.get('SELECT meta_json FROM assets WHERE id = ?', rec.id);
    if (!now || savedTranscript({ meta_json: now.meta_json })) return 0;
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...parseJson(now.meta_json, {}), transcript }), rec.id);
    db.audit('system', 'asset.transcript', rec.id, { words: transcript.words.length, source: transcript.source });
    return transcript.words.length;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Hear, on this PC, the recordings of the videos about to render in the cloud (see the top of this file).
 * Returns { heard: [contentId], skipped: reason | null }. `deepgram` is for the tests.
 */
export async function hearForCloud({ db, secrets, settings, contentIds, log = () => {}, deepgram = transcribeDeepgram, offlineAsr = transcribeFasterWhisper }) {
  const offline = settings.production?.timing?.method === 'faster-whisper';
  if (!offline && settings.production?.timing?.method !== 'deepgram') return { heard: [], skipped: 'caption timing is not set to Deepgram or offline faster-whisper' };
  if (!offline && !secrets?.has?.(DEEPGRAM_KEY)) return { heard: [], skipped: 'no Deepgram key in Secrets' };
  const heard = [];
  for (const contentId of contentIds) {
    const version = currentVersion(db, contentId);
    const rec = version ? recordingFor(db, contentId, version.package) : null;
    if (!rec?.path || !fs.existsSync(rec.path) || savedTranscript(rec)) continue;
    if (!offline && promisedLimits(db, settings, contentId, version.package).noDeepgram) continue; // the page said his voice is not sent to Deepgram: the cloud times it itself
    try {
      const t0 = Date.now();
      const n = await hearOne({ db, secrets, rec, pkg: version.package, deepgram, offline, offlineAsr });
      if (n) {
        heard.push(contentId);
        log(`${rec.original_name ?? rec.id}: ${n} words heard on this PC by ${offline ? 'offline faster-whisper' : 'Deepgram'} (${Math.round((Date.now() - t0) / 1000)} s) for the cloud render's captions`);
      }
    } catch (err) {
      // The cloud then times this recording itself, as before.
      log(`${rec.original_name ?? rec.id}: not heard before the cloud render (${truncate(String(err.message ?? err), 160)}); the cloud times it itself`, null, 'warn');
    }
  }
  return { heard, skipped: null };
}
