// A word whose transcribed time runs into a pause the join cut is still a word of the video. The join is the app's own
// planner (planStoryJoin) with stubbed sound: "random" is said from 31.39 to 31.70 s and its time runs on to 32.42 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baseProject } from './edit-diff-helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { planStoryJoin, storyPlan } from '../src/content/story-plan.js';
import { placeWords } from '../src/edit/caption-anchors.js';
import { wordsOnVideo } from '../src/media/footage-effects.js';

const TAKE = 'tk_rec';
const SECONDS = 40;
const word = (text, start, end, sound = [start, end]) => ({ text, start, end, sound });
const SPOKEN = [
  word('Har', 31.29, 31.37),
  word('random', 31.39, 32.42, [31.39, 31.7]),
  word('website', 33.115, 33.615),
  word('pe', 33.716, 33.796),
  word('jata', 33.836, 34.056),
  word('tha.', 34.1, 34.4),
];
const WORDS = SPOKEN.map(({ sound: _s, ...w }) => w);
const RANDOM = 1;

function levels(spoken) {
  const out = new Float64Array(SECONDS * 100).fill(-60);
  for (const { sound: [from, to] } of spoken) out.fill(-20, Math.round(from * 100), Math.round(to * 100));
  return out;
}

async function join(wordCuts = null, spoken = SPOKEN) {
  const WORDS = spoken.map(({ sound: _s, ...w }) => w);
  const db = freshDb('footage-effects-words');
  const settings = settingsFor(db);
  const base = baseProject().package;
  const { broll: _b, shot: _s, ...first } = base.scenes[0];
  const scenes = [{ ...first, layout: 'face', beats: [], narration: WORDS.map((w) => w.text).join(' ') }];
  const planned = storyPlan({ scenes, takes: [{ id: TAKE, words: WORDS }] });
  const { editSettings: _e, ...rest } = base;
  const pkg = { ...rest, scenes, takePlan: { ...planned, ...(wordCuts ? { wordCuts } : {}), madeAt: '2026-12-10T00:00:00Z', by: 'test' } };
  const takeRows = { [TAKE]: { id: TAKE, path: `${TAKE}.mp4`, original_name: 'rec.mp4', meta: { takeLook: { seconds: SECONDS } } } };
  const { edit, geometry } = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: () => ({ words: WORDS }), levelsOf: async () => levels(spoken), shiftOf: async () => 0 });
  return { edit, clip: { ...geometry, lines: edit.lines } };
}

const placedOf = (clip) => placeWords(clip, { [TAKE]: WORDS });
const heldBy = (clip, t) => clip.segments.some((s) => t >= s.in && t < s.out);

test('the fixture is the case: the join cut the middle of the word\'s time, not the word', async () => {
  const { edit, clip } = await join();
  assert.equal(heldBy(clip, (31.39 + 32.42) / 2), false);
  assert.equal(heldBy(clip, 31.5), true);
  assert.ok(edit.words.some((w) => w.text === 'random'));
});

test('a word whose time runs into a cut pause is placed where the join plays it, once', async () => {
  const { edit, clip } = await join();
  const placed = placedOf(clip);
  assert.deepEqual(placed.map((p) => p.index), [0, 1, 2, 3, 4, 5]);
  const own = placed[RANDOM];
  const joined = edit.words.find((w) => w.text === 'random');
  assert.ok(Math.abs(own.start - joined.start) < 0.04, `starts with the join's own word: ${own.start} / ${joined.start}`);
  assert.ok(Math.abs(own.end - joined.end) < 0.04, `ends with what is left of it: ${own.end} / ${joined.end}`);
  assert.ok(own.end <= placed[2].start + 0.001);
});

test('a word he cut stays cut', async () => {
  const cuts = [{ takeId: TAKE, ranges: [{ firstWord: RANDOM, lastWord: RANDOM, from: 31.39, to: 32.42 }] }];
  const { clip } = await join(cuts);
  assert.equal(placedOf(clip).some((p) => p.index === RANDOM), false);
});

test('a word he cut stays cut when the sound of the word before rings on over its start', async () => {
  // the last word he keeps is transcribed to 34.40 s but sounds to 34.65 s, over the start of the word cut after it
  const spoken = [...SPOKEN.slice(0, -1), word('karunga', 34.1, 34.4, [34.1, 34.65]), word('matlab', 34.42, 35.0, [34.75, 35.0])];
  const words = spoken.map(({ sound: _s, ...w }) => w);
  const cut = words.length - 1;
  const { clip } = await join([{ takeId: TAKE, ranges: [{ firstWord: cut, lastWord: cut, from: 34.42, to: 35.0 }] }], spoken);
  assert.ok(clip.segments.some((p) => p.in < 34.42 && p.out >= 34.42 + 0.12), 'the fixture is the case: the part plays on into the cut word');
  assert.equal(placeWords(clip, { [TAKE]: words }).some((p) => p.index === cut), false);
});

test('a video joined before this rule finds the word too', async () => {
  const { clip } = await join();
  // the parts' kept words as the join stored them until now: by each word's middle alone
  const old = clip.segments.map((s) => {
    const mine = WORDS.filter((w) => (w.start + w.end) / 2 >= s.in && (w.start + w.end) / 2 < s.out);
    return mine.length ? { ...s, wordsIn: Math.max(s.in, mine[0].start), wordsOut: Math.min(s.out, mine.at(-1).end) } : { ...s, wordsIn: s.in, wordsOut: s.in };
  });
  const asset = { meta_json: JSON.stringify({ joinedFrom: { engine: 'lines', speed: clip.speed, shifts: clip.shifts, lines: clip.lines, segments: old } }) };
  const row = { meta_json: JSON.stringify({ transcript: { source: 'fixture', method: 'manual', clock: 'file', words: WORDS } }) };
  const placed = wordsOnVideo({ get: () => row }, 'ci_1', asset, null);
  assert.deepEqual(placed.map((p) => p.index), [0, 1, 2, 3, 4, 5]);
});
