// Editor 2c: "Preview this section" on the Edit screen. Pure. Where the section starts (the focused sentence, on the
// clock after cuts), the state of the request ({ phase: 'idle' | 'making' | 'ready' | 'failed', from, preview, jobId,
// why }) from the server's answer and its job, and what the status line and the notes say. The last good preview stays
// in the state while a new one is made or when one fails.
import { ownFile } from '../../core/own-path.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PART } from '../../strings/en.part.js';
import { clockText } from './clock.model.js';

const E = STRINGS.edit;
export const IDLE = Object.freeze({ phase: 'idle', from: 0, preview: null, jobId: null, why: '' });
const NOTES = Object.freeze({ 'layout of the first point': E.winLayout });
const tenth = (x) => Math.round(Math.max(0, x) * 10) / 10;

/**
 * The section's start hint (s, to 0.1 s): the middle of the focused sentence's kept words on the clock after cuts (an
 * estimate, so the middle: the server snaps to the sentence the hint falls in). No such sentence: the first kept one.
 */
export function startHint(doc, clock, focusLine) {
  const timed = (l) => l.words.filter((i) => typeof clock.starts[i] === 'number');
  const kept = doc.lines.filter((l) => l.kind === 'kept' && timed(l).length);
  const line = kept.find((l) => l.k === focusLine) ?? kept[0];
  if (!line) return 0;
  const words = timed(line);
  const last = words.at(-1);
  const end = clock.starts[last] + (doc.words[last].end - doc.words[last].start) / clock.pace;
  return tenth((clock.starts[words[0]] + end) / 2);
}

const SHORTEST = 5; // s, as the server takes them (src/web/api-editor-window.js)
const LONGEST = 10;
const keptOf = (clock, { fromWord, toWord }) => Array.from({ length: toWord - fromWord + 1 }, (_, k) => fromWord + k).filter((i) => typeof clock.starts[i] === 'number');
/** Where the words are heard in the video: { from, to } in its seconds, or null when all of them are out. */
export function heardFromTo(doc, clock, words) {
  const kept = keptOf(clock, words);
  const last = kept.at(-1);
  return last === undefined ? null : { from: clock.starts[kept[0]], to: clock.starts[last] + (doc.words[last].end - doc.words[last].start) / clock.pace };
}

/**
 * The section that holds the words { fromWord, toWord }: { from, length } in seconds of the video. The server starts it at the
 * sentence `from` falls in; it ends after the last of the words, or after 10 seconds (`over`: the words go on longer than that).
 */
export function sectionOf(doc, clock, { fromWord, toWord }) {
  const kept = keptOf(clock, { fromWord, toWord });
  const line = doc.lines[doc.words[kept[0] ?? fromWord]?.line];
  const from = startHint(doc, clock, line?.k);
  const begins = clock.starts[line?.words.find((i) => typeof clock.starts[i] === 'number')] ?? from;
  const ends = heardFromTo(doc, clock, { fromWord, toWord })?.to ?? begins;
  return { from, length: Math.min(LONGEST, Math.max(SHORTEST, tenth(ends - begins + 0.5))), over: ends - begins > LONGEST };
}

/** A preview the screen may show (this app's own file), as { url, from, to, seconds, key, approximate }, else null. */
function shown(p) {
  if (!p || !ownFile(p.url)) return null;
  return { url: p.url, from: p.from, to: p.to, seconds: p.seconds, key: p.key, approximate: Array.isArray(p.approximate) ? p.approximate : [] };
}

/**
 * The state after POST .../window-preview answered ({ state, preview, job }); `from`: the hint sent; `kept`: the last good
 * preview. Nothing to follow (no job and no section of this app's own) ends failed at once, so he can ask again.
 */
export function fromAnswer(answer, from, kept = null) {
  const preview = shown(answer?.preview);
  const jobId = typeof answer?.job?.id === 'string' && answer.job.id ? answer.job.id : null;
  if (answer?.state === 'ready' && preview) return { phase: 'ready', from, preview, jobId: null, why: '' };
  return { phase: jobId ? 'making' : 'failed', from, preview: preview ?? kept, jobId, why: '' };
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

/** The status line. `state.over`: he chose more than a section can hold, which is said. */
export function statusText(state) {
  const p = state.preview;
  const over = state.over ? ` ${PART.over}` : '';
  if (state.phase === 'making') return fmt(p ? E.winMakingKept : E.winMaking, { from: clockText(state.from) }) + over;
  if (state.phase === 'ready' && p) return fmt(E.winReady, { from: clockText(p.from), to: clockText(p.to) }) + over;
  if (state.phase === 'failed') return state.why ? fmt(E.winFailed, { why: state.why }) : E.winGone;
  return E.winIdle;
}

/** The plain sentences for what a preview shows differently from the final video. */
export const notesOf = (approximate) => (Array.isArray(approximate) ? approximate.map((a) => NOTES[a]).filter(Boolean) : []);

/** "Section 0:12 to 0:20". */
export const sectionText = (p) => fmt(E.winSection, { from: clockText(p.from), to: clockText(p.to) });
