// UI3 step 6: "Use this take". The take goes through the upload the Edit screen already uses (editApi.upload: kind take_video, owned, his tick for
// the voice), so the server handles it exactly like a recording he uploaded. Once at a time; a failure keeps the take and says what to do next.
import { uploadProblem } from './errors.model.js';
import { WHOLE } from './capture.model.js';

const EXT = 'webm';

/** "line-3-take-2.webm" ("script-take-2.webm" for the whole script): line is the 0-based index, n the number of this take of the line. */
export const fileNameFor = (line, mime, n) => `${line === WHOLE ? 'script' : `line-${line + 1}`}-take-${n}.${/mp4/i.test(mime) ? 'mp4' : EXT}`;
const typeOf = (mime) => String(mime || '').split(';')[0] || 'video/webm';

/**
 * -> { ok: true } | { ok: false, key, why } | { ok: false, busy: true } | { ok: false, alreadySaved: true }.
 * key is a problem of strings/en.record.js PROBLEMS, or 'consent' (his tick is missing: nothing is sent).
 */
export async function useTake({ session, calls, id, line, takeId, consent, makeFile }) {
  const st = session.state();
  if (st.savingId) return { ok: false, busy: true };
  const take = (st.takes[line] ?? []).find((t) => t.id === takeId);
  if (take?.used) return { ok: false, alreadySaved: true };
  if (consent !== true) return { ok: false, key: 'consent', why: '' };
  const kept = session.blobOf(takeId);
  if (!take || !kept) return { ok: false, key: 'failed', why: 'this take is not in the page any more' };
  const n = (st.takes[line] ?? []).findIndex((t) => t.id === takeId) + 1;
  session.saving(takeId);
  try {
    await calls.upload(id, makeFile(kept.blob, fileNameFor(line, kept.mime, n), typeOf(kept.mime)), { consent: true });
  } catch (err) {
    const p = uploadProblem(err);
    session.saveFailed(p.key, p.why);
    return { ok: false, key: p.key, why: p.why };
  }
  session.saved(line, takeId);
  return { ok: true };
}
