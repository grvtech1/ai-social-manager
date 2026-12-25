// A synthetic recording for the caption-anchor tests: six points of two sentences, one take, words on a fixed grid.
// planJoin(pkg) is the app's own join planner (planStoryJoin) with stubbed sound: its geometry is the timeline map's input.
import { baseProject } from './edit-diff-helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { planStoryJoin, storyPlan } from '../src/content/story-plan.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { timelineMap } from '../src/edit/timeline-map.js';
import { projectCues } from '../src/edit/caption-anchors.js';
import assert from 'node:assert/strict';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';

export const TAKE = 'tk_rec';
export const FPS = 30;
export const FRAME = 1 / FPS;
const WORD_SECONDS = 0.3;
const WORD_GAP = 0.1;
const LINE_GAP = 0.6;

export const SENTENCES = [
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
/** A second take that says only the line "Today OpenAI released another model for everyone." (for take changes), 10 s on. */
export const TAKE_B = 'tk_b';
export const WORDS_B = ['Today', 'OpenAI', 'released', 'another', 'model', 'for', 'everyone.'].map((text, i) => ({ text, start: 1 + i * 0.4, end: 1.3 + i * 0.4 }));
export const SECONDS_B = 6;
const usesB = (pkg) => (pkg.takePlan?.lineChoices ?? []).some((c) => c.takeId === TAKE_B);
export async function planJoin(pkg) {
  const db = shared ?? openDb();
  const settings = settingsFor(db);
  const takeRows = { [TAKE]: { id: TAKE, path: `${TAKE}.mp4`, original_name: 'rec.mp4', meta: { takeLook: { seconds: SECONDS } } }, ...(usesB(pkg) ? { [TAKE_B]: { id: TAKE_B, path: `${TAKE_B}.mp4`, original_name: 'b.mp4', meta: { takeLook: { seconds: SECONDS_B } } } } : {}) };
  const wordsOf = (t) => (t.id === TAKE_B ? WORDS_B : WORDS);
  const result = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: (t) => ({ words: wordsOf(t) }), levelsOf: async (file) => (file.startsWith(TAKE_B) ? levels(WORDS_B, SECONDS_B) : levels()), shiftOf: async () => 0 });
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

/** A video in a fresh database: the synthetic recording joined into 'ast_joined', both takes with their saved words. */
export async function seedVideo(name = 'caption-anchors-video') {
  const db = freshDb(name);
  settingsFor(db);
  const item = createContentItem(db, { title: 'Anchors', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = { ...makePackage(), presenter: { mode: 'camera', assetId: 'ast_joined', focusY: 0.4 } };
  const plan = await planJoin(pkg);
  const put = (id, kind, meta) => db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)', id, kind, `${id}.mp4`, `${id}.mp4`, `hash-${id}`, 'user_upload', 'owned', item.id, nowIso(), JSON.stringify(meta));
  put('ast_joined', 'presenter_video', joinedMeta(plan));
  put(TAKE, 'take_video', { takeLook: { seconds: SECONDS }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: WORDS } });
  put(TAKE_B, 'take_video', { takeLook: { seconds: SECONDS_B }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: WORDS_B } });
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, item, plan, version: currentVersion(db, item.id) };
}

/** The joined clip's own account of where it plays a word (edit.words: placed by the join, not by the timeline map). */
export function oracle(plan, anchor, wordsOfTake) {
  const lines = plan.edit.lines.filter((l) => l.sceneId === anchor.sceneId);
  const inScene = (w) => lines.some((l) => (w.start + w.end) / 2 >= l.start - 0.02 && (w.start + w.end) / 2 <= l.end + 0.02);
  const span = wordsOfTake.slice(anchor.firstWord, anchor.lastWord + 1).map((w) => w.text);
  const found = plan.edit.words.filter((w) => inScene(w) && span.includes(w.text)).sort((a, b) => a.start - b.start);
  return found.length ? { start: found[0].start + anchor.lead, end: found.at(-1).end + anchor.lag, count: found.length } : null;
}
export const wordsOfTake = (takeId) => (takeId === TAKE_B ? WORDS_B : WORDS);

/** Every anchored cue of a package against the join of that package. Returns the number of cues checked on their word. */
export async function assertCuesStandOnWords(pkg, label, exempt = new Set()) {
  const cues = pkg.editSettings?.captions?.cues ?? [];
  const plan = await planJoin(pkg);
  const { cues: placed, hidden } = projectCues(cues, plan.clip);
  let checked = 0;
  for (const cue of cues.filter((c) => c.anchor)) {
    const named = cue.anchor.review === true && String(cue.anchor.why).includes(`"${cue.text}"`);
    if (cue.anchor.review) assert.ok(named, `${label}: a cue marked for review is named in a note (${cue.text})`);
    const want = oracle(plan, cue.anchor, wordsOfTake(cue.anchor.takeId));
    if (want && !cue.anchor.review && !exempt.has(cue.id)) assert.equal(want.count, cue.anchor.lastWord - cue.anchor.firstWord + 1, `${label}: ${cue.text} lost some of its words and is not marked`);
    const got = placed.find((c) => c.id === cue.id);
    if (!want) { assert.ok(named || hidden.some((h) => h.id === cue.id), `${label}: ${cue.text} lost its words`); assert.equal(got, undefined, `${label}: a cue with no words is not drawn`); continue; }
    assert.ok(got, `${label}: ${cue.text} is drawn`);
    if (named) continue; // marked and named: it may be on part of its words
    checked += 1;
    if (!exempt.has(cue.id)) {
      // a caption never stands on words other than its own without a mark: between its first and its last word (his own lead and
      // lag are his, in seconds, and may reach a neighbour) the join plays no word that is not in its span
      const [lo, hi] = [got.start - cue.anchor.lead, got.end - cue.anchor.lag];
      const own = new Set(wordsOfTake(cue.anchor.takeId).slice(cue.anchor.firstWord, cue.anchor.lastWord + 1).map((w) => w.text));
      for (const w of plan.edit.words.filter((x) => (x.start + x.end) / 2 > lo + 0.02 && (x.start + x.end) / 2 < hi - 0.02)) assert.ok(own.has(w.text), `${label}: ${cue.text} stands on "${w.text}", which is not its word, and is not marked`);
    }
    assert.ok(Math.abs(got.start - want.start) <= FRAME, `${label}: ${cue.text} starts ${got.start}, its word is at ${want.start}`);
    assert.ok(Math.abs(got.end - want.end) <= FRAME, `${label}: ${cue.text} ends ${got.end}, its word ends at ${want.end}`);
  }
  assert.equal(placed.every((c, i) => i === 0 || c.start >= placed[i - 1].end - 1e-9), true, `${label}: no two cues overlap`);
  return checked;
}

