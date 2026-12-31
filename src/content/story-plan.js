// The lines engine of the takes (Editor v2, review 104's method made the app's): the story chosen line by line from
// his takes (the best telling of each script line, neighbouring lines of one take kept as one piece, his slips and
// added sentences cut out), a line no take holds held for his decision — it is never dropped without his OK — a line
// he leaves out although a take holds it kept out until he puts it back, and the joined clip cut on his voice, with
// what the render needs to know about it: where each point starts, where every word landed, where the picture cuts.
// Local only: no AI reads anything here.
import { scriptLines } from '../edit/lines.js';
import { readAsWritten } from '../edit/respelled.js';
import { isRecordingOrigin } from './recording-origin.js';
import { chooseStoryFromTranscripts } from '../edit/choose.js';
import { tokensOf } from '../edit/tokens.js';
import { buildEdit } from '../edit/plan.js';
import { withWordCuts } from '../edit/word-cuts.js';
import { markUnsaid } from '../edit/cut-captions.js';
import { fittingSpeedRanges } from '../edit/speed-ranges.js';
import { transcriptShift } from '../edit/levels.js';
import { keptLevels } from '../edit/kept-levels.js';
import { keptCores } from '../edit/insert-spans.js';
import { sceneLayouts } from '../media/render.js';
import { withHisTakes } from './editor-source.js';
import { pauseRulesOf } from './pause-rule.js';
import { invalid, notFound } from '../core/errors.js';
import { nowIso } from '../core/util.js';

export const LINES_ENGINE = 'lines';
// Words across all the takes the line finder reads (about an hour of speech), as planning (takes-job.js MAX_WORDS).
export const MAX_STORY_WORDS = 12000;
export const LINES_BY = 'lines: the best telling of each line, cut on his voice';
// His decisions on a line: 'leave' a line no take holds out (it lapses once a take holds it: he recorded it to use
// it), 'drop' a line out of the video although a take holds it (until he puts it back).
export const LINE_DECISIONS = ['leave', 'drop'];
// A line he decided to leave out: no gap in the story (the critic's story check reads the same).
export const isLeftOut = (decision) => LINE_DECISIONS.includes(decision);

const r3 = (x) => Math.round(x * 1000) / 1000;
const asTake = ({ take, ...rest }) => (take ? { takeId: take, ...rest } : rest);
/** The chooser's note on a line ("listen to this"), as the plan saves it: { check } or {}. */
export const savedCheck = (check) => (check ? { check: { ...check, text: check.text.slice(0, 200), ...(check.other ? { other: asTake(check.other) } : {}) } } : {});
const sameWords = (a, b) => tokensOf(a).join(' ') === tokensOf(b).join(' ');

/**
 * The story plan: { engine, madeAt, by, lines, pieces, leftOut, points } (times on each take's transcript clock).
 * scenes: the script's; takes: [{ id, words: [{ text, start, end }], exclude: [{ from, to }] (transcript clock) }];
 * decisions: { [lineId]: 'leave' | 'drop' } he made before ('leave' kept for a line still missing; 'drop' keeps a line
 * out, 'dropped' when a take holds it); pins: where he said lines, also those that are not kept to it: a word he spelled right in the script
 * is read there as he wrote it. `points` (one per scene: the take its first kept line is in) keeps the older
 * views working.
 */
export function storyPlan({ scenes, takes: given, decisions = {}, choices = [], pins = [] }) {
  const lines = scriptLines({ scenes });
  const takes = pins.length ? readAsWritten(given, lines, pins) : given;
  const drop = new Set(Object.entries(decisions).filter(([, d]) => d === 'drop').map(([id]) => id));
  const leave = new Set(Object.entries(decisions).filter(([, d]) => d === 'leave').map(([id]) => id));
  const story = chooseStoryFromTranscripts(lines, takes.map((t) => ({ id: t.id, words: t.words, exclude: (t.exclude ?? []).map((x) => ({ from: x.from, to: x.to })), ...(t.marked ? { marked: t.marked } : {}) })), tokensOf, { drop, leave, choices });
  const planLines = story.lines.map((l) => ({
    ...asTake(l),
    ...savedCheck(l.check),
    ...(l.coverage !== undefined ? { coverage: r3(l.coverage) } : {}),
    ...((l.status === 'missing' && isLeftOut(decisions[l.id])) || l.status === 'dropped' ? { decision: decisions[l.id] } : {}),
  }));
  const points = scenes.map((s) => {
    const mine = planLines.filter((l) => l.sceneId === s.id);
    const kept = mine.filter((l) => l.status === 'kept');
    const missing = mine.filter((l) => l.status === 'missing').length;
    const dropped = mine.filter((l) => l.status === 'dropped').length;
    if (!kept.length) return { sceneId: s.id, takeId: null, start: 0, end: 0, score: 0, why: mine.some((l) => l.status === 'dropped') ? 'you left out its lines' : 'no take says its lines', added: [], drop: [], alternatives: [] };
    const inFirst = kept.filter((l) => l.takeId === kept[0].takeId);
    const score = r3(kept.reduce((t, l) => t + l.coverage, 0) / mine.length);
    return { sceneId: s.id, takeId: kept[0].takeId, start: inFirst[0].start, end: inFirst.at(-1).end, score, why: `${kept.length} of ${mine.length} line${mine.length > 1 ? 's' : ''} found${dropped ? `, ${dropped} left out by you` : ''}${missing ? `, ${missing} missing` : ''}`, added: [], drop: [], alternatives: [] };
  });
  return {
    engine: LINES_ENGINE,
    madeAt: nowIso(),
    by: LINES_BY,
    points,
    lines: planLines,
    pieces: story.pieces.map((p) => ({ ...asTake(p), cutouts: p.cutouts.map((c) => ({ start: c.start, end: c.end, text: c.text.slice(0, 200), why: c.why, ...(c.alt ? { alt: { start: c.alt.start, end: c.alt.end, text: c.alt.text.slice(0, 200) } } : {}) })) })),
    leftOut: story.leftOut.map(asTake),
  };
}

/** The story of a package as its join chooses it. takes: as storyPlan() takes them. */
export const storyOf = (pkg, takes) => storyPlan({
  scenes: pkg.scenes, takes, decisions: decisionsOf(pkg.takePlan, pkg.scenes),
  choices: pkg.takePlan?.lineChoices ?? [], pins: isRecordingOrigin(pkg) ? pkg.takePlan?.lineChoices : [],
});

/** A take as storyOf() reads it for a package, { id, words, exclude, marked } on its transcript's clock. shift: seconds from that clock to the file's. */
export function takeForStory(pkg, take, words, shift) {
  // His "do not use" marks (the Takes screen) are on the source file's clock and never heard; Edit's trims are on the
  // saved transcript's clock already and only choose another telling.
  const marked = (take.meta.exclude ?? []).map((x) => ({from:x.from-shift,to:x.to-shift}));
  return { id: take.id, words, exclude: [...marked, ...(pkg.takePlan?.takeExcludes ?? []).filter((x) => x.takeId === take.id).flatMap((x) => x.ranges)], marked };
}

/** The lines no take holds that he has not decided about yet (the join waits for them). */
export const undecided = (plan) => (plan?.lines ?? []).filter((l) => l.status === 'missing' && !l.decision);

/**
 * The decisions of a plan: { [lineId]: decision }. With the script's scenes, only those whose line still says the
 * same words: line ids are places ("point:sentence"), and a sentence added before one must not carry his drop onto
 * another sentence.
 */
export function decisionsOf(plan, scenes = null) {
  const now = scenes ? new Map(scriptLines({ scenes }).map((l) => [l.id, l.text])) : null;
  return Object.fromEntries((plan?.lines ?? [])
    .filter((l) => isLeftOut(l.decision) && (!now || (now.has(l.id) && sameWords(now.get(l.id), l.text))))
    .map((l) => [l.id, l.decision]));
}

const without = (l, key) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== key));

/**
 * `after` with the marks, cut reasons, tellings and short version of the first edit that are still true: each is about a line's words,
 * so it goes when its line id no longer says what it said in `before`. A new package when something changes; inputs
 * unchanged.
 */
export function settleMarks(before, after) {
  const plan = after?.takePlan;
  if (!plan?.marks && !plan?.cuts && !plan?.tellings && !plan?.short) return after;
  const was = new Map((before.takePlan?.lines ?? []).map((l) => [l.id, l.text]));
  const same = new Set((plan.lines ?? []).filter((l) => was.get(l.id) === l.text).map((l) => l.id));
  const stillTrue = (list = []) => list.filter((m) => same.has(m.lineId)).map((m) => (m.like && !same.has(m.like) ? without(m, 'like') : m));
  const [marks, cuts] = [stillTrue(plan.marks), stillTrue(plan.cuts)];
  const tellings = (plan.tellings ?? []).map((g) => g.filter((t) => same.has(t.lineId))).filter((g) => g.length > 1);
  const [out, cut] = [stillTrue(plan.short?.out), stillTrue(plan.short?.cut)];
  const short = plan.short?.none ? plan.short : out.length ? { ...without(same.has(plan.short?.at) ? plan.short : without(plan.short ?? {}, 'at'), 'cut'), out, ...(cut.length ? { cut } : {}) } : null;
  const { marks: _marks, cuts: _cuts, tellings: _tellings, short: _short, ...rest } = plan;
  return { ...after, takePlan: { ...rest, ...(marks.length ? { marks } : {}), ...(cuts.length ? { cuts } : {}), ...(tellings.length ? { tellings } : {}), ...(short ? { short } : {}) } };
}

/**
 * His answer on asked lines: a line he keeps is marked `kept`, so it is not asked again; cutting it takes that off. What nobody
 * understood is out before he is asked: when he leaves it out, `cut` says that he was.
 */
export function rememberKept(plan, lineIds, decision) {
  const ids = new Set(lineIds);
  if (!plan.marks?.some((m) => ids.has(m.lineId))) return plan;
  const said = (m) => (decision === null ? { kept: true } : m.ask === 'unheard' ? { cut: true } : {});
  return { ...plan, marks: plan.marks.map((m) => (ids.has(m.lineId) ? { ...without(without(m, 'kept'), 'cut'), ...said(m) } : m)) };
}

/**
 * Which lines are out for the short version: `forShort` lines join them, and any other word of his about a line takes it off. One that he puts back
 * himself is no line to leave out any more; all of them put back at once is the full version.
 */
export function rememberShort(plan, lineIds, decision, forShort = false) {
  if (!plan.short?.out) return plan;
  const ids = new Set(lineIds);
  const before = plan.short.cut ?? [];
  const cut = [...before.filter((c) => !ids.has(c.lineId)), ...(forShort && decision ? lineIds.map((lineId) => ({ lineId })) : [])];
  const all = before.length > 1 && before.every((c) => ids.has(c.lineId));
  const his = new Set(forShort || decision || all ? [] : before.map((c) => c.lineId).filter((id) => ids.has(id)));
  const out = plan.short.out.filter((o) => !his.has(o.lineId));
  const asks = plan.short.check === 'unanswered' && ids.has(plan.short.at); // the note is about a line nothing answers
  const looked = his.size > 0 || (!forShort && decision !== null && asks); // he put a line back, or took that one out
  const kept = without(looked ? without(without(plan.short, 'check'), 'at') : plan.short, 'cut');
  return out.length ? { ...plan, short: { ...kept, out, ...(cut.length ? { cut } : {}) } } : without(plan, 'short');
}

/**
 * The lines plan with his decision on one line. 'leave' (or 'drop'): a line no take holds is left out ('leave', or
 * 'drop' when he said so); a line a take holds is dropped ('drop': out of the video until he puts it back), never the
 * last line of its point that is in a take (to drop the point, it comes out of the script). `whole`: his recording is one
 * text, so only the last line of the video stays (empty-points.js takes the point out). null: a line no take holds
 * waits for a take again; a dropped line is put back. Deciding what is already so changes nothing. The pieces lose
 * a dropped line at once; the join plans them all again from his takes.
 */
export function decideLine(plan, lineId, decision, { whole = false } = {}) {
  if (plan?.engine !== LINES_ENGINE) throw invalid('This video\'s takes are planned point by point: choose them again to plan them line by line');
  if (decision !== null && !LINE_DECISIONS.includes(decision)) throw invalid('A line is left out ("leave" or "drop"), or put back / waits for a take (null)');
  const line = plan.lines.find((l) => l.id === lineId);
  if (!line) throw notFound('Line');
  const swap = (next) => ({ ...plan, lines: plan.lines.map((l) => (l.id === lineId ? next : l)) });
  if (line.status === 'missing') {
    if ((line.decision ?? null) === decision) return plan;
    return swap(decision ? { ...line, decision } : without(line, 'decision'));
  }
  if (decision === null) {
    if (line.status !== 'dropped') return plan;
    return swap({ ...without(line, 'decision'), status: 'kept', why: 'put back by you' });
  }
  if (line.status === 'dropped') return plan;
  const others = plan.lines.filter((l) => l !== line && l.status === 'kept' && (whole || l.sceneId === line.sceneId));
  if (!others.length) {
    if (whole) throw invalid('Your video needs at least one sentence. Put another one back first, or cut fewer.', { rule: 'lastSentence' });
    const n = [...new Set(plan.lines.map((l) => l.sceneId))].indexOf(line.sceneId) + 1;
    throw invalid(`That is the only line of point ${n} in your takes: to take the point out, remove it from the script (AI Edit → Storyboard)`, { rule: 'onlyOfPoint', point: n });
  }
  const next = swap({ ...line, status: 'dropped', decision: 'drop', why: 'left out by you' });
  return { ...next, pieces: (plan.pieces ?? []).map((p) => ({ ...p, lineIds: p.lineIds.filter((id) => id !== lineId) })).filter((p) => p.lineIds.length) };
}

/** His pause scale per layout for a video: { face, broll } — his choice for each, else the video's, else Setup's. */
export function pauseScalesOf(takePlan, settings) {
  const base = takePlan?.pauseScale ?? settings?.aiEdit?.pauseScale ?? 1;
  return { face: takePlan?.pauseScales?.face ?? base, broll: takePlan?.pauseScales?.broll ?? base };
}

/**
 * The pause rule for each point: 'broll' where B-roll covers his face (half screen, or a full-screen cutaway after
 * the hook), 'face' where his face fills the screen. A recording that is not joined yet has him on the screen too.
 */
export function pauseModes(db, settings, pkg) {
  const layouts = sceneLayouts(db, settings, withHisTakes(pkg));
  return Object.fromEntries(pkg.scenes.map((s, i) => [s.id, layouts[i] === 'split' || (s.shot === 'cutaway' && !(i === 0 && s.role === 'hook')) ? 'broll' : 'face']));
}

/**
 * The joined clip of the lines engine, planned: { story, edit } (buildEdit). takeRows: { [takeId]: asset row with
 * meta } of the video's takes; transcriptOf(take): its saved transcript; levelsOf / shiftOf: for the tests.
 * The story is chosen again from the script and transcripts as they are now (his decisions kept): a line still
 * missing without his decision stops the join.
 */
export async function planStoryJoin({ db, settings, pkg, takeRows, transcriptOf, levelsOf = keptLevels, shiftOf = transcriptShift, log = () => {} }) {
  const usable = Object.values(takeRows).map((t) => ({ t, tr: transcriptOf(t) })).filter((x) => x.tr);
  if (!usable.length) throw invalid('No take has a transcript yet: transcribe the takes first');
  // The same limit as planning (the line finder grows with words times lines): a join never stalls the app either.
  const words = usable.reduce((n, x) => n + x.tr.words.length, 0);
  if (words > MAX_STORY_WORDS) throw invalid(`The takes hold ${words} words; the app reads at most ${MAX_STORY_WORDS}: leave out takes you will not use`);
  const shifts = {};
  for (const { t, tr } of usable) shifts[t.id] = await shiftOf(t, tr);
  const heard = Object.fromEntries(usable.map(({ t, tr }) => [t.id, takeForStory(pkg, t, tr.words, shifts[t.id])]));
  const chosen = storyOf(pkg, Object.values(heard));
  // His word cuts come after the line finder, as piece cut-outs: they never reach it (a cut "umm" must not hide its line).
  const savedWords = Object.fromEntries(usable.map(({ t, tr }) => [t.id, tr.words]));
  const story = withWordCuts(chosen, pkg.takePlan?.wordCuts, savedWords);
  const waiting = undecided(story);
  if (waiting.length) {
    throw invalid(`${waiting.length === 1 ? 'A line is' : `${waiting.length} lines are`} in no take: "${waiting[0].text.slice(0, 80)}"${waiting.length > 1 ? ' and more' : ''}. Record ${waiting.length > 1 ? 'them' : 'it'}, or choose "leave it out" in Takes`);
  }
  // A point with nothing left in it would have no time in the video while the script still has it.
  const empty = pkg.scenes.findIndex((s) => !story.lines.some((l) => l.sceneId === s.id && l.status === 'kept'));
  if (empty >= 0 && story.lines.some((l) => l.sceneId === pkg.scenes[empty].id && l.status === 'dropped')) {
    throw invalid(`You left out every line of point ${empty + 1}: put one back (AI Edit → Takes), or take the point out of the script (AI Edit → Storyboard)`);
  }
  if (!story.pieces.length) throw invalid('No line of the script is in any take: record the video first');
  if (empty >= 0) throw invalid(`Point ${empty + 1} has no line in any take: record it, or take the point out of the script (AI Edit → Storyboard)`);
  const used = [...new Set(story.pieces.map((p) => p.takeId))];
  const takes = {};
  for (const id of used) {
    const { t, tr } = usable.find((x) => x.t.id === id);
    takes[id] = { words: tr.words, offset: shifts[id], levels: await levelsOf(t.path, { exclude: heard[id].exclude.map((x) => ({from:x.from+shifts[id],to:x.to+shifts[id]})), seconds: t.meta.takeLook?.seconds ?? null }) };
    log(`take ${t.original_name}: sound measured${shifts[id] ? `, its words moved ${shifts[id].toFixed(3)} s onto the picture's clock` : ''}`);
  }
  const modes = pauseModes(db, settings, pkg);
  const asCut = { lines: story.lines.map(({ takeId, ...l }) => ({ ...l, take: takeId })), pieces: story.pieces.map(({ takeId, ...p }) => ({ ...p, take: takeId })) };
  const speed = pkg.takePlan?.speed ?? settings.aiEdit?.speed ?? 1;
  // His pace and pauses for this video (chosen in AI Edit or in its chat; over his face and over B-roll each), else
  // Setup's.
  const scales = pauseScalesOf(pkg.takePlan, settings);
  const pauseScale = scales.face === scales.broll ? scales.face : scales;
  // His chosen parts at their own speed (editor `speed.range`): each replaces the pace for its part.
  const speedRanges = fittingSpeedRanges(pkg.takePlan?.speedRanges, savedWords);
  const edit = buildEdit({ plan: asCut, takes, modeOfScene: (id) => modes[id] ?? 'face', sceneOrder: pkg.scenes.map((s) => s.id), gap: settings.aiEdit?.gapSeconds, pointGap: settings.aiEdit?.pointGapSeconds, speed, pauseScale, pauseRules: pauseRulesOf(db, pkg), speedRanges });
  const cores = keptCores(edit.segments, savedWords, shifts);
  const geometry = { segments: edit.segments.map((s, k) => ({ ...s, ...cores[k] })), speed: edit.speed, shifts };
  // His cut words are marked on the lines they were cut from, so the captions leave them out too.
  const lines = markUnsaid(edit.lines, { told: story.lines, wordCuts: pkg.takePlan?.wordCuts, wordsByTake: savedWords, segments: geometry.segments, shifts });
  return { story: { ...story, ...(pkg.takePlan?.speed ? { speed: pkg.takePlan.speed } : {}) }, edit: { ...edit, lines }, shifts, geometry };
}

/** What a joined clip keeps of one part's cut geometry (clip meta; an old clip has none of it). */
export const storedGeometry = ({ f0, f1, wordsIn, wordsOut }) => ({ f0, f1, wordsIn, wordsOut });
