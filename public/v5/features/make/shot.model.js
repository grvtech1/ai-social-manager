// App v5 P1D (PR D4): the selected shot (pure, immutable). The "Show this line as" tiles with their state, estimate, reason
// and Fix (Paper drawing last, "Pick by hand"), the side buttons, and the arrow keys between shot cards.
import { STRINGS, fmt } from '../../strings/en.js';
import { canPickFile, clipsFull, noWord3d, pickOfShot, playsRecording, recordingGone, shotOf, threeDSaved, videoOf } from './board.model.js';
import { blockedSentence } from './next.model.js';

const M = STRINGS.make;
const INSTANT = new Set(['face', 'text']);
const ACTIVE = new Set(['queued', 'making']);
const MASTER_ACTIVE = new Set(['queued', 'making', 'paused']); // the full-size shot (P06 C1) waits, is made, or waits for the drive

/** The chosen line, else the first one; null when the video has no lines. */
export const selectedLine = (state, lineId) => state.lines.find((l) => l.lineId === lineId) ?? state.lines[0] ?? null;

export const defaultSelection = (state) => state.lines[0]?.lineId ?? null;

/** The shot a return link names ('?shot=<line id>'), only when the loaded video really has that line; anything else opens the first line. */
export const hintedSelection = (state, lineId) => (typeof lineId === 'string' ? state.lines.find((l) => l.lineId === lineId)?.lineId : undefined) ?? defaultSelection(state);

/** The time a tile shows: made already, the server's label from past runs, "not checked", or nothing when no time is known. Never a made-up number. */
function estimateText(state, line, key, made) {
  if (made) return M.estReady;
  if (state.availability[key]?.available === null && !INSTANT.has(key)) return M.notChecked;
  if (!state.estimates.loaded) return M.estUnknown;
  const e = state.estimates.byLine[line.lineId]?.[key];
  if (!e) return M.estUnknown;
  if (e.basis === 'instant') return M.estReady;
  return e.basis === 'history' && e.minutes && e.label ? e.label : ''; // no time known: nothing is said
}

const LONG_3D = Object.freeze({ available: false, reason: M.long3d, fix: M.long3dFix });
/** A 3D shot of a line over 15 s of script pace is refused by the server; a look already unavailable keeps its own reason. */
const tooLong = (line, key, av) => key === '3d' && line.long3d === true && av?.available !== false;

const NO_PAGE = Object.freeze({ available: false, reason: M.noPage, fix: M.noPageFix });
/** Real screen on a line no web page of the video says: a shot of it can only fail. */
const nothingToShow = (line, key, av) => key === 'screen' && line.noPage === true && av?.available !== false;

/** A look this line can never take (`shut`, the server's rule), unless it is the look in use: that one says it beside its button. */
function shutTile(line, key) {
  const why = line.look === key ? null : line.shut?.[key];
  if (!why) return null;
  if (why === 'clips') return Object.freeze({ available: false, reason: M.twoClips, fix: M.twoClipsFix });
  if (why === 'picks') return Object.freeze({ available: false, reason: M.twoPicks, fix: M.twoPicksFix });
  return Object.freeze({ available: false, reason: blockedSentence([{ ...line, look: key, block: why }]), fix: '' });
}

function tileOf(state, line, look) {
  const shot = shotOf(state, line.lineId, look.key);
  // The 3D tile says what it would show for this line and why, while no shot shows another choice of his.
  const show3d = look.key === '3d' && (!shot || shot.state === 'none' || shot.action === 'object') ? line.show3d : '';
  const made = shot?.state === 'ready';
  const general = state.availability[look.key];
  const av = shutTile(line, look.key) ?? (tooLong(line, look.key, general) ? LONG_3D : nothingToShow(line, look.key, general) ? NO_PAGE : general);
  const inUse = line.look === look.key;
  const video = videoOf(shot); // the shot of this line in this look only
  const img = look.key === 'text' || video ? null : (made && look.key !== 'clip' && shot.previewUrl) || line.samples[look.key] || (inUse ? line.frame.url : null) || look.img;
  return Object.freeze({
    key: look.key,
    label: look.name,
    previewOnly: look.previewOnly === true && !(inUse && threeDSaved(state, line)), // a 3D or Paper line whose saved shot can go in is no longer "preview only"
    use: show3d || look.use,
    tag: look.tag,
    img,
    video,
    card: look.key === 'text',
    cardText: line.text,
    inUse,
    byHand: !look.mixable,
    available: av.available,
    dim: av.available === false,
    reason: av.available === true ? '' : av.reason,
    fix: av.available === true ? '' : av.fix,
    est: estimateText(state, line, look.key, made),
    disabled: !state.canWrite || av.available === false,
  });
}

/** Every catalog look as a tile; the looks the mix never uses (Paper drawing) come last. */
export function optionTiles(state, line) {
  if (!line) return Object.freeze([]);
  const ordered = [...state.looks.filter((l) => l.mixable), ...state.looks.filter((l) => !l.mixable)];
  return Object.freeze(ordered.map((l) => tileOf(state, line, l)));
}

/** The tiles of the panel: "Show this line as" as optionTiles gives them, except that a 3D line over 15 seconds says it once, in the side box, not again on its own dimmed tile. */
export function panelTiles(state, line) {
  const tiles = optionTiles(state, line);
  if (line?.look !== '3d' || line.long3d !== true) return tiles;
  return Object.freeze(tiles.map((t) => (t.key === '3d' && t.reason === M.long3d ? Object.freeze({ ...t, reason: '', fix: '' }) : t)));
}

function remakeButton(state, line, draft) {
  const shot = line.look ? shotOf(state, line.lineId, line.look) : null;
  const av = line.look ? state.availability[line.look] : null;
  const made = shot && ['ready', 'failed', 'gone'].includes(shot.state);
  const label = made || INSTANT.has(line.look) ? M.remake : M.makeShot;
  if (!state.canWrite) return Object.freeze({ label, disabled: true, reason: M.laptop });
  if (line.evidence?.status === 'capture_required') return Object.freeze({ label, disabled: true, reason: `${M.state.capture}. ${M.state.captureFix}` });
  if (!line.block && line.remakeBlock && line.look === 'clip' && (shot?.state === 'ready' || line.inVideo)) return Object.freeze({ label, disabled: true, reason: M.clipStays });
  const gate = line.block || line.remakeBlock;
  const shut = gate ? blockedSentence([{ ...line, block: gate }]) : ''; // a shot the video would never play is not made from here: an AI clip run costs money
  if (shut) return Object.freeze({ label, disabled: true, reason: shut });
  if (!line.look) return Object.freeze({ label, disabled: true, reason: M.lookNone });
  if (playsRecording(line)) return Object.freeze({ label, disabled: true, reason: recordingGone(line) ? M.recordingGone : M.playsRecording });
  if (shot && ACTIVE.has(shot.state)) return Object.freeze({ label, disabled: true, reason: M.beingMade });
  if (shot?.state === 'paused') return Object.freeze({ label, disabled: true, reason: M.pausedReason });
  if (MASTER_ACTIVE.has(shot?.master?.state)) return Object.freeze({ label, disabled: true, reason: M.full.remakeWait });
  if (av?.available === false) return Object.freeze({ label, disabled: true, reason: av.reason });
  if (nothingToShow(line, line.look, av)) return Object.freeze({ label, disabled: true, reason: M.noPage });
  if (line.look === '3d' && line.long3d) return Object.freeze({ label, disabled: true, reason: M.long3d });
  if (clipsFull(line)) return Object.freeze({ label, disabled: true, reason: `${M.twoClips} ${M.twoClipsFix}` });
  if (noWord3d(state, line) && threeChoice(state, line, draft).on === 'word') return Object.freeze({ label, disabled: true, reason: M.nothing3d });
  return Object.freeze({ label, disabled: false, reason: '' });
}

/**
 * session = { draft (his new choice for a 3D shot, threeChoice), changes: [{ lineId, from, to }] (this session's look changes, newest last), mixPickId (the last Mix or One look) }.
 * Undo takes back this shot's last change first; with none it offers the last Mix; else it is off.
 */
function undoButton(state, line, { changes = [], mixPickId = null }) {
  const mine = [...changes].reverse().find((c) => c.lineId === line.lineId);
  if (mine) return Object.freeze({ kind: 'look', label: M.undoLast, disabled: !state.canWrite, change: mine });
  if (mixPickId) return Object.freeze({ kind: 'mix', label: M.undoMix, disabled: !state.canWrite, pickId: mixPickId });
  return Object.freeze({ kind: null, label: M.undoLast, disabled: true });
}

/**
 * { remake, undo, note, makeNote, laptop, remakeWhy, remakeSeen }. remake.hidden = a Paper line with a drawing he chose: it is finished, so there is nothing to make again (one calm sentence instead).
 * remakeWhy = the reason to print under the remake button; '' when the pick note under the buttons already says it (a line over 15 seconds, a block): one sentence once.
 * remakeSeen = the id of the paragraph that says why the button is off.
 */
export function sideButtons(state, line, session = {}) {
  const remake = remakeButton(state, line, session.draft);
  const picked = line.look === 'riso' && Boolean(shotOf(state, line.lineId, 'riso')?.pick);
  const said = reuseNote(state, line);
  const alike = remake.reason !== '' && (remake.reason === said || (remake.reason === M.long3d && said === STRINGS.make.reuse.tooLong));
  return Object.freeze({
    remake: picked ? Object.freeze({ ...remake, hidden: true }) : remake,
    undo: undoButton(state, line, session),
    note: picked ? STRINGS.make.reuse.picked : line.look === 'riso' ? M.eachChangePaper : M.eachChange,
    makeNote: line.look === 'riso' && !picked ? M.makePaper : '',
    laptop: state.canWrite ? '' : M.laptop,
    remakeWhy: alike ? '' : remake.reason,
    remakeSeen: remake.reason === '' ? '' : alike ? 'mk-reuse-why' : 'mk-remake-why',
    // A demo step with no proof of its own, or a line no page says, gets the way to it: the line's web page. Not on the phone (the picture is taken on the laptop).
    pageHref: state.canWrite && (line.evidence?.status === 'capture_required' || line.noPage) && state.id ? `#/page/${encodeURIComponent(state.id)}/${encodeURIComponent(line.lineId)}?from=make` : '',
  });
}

// ---- what the 3D shot shows: Word (the default) or Repair ----
/**
 * null for a line that is not 3D, else { on: 'word' | 'repair', changed, off (the phone), wait (a shot of the line is being made) }. `draft` = what he chose since
 * the last make (it goes out with Make it again); without one, what the shot shows now. changed = there is a shot and it shows the other choice.
 */
export function threeChoice(state, line, draft) {
  if (line?.look !== '3d') return null;
  const shot = shotOf(state, line.lineId, '3d');
  // With no shot yet, Make shows the object the line names, else the word (src/looks/adapters/3d.js): the button that is on says the same.
  const made = (!shot || shot.state === 'none') && line.object3d ? 'object' : shot?.action ?? 'word';
  const on = draft ?? made;
  return Object.freeze({ on, changed: on !== made && shot !== null && shot.state !== 'none', off: !state.canWrite, wait: MASTER_ACTIVE.has(shot?.state) || MASTER_ACTIVE.has(shot?.master?.state) });
}

// ---- the full-size 3D shot (P06 C1) ----
const F = M.full;
const PREVIEW_ACTIVE = new Set(['queued', 'making', 'paused']);

/** Where a waiting or running full-size shot is: its place in the queue, its percent, or why it waits. Never a guessed time. */
function masterDetail(master) {
  if (master.state === 'paused') return M.state.pausedWhy;
  if (master.state === 'making') return master.progress === null ? '' : fmt(M.state.makingPct, { pct: master.progress });
  if (!master.position) return '';
  const ahead = master.position - 1;
  return ahead === 0 ? M.state.nextInLine : ahead === 1 ? M.state.jobOne : fmt(M.state.jobsMany, { n: ahead });
}

/** What a Repair shot says about its sound (the job's state while it is ready, the saved shot's after it is saved); '' for any other shot or a state it does not know. */
const soundNote = (shot) => (shot.action === 'repair' ? F.sound[shot.master?.sound] ?? '' : '');

/** The reason sentence of a saved shot the reader does not accept ('' when it does, or when there is none). Ends with "Your pick is kept." */
const savedWhy = (saved) => (saved && saved.verdict !== 'verified' ? `${F.why[saved.reason] ?? F.why.digest_mismatch} ${F.pickKept}` : '');

const R = M.reuse;
/** Where a saved clip starts on his reel, read from the saved shot (make.data.js keeps `from` only for a clip from his reels). '' = not known. */
const startNote = (pick) => (pick.route === 'stage-range' && Number.isFinite(pick.from) ? fmt(R.startsAt, { s: pick.from }) : '');
const kindOfPick = (route) => (route === 'stage-range' ? 'clip' : 'drawing');
/** A shot he chose: the reader's verdict in words of "choose the clip (or drawing) again"; a verdict with no known reason says the general one. */
const pickWhy = (kind, saved) => fmt(R.why[saved?.reason] ?? R.why.digest_mismatch, { thing: R.thing[kind] });

/**
 * What a 3D line (or a Paper line with a drawing he chose) says about its full-size shot, or null when it says nothing (the line looks as it always did).
 * { say, detail, reason, note, off, button: { act: 'master' | 'promote', label, off (phone), why (a reason shown beside a waiting button) } | null }
 * Switch on (state.shotPromotion) and the shot has a `master`: the state sentence and its one button. Switch off: only a line that already has a saved
 * shot (`saved`, no `master`) says the one off sentence, and has no button. ui = { savedNow: [lineIds saved in this visit], draft (his new choice, threeChoice) }: with a new choice the buttons wait for its preview.
 * A line with a `pick` (a file he chose, already full size) says the saved states only: Saved, or why not and "Your pick is kept."; it has no make steps.
 * `note` = what the file is, for a picked still ("Finished image. Not editable.").
 */
export function fullShot(state, line, { savedNow = [], draft } = {}) {
  const shot = line?.look === '3d' || line?.look === 'riso' ? shotOf(state, line.lineId, line.look) : null;
  if (!shot) return null;
  const say = (fields) => Object.freeze({ say: '', detail: '', reason: '', note: '', off: '', button: null, ...fields });
  if (!state.shotPromotion) return line.look === '3d' && shot.saved ? say({ off: F.off }) : null;
  if (shot.pick) {
    const kind = kindOfPick(shot.pick.route);
    const note = shot.pick.route === 'riso-still' ? R.stillNote : '';
    if (shot.saved?.verdict === 'verified') return say({ say: savedNow.includes(line.lineId) ? F.savedChecks : F.saved, note: note || startNote(shot.pick) });
    return say({ say: `${pickWhy(kind, shot.saved)} ${F.pickKept}`, note });
  }
  const master = shot.master;
  if (!master) return null;
  const phone = !state.canWrite;
  const shut = line.long3d === true || Boolean(line.block); // the server would refuse it (over 15 seconds, or a shot the video never plays): off, and the sentence under the buttons says why
  const old = threeChoice(state, line, draft)?.changed ? F.choiceWait : '';
  const make = (label) => Object.freeze({ act: 'master', label, off: phone || shut, why: PREVIEW_ACTIVE.has(shot.state) ? F.previewWait : old, see: shut && !phone ? 'mk-reuse-why' : '' });
  switch (master.state) {
    case 'queued': case 'making': case 'paused': return say({ say: F.making, detail: masterDetail(master) });
    case 'ready': return say({ say: F.ready, note: soundNote(shot), button: Object.freeze({ act: 'promote', label: F.save, off: phone, why: old }) });
    case 'failed': return say({ say: F.failed, reason: F.failWhy[master.error?.why] ?? '', button: make(M.state.tryAgain) });
    case 'saved': {
      if (shot.saved?.verdict === 'verified') return say({ say: savedNow.includes(line.lineId) ? F.savedChecks : F.saved, note: soundNote(shot) });
      return say({ say: savedWhy(shot.saved || { verdict: 'unverified', reason: null }), button: make(F.make) });
    }
    default: return say({ say: F.notSaved, reason: savedWhy(shot.saved), button: make(F.make) }); // none, gone: a saved shot of older words says why it no longer fits
  }
}

/**
 * The one button that takes a file he chose for the line (P08 C5): a clip from one of his reels on a 3D line, his own Paper drawing on a Paper line.
 * null = none: the switch is off, another look, a line the video would never play a shot on, or a line over 15 seconds (reuseNote says why). { act, kind, label, off (the phone), from (asks where the clip starts) }
 */
export function reuseButton(state, line) {
  if (!canPickFile(state, line)) return null;
  const clip = line.look === '3d';
  return Object.freeze({ act: 'reuse', kind: clip ? 'clip' : 'drawing', label: clip ? R.clipButton : R.drawingButton, off: !state.canWrite, from: clip });
}

/**
 * The reason the button above is not there on a 3D or Paper line (the switch is on): the video would never play a shot on it (his own media, the opening: the server's
 * sentence), or the line is too long for a clip or a drawing (15 seconds). One reason, the block first. '' = nothing to say.
 * An AI clip or Real screen line the video would never play says its block sentence too, with or without the switch (there is no button for it to explain).
 */
export function reuseNote(state, line) {
  if (line?.block && (line.look === 'clip' || line.look === 'screen')) return blockedSentence([line]);
  if (!state.shotPromotion || !line || (line.look !== '3d' && line.look !== 'riso')) return '';
  if (line.block) return blockedSentence([line]);
  return line.long3d ? R.tooLong : '';
}

// ---- what made the shot ----
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

function madeSentence({ engine, id, date }, pick) {
  const W = M.made;
  const day = date ? DAY.format(new Date(date)) : '';
  const dated = (head, tail = W.on) => `${head}${day ? fmt(tail, { date: day }) : ''}.`;
  if (pick) return dated(pick.route === 'stage-range' ? W.yourClip : W.yourDrawing, W.added);
  if (engine === 'Page') return day ? fmt(W.page, { date: day }) : W.pageNoDate;
  if (engine === 'AI clip') return dated(id ? fmt(W.model, { model: id }) : W.noModel);
  return dated(id ? fmt(W.engine, { engine, id }) : fmt(W.engineNoId, { engine }));
}

/** What made the shot of this line, in one quiet line ('' = nothing made it). What is not known is said as not recorded; a newer engine is information only. */
export function madeLine(state, line) {
  const shot = line?.look ? shotOf(state, line.lineId, line.look) : null;
  if (!shot?.madeWith) return '';
  const say = madeSentence(shot.madeWith, pickOfShot(shot));
  if (!shot.madeWith.newer) return say;
  // A saved full-size shot has no "make it again" of its own here, so he is not asked for one.
  return `${say} ${line.look === '3d' && shot.saved?.verdict === 'verified' ? M.made.newerSaved : M.made.newer}`;
}

const MOVES = Object.freeze({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 });

/** The id the arrow keys (or Home and End) move to along the row; null for any other key. Stops at the ends. */
export function moveSelection(ids, current, key) {
  if (!ids.length) return null;
  if (key === 'Home') return ids[0];
  if (key === 'End') return ids.at(-1);
  if (!(key in MOVES)) return null;
  const at = Math.max(0, ids.indexOf(current));
  return ids[Math.min(ids.length - 1, Math.max(0, at + MOVES[key]))];
}
