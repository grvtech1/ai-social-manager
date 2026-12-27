// UI3 "Your files": the rules of private text in a screen recording, without a DOM. GET /api/assets/:id/screen ->
// { state, screen, cleanUrl, stale, redraw }. One rule above all: "nothing private found" is said only for a finished look
// through the whole recording, with the settings as they are now. Everything else is "not looked through", in its words.
import { PRIVATE as P } from '../../strings/en.files-more.js';
import { fmt } from '../../strings/en.js';

/**
 * -> { code, count }. code: 'none' | 'running' | 'notDrawn' | 'failed' | 'noReader' | 'stale' | 'off' | 'partial' | 'found' | 'nothing'.
 * An answer the screen does not know is 'none': never better than it is.
 */
export function verdictOf(answer) {
  const screen = answer?.screen;
  const privacy = screen?.privacy;
  const count = privacy?.items?.length ?? 0;
  const as = (code) => ({ code, count });
  if (answer?.state === 'queued' || answer?.state === 'running') return as('running');
  if (answer?.drawn === false) return as('notDrawn');
  if (answer?.state === 'failed') return as('failed');
  if (!privacy?.status) return as('none');
  if (privacy.status === 'no_ocr') return as('noReader');
  if (!['ok', 'partial', 'off'].includes(privacy.status)) return as(privacy.status === 'failed' ? 'failed' : 'none');
  if (privacy.frames === 0) return as('failed'); // no picture of it could be read
  if (answer.stale) return as('stale');
  if (privacy.status === 'off') return as('off');
  if (privacy.status === 'partial') return as('partial');
  return as(count ? 'found' : 'nothing');
}

export const verdictText = ({ code, count }) => (code === 'found' && count === 1 ? P.verdict.foundOne : fmt(P.verdict[code] ?? P.verdict.none, { n: count }));

/** Finished, for the whole recording: only then is the app's look more than a help to his own. */
export const lookedThrough = (code) => code === 'found' || code === 'nothing';
/** May he say what is private and what is not? Only on a list that stands. */
export const canChoose = (code) => code === 'found' || code === 'partial' || code === 'notDrawn';

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function spanText(t0, t1) {
  const from = clock(t0);
  const to = clock(t1);
  return from === to ? fmt(P.at, { from }) : fmt(P.span, { from, to });
}

export const timeText = clock;
export const kindText = (kind) => P.kinds[kind] ?? P.kinds.other;

export const itemsOf = (answer) => (answer?.screen?.privacy?.items ?? []).map((it) => Object.freeze({
  id: it.id, kind: kindText(it.kind), label: it.label ?? '', t0: it.t0, t1: it.t1, hidden: !it.keep,
}));

/** The ticked items a press would change: "show" (keep = true) takes the hidden ones, "hide" the shown ones. */
export const changesOf = (items, picked, keep) => items.filter((it) => picked.has(it.id) && it.hidden === keep);

/** What a press draws again, in sentences said before it. */
export function redrawLines(redraw, usedIn = []) {
  const video = redraw?.video ?? null;
  const title = video?.title || P.untitled;
  const others = usedIn.some((use) => use.type === 'video' && use.now !== false && use.id !== video?.id);
  return [
    video ? fmt(redraw.again ? P.videoAgain : P.videoLocked, { title }) : P.noVideo,
    others ? P.others : '',
  ].filter(Boolean);
}

/** Which file plays beside the list, and what it is. `original` = the recording's own address. */
export function copyOf(answer, original) {
  const clean = answer?.cleanUrl ?? '';
  if (!clean || !(answer?.screen?.clean?.blurred > 0)) return { src: clean || original || '', caption: P.asIs };
  return { src: clean, caption: lookedThrough(verdictOf(answer).code) || verdictOf(answer).code === 'partial' ? P.hiddenCopy : P.oldCopy };
}
