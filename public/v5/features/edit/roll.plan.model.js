// The two doors of a video made of several takes (roll.model.js), for the plan and the commands. Pure.
// readable(): the server's plan with every word range turned into screen numbers. sendable(): a command made on the
// screen turned back into the takes' own numbers. The server never hears of 'roll' or of its times.
import { STRINGS } from '../../strings/en.js';
import { toRanges } from './doc.model.js';
import { ROLL_ID } from './roll.model.js';

export const TWO_TAKES = STRINGS.edit.twoTakes;
export const MAX_COMMANDS = 12; // POST .../editor/commands
/** How many of these go in one step: one word can stand in the captions of every sentence (src/content/edit-history.js). */
export const mostAtOnce = (list) => (list.every((c) => c.type === 'caption.line') ? 200 : MAX_COMMANDS);
const MAX_RANGES = 100; // words.cut
const SAME_TIME = 1e-3; // doc.model.js

const refuse = (message) => Object.assign(new Error(message), { status: 400 }); // answered, like the server's own "no": nothing was saved
const has = (roll, takeId) => roll.takeIds.includes(takeId);
/** A take's word range as the screen's runs of words; the first one holds its first word. */
const runs = (roll, takeId, first, last) => toRanges(roll.toWords(takeId, first, last));
const span = (roll, { firstWord, lastWord }) => ({ from: roll.take.words[firstWord].start, to: roll.take.words[lastWord].end });
const byFirst = (key) => (a, b) => a[key] - b[key];
const rangesOfPlan = (pkg) => [
  ...(pkg?.takePlan?.wordCuts ?? []).flatMap((c) => c.ranges.map((r) => ({ ...r, takeId: c.takeId }))),
  ...(pkg?.takePlan?.speedRanges ?? []),
  ...(pkg?.editSettings?.inserts ?? []).map((x) => ({ takeId: x.takeId, firstWord: x.fromWord, lastWord: x.toWord, from: x.from, to: x.to })),
];

/** Whether a saved range no longer fits the words of its take: the screen then says so, as it does for one take. */
export const staleIn = (pkg, roll) => rangesOfPlan(pkg).filter((r) => has(roll, r.takeId)).some((r) => {
  const words = roll.wordsOf(r.takeId);
  return !(words[r.firstWord] && words[r.lastWord] && Math.abs(words[r.firstWord].start - r.from) <= SAME_TIME && Math.abs(words[r.lastWord].end - r.to) <= SAME_TIME);
});

function readableCuts(plan, roll) {
  const all = plan.wordCuts ?? [];
  const cut = all.filter((c) => has(roll, c.takeId)).flatMap((c) => c.ranges.flatMap((r) => roll.toWords(c.takeId, r.firstWord, r.lastWord))).sort((a, b) => a - b);
  const mine = cut.length ? [{ takeId: ROLL_ID, ranges: toRanges(cut).map((r) => ({ ...r, ...span(roll, r) })) }] : [];
  return [...mine, ...all.filter((c) => !has(roll, c.takeId))];
}

function readableSpeeds(plan, roll) {
  const all = plan.speedRanges ?? [];
  const mine = all.filter((r) => has(roll, r.takeId))
    .flatMap((r) => runs(roll, r.takeId, r.firstWord, r.lastWord).map((run) => ({ takeId: ROLL_ID, ...run, ...span(roll, run), speed: r.speed })));
  return [...mine.sort(byFirst('firstWord')), ...all.filter((r) => !has(roll, r.takeId))];
}

/** apart: its words do not follow each other in the video as he said them: each run of them (`runs`), and the first and the last one he said (clock.model.js insertSpans). */
function readableInsert(x, roll) {
  const all = has(roll, x.takeId) ? runs(roll, x.takeId, x.fromWord, x.toWord) : [];
  if (!all.length) return x;
  const [first, last] = [x.fromWord, x.toWord].map((w) => roll.toWords(x.takeId, w, w)[0]);
  return { ...x, takeId: ROLL_ID, fromWord: all[0].firstWord, toWord: all[0].lastWord, ...span(roll, all[0]), ...(all.length === 1 && first === all[0].firstWord && last === all[0].lastWord ? {} : { apart: { runs: all, first, last } }) };
}

function readableEffect(e, roll) {
  const a = e.anchor;
  const run = a && has(roll, a.takeId) ? runs(roll, a.takeId, a.firstWord, a.lastWord)[0] : null;
  return run ? { ...e, anchor: { ...a, takeId: ROLL_ID, ...run, ...span(roll, run) } } : e;
}

/** The package as the screen reads it: lines, word cuts, speeds, inserts and effects on the one take 'roll'. */
export function readable(pkg, roll) {
  const plan = pkg.takePlan;
  const lines = plan.lines.map((l) => {
    const at = roll.lineSpan(l.id);
    return at ? { ...l, takeId: ROLL_ID, start: at.start, end: at.end } : l;
  });
  const inserts = (pkg.editSettings?.inserts ?? []).map((x) => readableInsert(x, roll));
  const settings = pkg.editSettings ? { editSettings: {
    ...pkg.editSettings,
    ...(pkg.editSettings.inserts ? { inserts: inserts.sort(byFirst('fromWord')) } : {}),
    ...(pkg.editSettings.effects ? { effects: pkg.editSettings.effects.map((e) => readableEffect(e, roll)) } : {}),
  } } : {};
  return {
    ...pkg,
    ...settings,
    takePlan: { ...plan, lines, ...(plan.wordCuts ? { wordCuts: readableCuts(plan, roll) } : {}), ...(plan.speedRanges ? { speedRanges: readableSpeeds(plan, roll) } : {}) },
  };
}

/** Screen words first..last as runs of the takes' own words, in screen order: [{ takeId, firstWord, lastWord }]. */
const takeRuns = (roll, first, last) => Array.from({ length: last - first + 1 }, (_, n) => roll.toTake(first + n))
  .reduce((out, { takeId, word }) => {
    const p = out.at(-1);
    return p && p.takeId === takeId && word === p.lastWord + 1 ? [...out.slice(0, -1), { ...p, lastWord: word }] : [...out, { takeId, firstWord: word, lastWord: word }];
  }, []);

/** The saved insert or effect the screen shows on exactly these words (it may show only the first part of it). */
const savedAt = (roll, list, first, last) => list.find((r) => {
  const run = has(roll, r.takeId) ? runs(roll, r.takeId, r.firstWord, r.lastWord)[0] : null;
  return run && run.firstWord === first && (last === null || run.lastWord === last);
});
const insertRanges = (pkg) => (pkg?.editSettings?.inserts ?? []).map((x) => ({ takeId: x.takeId, firstWord: x.fromWord, lastWord: x.toWord }));
const effectRanges = (pkg) => (pkg?.editSettings?.effects ?? []).map((e) => e.anchor);

/** An insert or an effect stands on words of one take that were said one after the other. */
function oneRun(roll, saved, first, last) {
  const whole = savedAt(roll, saved, first, last);
  if (whole) return { takeId: whole.takeId, firstWord: whole.firstWord, lastWord: whole.lastWord };
  const list = takeRuns(roll, first, last);
  if (list.length === 1) return list[0];
  throw refuse(new Set(list.map((r) => r.takeId)).size > 1 ? TWO_TAKES : STRINGS.edit.notInOneGo);
}

function cutCommands(command, roll) {
  const refs = command.ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, n) => roll.toTake(r.firstWord + n)));
  return [...new Set(refs.map((r) => r.takeId))].map((takeId) => {
    const ranges = toRanges(refs.filter((r) => r.takeId === takeId).map((r) => r.word).sort((a, b) => a - b));
    if (ranges.length > MAX_RANGES) throw refuse(STRINGS.edit.tooManyParts);
    return { ...command, takeId, ranges };
  });
}

function commandsOf(command, roll, pkg) {
  const { type } = command;
  if (type === 'words.cut') return cutCommands(command, roll);
  if (type === 'speed.range') return takeRuns(roll, command.firstWord, command.lastWord).map((run) => ({ ...command, ...run }));
  if (type === 'effect.set' || type === 'effect.move') return [{ ...command, ...oneRun(roll, effectRanges(pkg), command.firstWord, command.lastWord) }];
  if (type === 'insert.set') {
    const run = oneRun(roll, insertRanges(pkg), command.fromWord, command.toWord);
    return [{ ...command, takeId: run.takeId, fromWord: run.firstWord, toWord: run.lastWord }];
  }
  if (type === 'insert.clear') {
    const saved = savedAt(roll, insertRanges(pkg), command.fromWord, null);
    const { takeId, word } = saved ? { takeId: saved.takeId, word: saved.firstWord } : roll.toTake(command.fromWord);
    return [{ ...command, takeId, fromWord: word }];
  }
  throw refuse(STRINGS.edit.notInOneGo);
}

/**
 * A command made on the screen -> the commands for the server, in the takes' own numbers (one for most; a cut or a
 * speed over two takes is one per take). `pkg` is the package as the server holds it. Throws (status 400) what cannot be.
 */
export function sendable(command, roll, pkg) {
  if (command.takeId !== ROLL_ID) return [command];
  const list = commandsOf(command, roll, pkg);
  if (list.length > MAX_COMMANDS) throw refuse(STRINGS.edit.tooManyParts);
  return list;
}

/** The answer's notes and caption times, which also name a take, as the screen reads them. `pkg` as the server holds it. */
export function readableEditor(editor, roll, pkg) {
  const insertNotes = (editor?.insertNotes ?? []).map((n) => (has(roll, n.takeId)
    ? { ...n, takeId: ROLL_ID, fromWord: roll.toWords(n.takeId, n.fromWord, n.fromWord)[0] ?? n.fromWord } : n));
  const takeOfLine = new Map((pkg?.takePlan?.lines ?? []).map((l) => [l.id, l.takeId]));
  const caption = (row) => {
    const span = has(roll, takeOfLine.get(row.id)) ? roll.lineSpan(row.id) : null;
    return row.at && span ? { ...row, at: row.at.map((pair) => pair.map((t) => t + span.shift)) } : row;
  };
  const captions = editor?.captionLines?.lines ? { captionLines: { ...editor.captionLines, lines: editor.captionLines.lines.map(caption) } } : {};
  return { ...editor, ...(editor?.insertNotes ? { insertNotes } : {}), ...captions };
}
