// UI3 step 6: "Use this take". A camera take goes through the upload the Edit screen already uses (take_video, owned, his tick for the voice);
// a voice-only take goes the way the older recorder sends a narration (audio_narration). Either way the server handles it like a file he
// uploaded himself. Once at a time; a failure keeps the take and says what to do next.
import { uploadProblem } from './errors.model.js';
import { WHOLE, limitOf } from './capture.model.js';

// What the server takes for each kind (src/web/api-content.js): a narration is .wav .mp3 .m4a .webm .ogg; a take .mp4 .mov .webm.
const extOf = (mime, source) => (/ogg/i.test(mime) ? 'ogg' : /mp4/i.test(mime) ? (source === 'voice' ? 'm4a' : 'mp4') : 'webm');

/** "line-3-take-2.webm", or "script-take-2.webm" for the whole script: line is the 0-based index, n the number of this take of the line. */
export const fileNameFor = (line, mime, n, source = 'camera') => `${line === WHOLE ? 'script' : `line-${line + 1}`}-take-${n}.${extOf(mime, source)}`;
const typeOf = (mime, source) => String(mime || '').split(';')[0] || (source === 'voice' ? 'audio/webm' : 'video/webm');

/**
 * -> { ok: true, source, response } | { ok: false, key, why } | { ok: false, busy: true } | { ok: false, alreadySaved: true }.
 * key is a problem of strings/en.record.js PROBLEMS, or 'consent' (his tick is missing: nothing is sent). `response` is the server's answer.
 * calls = { upload, uploadNarration } (record.api.js).
 */
export async function useTake({ session, calls, id, line, takeId, consent, readVersion = null, truth = null, makeFile }) {
  const st = session.state();
  if (st.savingId) return { ok: false, busy: true };
  const take = (st.takes[line] ?? []).find((t) => t.id === takeId);
  if (take?.used) return { ok: false, alreadySaved: true };
  if (consent !== true) return { ok: false, key: 'consent', why: '' };
  const kept = session.blobOf(takeId);
  if (!take || !kept) return { ok: false, key: 'failed', why: 'this take is not in the page any more' };
  if (kept.blob.size > limitOf(take.source)) { session.saveFailed('tooBig', ''); return { ok: false, key: 'tooBig', why: '' }; } // never sent: the server would refuse it
  const n = (st.takes[line] ?? []).findIndex((t) => t.id === takeId) + 1;
  const file = makeFile(kept.blob, fileNameFor(line, kept.mime, n, take.source), typeOf(kept.mime, take.source));
  const send = take.source === 'voice' ? calls.uploadNarration : calls.upload;
  session.saving(takeId);
  // The Record screen never sends without a key from a truth it read: with none, it reads again, and even then the take waits until he has read what it now says.
  let keys = null;
  if (truth) {
    keys = truth.keys();
    if (!keys) {
      const fresh = await truth.refresh();
      const key = fresh ? 'changed' : 'unchecked';
      session.saveFailed(key, '');
      return { ok: false, key, why: '' };
    }
  }
  let response;
  try {
    const truthKey = keys?.[take.source === 'voice' ? 'voice' : 'camera'];
    const read = 'readVersion' in take ? take.readVersion : readVersion; // a take found again says the script it was read from, not the one on screen now
    response = await send(id, file, { consent: true, ...(take.source === 'voice' && read ? { readVersion: read } : {}), ...(truthKey ? { truthKey } : {}), ...(take.source !== 'voice' && keys?.reader ? { reader: keys.reader } : {}) });
  } catch (err) {
    const p = uploadProblem(err);
    session.saveFailed(p.key, p.why);
    return { ok: false, key: p.key, why: p.why };
  }
  session.saved(line, takeId);
  return { ok: true, source: take.source, response };
}
