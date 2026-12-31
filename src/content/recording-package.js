// The package of a recording-first video (P1C): he records first, the app makes the script from his own words.
// Before the recording it is a placeholder (3 points over his face, marked as made from his recording, no "[EDIT]"
// marks: QC blocks those, so skeletonPackage is not used). After the transcription his sentences become the script:
// 3 to 10 points cut at his longest pauses, the first sentence the hook, each point's narration its sentences, and a
// lines plan (story-plan.js) with every line pinned to exactly where he said it (takePlan.lineChoices). Pure: new
// objects, inputs never changed.
import { storyPlan } from './story-plan.js';
import { scriptLines } from '../edit/lines.js';
import { sentenceText } from '../edit/transcript-sentences.js';
import { invalid } from '../core/errors.js';
import { nowIso, truncate } from '../core/util.js';
import { RECORDING_PROVIDER, isRecordingOrigin } from './recording-origin.js';
import { FULL_POINT, POINT_LIMITS, RECORDING_LIMITS } from './package-schema.js';
import { autoCue } from './delivery.js';
import { openingWords } from './opening-words.js';
import { seriesWithoutLength } from '../../public/js/series-promise.js';

export { RECORDING_PROVIDER, isRecordingOrigin, openingWords };
export const MIN_SCENES = 3;
export const MAX_SCENES = 10;
// Points aim at about this many characters and keep to 400 where the talk fits that way; a long talk may fill a point to
// FULL_POINT (package-schema.js).
const NARRATION_AIM = 300;
// Lines a take plan of his recording holds (package-schema.js).
const MAX_LINES = RECORDING_LIMITS.lines;
const HOOK_ANGLES = ['outcome', 'question', 'contrast'];
const TOO_LONG = `This recording is too long for one video: it can have at most ${MAX_LINES} sentences, in ${MAX_SCENES} parts of up to ${FULL_POINT.narration} characters`;
const ROLE_LAST = 'takeaway';

/** What point i of n is for: the first one opens the video, the last one closes it. */
export const roleAt = (i, n) => (i === 0 ? 'hook' : i === n - 1 ? ROLE_LAST : 'explanation');
const sceneId = (i) => (i === 0 ? 'hook' : `p${i}`);
const sceneOf = (i, n, narration, headline) => ({
  id: sceneId(i), role: roleAt(i, n), narration, layout: 'face', claimIds: [],
  visual: { type: 'title', headline: truncate(headline, 120) },
});

/** The app picks the series, so never one whose name promises a length: a talk is as long as he talked. */
const seriesNameOf = (settings) => truncate(seriesWithoutLength(settings?.series)?.name ?? settings?.brand?.name ?? 'AI', 60);

/** The hooks of a video that opens with the sentence `text`. */
export function hooksOf(text) {
  const hook = openingWords(text);
  return HOOK_ANGLES.map((angle) => ({ text: hook, angle, rationale: 'The first thing you say in your recording' }));
}

/** What the points of a new recording say until the app has made its first edit: no word of his. */
const PLACEHOLDER = Object.freeze(['Your recording starts the video.', 'Your words make this point.', 'Your last words end the video.']);

/**
 * A recording still without its first edit: no lines yet, or a plan of the takes over nothing but the placeholder's own lines (what
 * "Choose the takes" made of it before the first edit).
 */
export const waitsForFirstEdit = (pkg) => isRecordingOrigin(pkg) && (!pkg.takePlan || pkg.scenes.every((s) => PLACEHOLDER.includes(s.narration)));

/**
 * A placeholder package for a new recording-first video: valid, 3 face points, nothing to fill in by hand. `firstEdit` 'all' is kept
 * with it (every later version carries it on): the first edit then reads every take, whatever the setting says.
 */
export function placeholderPackage({ title, language = 'hinglish', settings, firstEdit = null }) {
  const name = truncate(String(title ?? '').trim() || 'My recording', 120);
  const scenes = PLACEHOLDER.map((narration, i) => sceneOf(i, PLACEHOLDER.length, narration, i === 0 ? name : 'Your recording'));
  const disclosures = { syntheticVoice: false, aiGeneratedVisuals: false, illustrativeVisuals: false, sponsorship: null, notes: [] };
  return {
    schemaVersion: 1,
    topic: {
      title: name, pillar: 'tutorial', series: seriesNameOf(settings), audience: truncate(settings?.audience?.segments?.join(', ') || 'People curious about AI', 120),
      problem: 'Made from your own recording', question: name, takeaway: 'Your recording, edited',
    },
    language,
    hooks: hooksOf(PLACEHOLDER[0]),
    recommendedHook: 0,
    hookRationale: 'The video opens with the first thing you say',
    scenes,
    demo: { required: false, instructions: [] },
    cta: { text: 'Follow for more', action: 'follow' },
    cover: { text: truncate(name, 60) },
    sources: [],
    claims: [],
    disclosures,
    platforms: {
      youtube: { title: truncate(name, 100), description: name, tags: [], containsSyntheticMedia: false },
      instagram: { caption: name, hashtags: [], isAiGenerated: false },
    },
    timeSensitive: false,
    experiment: null,
    generation: { method: 'manual', provider: RECORDING_PROVIDER, model: null, at: nowIso(), ...(firstEdit ? { firstEdit } : {}) },
  };
}

const sizeOf = (s) => s.lastWord - s.firstWord + 1;

/** A sentence of 2 words or more cut in two at its middle word. */
function halves(s, words) {
  if (!s || sizeOf(s) < 2) throw invalid('This recording is too short: say at least three words');
  const mid = s.firstWord + Math.floor(sizeOf(s) / 2) - 1;
  const half = (a, b) => ({ ...s, firstWord: a, lastWord: b, start: words[a].start, end: words[b].end, text: sentenceText(words, a, b) });
  return [half(s.firstWord, mid), half(mid + 1, s.lastWord)];
}

const longest = (sentences) => sentences.reduce((best, s) => (!best || sizeOf(s) > sizeOf(best) ? s : best), null);

/** At least `MIN_SCENES` sentences: the longest one cut in two, until there are. */
function enoughSentences(sentences, words) {
  if (sentences.length >= MIN_SCENES) return sentences;
  const long = longest(sentences);
  return enoughSentences(sentences.flatMap((s) => (s === long ? halves(s, words) : [s])), words);
}

const narrationOf = (group) => group.map((s) => s.text).join(' ');
/** Whether a group may be one point: its narration, and the delivery cue written for it, are within the limits. */
const fits = (group, limits) => {
  const narration = narrationOf(group);
  return narration.length <= limits.narration && autoCue(narration).length <= limits.cue;
};
const tooLong = (groups, limits) => groups.some((g) => !fits(g, limits));
const splitAt = (sentences, cuts) => [0, ...cuts, sentences.length].slice(1).map((end, i, ends) => sentences.slice(i ? ends[i - 1] : 0, end));

/** Sentences in groups cut at the longest pauses (index i = a cut before sentence i). */
function byPauses(sentences, n) {
  const cuts = sentences.slice(1).map((s, i) => ({ at: i + 1, gap: s.start - sentences[i].end }))
    .sort((a, b) => b.gap - a.gap || a.at - b.at).slice(0, n - 1).map((c) => c.at).sort((a, b) => a - b);
  return splitAt(sentences, cuts);
}

/** Sentences packed in order, each group as full as a narration holds (the fewest groups). */
function packed(sentences, limits) {
  return sentences.reduce((groups, s) => {
    const last = groups.at(-1);
    return last && fits([...last, s], limits) ? [...groups.slice(0, -1), [...last, s]] : [...groups, [s]];
  }, []);
}

/**
 * 3 to 10 groups of sentences, cut at his longest pauses, each a narration short enough: within 400 letters where the
 * talk fits that way, else within the longer recording limit.
 */
function groupsOf(sentences, limits = POINT_LIMITS) {
  const chars = narrationOf(sentences).length;
  const aim = Math.min(MAX_SCENES, sentences.length, Math.max(MIN_SCENES, Math.ceil(chars / NARRATION_AIM)));
  for (let n = aim; n <= Math.min(MAX_SCENES, sentences.length); n += 1) {
    const groups = byPauses(sentences, n);
    if (!tooLong(groups, limits)) return groups;
  }
  const fallback = packed(sentences, limits);
  if (fallback.length <= MAX_SCENES && !tooLong(fallback, limits)) return atLeast(fallback, MIN_SCENES);
  if (limits === FULL_POINT) throw invalid(TOO_LONG);
  return groupsOf(sentences, FULL_POINT);
}

/** Groups split (the one with the most sentences, at its longest pause) until there are `n`: never longer than before. */
function atLeast(groups, n) {
  if (groups.length >= n) return groups;
  const k = groups.reduce((best, g, i) => (g.length > groups[best].length ? i : best), 0);
  if (groups[k].length < 2) return groups;
  return atLeast([...groups.slice(0, k), ...byPauses(groups[k], 2), ...groups.slice(k + 1)], n);
}

function checkFound(lost) {
  if (lost.length) throw invalid(`${lost.length === 1 ? 'A sentence' : `${lost.length} sentences`} could not be found in your recording ("${truncate(lost[0].text, 80)}"): transcribe it again`);
}

/** The groups with what nobody understood (`unheard`) back in its place: a group has what comes after its first sentence, the first one also what comes before. */
const withMissed = (groups, missed) => groups.map((g, i) => [...g, ...missed.filter((m) => m.firstWord > (i ? g[0].firstWord : -1) && m.firstWord < (groups[i + 1]?.[0].firstWord ?? Infinity))]
  .sort((a, b) => a.firstWord - b.firstWord));

/**
 * The package with his recording's sentences as its script: { takeId, words: the take's words [{ text, start, end }],
 * sentences: [{ firstWord, lastWord, start, end, text }] } (transcript-sentences.js). What nobody understood is out of the video and
 * asked about (takePlan.marks). A new package; `pkg` is unchanged.
 */
export function packageFromRecording(pkg, { takeId, words, sentences }) {
  const heard = groupsOf(enoughSentences(sentences.filter((s) => !s.unheard), words));
  const groups = withMissed(heard, sentences.filter((s) => s.unheard));
  const all = groups.flat();
  if (all.length > MAX_LINES) throw invalid(TOO_LONG);
  const scenes = groups.map((g, i) => sceneOf(i, groups.length, narrationOf(g), i === 0 ? pkg.topic?.title ?? 'Your recording' : heard[i][0].text));
  const lines = scriptLines({ scenes });
  if (lines.length !== all.length) throw invalid('The lines of this recording could not be read: transcribe it again');
  const lineChoices = lines.map((l, i) => ({ lineId: l.id, takeId, start: all[i].start, end: Math.max(all[i].end, all[i].start + 0.01) }));
  const missed = lines.filter((_, i) => all[i].unheard).map((l) => l.id);
  const plan = storyPlan({ scenes, takes: [{ id: takeId, words, exclude: [] }], decisions: Object.fromEntries(missed.map((id) => [id, 'drop'])), choices: lineChoices, pins: lineChoices });
  checkFound(plan.lines.filter((l) => l.status !== 'kept' && !missed.includes(l.id)));
  return {
    ...pkg,
    hooks: hooksOf(heard[0][0].text),
    recommendedHook: 0,
    scenes,
    takePlan: { ...plan, pauseRule: 'tight', lineChoices, ...(missed.length ? { marks: missed.map((lineId) => ({ lineId, ask: 'unheard' })) } : {}) },
  };
}

// ---- The first edit: every sentence of all takes (src/edit/first-edit.js) ----

export const BY_RULES = 'first edit: simple rules';
export const BY_MODEL = 'first edit: simple rules and the free AI';
/** Whether a take plan is a first edit: every line pinned to where he said it, with what was cut and asked. */
export const isFirstEdit = (plan) => [BY_RULES, BY_MODEL].includes(plan?.by);
const TAKE_CLOCK_GAP = 100_000; // s: two takes never share a time, so a new take reads as the longest pause
const MAX_FACTS = 20;

/**
 * At least MIN_SCENES lines that are neither out nor asked, one for each point: the longest asked lines lose their
 * mark first (they stay in either way), then the longest line is cut in two.
 */
function enoughLines(lines, wordsOf) {
  const stay = lines.filter((l) => l.state === 'in');
  if (stay.length >= MIN_SCENES) return lines;
  const asked = longest(lines.filter((l) => l.state === 'ask'));
  if (asked) return enoughLines(lines.map((l) => (l === asked ? { ...l, state: 'in', why: null, like: null, facts: [] } : l)), wordsOf);
  const long = longest(stay);
  const split = (l) => halves(l, wordsOf.get(l.takeId)).map((half, i) => (i ? { ...half, key: `${l.key}+` } : half));
  return enoughLines(lines.flatMap((l) => (l === long ? split(l) : [l])), wordsOf);
}

/**
 * Lines in groups no point cut may split: each line that stays with what follows it that is out or asked (the first
 * one also with what comes before it). Each unit reads as one sentence for the cuts between points.
 */
function unitsOf(lines, takes) {
  const clock = new Map(takes.map((t, i) => [t.id, i * TAKE_CLOCK_GAP]));
  const starts = lines.flatMap((l, i) => (l.state === 'in' ? [i] : []));
  return starts.map((at, k) => {
    const own = lines.slice(k ? at : 0, starts[k + 1] ?? lines.length);
    const [first, last] = [own[0], own.at(-1)];
    return { text: narrationOf(own), head: lines[at].text, lines: own, start: clock.get(first.takeId) + first.start, end: clock.get(last.takeId) + last.end };
  });
}

/** The reason an asked line carries, the line the model points at and the facts said only there. */
function markOf(line, lineId, idOf) {
  const like = idOf.get(line.like);
  return {
    lineId,
    ask: line.why === 'broke' ? 'side' : line.why,
    ...(like ? { like } : {}),
    ...(line.facts.length ? { facts: line.facts.slice(0, MAX_FACTS).map((f) => truncate(f, 60)) } : {}),
  };
}

/** Why a line left by itself, and the staying line that says it again (a filler says nothing). */
function cutOf(line, lineId, idOf) {
  const like = idOf.get(line.like);
  return { lineId, why: line.why, ...(like ? { like } : {}) };
}

/** The tellings of one thing as [{ lineId, takeId, firstWord, lastWord }]: groups are places in the first edit. */
const tellingsOf = (groups, lines, idOf) => groups.map((g) => g.map((key) => {
  const line = lines.find((l) => l.key === key);
  return { lineId: idOf.get(key), takeId: line.takeId, firstWord: line.firstWord, lastWord: line.lastWord };
}));

/** The short version by the ids of the lines it leaves out; `cut`: those that are out for it now. */
function shortOf(short, idOf) {
  if (short.failed) return { none: true };
  const out = short.out.map(({ at, once }) => ({ lineId: idOf.get(at), ...(once ? { once } : {}) }));
  return { out, ...(short.check ? { check: short.check } : {}), ...(idOf.has(short.at) ? { at: idOf.get(short.at) } : {}), ...(short.opens ? { cut: out.map(({ lineId }) => ({ lineId })) } : {}) };
}

function pointsOf(pkg, lines, takes) {
  const groups = groupsOf(unitsOf(lines, takes));
  const scenes = groups.map((g, i) => sceneOf(i, groups.length, narrationOf(g), i === 0 ? pkg.topic?.title ?? 'Your recording' : g[0].head));
  return { scenes, ordered: groups.flatMap((g) => g.flatMap((u) => u.lines)) };
}

/** Every line of the edit in the order he said it, its place in the edit as its key. What nobody understood is out until he answers. An edit that opens on its short version has the other lines out too, their question kept for the full one. */
function linesOf({ lines, unheard = [], short = null }, takes) {
  const at = new Map(takes.map((t, i) => [t.id, i]));
  const left = new Set(short?.opens ? short.out.map((o) => o.at) : []);
  return [...lines.map((l, key) => (left.has(key) ? { ...l, key, state: 'out', why: 'short', ...(l.state === 'ask' ? { asked: l } : {}) } : { ...l, key })), ...unheard.map((l, i) => ({ ...l, key: `unheard ${i}`, state: 'out', why: 'unheard', like: null, facts: [] }))]
    .sort((a, b) => at.get(a.takeId) - at.get(b.takeId) || a.firstWord - b.firstWord);
}

/** The edit's lines laid out in points; throws TOO_LONG when one video cannot hold them. */
function laidOut(pkg, takes, edit) {
  const all = enoughLines(linesOf(edit, takes), new Map(takes.map((t) => [t.id, t.words])));
  if (all.length > MAX_LINES) throw invalid(TOO_LONG);
  return { all, ...pointsOf(pkg, all, takes) };
}

export const isTooLong = (err) => err?.message === TOO_LONG;

/** Whether one staying line with the cut and asked ones beside it is by itself more than a point holds. */
export const crowded = ({ takes, edit }) => unitsOf(linesOf(edit, takes), takes).some((u) => !fits([u], FULL_POINT));

/** Whether one video holds this first edit of these takes. */
export function fitsOneVideo(pkg, { takes, edit }) {
  try {
    laidOut(pkg, takes, edit);
    return true;
  } catch (err) {
    if (isTooLong(err)) return false;
    throw err;
  }
}

/**
 * The package with every sentence of all his takes as its script: { takes: [{ id, words: [{ text, start, end }] }],
 * edit: firstEdit() of those takes }. A sentence that is out is a line dropped, with its reason (takePlan.cuts); an
 * asked one is kept with a mark (takePlan.marks), but what nobody understood is asked while it is out; tellings of one thing are listed (takePlan.tellings), and so is what a short version leaves out (takePlan.short). A new package; nothing given is changed.
 */
export function packageFromTakes(pkg, { takes, edit }) {
  const { all, scenes, ordered } = laidOut(pkg, takes, edit);
  const script = scriptLines({ scenes });
  if (script.length !== ordered.length) throw invalid('The lines of this recording could not be read: transcribe it again');
  const idOf = new Map(ordered.map((l, i) => [l.key, script[i].id]));
  const lineChoices = ordered.map((l, i) => ({ lineId: script[i].id, takeId: l.takeId, start: l.start, end: Math.max(l.end, l.start + 0.01) }));
  const decisions = Object.fromEntries(ordered.flatMap((l, i) => (l.state === 'out' ? [[script[i].id, 'drop']] : [])));
  const plan = storyPlan({ scenes, takes: takes.map((t) => ({ id: t.id, words: t.words, exclude: [] })), decisions, choices: lineChoices, pins: lineChoices });
  checkFound(plan.lines.filter((l) => l.status !== 'kept' && !decisions[l.id]));
  const marks = ordered.flatMap((l, i) => (l.state === 'ask' || l.why === 'unheard' || l.asked ? [markOf(l.asked ?? l, script[i].id, idOf)] : []));
  const cuts = ordered.flatMap((l, i) => (l.state === 'out' && !['unheard', 'short'].includes(l.why) ? [cutOf(l, script[i].id, idOf)] : []));
  const tellings = tellingsOf(edit.groups, all, idOf);
  return {
    ...pkg,
    hooks: hooksOf(ordered.find((l) => l.state !== 'out').text),
    recommendedHook: 0,
    scenes,
    takePlan: { ...plan, by: edit.answered ? BY_MODEL : BY_RULES, pauseRule: 'tight', lineChoices, ...(marks.length ? { marks } : {}), ...(cuts.length ? { cuts } : {}), ...(tellings.length ? { tellings } : {}), ...(edit.short ? { short: shortOf(edit.short, idOf) } : {}) },
  };
}
