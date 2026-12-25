// A synthetic recording for the caption-anchor tests: six points of two sentences, one take, words on a fixed grid.
// planJoin(pkg) is the app's own join planner (planStoryJoin) with stubbed sound: its geometry is the timeline map's input.
import { baseProject } from './edit-diff-helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { planStoryJoin, storyPlan } from '../src/content/story-plan.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { timelineMap } from '../src/edit/timeline-map.js';

export const TAKE = 'tk_rec';
export const FPS = 30;
export const FRAME = 1 / FPS;
const WORD_SECONDS = 0.3;
const WORD_GAP = 0.1;
const LINE_GAP = 0.6;

const SENTENCES = [
  ['Seeds', 'sleep', 'inside', 'tiny', 'brown', 'shells.', 'Roots', 'wake', 'first', 'underground', 'quietly.'],
  ['Water', 'reaches', 'every', 'hungry', 'root.', 'Leaves', 'follow', 'later', 'toward', 'bright', 'sunlight.'],
  ['Today', 'OpenAI', 'released', 'another', 'model', 'for', 'everyone.', 'Developers', 'tried', 'it', 'immediately.'],
  ['Gardens', 'need', 'patience', 'always.', 'Fast', 'results', 'rarely', 'last', 'very', 'long', 'honestly.'],
  ['Compost', 'feeds', 'soil', 'slowly.', 'Mulch', 'keeps', 'moisture', 'near', 'young', 'stems', 'safely.'],
  ['Plant', 'something', 'small', 'today.', 'Check', 'again', 'next', 'week', 'together', 'friend', 'okay.'],
];

/** { words, seconds }: every sentence ends with a full stop; times are fixed, so tests are exact. */
export function recording() {
  const words = [];
  let t = 0.5;
  for (const text of SENTENCES.flat()) {
    words.push({ text, start: Math.round(t * 1000) / 1000, end: Math.round((t + WORD_SECONDS) * 1000) / 1000 });
    t += WORD_SECONDS + WORD_GAP + (text.endsWith('.') ? LINE_GAP : 0);
  }
  return { words, seconds: Math.ceil(t + 1) };
}
export const WORDS = recording().words;
export const SECONDS = recording().seconds;
/** The index of a word of the take by its text (first match, or the n-th). */
export const wordIndex = (text, n = 0) => WORDS.map((w, i) => [w, i]).filter(([w]) => w.text.replace(/[.,]/g, '') === text)[n][1];

/** 10 ms levels: his voice at -20 dB on each word, the room at -60 dB between. */
export function levels(words = WORDS, seconds = SECONDS) {
  const out = new Float64Array(seconds * 100).fill(-60);
  for (const w of words) out.fill(-20, Math.round(w.start * 100), Math.round(w.end * 100));
  return out;
}

/** The base package: six face-only points narrating the recording, a lines-engine take plan from the app's own story planner. */
export function makePackage() {
  const base = baseProject().package;
  const scenes = base.scenes.map((s, i) => {
    const { broll: _b, shot: _s, ...rest } = s;
    return { ...rest, layout: 'face', beats: [], narration: SENTENCES[i].join(' ') };
  });
  const plan = storyPlan({ scenes, takes: [{ id: TAKE, words: WORDS }] });
  const { editSettings: _e, ...rest } = base;
  return { ...rest, scenes, takePlan: { ...plan, madeAt: '2026-12-10T00:00:00Z', by: 'test' } };
}

let shared = null;
export function openDb(name = 'caption-anchors') { shared = freshDb(name); return shared; }
export function closeDb() { shared = null; } // helpers.js closes every fixture database after the file

/** The join of a package as the app plans it: { edit, geometry, clip, map } (clip = geometry + the lines: what the joined clip keeps). */
export async function planJoin(pkg) {
  const db = shared ?? openDb();
  const settings = settingsFor(db);
  const takeRows = { [TAKE]: { id: TAKE, path: `${TAKE}.mp4`, original_name: 'rec.mp4', meta: { takeLook: { seconds: SECONDS } } } };
  const lv = levels();
  const result = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: () => ({ words: WORDS }), levelsOf: async () => lv, shiftOf: async () => 0 });
  return { ...result, clip: { ...result.geometry, lines: result.edit.lines }, map: timelineMap(result.geometry) };
}

/** Where a word of the take lands in the joined clip, by the timeline map alone: [{ start, end, sceneId }] (one per time the clip plays it). */
export function wordPlaces(plan, index) {
  const w = WORDS[index];
  return plan.map.spanToOutput(TAKE, w.start, w.end).map((p) => ({ start: p.start, end: p.end, sceneId: plan.edit.lines.find((l) => (p.start + p.end) / 2 >= l.start - 0.02 && (p.start + p.end) / 2 <= l.end + 0.02)?.sceneId ?? null }));
}

/** A command on a project (the real pure command). */
export const run = (project, command, context = {}) => applyEditorCommand(project, command, context).project;
export const context = () => ({ takeWords: WORDS, takeLimit: SECONDS, takeSources: [{ id: TAKE, words: WORDS }] });

/** Three hand-made cues on points s2, s3 and s4, the middle one corrected ("OpenAI") and retimed; and the clip they were read from. */
export async function made(pkg = makePackage()) {
  const plan = await planJoin(pkg);
  const on = (a, b, text, lead = 0, lag = 0) => ({ start: wordPlaces(plan, wordIndex(a))[0].start + lead, end: wordPlaces(plan, wordIndex(b))[0].end + lag, text });
  const cues = [on('Water', 'root', 'Water reaches every hungry root'), on('OpenAI', 'model', 'OpenAI released another model', -0.15, 0.25), on('Gardens', 'always', 'Gardens need patience always')];
  return { plan, cues, anchoring: { clip: plan.clip, wordsByTake: { [TAKE]: WORDS } } };
}

/** The project after captions.set on those cues: every cue anchored. */
export async function anchoredProject(pkg = makePackage()) {
  const m = await made(pkg);
  const project = applyEditorCommand({ package: structuredClone(pkg) }, { type: 'captions.set', cues: m.cues }, { captionAnchoring: m.anchoring }).project;
  return { ...m, project };
}
export const cuesOf = (project) => project.package.editSettings?.captions?.cues ?? [];

/** What a join keeps in the joined clip's meta (takes-job.js): the geometry, the shifts and the lines. */
export function joinedMeta(plan, extra = {}) {
  const { edit, geometry } = plan;
  return {
    ...extra,
    joinedFrom: {
      engine: 'lines', tight: true, speed: edit.speed,
      segments: edit.segments.map((s, k) => ({ sceneId: s.sceneId, lineId: s.lineId, takeId: s.takeId, in: s.in, out: s.out, frames: s.frames, ...(s.speed ? { speed: s.speed } : {}), f0: geometry.segments[k].f0, f1: geometry.segments[k].f1, wordsIn: geometry.segments[k].wordsIn, wordsOut: geometry.segments[k].wordsOut })),
      shifts: geometry.shifts, cuts: edit.cuts, lines: edit.lines,
    },
  };
}
