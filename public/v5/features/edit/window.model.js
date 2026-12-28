// Editor 2c: "Preview this section" on the Edit screen. Pure. What he chose (a sentence, or words), as the server takes it: it finds
// the place in the join's own plan. The state of the request ({ phase: 'idle' | 'making' | 'ready' | 'failed', from, preview, jobId,
// why, took }) from the server's answer and its job, and what the status line and the notes say. The last good preview stays
// in the state while a new one is made or when one fails.
import { ownFile } from '../../core/own-path.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PART } from '../../strings/en.part.js';
import { clockText, insertSpan, lineTime } from './clock.model.js';

const E = STRINGS.edit;
export const IDLE = Object.freeze({ phase: 'idle', from: 0, preview: null, jobId: null, why: '' });
const NOTES = Object.freeze({ 'layout of the first point': E.winLayout });
const LONGEST = 10; // s, as the server takes them (src/edit/window.js)

/** The sentence he is at (a retake that is not used is none: the next one): { line: its id, from: where it stands in the video (when it is out: the next one that is in it) }; without one the first of the video. */
export function sectionAt(doc, clock, focusLine) {
  const inVideo = doc.lines.filter((l) => lineTime(doc, clock, l) !== null);
  const heard = inVideo.find((l) => l.k >= (focusLine ?? 0)) ?? inVideo.at(-1);
  return { line: doc.lines[focusLine]?.id ?? heard?.id ?? null, from: heard ? lineTime(doc, clock, heard) : 0 };
}

/**
 * The words { fromWord, toWord } he chose: { line, from, until, over }: the sentence they begin in, and `until` the last one of them that is in the video.
 * over: they go on longer than a section can.
 */
export function sectionOf(doc, clock, { fromWord, toWord }) {
  const kept = Array.from({ length: toWord - fromWord + 1 }, (_, k) => fromWord + k).filter((i) => typeof clock.starts[i] === 'number');
  const at = sectionAt(doc, clock, doc.words[kept[0] ?? fromWord]?.line);
  const ends = insertSpan(doc, clock, { fromWord, toWord })?.to ?? at.from;
  return { ...at, until: kept.at(-1) ?? null, over: ends - at.from > LONGEST };
}

/** A preview the screen may show (this app's own file), as { url, from, to, seconds, key, approximate }, else null. */
function shown(p) {
  if (!p || !ownFile(p.url)) return null;
  return { url: p.url, from: p.from, to: p.to, seconds: p.seconds, key: p.key, approximate: Array.isArray(p.approximate) ? p.approximate : [] };
}

/**
 * The state after POST .../window-preview answered ({ state, preview, job, took }); `from`: where the page has the sentence; `kept`: the last good
 * preview. Nothing to follow (no job and no section of this app's own) ends failed at once, so he can ask again.
 */
export function fromAnswer(answer, from, kept = null) {
  const preview = shown(answer?.preview);
  const jobId = typeof answer?.job?.id === 'string' && answer.job.id ? answer.job.id : null;
  if (answer?.state === 'ready' && preview) return { phase: 'ready', from, preview, jobId: null, why: '' };
  return { phase: jobId ? 'making' : 'failed', from, preview: preview ?? kept, jobId, why: '', ...(Number.isFinite(answer?.took) ? { took: answer.took } : {}) };
}

/** The state after the job was read: done (its preview), failed or stopped (the last good one kept), else as it was. */
export function fromJob(job, state) {
  if (job?.status === 'succeeded') {
    const preview = shown(job.result);
    return preview ? { ...state, phase: 'ready', preview, jobId: null, why: '' } : { ...state, phase: 'failed', jobId: null, why: '' };
  }
  // A job's error is never shown: it may name folders of this PC.
  if (['failed', 'cancelled'].includes(job?.status)) return { ...state, phase: 'failed', jobId: null, why: '' };
  return state;
}

const MINUTES_FROM = 90; // s: from here on in minutes
/** How long it takes: what the last one took, once the server has said it. */
function takes({ jobId, took }) {
  if (!jobId) return '';
  if (took === undefined) return ` ${E.winTakes}`;
  return ` ${took < MINUTES_FROM ? fmt(E.winTook, { n: Math.max(1, took) }) : fmt(E.winTookMin, { n: Math.round(took / 60) })}`;
}

/** The status line. `state.over`: he chose more than a section can hold, which is said. */
export function statusText(state) {
  const p = state.preview;
  const over = state.over ? ` ${PART.over}` : '';
  if (state.phase === 'making') return fmt(p ? E.winMakingKept : E.winMaking, { from: clockText(state.from) }) + takes(state) + over;
  if (state.phase === 'ready' && p) return fmt(E.winReady, { from: clockText(p.from), to: clockText(p.to) }) + over;
  if (state.phase === 'failed') return state.why ? fmt(E.winFailed, { why: state.why }) : E.winGone;
  return E.winIdle;
}

/** The plain sentences for what a preview shows differently from the final video. */
export const notesOf = (approximate) => (Array.isArray(approximate) ? approximate.map((a) => NOTES[a]).filter(Boolean) : []);

/** "Section 0:12 to 0:20". */
export const sectionText = (p) => fmt(E.winSection, { from: clockText(p.from), to: clockText(p.to) });
