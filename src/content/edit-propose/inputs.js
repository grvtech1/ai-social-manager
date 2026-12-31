// R5 P3a (plan 3, "Inputs"): what the model is told, built from an allow-list. Every field is named here and copied one by
// one; no object is spread, so a field nobody listed (feedback, notes, settings, secrets, asset ids, paths, frames) cannot
// travel. Free text (script, words, captions, request) goes through `scrub`. There is no image input of any kind.
import { invalid } from '../../core/errors.js';
import { RECORDING_LIMITS, isRecordingOrigin } from '../edit-project.js';
import { keptScript, narrationOf, scriptSays, sureSpeech } from '../said-words.js';
import { aliasOf, aliasesFor } from './aliases.js';
import { MAX_CUES, MAX_LINES, MAX_POINTS, MAX_WORDS, REQUEST_MAX, REQUEST_MIN, movesAllowed, refusalFor } from './policy.js';
import { scrub } from './text.js';

const NARRATION_MAX = 400;
const WORD_MAX = 40;
const ROLES = Object.freeze(['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta']);
const STATUSES = Object.freeze(['kept', 'missing', 'dropped']);

const isObject = (v) => v !== null && typeof v === 'object';
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const number = (v, fallback) => (finite(v) ? v : fallback);
const round2 = (n) => Math.round(n * 100) / 100;
const isWord = (w) => isObject(w) && typeof w.text === 'string' && finite(w.start) && finite(w.end) && w.start >= 0 && w.end >= w.start;
const isCue = (c) => isObject(c) && typeof c.text === 'string' && finite(c.start) && finite(c.end) && c.start >= 0 && c.end > c.start;

function deepFreeze(value) {
  if (isObject(value) && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function takeIdsOf(project) {
  const plan = project?.package?.takePlan;
  const used = [...(Array.isArray(plan?.points) ? plan.points : []), ...(Array.isArray(plan?.lines) ? plan.lines : [])];
  return [...new Set(used.map((x) => x?.takeId).filter((id) => typeof id === 'string' && id !== ''))];
}

/**
 * The takes the model sees: only those the project's take plan uses, each with its measured words (file clock) as far as
 * the 3,000-word budget lasts. [{ id, words, trimWords, total, shown, limitS }]. A take whose words are malformed is left out.
 */
export function visibleTakes(project, ctx) {
  const given = isObject(ctx?.takes) ? ctx.takes : {};
  return takeIdsOf(project).reduce((out, id) => {
    const words = Object.hasOwn(given, id) && Array.isArray(given[id]?.words) ? given[id].words : null;
    if (!words || !words.slice(0, MAX_WORDS).every(isWord)) return out;
    const room = Math.max(0, MAX_WORDS - out.reduce((sum, t) => sum + t.shown, 0));
    const shown = words.slice(0, room);
    const aligned = given[id].trimWords; // the words a trim reads (aligned times when that setting is on); the same words when it is not given or does not fit
    const trimWords = Array.isArray(aligned) && aligned.length === words.length && aligned.slice(0, room).every(isWord) ? aligned.slice(0, room) : shown;
    const limit = given[id].limitS;
    return [...out, { id, words: shown, trimWords, total: words.length, shown: shown.length, limitS: finite(limit) && limit > 0 ? limit : (words.at(-1)?.end ?? 0) }];
  }, []);
}

/** The caption cues the model sees (first 400, seconds on the render's clock), or none when any of them is malformed. */
export function shownCues(ctx) {
  const shown = Array.isArray(ctx?.cues) ? ctx.cues.slice(0, MAX_CUES) : [];
  return shown.every(isCue) ? shown : [];
}

function pointsOf(pkg, aliases, said, spoken) {
  const textOf = !said?.lines ? (s) => s.narration : spoken ? (s) => narrationOf(said.lines, s.id) : keptScript(pkg, said.lines).narration;
  const windows = Array.isArray(pkg.takePlan?.points) ? pkg.takePlan.points : [];
  return pkg.scenes.slice(0, MAX_POINTS).flatMap((scene, sceneIndex) => {
    const alias = aliasOf(aliases, 'scene', scene?.id);
    if (!alias) return [];
    const win = windows.find((w) => w?.sceneId === scene.id);
    const take = aliasOf(aliases, 'take', win?.takeId);
    const layout = scene.shot === 'cutaway' ? 'cutaway' : scene.layout === 'split' ? 'split' : 'face';
    return [{ alias, sceneIndex, role: ROLES.includes(scene.role) ? scene.role : 'unknown', layout, narration: scrub(textOf(scene), isRecordingOrigin(pkg) ? RECORDING_LIMITS.narration : NARRATION_MAX), ...(take && finite(win.start) && finite(win.end) ? { take, from: round2(win.start), to: round2(win.end) } : {}) }];
  });
}

function linesOf(pkg, aliases, said) {
  const lines = said?.lines ?? (Array.isArray(pkg.takePlan?.lines) ? pkg.takePlan.lines : []);
  return lines.slice(0, MAX_LINES).flatMap((line) => {
    const alias = aliasOf(aliases, 'line', line?.id);
    const point = aliasOf(aliases, 'scene', line?.sceneId);
    return alias && point ? [{ alias, point, status: STATUSES.includes(line.status) ? line.status : 'unknown', text: scrub(line.text, NARRATION_MAX) }] : [];
  });
}

function stateOf(pkg) {
  const plan = pkg.takePlan ?? {};
  const edit = pkg.editSettings ?? {};
  return {
    pace: number(plan.speed, 1),
    pauseFace: number(plan.pauseScales?.face ?? plan.pauseScale, 1),
    pauseBroll: number(plan.pauseScales?.broll ?? plan.pauseScale, 1),
    musicVolumeDb: number(edit.music?.volumeDb, null),
    sfxEnabled: typeof edit.sfx?.enabled === 'boolean' ? edit.sfx.enabled : null,
    sfxVolumeDb: number(edit.sfx?.volumeDb, null),
  };
}

function requestText(request) {
  const text = typeof request === 'string' ? request.replace(/\s+/g, ' ').trim() : '';
  if (text.length < REQUEST_MIN || text.length > REQUEST_MAX) throw invalid(`Write what to change in ${REQUEST_MIN}-${REQUEST_MAX} letters`);
  return scrub(text, REQUEST_MAX);
}

/**
 * What the model is told for one request: { request, points, lines, takes, cues, state, moveAllowed, truncated }, frozen, JSON-safe.
 * Throws a validation error for a request outside 3-400 letters, a project that cannot be read, and any version or route
 * `refusalFor` refuses (nothing is assembled for a baked version or the main AI).
 */
export function buildInputs(project, ctx, request) {
  const refusal = refusalFor(ctx);
  if (refusal) throw invalid(refusal);
  const pkg = project?.package;
  if (!Array.isArray(pkg?.scenes) || pkg.scenes.length === 0) throw invalid('The project could not be read');
  const text = requestText(request);
  const takes = visibleTakes(project, ctx);
  const spoken = ctx?.spoken === true || isRecordingOrigin(pkg);
  const aliases = aliasesFor(project, takes.map((t) => t.id));
  const cues = shownCues(ctx);
  const said = sureSpeech(pkg, isObject(ctx?.takes) ? ctx.takes : {}, { spoken });
  // A caption (of an older render, typed by hand) may still show what he took out, or words that were written anew since. With words of his in the
  // video it is told only when the video says it now: as his takes do, or, without a plan of them, as the script does. One he typed for a sentence
  // (`lineId`) ends with the text it was made for (caption-lines.js), so it is told while his take still says that text.
  const says = said?.shows ?? (ctx?.heard === true ? scriptSays(pkg) : () => true);
  const shows = (c) => says(c.text) || Boolean(said?.lines?.find((l) => l.id === c.lineId)?.same);
  const wordsOf = (t) => t.words.flatMap((w, i) => (said?.keeps(t.id, i) ? [{ i, text: scrub(w.text, WORD_MAX), start: round2(w.start), end: round2(w.end) }] : [])); // each keeps its own number
  return deepFreeze({
    request: text,
    points: pointsOf(pkg, aliases, said, spoken),
    lines: linesOf(pkg, aliases, said),
    takes: takes.map((t) => { const words = wordsOf(t); return { alias: aliasOf(aliases, 'take', t.id), total: t.total, shown: words.length, words }; }),
    cues: cues.flatMap((c, i) => (shows(c) ? [{ i, startMs: Math.round(c.start * 1000), endMs: Math.round(c.end * 1000), text: scrub(c.text, NARRATION_MAX) }] : [])), // each keeps its own number
    state: stateOf(pkg),
    moveAllowed: movesAllowed(ctx),
    truncated: { words: takes.some((t) => t.shown < t.total), cues: Array.isArray(ctx?.cues) && ctx.cues.length > cues.length, lines: Array.isArray(pkg.takePlan?.lines) && pkg.takePlan.lines.length > MAX_LINES },
  });
}
