// App v5 P1D (PR D4): the Make screen's calls. `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError): it
// returns the answer's `data` and throws an ApiError with the server's plain message and hint.
// The make read and the estimates (P1D PR D2), Mix / One look (D2) and remake (D3) are new endpoints; the look pick, plan
// and Undo are P1B's (src/web/api-looks.js, api-ai-picks.js); the preflight and waveform already exist.
// Only `apply` (Next: Check, D8) makes a new version of the video and takes an OK away, and the server asks first.
import { lostReply } from '../../core/write-guard.js';
import { WRITE } from '../../strings/en.write.js';
import { STRINGS } from '../../strings/en.js';

const enc = encodeURIComponent;
const soft = (p) => p.catch(() => null);
const MODES = new Set(['mix', 'one']);
const KINDS = new Set(['clip', 'drawing']);

/**
 * { make, estimates, preflight }. The make answer must load. The estimates and the preflight may fail: null estimates show
 * no time (never a made-up one), a null preflight shows "Could not check this PC".
 */
export async function loadMake(api, id) {
  const [make, estimates, preflight] = await Promise.all([
    api('GET', `/api/content/${enc(id)}/make`),
    soft(api('GET', `/api/content/${enc(id)}/looks/estimates`)),
    soft(api('GET', '/api/preflight')),
  ]);
  return { make, estimates, preflight };
}

const revsOf = (lines) => Object.fromEntries((lines ?? []).map((l) => [l.lineId, l.rev]));
const withVersion = (versionId) => (typeof versionId === 'string' && versionId ? { versionId } : {});

export const makeApi = (api) => Object.freeze({
  make: (id) => api('GET', `/api/content/${enc(id)}/make`),
  estimates: (id) => api('GET', `/api/content/${enc(id)}/looks/estimates`),
  preflight: () => api('GET', '/api/preflight'),
  // { mode: 'mix' } gives every line a look so no two neighbours match; { mode: 'one', look } puts one look on every line.
  // revs = each line's rev the screen saw (409 when a line changed in another window). Answer: { lines, pickId, skipped, notes }.
  // versionId (every change below) = the script version the screen showed: the server refuses a change on another version (409 Reload).
  mix: (id, { mode, look = null, lines = [], versionId = null }) => {
    if (!MODES.has(mode)) return Promise.reject(new TypeError(`unknown mode ${mode}`));
    if (mode === 'one' && !look) return Promise.reject(new TypeError('One look needs a look'));
    return api('POST', `/api/content/${enc(id)}/looks/mix`, { mode, ...(mode === 'one' ? { look } : {}), revs: revsOf(lines), ...withVersion(versionId) });
  },
  // Makes this one shot again (no version, no approval change). Answer: { shot: { lineId, look, state, position, ahead }, job }.
  // `shot` = what an AI clip shows, when the script wrote none (the server checks it and says what is wrong in plain words).
  // `action` = what a 3D shot shows ('word' | 'repair'), only when he chose it.
  remake: (id, lineId, look = null, shot = null, versionId = null, action = null) => {
    const said = typeof shot === 'string' ? shot.trim() : '';
    return api('POST', `/api/content/${enc(id)}/shots/${enc(lineId)}/remake`, { ...(look ? { look } : {}), ...(said ? { shot: said } : {}), ...(action ? { action } : {}), ...withVersion(versionId) });
  },
  // The full-size 3D shot (P06 C1; laptop only, behind Settings, Reel engine, "Save finished 3D shots"). Makes it for the line: no version, no approval change.
  // Answer: { shot, job: { id, status } } when queued, or { shot: { state: 'wait' }, job: null, wait: { message, fix } } when the engine's queue is full.
  master: (id, lineId, versionId = null) => api('POST', `/api/content/${enc(id)}/shots/${enc(lineId)}/master`, withVersion(versionId)),
  // Saves that finished full-size shot (the job that made it) to the line. Answer: { assetId, state: 'saved', next }.
  promote: (id, lineId, { versionId = null, jobId = null } = {}) => api('POST', `/api/content/${enc(id)}/shots/${enc(lineId)}/promote`, { ...withVersion(versionId), ...(jobId ? { jobId } : {}) }),
  // A file he chose for the line (P08 C5; laptop only, behind the same switch): a clip from one of his reels (kind 'clip', with its timeline file and the second of the
  // reel it starts at) or his own Paper drawing (kind 'drawing', one file). One raw body: the timeline bytes first (their size is in the address), then the file.
  // Answer: { assetId, state: 'saved', next }.
  reuse: (id, lineId, { kind, versionId = null, file, timeline = null, fromS = 0 }) => {
    if (!KINDS.has(kind)) return Promise.reject(new TypeError(`unknown kind ${kind}`));
    const query = new URLSearchParams({ kind, ...withVersion(versionId), ...(timeline ? { timelineBytes: String(timeline.size) } : {}), ...(kind === 'clip' && fromS > 0 ? { from: String(fromS) } : {}) });
    return api('POST', `/api/content/${enc(id)}/shots/${enc(lineId)}/pick?${query}`, new Blob(timeline ? [timeline, file] : [file]), { raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
  },
  // Next: Check. Puts the looks into the video as ONE new version and queues its render. The server asks first when the video is
  // approved or scheduled (409 needs_confirm); the same call with confirm:true goes on. When the question was the 3D one (details.threeD) the call
  // also says confirmThreeD:true: a Confirm to the looks-only question never lets a 3D shot in. Answer: { versionId, job }.
  apply: (id, { lines = [], confirm = false, confirmThreeD = false, versionId = null } = {}) => api('POST', `/api/content/${enc(id)}/looks/apply`, { revs: revsOf(lines), ...(confirm ? { confirm: true } : {}), ...(confirmThreeD ? { confirmThreeD: true } : {}), ...withVersion(versionId) }),
  // His pick for one line (P1B): no render, no version. `rev` = the line's rev the screen saw.
  setLook: (id, lineId, look, rev) => api('PUT', `/api/content/${enc(id)}/looks/${enc(lineId)}`, { look, rev }),
  // Plans a look for every line that has none (P1B): { planned, pickId }.
  plan: (id) => api('POST', `/api/content/${enc(id)}/looks/plan`, {}),
  // Takes back a Mix, One look or plan (P1B). The video's id is required (422 without it).
  undo: (id, pickId) => api('POST', `/api/ai-picks/${enc(pickId)}/undo?content=${enc(id)}`, {}),
  waveform: (assetId) => api('GET', `/api/assets/${enc(assetId)}/waveform`),
  // W0.3: the words a ZONOS voice run stopped on ({ words, twoReadings, stopped }), and his spelling of them (makeAgain queues the voice again).
  voiceWords: (id) => api('GET', `/api/voice-words/pending?contentId=${enc(id)}`),
  saveVoiceWords: (id, words, makeAgain) => api('POST', '/api/voice-words', { words, ...(makeAgain ? { contentId: id, makeAgain: true } : {}) }),
});

/** { message, fix } for a failed call: the server's plain message, and its hint as the Fix (or a plain Fix when it gave none). */
export function errorParts(err) {
  if (lostReply(err)) return Object.freeze({ message: WRITE.unknown, fix: '' });
  const message = typeof err?.message === 'string' && err.message.trim() ? err.message.trim() : STRINGS.make.failedGeneric;
  const hint = typeof err?.hint === 'string' ? err.hint.trim() : '';
  return Object.freeze({ message, fix: hint || STRINGS.make.fixGeneric });
}

/** The server's plain message and its hint, nothing else (no code, no stack). */
export function plainError(err) {
  const message = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!message) return STRINGS.make.failedGeneric;
  const hint = typeof err?.hint === 'string' ? err.hint.trim() : '';
  return hint ? `${message} ${hint}` : message;
}
