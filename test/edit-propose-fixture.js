// Shared fixture for the R5 P3a tests (test/edit-propose-*.test.js): one valid editor project with takes and
// caption cues, the context a caller would pass, and helpers. No database, no network, no clock, no randomness.
import { createEditProject } from '../src/content/edit-project.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { defaultSettings } from '../src/core/settings.js';

export const TAKE_ID = 'ast_take_real_1';
export const SCENE_IDS = ['hook', 's1', 's2', 's3', 's4', 'cta'];
const VOCAB = 'so today we look at how tokens work and why they matter for your costs when you prompt a model'.split(' ');

/** 120 words, 0.5 s apart; point i speaks words 20i..20i+19 (seconds 10i..10i+9.9). Words 25 and 26 are a repeat. */
export function makeWords() {
  return Array.from({ length: 120 }, (_, k) => ({
    text: k === 25 || k === 26 ? 'matlab' : VOCAB[k % VOCAB.length],
    start: k * 0.5,
    end: k * 0.5 + 0.4,
  }));
}

export const CUE_TEXTS = ['Gemni is the free AI', 'it costs 20 dollars a month', 'I love cats and tokens', 'tokens are not words', 'every one can try it', 'so just ship it', 'follow for more', 'thanks for watching'];
export const makeCues = () => CUE_TEXTS.map((text, i) => ({ start: 1 + i * 1.6, end: 2.2 + i * 1.6, text }));

function takePlan() {
  const points = SCENE_IDS.map((sceneId, i) => ({ sceneId, takeId: TAKE_ID, start: i * 10, end: i * 10 + 10, score: 1, why: 'fixture', added: [], drop: [], alternatives: [] }));
  const lines = SCENE_IDS.flatMap((sceneId, i) => [1, 2].map((n) => ({
    id: `${sceneId}:${n}`, sceneId, text: `Line ${n} of point ${i + 1}.`, status: 'kept', takeId: TAKE_ID,
    start: i * 10 + (n - 1) * 5, end: i * 10 + n * 5, coverage: 1, why: 'fixture',
  })));
  return { madeAt: '2026-11-24T00:00:00.000Z', by: 'fixture', engine: 'lines', points, lines, pieces: [] };
}

/** A valid editor project: six points (hook, four middle, cta), lines-engine take plan, music and sound effects set. */
export function makeProject(patch = {}) {
  const pkg = packageFromIdea(getIdea('token-basics'), defaultSettings());
  const scenes = pkg.scenes.map((scene, i) => ({ ...scene, narration: `Point ${i + 1} says something about tokens. It ends here.` }));
  return createEditProject({ ...pkg, scenes, takePlan: takePlan(), editSettings: { music: { enabled: true, volumeDb: -20 }, sfx: { enabled: true, volumeDb: -15 } }, ...patch });
}

/** What a caller (the P3b job) supplies next to the project. */
export function makeCtx(patch = {}) {
  return { createdBy: 'owner', aiMode: 'free', imported: false, pointOrderFixed: false, durationS: 60, captionSource: 'render', cues: makeCues(), takes: { [TAKE_ID]: { words: makeWords(), limitS: 60 } }, ...patch };
}

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** One proposal item in the alias form the model writes. */
export const item = (cmd, why = 'Because it reads better') => ({ cmd, why });
export const proposal = (...items) => ({ items, reply: 'Done.' });

/** A deterministic pseudo-random generator (mulberry32): the same seed always gives the same garbage. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `n` kept sentences and the take that says them: what he said, word by word. */
export function keptLines(n, text = 'a line') {
  const parts = text.split(' ');
  const at = (i, k) => Math.round((i * 2 + k * 0.4) * 10) / 10;
  return {
    lines: Array.from({ length: n }, (_, i) => ({ id: `x${i}`, sceneId: 'hook', text, status: 'kept', takeId: TAKE_ID, start: at(i, 0), end: at(i, parts.length), why: 'x' })),
    takes: { [TAKE_ID]: { words: Array.from({ length: n }, (_, i) => parts.map((word, k) => ({ text: word, start: at(i, k), end: at(i, k + 1) }))).flat(), limitS: n * 2 } },
  };
}
