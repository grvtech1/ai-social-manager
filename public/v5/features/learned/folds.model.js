// What the app learned: the one line a folded part says while it is shut. Pure.
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';

const F = L.folds;
const count = (n, one, many) => (n === 1 ? one : fill(many, { n }));

function why({ lead, groups }) {
  if (!lead.enough) return F.why.few;
  const [first, second] = groups;
  return second && second.items.length === first.items.length ? F.why.even : F.why[first.key];
}

/** His face against the AI voice when both have enough videos and a number; else how many of each there are. */
function speak({ speak: { columns } }) {
  const have = columns.filter((c) => c.videos);
  if (!have.length) return F.speak.none;
  const pair = ['face', 'ai'].map((kind) => have.find((c) => c.kind === kind));
  if (pair.every((c) => c && !c.early && c.skip.text !== L.speak.none)) {
    // Inside the sentence "Your face" starts small; "AI voice" keeps its letters.
    return fill(F.speak.skip, { list: pair.map((c) => fill(F.speak.part, { label: c.label.replace(/^Your\b/, 'your'), n: c.skip.text })).join(', ') });
  }
  return have.map((c) => fill(F.speak.count, { label: c.label, n: c.videos })).join(', ');
}

function diary(weeks) {
  const n = weeks.reduce((sum, w) => sum + w.items.length, 0);
  return n ? fill(n === 1 ? F.diary.one : F.diary.many, { n, day: weeks[0].week }) : F.diary.none;
}

function steer({ hook, moved }) {
  if (hook) return fill(F.steer.hook, { name: hook });
  return moved ? count(moved, F.steer.one, F.steer.many) : F.steer.none;
}

const running = (list) => {
  const n = list.filter((t) => !t.stopped).length;
  return n ? fill(F.tries.running, { n }) : F.tries.none;
};

export const ANSWERS = Object.freeze({
  why,
  speak,
  tries: running,
  diary,
  steer,
  outside: ({ links }) => (links.length ? count(links.length, F.outside.one, F.outside.many) : F.outside.none),
});
