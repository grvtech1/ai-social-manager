// UI3 step 6: the recorder's book-keeping. Pure and immutable: no DOM, no devices. The session (capture.session.js) feeds it what the devices
// do; the views draw it. takes[line] = the takes of that line, oldest first; a take = { id, url, seconds, bytes, source, used }.

/** At most this many takes of one line are kept; a sixth is refused, so no take is ever dropped without him. */
export const MAX_TAKES = 5;
/** The key of the takes of the whole script (read in the scrolling prompter) next to the 0-based line numbers. */
export const WHOLE = 'all';
const SOURCES = Object.freeze(['voice', 'camera']);
const MIN_SECONDS = 0.5;
// The most the server keeps (src/web/api-content.js: audio_narration 60 MB, take_video 600 MB). A warning comes at 80%.
const LIMITS = Object.freeze({ voice: 60e6, camera: 600e6 });
const WARN_AT = 0.8;
const STOP_AT = 0.9; // stop early: the next tick and the last chunk still fit under the server limit

const make = (s) => Object.freeze(s);
const START = Object.freeze({
  phase: 'idle', source: 'voice', mics: Object.freeze([]), cams: Object.freeze([]), micId: '', camId: '', level: 0, count: 0, seconds: 0, bytes: 0, notice: '',
  problem: null, takes: Object.freeze({}), chosen: Object.freeze({}), savingId: '', saveProblem: null, recId: '', onlyPage: Object.freeze({}),
});
const next = (s, change) => make({ ...s, ...change });

export const initial = () => START;
export const asking = (s) => next(s, { phase: 'asking', problem: null });
export const ready = (s, { mics, cams, micId, camId }) => next(s, { phase: 'ready', problem: null, mics: Object.freeze([...mics]), cams: Object.freeze([...cams]), micId, camId, level: 0 });
export const counting = (s, count) => next(s, { phase: 'counting', count, notice: '' });
export const recording = (s, recId = '') => next(s, { phase: 'recording', recId, seconds: 0, bytes: 0, notice: '' });
export const elapsed = (s, seconds) => next(s, { seconds });
export const progress = (s, seconds, bytes) => next(s, { seconds, bytes });
export const withNotice = (s, notice) => next(s, { notice });
/** The browser's store does not have this take, and why: 'space' or 'failed'. */
export const onlyPage = (s, id, why) => (s.onlyPage[id] === why ? s : next(s, { onlyPage: Object.freeze({ ...s.onlyPage, [id]: why }) }));
export const setLevel = (s, level) => (s.level === level ? s : next(s, { level }));
export const failed = (s, key, why = '') => next(s, { phase: 'problem', problem: Object.freeze({ key, why }), level: 0 });
export const toReady = (s) => next(s, { phase: 'ready', problem: null, count: 0 });
export const withSource = (s, source) => next(s, { source: SOURCES.includes(source) ? source : 'voice', phase: 'idle', problem: null, level: 0 });
export const withDevice = (s, kind, id) => next(s, kind === 'cam' ? { camId: id } : { micId: id });

export const takesOf = (s, line) => s.takes[line] ?? [];
export const chosenOf = (s, line) => takesOf(s, line).find((t) => t.id === s.chosen[line]) ?? null;
/** Takes not saved yet are held in the page's memory: past this total no new recording starts until some are saved or deleted. */
const KEPT_CAP = 300e6;
export const keptBytes = (s) => Object.values(s.takes).flat().filter((t) => !t.used).reduce((sum, t) => sum + (t.bytes || 0), 0);
/** Why a line takes no new recording: 'count' (it has MAX_TAKES), 'memory' (too much waits unsaved), or null. */
export const whyNoAdd = (s, line) => (takesOf(s, line).length >= MAX_TAKES ? 'count' : keptBytes(s) >= KEPT_CAP ? 'memory' : null);
export const canAdd = (s, line) => whyNoAdd(s, line) === null;
export const lineSaved = (s, line) => takesOf(s, line).some((t) => t.used);

const putTakes = (s, line, list, chosenId) => next(s, {
  takes: Object.freeze({ ...s.takes, [line]: Object.freeze(list) }),
  chosen: Object.freeze({ ...s.chosen, [line]: chosenId }),
});

/** Adds a take to a line and puts it on show. Refused (the same state back) when the line already has MAX_TAKES. */
export function addTake(s, line, take) {
  if (!canAdd(s, line)) return s;
  return putTakes(s, line, [...takesOf(s, line), Object.freeze({ ...take, used: false })], take.id);
}

export function pick(s, line, id) {
  return takesOf(s, line).some((t) => t.id === id) ? next(s, { chosen: Object.freeze({ ...s.chosen, [line]: id }) }) : s;
}

/** Deletes a take that is not saved; the pick moves to the newest left. A saved take stays: it is already part of the video. */
export function removeTake(s, line, id) {
  const gone = takesOf(s, line).find((t) => t.id === id);
  if (!gone || gone.used) return s;
  const left = takesOf(s, line).filter((t) => t.id !== id);
  return putTakes(s, line, left, s.chosen[line] === id ? (left.at(-1)?.id ?? '') : s.chosen[line]);
}

export const saving = (s, id) => next(s, { savingId: id, saveProblem: null });
export const clearSaveProblem = (s) => next(s, { saveProblem: null });
export const saveFailed = (s, key, why = '') => next(s, { savingId: '', saveProblem: Object.freeze({ key, why }) });
export function saved(s, line, id) {
  const list = takesOf(s, line).map((t) => (t.id === id ? Object.freeze({ ...t, used: true, url: '' }) : t)); // the server has it now: the page lets go of the sound or picture
  return next(putTakes(s, line, list, id), { savingId: '', saveProblem: null });
}

/** Every take not saved yet: [{ line, take }]. What the leave question counts. */
export const unsaved = (s) => Object.entries(s.takes).flatMap(([line, list]) => list.filter((t) => !t.used).map((take) => Object.freeze({ line: /^\d+$/.test(line) ? Number(line) : line, take })));

/** Loudness 0..1 from a byte time-domain reading (128 = silence): the root mean square of the swing, boosted so speech moves the bar. */
export function levelOf(samples) {
  if (!samples?.length) return 0;
  let sum = 0;
  for (const v of samples) sum += ((v - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(sum / samples.length) * 1.5);
}

export const isEmptyTake = ({ bytes, seconds }) => !(bytes > 0) || !(seconds >= MIN_SECONDS);

/** 75 -> "1:15". */
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const limitOf = (source) => LIMITS[source] ?? LIMITS.voice;
/** 'ok' | 'warn' (80% of the server's limit) | 'full' (90%: the recording stops and the take is kept, and it still fits). */
export const limitStatus = (source, bytes) => (bytes >= limitOf(source) * STOP_AT ? 'full' : bytes >= limitOf(source) * WARN_AT ? 'warn' : 'ok');

/** 3200000 -> "3.1 MB". */
export const sizeText = (bytes) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);
