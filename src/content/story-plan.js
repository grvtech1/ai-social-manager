// The lines engine of the takes (Editor v2, review 104's method made the app's): the story chosen line by line from
// his takes (the best telling of each script line, neighbouring lines of one take kept as one piece, his slips and
// added sentences cut out), a line no take holds held for his decision — it is never dropped without his OK — and
// the joined clip cut on his voice, with what the render needs to know about it: where each point starts, where
// every word landed, where the picture cuts. Local only: no AI reads anything here.
import { scriptLines } from '../edit/lines.js';
import { chooseStoryFromTranscripts } from '../edit/choose.js';
import { tokensOf } from '../edit/tokens.js';
import { buildEdit } from '../edit/plan.js';
import { takeLevels, transcriptShift } from '../edit/levels.js';
import { sceneLayouts } from '../media/render.js';
import { invalid, notFound } from '../core/errors.js';
import { nowIso } from '../core/util.js';

export const LINES_ENGINE = 'lines';
// Words across all the takes the line finder reads (about an hour of speech), as planning (takes-job.js MAX_WORDS).
export const MAX_STORY_WORDS = 12000;
export const LINES_BY = 'lines: the best telling of each line, cut on his voice';
// What he may decide about a line no take holds.
export const LINE_DECISIONS = ['leave'];

const r3 = (x) => Math.round(x * 1000) / 1000;
const asTake = ({ take, ...rest }) => (take ? { takeId: take, ...rest } : rest);

/**
 * The story plan: { engine, madeAt, by, lines, pieces, leftOut, points } (times on each take's transcript clock).
 * scenes: the script's; takes: [{ id, words: [{ text, start, end }], exclude: [{ from, to }] (transcript clock) }];
 * decisions: { [lineId]: 'leave' } he made before (kept for lines still missing). `points` (one per scene: the take
 * its first kept line is in) keeps the older views working.
 */
export function storyPlan({ scenes, takes, decisions = {} }) {
  const lines = scriptLines({ scenes });
  const story = chooseStoryFromTranscripts(lines, takes.map((t) => ({ id: t.id, words: t.words, exclude: (t.exclude ?? []).map((x) => ({ from: x.from, to: x.to })) })), tokensOf);
  const planLines = story.lines.map((l) => ({
    ...asTake(l),
    ...(l.coverage !== undefined ? { coverage: r3(l.coverage) } : {}),
    ...(l.status === 'missing' && LINE_DECISIONS.includes(decisions[l.id]) ? { decision: decisions[l.id] } : {}),
  }));
  const points = scenes.map((s) => {
    const mine = planLines.filter((l) => l.sceneId === s.id);
    const kept = mine.filter((l) => l.status === 'kept');
    const missing = mine.length - kept.length;
    if (!kept.length) return { sceneId: s.id, takeId: null, start: 0, end: 0, score: 0, why: 'no take says its lines', added: [], drop: [], alternatives: [] };
    const inFirst = kept.filter((l) => l.takeId === kept[0].takeId);
    const score = r3(kept.reduce((t, l) => t + l.coverage, 0) / mine.length);
    return { sceneId: s.id, takeId: kept[0].takeId, start: inFirst[0].start, end: inFirst.at(-1).end, score, why: `${kept.length} of ${mine.length} line${mine.length > 1 ? 's' : ''} found${missing ? `, ${missing} missing` : ''}`, added: [], drop: [], alternatives: [] };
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

/** The lines no take holds that he has not decided about yet (the join waits for them). */
export const undecided = (plan) => (plan?.lines ?? []).filter((l) => l.status === 'missing' && !l.decision);

/** The decisions of a plan: { [lineId]: decision }. */
export const decisionsOf = (plan) => Object.fromEntries((plan?.lines ?? []).filter((l) => l.decision).map((l) => [l.id, l.decision]));

/**
 * The lines plan with his decision on one line no take holds: 'leave' (he leaves it out) or null (undecided: the
 * join waits). Only a missing line takes a decision.
 */
export function decideLine(plan, lineId, decision) {
  if (plan?.engine !== LINES_ENGINE) throw invalid('This video\'s takes are planned point by point: choose them again to plan them line by line');
  if (decision !== null && !LINE_DECISIONS.includes(decision)) throw invalid('A line can be left out ("leave"), or wait (null)');
  const line = plan.lines.find((l) => l.id === lineId);
  if (!line) throw notFound('Line');
  if (line.status !== 'missing') throw invalid('That line is in a take: only a line no take holds waits for a decision');
  return { ...plan, lines: plan.lines.map((l) => (l.id !== lineId ? l : decision ? { ...l, decision } : (({ decision: _d, ...rest }) => rest)(l))) };
}

/**
 * The pause rule for each point: 'broll' where B-roll covers his face (half screen, or a full-screen cutaway after
 * the hook), 'face' where his face fills the screen.
 */
export function pauseModes(db, settings, pkg) {
  const layouts = sceneLayouts(db, settings, pkg);
  return Object.fromEntries(pkg.scenes.map((s, i) => [s.id, layouts[i] === 'split' || (s.shot === 'cutaway' && !(i === 0 && s.role === 'hook')) ? 'broll' : 'face']));
}

/**
 * The joined clip of the lines engine, planned: { story, edit } (buildEdit). takeRows: { [takeId]: asset row with
 * meta } of the video's takes; transcriptOf(take): its saved transcript; levelsOf / shiftOf: for the tests.
 * The story is chosen again from the script and transcripts as they are now (his decisions kept): a line still
 * missing without his decision stops the join.
 */
export async function planStoryJoin({ db, settings, pkg, takeRows, transcriptOf, levelsOf = takeLevels, shiftOf = transcriptShift, log = () => {} }) {
  const usable = Object.values(takeRows).map((t) => ({ t, tr: transcriptOf(t) })).filter((x) => x.tr);
  if (!usable.length) throw invalid('No take has a transcript yet: transcribe the takes first');
  // The same limit as planning (the line finder grows with words times lines): a join never stalls the app either.
  const words = usable.reduce((n, x) => n + x.tr.words.length, 0);
  if (words > MAX_STORY_WORDS) throw invalid(`The takes hold ${words} words; the app reads at most ${MAX_STORY_WORDS}: leave out takes you will not use`);
  const shifts = {};
  for (const { t, tr } of usable) shifts[t.id] = await shiftOf(t, tr);
  // He left parts out on the take's own clock; the transcript may run a little early (an older transcript).
  const story = storyPlan({
    scenes: pkg.scenes,
    takes: usable.map(({ t, tr }) => ({ id: t.id, words: tr.words, exclude: (t.meta.exclude ?? []).map((x) => ({ from: x.from - shifts[t.id], to: x.to - shifts[t.id] })) })),
    decisions: decisionsOf(pkg.takePlan),
  });
  const waiting = undecided(story);
  if (waiting.length) {
    throw invalid(`${waiting.length === 1 ? 'A line is' : `${waiting.length} lines are`} in no take: "${waiting[0].text.slice(0, 80)}"${waiting.length > 1 ? ' and more' : ''}. Record ${waiting.length > 1 ? 'them' : 'it'}, or choose "leave it out" in Takes`);
  }
  if (!story.pieces.length) throw invalid('No line of the script is in any take: record the video first');
  // A point with nothing left in it would have no time in the video while the script still has it.
  const empty = pkg.scenes.findIndex((s) => !story.lines.some((l) => l.sceneId === s.id && l.status === 'kept'));
  if (empty >= 0) throw invalid(`Point ${empty + 1} has no line in any take: record it, or take the point out of the script (AI Edit → Storyboard)`);
  const used = [...new Set(story.pieces.map((p) => p.takeId))];
  const takes = {};
  for (const id of used) {
    const { t, tr } = usable.find((x) => x.t.id === id);
    takes[id] = { words: tr.words, offset: shifts[id], levels: await levelsOf(t.path, { exclude: t.meta.exclude ?? [], seconds: t.meta.takeLook?.seconds ?? null }) };
    log(`take ${t.original_name}: sound measured${shifts[id] ? `, its words moved ${shifts[id].toFixed(3)} s onto the picture's clock` : ''}`);
  }
  const modes = pauseModes(db, settings, pkg);
  const asCut = { lines: story.lines.map(({ takeId, ...l }) => ({ ...l, take: takeId })), pieces: story.pieces.map(({ takeId, ...p }) => ({ ...p, take: takeId })) };
  const speed = pkg.takePlan?.speed ?? settings.aiEdit?.speed ?? 1;
  // His pace and pauses for this video (chosen in AI Edit or in its chat), else Setup's.
  const pauseScale = pkg.takePlan?.pauseScale ?? settings.aiEdit?.pauseScale ?? 1;
  const edit = buildEdit({ plan: asCut, takes, modeOfScene: (id) => modes[id] ?? 'face', sceneOrder: pkg.scenes.map((s) => s.id), gap: settings.aiEdit?.gapSeconds, pointGap: settings.aiEdit?.pointGapSeconds, speed, pauseScale });
  return { story: { ...story, ...(pkg.takePlan?.speed ? { speed: pkg.takePlan.speed } : {}) }, edit };
}
