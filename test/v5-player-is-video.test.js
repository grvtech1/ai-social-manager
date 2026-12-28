// The player of the Edit screen and the finished video, over made-up talks in one recording and in several: every caption holds the same words, and
// the closer picture (the punch-in) stands on the same frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCaptionLine } from '../src/content/caption-lines.js';
import { finished, inTakes, onPage, recorded, textOf, video } from './same-video-helpers.js';

const TALKS = 60;
const WORDS = 'aaj main apna chhota garden ek page pe plan karta hoon phir har crop ka alag bed banata usko south side rakhta tomato ko sabse zyada~jyada dhoop chahiye~chaiye to unhone unacceptable bola isko dekha kyun aisa hua 2 din mein 500 photosynthesis nahi~nai beans aur peas saath achhe~acche se badhte hain so'.split(' ');

/** The same made-up numbers every time. */
function dice(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}

/** Four points of one to four sentences: words of different lengths, with pauses inside some of them. */
function talk(roll) {
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const pause = () => (roll() < 0.25 ? `|${(0.1 + roll()).toFixed(2)}${roll() < 0.5 ? pick(['+0.08', '-0.06', '+0.15']) : ''} ` : '');
  const sentence = () => `${Array.from({ length: 1 + Math.floor(roll() * 11) }, () => `${pause()}${pick(WORDS)}${roll() < 0.08 ? ',' : ''}`).join(' ').replace(/^\|\S+ /, '').replace(/,$/, '')}.`;
  return Array.from({ length: 4 }, () => Array.from({ length: 1 + Math.floor(roll() * 4) }, sentence));
}

/** His edit of talk n: words cut (never all of a sentence, as the app), sentences out, captions typed, hidden and moved, another pace, short pauses. */
const edits = (roll, n) => (pkg, words) => {
  const { lines } = pkg.takePlan;
  const { takeId } = lines.find((l) => l.takeId?.replace(/_\d$/, '_0') === l.takeId) ?? lines[0];
  const points = pkg.scenes.map((s) => lines.filter((l) => l.sceneId === s.id)).filter((s) => s.length > 1);
  const out = n % 3 ? [] : points.map((s) => s[Math.floor(roll() * s.length)]).filter(() => roll() < 0.5);
  const last = new Set(lines.filter((l) => l.takeId === takeId).map((l) => words.findLastIndex((w) => w.start < l.end)));
  const ranges = n % 2 ? [] : words.flatMap((w, i) => (roll() < 0.08 && !last.has(i) ? [{ firstWord: i, lastWord: i, from: w.start, to: w.end }] : []));
  const edited = { ...pkg, takePlan: {
    ...pkg.takePlan, ...(n % 4 < 2 ? { pauseRule: 'tight' } : {}), ...(n % 5 ? {} : { speed: 1.05 }), ...(ranges.length ? { wordCuts: [{ takeId, ranges }] } : {}),
    lines: lines.map((l) => (out.includes(l) ? { ...l, status: 'dropped', decision: 'drop' } : l)),
  } };
  const kept = lines.filter((l) => !out.includes(l) && l.status === 'kept');
  if (n % 7 || kept.length < 4) return edited;
  return [{ lineId: kept[1].id, text: `Bilkul naya ${kept[1].text}` }, { lineId: kept[2].id, shift: -4 }, { lineId: kept[3].id, hide: true }]
    .reduce((p, change) => applyCaptionLine(p, change, { takeWords: words }), edited);
};

/** Whether the made-up words were matched twice: one stretch of a recording is two sentences, or a sentence is in none. */
function unclear({ takePlan: { lines } }) {
  const on = lines.filter((l) => l.takeId);
  return lines.some((l) => !l.takeId && l.decision !== 'drop') || on.some((l, i) => on.some((m, j) => i !== j && l.takeId === m.takeId && l.start < m.end && m.start < l.end));
}

for (const [count, seed] of [[1, 1], [1, 7], [2, 3], [3, 5]]) {
  test(`${count} recording(s), talks ${seed}: every caption and every closer picture is the finished video's`, async () => {
    const roll = dice(seed);
    const compared = [];
    for (let n = 0; n < TALKS; n += 1) {
      const said = talk(roll);
      const made = video(said, edits(roll, n), count > 1 ? inTakes(said, count) : recorded(said));
      if (unclear(made.pkg)) continue;
      const film = await finished(made);
      const page = onPage(made, film);
      assert.deepEqual(page.cues.map((c) => textOf(c.words)), film.cues.map((c) => textOf(c.words)), `the captions of talk ${n}`);
      assert.deepEqual(page.zoomed, film.zoomed, `the closer pictures of talk ${n}`);
      compared.push(film.zoomed.length);
    }
    assert.ok(compared.length >= TALKS / 3 && compared.some((zooms) => zooms > 1), `${compared.length} talks compared`);
  });
}
