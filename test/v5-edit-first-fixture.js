// A made-up talk for the first edit's face: 40 sentences in three takes about watering plants, with every kind of line
// the engine makes (left by itself, said again, side talk, broken start, a fact said only once). The package is made by
// the real engine, so the screen's tests read what the server really stores. Nothing here is anybody's words.
import { firstEdit } from '../src/edit/first-edit.js';
import { packageFromTakes, placeholderPackage } from '../src/content/recording-package.js';
import { withDelivery } from '../src/content/delivery.js';
import { validatePackage } from '../src/content/package-schema.js';
import { defaultSettings } from './helpers.js';
import { take } from './first-edit-helpers.js';

const K = 'keep';
const again = (n) => ({ repeat: n });
// [sentence, what the free AI says of it]; a number is the place (from 1) of the sentence it repeats
const TALK = {
  t1: [
    ['Your plants die because of one small habit', K],
    ['Okay is this thing on', 'aside'],
    ['Most people water them every single morning', K],
    ['The roots cannot breathe when the soil stays wet', K],
    ['So what happens is the', 'unfinished'],
    ['A root needs air just like you do', K],
    ['Most people water them every single morning', K],
    ['Push one finger into the soil before you pour', K],
    ['If the soil feels wet you simply wait', K],
    ['Wet soil means you should wait a little', again(9)],
    ['I tested this with twelve plants on my balcony', K],
    ['Sorry that car was very loud', 'aside'],
  ],
  t2: [
    ['Most people water them every single morning', K],
    ['People pour water each day without looking', again(3)],
    ['The leaves turn yellow long before the plant dies', K],
    ['Yellow leaves are the first warning you get', again(15)],
    ['The first warning is always a yellow leaf', again(15)],
    ['Now the second', 'unfinished'],
    ['The second mistake is a pot without a hole', K],
    ['Water collects at the bottom and the roots rot', K],
    ['A pot with no hole keeps the water inside', again(19)],
    ['The sale at the garden shop ends on 28 September', 'aside'],
    ['Drill one hole or buy a pot that has one', K],
    ['Can you close that window please', 'aside'],
    ['A cheap clay pot works better than a pretty one', K],
    ['Clay is cheaper and it lets the soil dry', again(25)],
  ],
  t3: [
    ['Third you must look at the light', K],
    ['Plants near a window drink much more water', K],
    ['A window plant is thirsty so it drinks more', again(28)],
    ['In winter they need water', 'slip'],
    ['In winter they need water only once a week', K],
    ['Winter plants sleep so they drink very little', again(31)],
    ['Once a week is enough in the cold months', again(31)],
    ['Where was I', 'aside'],
    ['Write the day on a small piece of tape', K],
    ['Stick that tape on the pot so you never guess', K],
    ['The tape tells you when you watered last', again(36)],
    ['Do these three things and your plants will live', K],
    ['Yes that was a good one', 'aside'],
    ['Tell me which plant you want to save', K],
  ],
};

/** The takes' words, and what the free AI answered about their sentences. */
export const TAKES = Object.freeze(Object.entries(TALK).map(([id, rows]) => take(id, rows.map(([text]) => text))));
export const ANSWER = Object.freeze(Object.values(TALK).flat().map(([, said]) => (said === K ? { use: true, reason: null, sameAs: null }
  : { use: false, reason: said.repeat > 0 ? 'repeat' : said, sameAs: said.repeat > 0 ? said.repeat - 1 : null })));

/** The saved package of a first edit of these takes. */
export function firstPackage({ takes = TAKES, answer = ANSWER } = {}) {
  const pkg = packageFromTakes(placeholderPackage({ title: 'Save your plants', language: 'en', settings: defaultSettings() }), { takes, edit: firstEdit({ takes, answer }) });
  const checked = validatePackage(withDelivery(pkg));
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues.slice(0, 5)));
  return checked.value;
}

/** What GET .../editor and GET .../takes say about these takes. */
export const secondsOf = (t) => Math.ceil(t.words.at(-1).end + 0.5);
export const editorTakes = (takes = TAKES) => takes.map((t) => ({ id: t.id, name: `${t.id}.mp4`, seconds: secondsOf(t), clock: 'file', words: t.words.map((w, index) => ({ index, ...w })) }));
export function rollOf(takes = TAKES) {
  let from = 0;
  return { state: 'ready', url: '/files/uploads/roll_e2e.mp4', key: 'k1', takes: takes.map((t) => { const at = from; from += secondsOf(t); return { id: t.id, from: at, seconds: secondsOf(t) }; }) };
}
export const takesAnswer = (takes = TAKES) => ({ takes: takes.map((t) => ({ id: t.id, url: `/files/uploads/${t.id}.mp4`, seconds: secondsOf(t) })), pauses: { face: 1 }, speed: 1, ...(takes.length > 1 ? { roll: rollOf(takes) } : {}) });
