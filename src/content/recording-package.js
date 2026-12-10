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

export const RECORDING_PROVIDER = 'recording';
export const MIN_SCENES = 3;
export const MAX_SCENES = 10;
// A point's narration holds at most 400 characters (package-schema.js); points aim at about this much.
const NARRATION_MAX = 400;
const NARRATION_AIM = 300;
// Lines a take plan holds (package-schema.js takePlan.lines and lineChoices).
const MAX_LINES = 200;
const HOOK_ANGLES = ['outcome', 'question', 'contrast'];
const HOOK_MAX = 120;
const TOO_LONG = `This recording is too long for one video: it can have at most ${MAX_LINES} sentences, in ${MAX_SCENES} parts of up to ${NARRATION_MAX} characters`;
const ROLE_LAST = 'takeaway';

/** Whether a package was made from his recording (recording first), not from a script. */
export const isRecordingOrigin = (pkg) => pkg?.generation?.method === 'manual' && pkg?.generation?.provider === RECORDING_PROVIDER;

const roleAt = (i, n) => (i === 0 ? 'hook' : i === n - 1 ? ROLE_LAST : 'explanation');
const sceneId = (i) => (i === 0 ? 'hook' : `p${i}`);
const sceneOf = (i, n, narration, headline) => ({
  id: sceneId(i), role: roleAt(i, n), narration, layout: 'face', claimIds: [],
  visual: { type: 'title', headline: truncate(headline, 120) },
});

function seriesNameOf(settings) {
  const first = settings?.series?.[0];
  return truncate(first?.name ?? first?.id ?? 'AI', 60);
}

/**
 * The opening words, at most `max` characters, cut at a word with no "…": point 1's narration then starts with the hook
 * exactly (QC hook.matches). A first word longer than that (never, words are 40 characters at most) is cut as is.
 */
export function openingWords(text, max = HOOK_MAX) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1).replace(/\s+\S*$/, '');
  return cut || text.slice(0, max);
}

function hooksOf(text) {
  const hook = openingWords(text);
  return HOOK_ANGLES.map((angle) => ({ text: hook, angle, rationale: 'The first thing you say in your recording' }));
}

/** A placeholder package for a new recording-first video: valid, 3 face points, nothing to fill in by hand. */
export function placeholderPackage({ title, language = 'hinglish', settings }) {
  const name = truncate(String(title ?? '').trim() || 'My recording', 120);
  const notes = ['Your recording starts the video.', 'Your words make this point.', 'Your last words end the video.'];
  const scenes = notes.map((narration, i) => sceneOf(i, notes.length, narration, i === 0 ? name : 'Your recording'));
  const disclosures = { syntheticVoice: false, aiGeneratedVisuals: false, illustrativeVisuals: false, sponsorship: null, notes: [] };
  return {
    schemaVersion: 1,
    topic: {
      title: name, pillar: 'tutorial', series: seriesNameOf(settings), audience: truncate(settings?.audience?.segments?.join(', ') || 'People curious about AI', 120),
      problem: 'Made from your own recording', question: name, takeaway: 'Your recording, edited',
    },
    language,
    hooks: hooksOf(notes[0]),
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
    generation: { method: 'manual', provider: RECORDING_PROVIDER, model: null, at: nowIso() },
  };
}

/** At least `MIN_SCENES` sentences: the longest one (2 words or more) cut in two at its middle word, until there are. */
function enoughSentences(sentences, words) {
  if (sentences.length >= MIN_SCENES) return sentences;
  const sizes = sentences.map((s) => s.lastWord - s.firstWord + 1);
  const k = sizes.indexOf(Math.max(0, ...sizes));
  if (k < 0 || sizes[k] < 2) throw invalid('This recording is too short: say at least three words');
  const s = sentences[k];
  const mid = s.firstWord + Math.floor(sizes[k] / 2) - 1;
  const half = (a, b) => ({ firstWord: a, lastWord: b, start: words[a].start, end: words[b].end, text: sentenceText(words, a, b) });
  return enoughSentences([...sentences.slice(0, k), half(s.firstWord, mid), half(mid + 1, s.lastWord), ...sentences.slice(k + 1)], words);
}

const narrationOf = (group) => group.map((s) => s.text).join(' ');
const tooLong = (groups) => groups.some((g) => narrationOf(g).length > NARRATION_MAX);
const splitAt = (sentences, cuts) => [0, ...cuts, sentences.length].slice(1).map((end, i, ends) => sentences.slice(i ? ends[i - 1] : 0, end));

/** Sentences in groups cut at the longest pauses (index i = a cut before sentence i). */
function byPauses(sentences, n) {
  const cuts = sentences.slice(1).map((s, i) => ({ at: i + 1, gap: s.start - sentences[i].end }))
    .sort((a, b) => b.gap - a.gap || a.at - b.at).slice(0, n - 1).map((c) => c.at).sort((a, b) => a - b);
  return splitAt(sentences, cuts);
}

/** Sentences packed in order, each group as full as a narration holds (the fewest groups). */
function packed(sentences) {
  return sentences.reduce((groups, s) => {
    const last = groups.at(-1);
    return last && narrationOf([...last, s]).length <= NARRATION_MAX ? [...groups.slice(0, -1), [...last, s]] : [...groups, [s]];
  }, []);
}

/** 3 to 10 groups of sentences, cut at his longest pauses, each a narration short enough. */
function groupsOf(sentences) {
  const chars = narrationOf(sentences).length;
  const aim = Math.min(MAX_SCENES, sentences.length, Math.max(MIN_SCENES, Math.ceil(chars / NARRATION_AIM)));
  for (let n = aim; n <= Math.min(MAX_SCENES, sentences.length); n += 1) {
    const groups = byPauses(sentences, n);
    if (!tooLong(groups)) return groups;
  }
  const fallback = packed(sentences);
  if (fallback.length > MAX_SCENES) throw invalid(TOO_LONG);
  return atLeast(fallback, MIN_SCENES);
}

/** Groups split (the one with the most sentences, at its longest pause) until there are `n`: never longer than before. */
function atLeast(groups, n) {
  if (groups.length >= n) return groups;
  const k = groups.reduce((best, g, i) => (g.length > groups[best].length ? i : best), 0);
  if (groups[k].length < 2) return groups;
  return atLeast([...groups.slice(0, k), ...byPauses(groups[k], 2), ...groups.slice(k + 1)], n);
}

/**
 * The package with his recording's sentences as its script: { takeId, words: the take's words [{ text, start, end }],
 * sentences: [{ firstWord, lastWord, start, end, text }] } (transcript-sentences.js). A new package; `pkg` is unchanged.
 */
export function packageFromRecording(pkg, { takeId, words, sentences }) {
  const all = enoughSentences(sentences, words);
  if (all.length > MAX_LINES) throw invalid(TOO_LONG);
  const groups = groupsOf(all);
  const scenes = groups.map((g, i) => sceneOf(i, groups.length, narrationOf(g), i === 0 ? pkg.topic?.title ?? 'Your recording' : g[0].text));
  const lines = scriptLines({ scenes });
  if (lines.length !== all.length) throw invalid('The lines of this recording could not be read: transcribe it again');
  const lineChoices = lines.map((l, i) => ({ lineId: l.id, takeId, start: all[i].start, end: Math.max(all[i].end, all[i].start + 0.01) }));
  const plan = storyPlan({ scenes, takes: [{ id: takeId, words, exclude: [] }], choices: lineChoices });
  const lost = plan.lines.filter((l) => l.status !== 'kept');
  if (lost.length) throw invalid(`${lost.length === 1 ? 'A sentence' : `${lost.length} sentences`} could not be found in your recording ("${truncate(lost[0].text, 80)}"): transcribe it again`);
  return {
    ...pkg,
    hooks: hooksOf(all[0].text),
    recommendedHook: 0,
    scenes,
    takePlan: { ...plan, lineChoices },
  };
}
