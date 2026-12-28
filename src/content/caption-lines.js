// Pure: what one sentence shows on screen, when he wants something else than the script's words (editSettings.captions.lines):
//   { lineId, was, from?, text?, hide?, shift? }   was: the script sentence it was made for; from: its caption when he typed; text:
//                                          his words; hide: no caption for this sentence; shift: its captions come sooner (below 0)
//                                          or later, in tenths of a second, from where the voice puts them.
// The voice is never touched. The render (caption-words.js) swaps the text of the sentence BEFORE its words are timed by the
// voice, so a cut, or the sentence from another take, moves the caption with it. An entry stays with its sentence as long as the
// sentence says the same; a sentence whose script changed is never given a caption made for other words.
import { tokensOf } from '../edit/tokens.js';
import { isRest, saidTexts, shownTimes } from '../edit/captions.js';
import { markUnsaid } from '../edit/cut-captions.js';
import { invalid, notFound } from '../core/errors.js';
import { diffWords } from './edit-diff/captions.js';
import { withSetting } from './edit-controls.js';
import { insideLine, isCutIn, wordCutsOf } from './edit-words.js';
import { cuesOf } from './caption-follow.js';

const clean = (text) => String(text).replace(/\s+/g, ' ').trim();
const keyOf = (text) => tokensOf(text).join(' ') || clean(text);
const wordsIn = (text) => clean(text).split(' ').filter(Boolean);

export const captionLineEdits = (pkg) => pkg.editSettings?.captions?.lines ?? [];

/** Could his caption words not be placed in this render? Only a voice joined sentence by sentence knows where each one is said. */
export const captionsUnplaced = (pkg, timing) => captionLineEdits(pkg).length > 0 && !pkg.editSettings.captions.cues && timing?.sentenceTiming !== 'heard';

/** Whether the sentence an entry was made for is still in the plan under its own id. */
const atHome = (edit, plan) => plan.some((l) => l.id === edit.lineId && keyOf(l.text) === keyOf(edit.was));

/**
 * The entry of a sentence ({ id, text }), or undefined. By id and words; an entry whose own id is gone (a point was split or
 * copied) belongs to the sentence with the same words. Two sentences with the same words never share one entry.
 */
export const editFor = (edits, line, plan) => edits.find((e) => keyOf(e.was) === keyOf(line.text) && (e.lineId === line.id || (plan.length > 0 && !atHome(e, plan))));

// The plan alone, before a join: a word in a cut is not said (no part of a clip holds it).
const NOWHERE = Object.freeze([Object.freeze({ takeId: '', in: 0, out: 0 })]);
export const planMarker = (plan, wordsByTake) => (text, lineId) => markUnsaid([{ id: lineId, text }], { told: plan.lines, wordCuts: plan.wordCuts, wordsByTake, segments: NOWHERE })[0].unsaid ?? [];
/** A sentence without the words that are not said, the numbers planMarker gives. */
export const shownText = (text, unsaid) => saidTexts(text, unsaid).join(' ');

/** Which words of his own text leave the screen with the cuts (unsaidOf(text)): never one he added himself, unless he only wrote a word that is cut now another way. */
function unsaidIn(edit, unsaidOf) {
  const gone = new Set(unsaidOf(edit.from).map((u) => keyOf(u.word)));
  const added = diffWords(edit.from, edit.text).filter((d) => d.op !== 'removed').map((d) => d.op === 'added');
  return unsaidOf(edit.text).filter((u) => !added[u.at] || gone.has(keyOf(u.word)));
}

/** Is the caption he typed still right? Not when a word he replaced is cut now, or a word that was cut is said again. */
function needsCheck(edit, line, unsaidOf) {
  let at = 0;
  const replaced = diffWords(edit.from, edit.text).flatMap((d) => {
    if (d.op === 'added') return [];
    at += 1;
    return d.op === 'removed' ? [at - 1] : [];
  });
  const gone = unsaidOf(edit.from, line.id);
  if (gone.some((u) => replaced.includes(u.at))) return true;
  return wordsIn(shownText(line.text, unsaidOf(line.text, line.id))).length > wordsIn(shownText(edit.from, gone)).length;
}

/** The words of its take he says in a sentence, without the cut ones: the page counts them the same way (doc.model.js). */
export const saidIn = (plan, line, words = []) => { const cut = isCutIn(wordCutsOf(plan, line.takeId)); return words.filter((w, i) => insideLine(w, line) && !cut(i) && !w.est); };

/**
 * What each kept sentence shows on screen, for the Edit screen: { lines: [{ id, text, said, mark?, hide?, rest?, check?, at? }], unused }.
 * said: its caption without his change; rest: only a small word is left of it, so it has no caption; mark: the words he put there; check: he should look at it again; at: when each word shown is
 * said, on its take's clock, where that is not word for word as heard (shownTimes). unused: entries whose
 * sentence the script no longer has. null for a video that is not joined sentence by sentence. wordsByTake: the takes' saved words.
 */
export function captionLinesFor(pkg, wordsByTake = {}) {
  const plan = pkg.takePlan;
  if (plan?.engine !== 'lines' || !plan.lines?.length) return null;
  const edits = captionLineEdits(pkg);
  const unsaidOf = planMarker(plan, wordsByTake);
  const shown = (line) => {
    const unsaid = unsaidOf(line.text, line.id);
    const said = shownText(line.text, unsaid);
    const rest = isRest(line.text, unsaid) ? { rest: true } : {};
    const edit = editFor(edits, line, plan.lines);
    if (!edit) return { id: line.id, text: said, said, ...rest };
    const kept = { ...(edit.hide ? { hide: true } : {}), ...(edit.shift ? { shift: edit.shift } : {}) };
    if (!edit.text) return { id: line.id, text: said, said, ...rest, ...kept };
    const mark = diffWords(edit.from, edit.text).filter((d) => d.op === 'added').map((d) => d.text).join(' ');
    return { id: line.id, text: shownText(edit.text, unsaidIn(edit, (text) => unsaidOf(text, line.id))), said, mark, ...kept, ...(needsCheck(edit, line, unsaidOf) ? { check: true } : {}) };
  };
  const lines = plan.lines.filter((l) => l.status === 'kept' && l.takeId).map((line) => {
    const row = shown(line);
    const at = row.hide ? null : shownTimes(row.text, saidIn(plan, line, wordsByTake[line.takeId]));
    return at ? { ...row, at } : row;
  });
  const unused = edits.filter((e) => !plan.lines.some((l) => editFor([e], l, plan.lines)));
  const lost = unused.filter((e) => e.text || e.hide); // a move alone is nothing to tell him about once its sentence is gone
  return { lines, ...(lost.length ? { unused: lost.map((e) => ({ lineId: e.lineId, text: e.text ?? '' })) } : {}) };
}

/**
 * caption.line: { lineId, text } sets what the sentence shows (null: back to the voice's caption);
 * { lineId, hide } takes its caption off the screen, or puts it back; { lineId, shift } moves it in time (0: where the voice
 * puts it). takeWords: the saved words of the sentence's take.
 */
export function applyCaptionLine(pkg, { lineId, text, hide, shift }, { takeWords = [] } = {}) {
  const plan = pkg.takePlan;
  const edits = captionLineEdits(pkg);
  const line = plan?.lines?.find((l) => l.id === lineId);
  const orphan = edits.find((e) => e.lineId === lineId && !plan?.lines?.some((l) => editFor([e], l, plan.lines)));
  if (!line && !orphan) throw notFound('This sentence');
  if (cuesOf(pkg).length) throw invalid('This video has a caption list made by hand, so one sentence cannot be changed alone.', 'Press "Use captions from the voice again" first.');
  if (orphan && text === null) return withLines(pkg, edits.filter((e) => e !== orphan)); // its sentence is gone: it is only put away
  if (!line) throw notFound('This sentence');
  const old = editFor(edits, line, plan.lines);
  const from = shownText(line.text, planMarker(plan, { [line.takeId]: takeWords })(line.text, line.id));
  const typed = text === undefined ? null : clean(text ?? '');
  if (text != null && !typed) throw invalid('Type what the caption shall say.', 'To show no caption for this sentence, press Hide caption.');
  const words = typed === null ? { ...(old?.text ? { from: old.from, text: old.text } : {}) } : typed ? { from, text: typed } : {};
  const hidden = hide === undefined ? Boolean(old?.hide) : hide;
  const moved = shift === undefined ? old?.shift : shift;
  const next = { lineId, was: line.text, ...words, ...(hidden ? { hide: true } : {}), ...(moved ? { shift: moved } : {}) };
  const others = edits.filter((e) => e !== old && e !== orphan); // the words it had before its script changed make room
  return withLines(pkg, next.text || next.hide || next.shift ? [...others, next] : others);
}

export function withLines(pkg, lines) {
  const { lines: _old, ...captions } = pkg.editSettings?.captions ?? {};
  const next = lines.length ? { ...captions, lines } : captions;
  return withSetting(pkg, 'captions', Object.keys(next).length ? next : null);
}

/**
 * The joined clip's lines, each with what it shows instead (`caption`: { hide } or { text, unsaid }) and how far its captions
 * are moved (`shift`); without an entry the SAME list. mark(lines): the lines with the words he never says (`unsaid`) worked out on their text. A line that has one keeps it.
 */
export const withCaptions = (lines, pkg, mark) => withoutRests(withHisCaptions(lines, pkg, mark));

/** A sentence of which only a small word is left needs no caption, unless he typed one. */
function withoutRests(lines) {
  const rest = (l) => !l.caption && Boolean(l.text) && isRest(l.text, l.unsaid);
  return lines.some(rest) ? lines.map((l) => (rest(l) ? { ...l, caption: { hide: true } } : l)) : lines;
}

function withHisCaptions(lines, pkg, mark) {
  const edits = captionLineEdits(pkg);
  if (!edits.length) return lines;
  const plan = pkg.takePlan?.lines ?? [];
  return lines.map((line) => {
    const text = line.text ?? plan.find((l) => l.id === line.id)?.text;
    const edit = line.caption || !text ? null : editFor(edits, { id: line.id, text }, plan);
    if (edit?.hide) return { ...line, caption: { hide: true } };
    const moved = edit?.shift ? { ...line, shift: edit.shift } : line;
    if (!edit?.text) return moved;
    const unsaidOf = (words) => mark([{ ...line, text: words, unsaid: undefined }])[0].unsaid ?? [];
    return { ...moved, caption: { text: edit.text, unsaid: unsaidIn(edit, unsaidOf) } };
  });
}
