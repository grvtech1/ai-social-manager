// App v5 P1D (PR D4): the Make board model (pure, immutable). Each line as a shot card with a clear state, the readout
// ("6 of 8 ready · about 4 min left"), the counts per look, the timeline segments and what keeps the page polling.
// Times come only from the server's history: no number is ever made up here.
import { STRINGS, fmt } from '../../strings/en.js';

const M = STRINGS.make;
const ST = M.state;
const INSTANT = new Set(['face', 'text']);
const ACTIVE = new Set(['queued', 'making', 'paused']); // paused: a job waiting for D: or space on C: (it can start any moment)
const WAITING = new Set(['drive', 'kaggle', 'disk', 'setup']);

/** 75 -> '1:15'; with approx -> 'about 1:15'. '' when unknown. */
export function timeText(seconds, approx) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.floor(seconds);
  const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return approx ? fmt(M.about, { t }) : t;
}

const lookOf = (state, key) => state.looks.find((l) => l.key === key) ?? null;
export const shotOf = (state, lineId, look) => state.shots.find((s) => s.lineId === lineId && s.look === look) ?? null;
/** A 3D line, or a Paper line with a drawing he chose, whose saved full-size shot can go into the video (the server says so while the switch is on): it is ready for Next: Post and is no longer "Preview only". */
export const threeDSaved = (state, line) => (line?.look === '3d' || line?.look === 'riso') && state.shotPromotion === true && line.canApply === true;
const lineNumber = (state, lineId) => state.lines.find((l) => l.lineId === lineId)?.n ?? null;

/** What the shot of this line (for its current look) is doing now. */
function kindOf(state, line, shot) {
  if (line.evidence?.status === 'capture_required') return 'capture'; // a demo step with no proof of its own: nothing is made for it, in any look
  if (!line.look) return 'notMade';
  if (threeDSaved(state, line) && !ACTIVE.has(shot?.state)) return 'ready'; // the saved shot goes in; its preview (made, gone or failed) is not needed. A job still running is refused by the server
  if (shot && shot.state !== 'none') return shot.state;
  if (['screen', 'clip'].includes(line.look) && line.inVideo) return 'ready'; // after Next: Post the page or clip is in the video; the shot of the old version is not needed
  const av = state.availability[line.look];
  if (INSTANT.has(line.look) && av?.available === true) return 'ready'; // an answer that did not say true (not checked) is not made
  if (av?.available === false && WAITING.has(av.waits)) return 'waits';
  return 'notMade';
}

function queuedStatus(state, shot) {
  const ahead = shot?.ahead ?? [];
  if (ahead.length === 1 && ahead[0].contentId === state.id && ahead[0].lineId) {
    const n = lineNumber(state, ahead[0].lineId);
    if (n !== null) return { title: ST.next, detail: fmt(ST.afterShot, { n }), label: fmt(ST.nextAfter, { n }) };
  }
  const label = ahead.length === 0 ? ST.nextInLine : ahead.length === 1 ? ST.jobOne : fmt(ST.jobsMany, { n: ahead.length });
  return { title: ST.next, detail: label, label };
}

function makingStatus(shot) {
  const m = shot?.minutesLeft ?? null;
  const pct = shot?.progress ?? null;
  if (pct === null) return { title: ST.makingDots, detail: m ? fmt(ST.timeOnly, { m }) : '', label: [ST.makingDots, m ? fmt(ST.timeOnly, { m }) : ''].filter(Boolean).join(' ') };
  const title = fmt(ST.makingPct, { pct }); // "Making 62%" over "about 1 min": the chip fits two lines at 1280
  const detail = m ? fmt(ST.timeOnly, { m }) : '';
  return { title, detail, label: detail ? `${title} · ${detail}` : title };
}

/** The words on the card for its state: { title, detail, fix, action, label } (label = the full sentence for screen readers). */
function statusOf(state, kind, line, shot) {
  const av = state.availability[line.look] ?? {};
  const fixOr = (fix) => fix || M.fixGeneric;
  switch (kind) {
    case 'ready': return null;
    case 'queued': return queuedStatus(state, shot);
    case 'making': return makingStatus(shot);
    case 'paused': { // no position, no progress, no Try again: it starts again on its own
      const detail = shot?.error?.message || shot?.reason || ST.pausedWhy;
      return { title: ST.paused, detail, label: `${ST.paused}: ${detail}` };
    }
    case 'capture': return { title: ST.capture, detail: ST.captureWhy, fix: ST.captureFix, label: `${ST.capture}: ${ST.captureWhy}` };
    case 'failed': return { title: ST.failed, detail: shot?.error?.message ?? '', fix: fixOr(shot?.error?.fix), action: ST.tryAgain, label: ST.failed };
    case 'waits': return { title: ST.waits[av.waits], detail: av.reason, fix: fixOr(av.fix), label: ST.waits[av.waits] };
    case 'gone': {
      const title = av.waits === 'drive' ? ST.goneDrive : ST.gone;
      return { title, detail: shot?.error?.message ?? '', fix: fixOr(shot?.error?.fix || av.fix), label: title };
    }
    default: return { title: ST.notMade, detail: '', label: ST.notMade };
  }
}

function cardOf(state, line) {
  const shot = line.look ? shotOf(state, line.lineId, line.look) : null;
  const kind = kindOf(state, line, shot);
  const look = lookOf(state, line.look);
  const isCard = line.look === 'text' && !shot?.previewUrl;
  return Object.freeze({
    lineId: line.lineId,
    n: line.n,
    text: line.text,
    look: line.look,
    lookLabel: look?.name ?? M.lookNone,
    previewOnly: look?.previewOnly === true && !threeDSaved(state, line),
    sourceCheck: line.evidence?.status === 'source_check', // his look on a real demo step: kept, with a warning
    fresh: kind === 'ready' && line.look === '3d' && ['stale', 'unverified'].includes(shot?.fresh) && shot?.master?.state !== 'saved' ? shot.fresh : null, // the preview stays either way; a saved shot says its own state instead (shot.model.js fullShot)
    tag: look?.tag ?? '',
    lookCls: line.look ? `lk-${line.look}` : 'lk-none',
    kind,
    img: isCard ? null : (kind === 'ready' && line.look !== 'clip' && shot?.previewUrl) || line.frame.url || look?.img || null, // a clip's address is a video, not a picture
    card: isCard,
    watch: shot?.pick?.url ?? (kind === 'ready' && line.look === '3d' ? shot?.movieUrl ?? null : null), // the 3D preview, or the clip he chose for the line (kept even when the reader does not accept it): a video to open, never a picture
    watchPick: Boolean(shot?.pick),
    cardText: line.frame.text || line.text,
    progress: kind === 'making' ? shot?.progress ?? null : null,
    atText: timeText(line.start, line.timeApprox),
    status: statusOf(state, kind, line, shot),
  });
}

/** Every line as a card, in line order. */
export const shotCards = (state) => Object.freeze(state.lines.map((l) => cardOf(state, l)));

/**
 * "6 of 8 ready", the time left from history (or "no history yet", or nothing when the estimates did not load), the bar's percent.
 * A line the video would never play its look on (`block`, shot-blocks.js) is not ready whatever is made: when there are such lines the text counts them from the same data
 * ("6 of 8 shots can go in. 2 need a change.") and `fix` names the first one ({ lineId, n, label: "Fix shot 4" }). Without a block there is no `fix` and nothing else changes.
 */
export function readout(state) {
  const cards = shotCards(state);
  const total = cards.length;
  const blocked = state.lines.filter((l) => l.block);
  const ready = cards.filter((c) => c.kind === 'ready' && !blocked.some((l) => l.lineId === c.lineId)).length;
  const pct = total ? Math.round((ready / total) * 100) : 0;
  if (total && ready === total) return Object.freeze({ ready, total, pct, text: fmt(M.allReady, { total }), left: '' });
  const { loaded, totals } = state.estimates;
  const m = totals.remainingMinutes;
  const k = totals.unknownShots;
  let left = '';
  if (loaded && m > 0) left = k === 0 ? fmt(M.left, { m }) : fmt(k === 1 ? M.leftPlusOne : M.leftPlusMany, { m, k });
  else if (loaded && k > 0) left = M.noHistory;
  // the server's 0: nothing left to make (null stays "no history yet"); a line with no look has no shot yet, so it is not "nothing left"
  else if (loaded && m === 0 && state.lines.every((l) => l.look)) left = M.leftNone;
  if (blocked.length) {
    const text = `${fmt(M.canGoIn, { n: total - blocked.length, total })} ${blocked.length === 1 ? M.needChangeOne : fmt(M.needChangeMany, { k: blocked.length })}`;
    return Object.freeze({ ready, total, pct, text, left, fix: Object.freeze({ lineId: blocked[0].lineId, n: blocked[0].n, label: fmt(M.fixShot, { n: blocked[0].n }) }) });
  }
  return Object.freeze({ ready, total, pct, text: fmt(M.readyOf, { n: ready, total }), left });
}

/** Every catalog look with its count in this video; a look with no shot is dimmed, never removed. */
export const lookCounts = (state) => Object.freeze(state.looks.map((l) => {
  const count = state.lines.filter((line) => line.look === l.key).length;
  return Object.freeze({ key: l.key, label: l.name, tag: l.tag, img: l.img, count, dim: count === 0 });
}));

/** True when there are at least two shots and no two neighbours share a look (the "no two shots look the same" hint). */
export const looksDiffer = (lines) => lines.length > 1 && lines.every((l, i) => i === 0 || (l.look && l.look !== lines[i - 1].look));

/** The timeline strip: each line's share of the length in percent (even split when the times are unknown). */
export function segments(state) {
  const lines = state.lines;
  const timed = lines.every((l) => l.start !== null && l.end !== null && l.end > l.start);
  const total = timed ? Math.max(state.seconds ?? 0, lines.at(-1)?.end ?? 0) : 0;
  return Object.freeze(lines.map((l, i) => {
    const from = timed && total ? (l.start / total) * 100 : (i / lines.length) * 100;
    const width = timed && total ? ((l.end - l.start) / total) * 100 : 100 / lines.length;
    return Object.freeze({ lineId: l.lineId, n: l.n, look: l.look, cls: l.look ? `lk-${l.look}` : 'lk-none', from, width });
  }));
}

/** The page polls only while a shot is waiting in the queue or being made (a 3D line's full-size shot too, whatever its preview says). */
export const hasActiveShot = (state) => shotCards(state).some((c) => ACTIVE.has(c.kind)) || state.shots.some((s) => ACTIVE.has(s.master?.state));

/** The numbers of the shots that are not ready (Next: Post names them). */
export const notReadyNumbers = (state) => shotCards(state).filter((c) => c.kind !== 'ready').map((c) => c.n);

/**
 * Heavy shots that are not made and can be made now ("Make the rest"). An AI clip that still needs its shot written waits for him.
 * The cloud makes one AI clip at a time per video: at most the first clip line is started, and none while a clip is queued or making.
 */
/** Real screen on a line that plays his recording: nothing to make (it plays as it is, or its file must be added again). */
export const playsRecording = (line) => line?.look === 'screen' && line?.evidence?.kind === 'recording';
/** ...and its file is gone from this PC (the server says so on the line). */
export const recordingGone = (line) => playsRecording(line) && line.inVideo === false;

export function heavyNotMade(state) {
  const cards = shotCards(state);
  const plays = new Set(state.lines.filter(playsRecording).map((l) => l.lineId));
  const startable = cards.filter((c) => c.kind === 'notMade' && c.look && !INSTANT.has(c.look) && !plays.has(c.lineId) && state.availability[c.look]?.available === true
    && !(c.look === 'clip' && shotOf(state, c.lineId, 'clip')?.needsShot === true));
  const clipBusy = cards.some((c) => c.look === 'clip' && ACTIVE.has(c.kind));
  const oneClip = clipBusy ? [] : startable.filter((c) => c.look === 'clip').slice(0, 1);
  return Object.freeze(startable.filter((c) => c.look !== 'clip' || oneClip.includes(c)));
}
