// "Your lines" on the Takes screen, pure: where each line of the script comes from (the lines no take holds first), and the
// words he is choosing for one of them. The choice saved with the video is shown, with what he changed in Edit and has not
// saved on top of it. No DOM.
import { fmt } from '../../strings/en.js';
import { LINES } from '../../strings/en.takes-lines.js';
import { clockText } from './marks.model.js';
import { pointNumbers } from './point-numbers.model.js';

const planLines = (plan) => (plan?.engine === 'lines' && Array.isArray(plan.lines) ? plan.lines : null);
const same = (a, b) => a.status === b.status && (a.decision ?? null) === (b.decision ?? null) && a.takeId === b.takeId && a.start === b.start && a.end === b.end;

/** Whether the draft of Edit is needed: a line can be chosen, left out or put back only there. */
export const needsDraft = (plan) => Boolean(planLines(plan)?.some((l) => l.status !== 'kept'));

/** The draft's lines when they stand on this version of the video, else null. */
const draftLines = (draft) => (draft && !draft.stale ? planLines(draft.project?.package?.takePlan) : null);

function fromText(strips, line) {
  const take = strips.find((s) => s.id === line.takeId);
  return take && line.end > line.start ? fmt(LINES.from, { take: take.label, from: clockText(line.start), to: clockText(line.end) }) : LINES.noTake;
}

/** A choice made point by point (older): one row for each point of the script, to read only. */
function pointRows({ plan, lines = [] }, strips) {
  return lines.map((scene) => {
    const point = plan.points.find((p) => p.sceneId === scene.sceneId) ?? {};
    const from = fromText(strips, point);
    return { id: scene.sceneId, n: scene.n, sceneId: scene.sceneId, text: scene.narration ?? '', state: from === LINES.noTake ? 'missing' : 'used', from, inEdit: false };
  });
}

function lineRows(saved, draft, strips, scenes) {
  const edited = draftLines(draft);
  const number = pointNumbers(scenes, saved);
  return saved.map((own) => {
    const line = edited?.find((l) => l.id === own.id) ?? own;
    const left = line.status === 'dropped' || (line.status === 'missing' && Boolean(line.decision));
    const state = left ? 'left' : line.status === 'missing' ? 'missing' : 'used';
    const from = state === 'left' ? LINES.leftOut : state === 'missing' ? LINES.noTake : fromText(strips, line);
    return { id: own.id, n: number(own), sceneId: own.sceneId, text: own.text, state, from, inEdit: !same(own, line) };
  });
}

/**
 * The rows under the number of their point, in script order; a point with words in no take stands first. `again` marks the
 * one row that carries the button to record the whole line again.
 */
function byPoint(rows) {
  const points = [...new Set(rows.map((r) => r.n))].map((n) => {
    const own = rows.filter((r) => r.n === n);
    const lost = own.filter((r) => r.state === 'missing').at(-1);
    return { n, missing: Boolean(lost), rows: own.map((r) => ({ ...r, several: own.length > 1, again: r === lost })) };
  });
  return [...points.filter((p) => p.missing), ...points.filter((p) => !p.missing)];
}

const bare = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

/** The takes whose words can be chosen, and the one that shares the most words with the line (the newest when none does). */
export function takesWithWords(draft, strips) {
  return (draft?.takes ?? []).filter((t) => t.words?.length).map((t) => ({ id: t.id, label: strips.find((s) => s.id === t.id)?.label ?? t.name, words: t.words }));
}

export function likeliestTake(takes, text) {
  const wanted = String(text).split(/\s+/).map(bare).filter(Boolean);
  const score = (take) => { const heard = new Set(take.words.map((w) => bare(w.text))); return wanted.filter((w) => heard.has(w)).length; };
  return takes.reduce((best, take) => (best === null || score(take) >= score(best) ? take : best), null)?.id ?? null;
}

/** His press on word `index`: the first word, then the last; a third press starts over. */
export function pressWord(choosing, index) {
  const { first, last } = choosing;
  const next = first === null || last !== null || index < first ? { first: index, last: null } : { first, last: index };
  return Object.freeze({ ...choosing, ...next, check: null });
}

export const startChoosing = (lineId, takeId) => Object.freeze({ lineId, takeId, first: null, last: null, check: null });

/** { text, tone, missing: [words of the line not in his choice] } — what stands under the words. */
function verdict(choosing, lineText) {
  const { first, last, check } = choosing;
  const plain = (text, tone = '') => ({ text, tone, missing: [] });
  if (first === null) return plain(LINES.pressFirst);
  if (last === null) return plain(LINES.pressLast);
  if (!check) return plain(LINES.checking);
  if (check.failed) return plain(check.failed, 'bad');
  if (check.holds) return plain(LINES.holds, 'ok');
  if (!check.measured) return plain(LINES.rough, 'bad');
  const words = lineText.split(/\s+/).filter(Boolean);
  const missing = (check.notHeard ?? []).map((place) => words[place]).filter(Boolean);
  return missing.length ? { text: LINES.notHeld, tone: 'bad', missing } : plain(LINES.notWhole, 'bad');
}

function chooserOf(choosing, row, draft, strips) {
  const takes = takesWithWords(draft, strips);
  const take = takes.find((t) => t.id === choosing.takeId) ?? null;
  const { first, last } = choosing;
  const words = (take?.words ?? []).map((w) => ({
    i: w.index, text: w.text,
    inside: first !== null && w.index >= first && w.index <= (last ?? first),
    edge: w.index === first ? 'first' : w.index === last ? 'last' : '',
  }));
  const span = take && first !== null && last !== null ? { start: take.words.find((w) => w.index === first)?.start, end: take.words.find((w) => w.index === last)?.end } : null;
  return { lineId: row.id, n: row.n, several: row.several, text: row.text, takes: takes.map((t) => ({ id: t.id, label: t.label, on: t.id === take?.id })), take: take ? { id: take.id, label: take.label } : null, words, span, verdict: verdict(choosing, row.text), canUse: Boolean(choosing.check?.holds) };
}

/**
 * answer: the takes answer. strips: the takes model's. draft: the editor answer, or null. choosing: see startChoosing.
 * -> null when there is no choice of takes yet, else { points, rows, summary, pointOnly, stale, chooser }. `rows` are the
 * rows of `points` one after another; `missing` counts lines of the script, not sentences.
 */
export function linesModel({ answer, strips, draft = null, choosing = null }) {
  const plan = answer?.plan;
  const saved = planLines(plan);
  if (!saved && !plan?.points?.length) return null;
  const all = saved ? lineRows(saved, draft, strips, answer.lines) : pointRows(answer, strips);
  if (!all.length) return null;
  const points = byPoint(all);
  const rows = points.flatMap((p) => p.rows);
  const missing = points.filter((p) => p.missing).length;
  const open = choosing && rows.find((r) => r.id === choosing.lineId && r.state === 'missing');
  return {
    points,
    rows,
    summary: missing === 0 ? LINES.noneMissing : missing === 1 ? LINES.missingOne : fmt(LINES.missingMany, { n: missing }),
    missing,
    pointOnly: !saved,
    stale: Boolean(draft?.stale),
    chooser: open && !draft?.stale ? chooserOf(choosing, open, draft, strips) : null,
  };
}
