// "Try another opening" (?ui=3): what he hears is the video he would get. Over many made-up recordings, with short and long pauses, and an opening on top of another one: the
// words the player says for "Hear it" and "Hear the place it leaves" are the words of the server's own plan, in its order, none left out and none more.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withDraft, openingsRoute } from './opening-helpers.js';
import { recordedVideo, saidAs, sentences } from './real-clock-helpers.js';
import { AppError } from '../src/core/errors.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { firstSeconds, partsBetween, placeLeft } from '../public/v5/features/edit/openings.model.js';
import { planClock } from '../public/v5/features/edit/plan.model.js';

const SYLLABLES = ['ka', 'ri', 'mo', 'ta', 'ne', 'su', 'ba', 'li', 'do', 'pe', 'gu', 'ha', 'ji', 'lo', 'mi', 'na'];
const PAUSES = [0, 0.05, 0.1, 0.2, 0.3, 0.6, 1.2]; // s between two sentences; under about 0.36 s the join plays them as one part
/** Random numbers that are the same on every run. */
const dice = (seed) => { let x = seed; return (n) => { x = (x * 48271) % 2147483647; return x % n; }; };
const word = (roll) => Array.from({ length: 3 }, () => SYLLABLES[roll(SYLLABLES.length)]).join('');
const takeOf = (roll) => saidAs(sentences(Array.from({ length: 3 + roll(4) }, () => Array.from({ length: 2 + roll(6) }, () => word(roll)).join(' ')), PAUSES[roll(PAUSES.length)]));

/** The page of the draft as it stands. */
function pageOf(v) {
  const takes = Object.entries(v.wordsByTake).map(([id, words]) => ({ id, words, seconds: v.said[id].end + 1, clock: 'file' }));
  const s = screenState({ detail: { item: { id: v.id } }, editor: { ...v.draft(), takes }, takes: { takes: takes.map(({ id, seconds }) => ({ id, url: `/files/${id}.mp4`, seconds })), pauses: { face: 1 }, ...(takes.length > 1 ? { roll: { state: 'failed', takes: [] } } : {}) } });
  return { s, doc: buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules }) };
}
/** The words of the plan between two seconds of its video, in its order. */
const wanted = (plan, { from, to }) => plan.takes.flatMap((t) => t.starts.flatMap((start, i) => (start === null ? [] : [{ name: `${t.id} ${i}`, start, at: (start + t.ends[i]) / 2 }])))
  .filter((w) => w.at > from && w.at < to).sort((a, b) => a.start - b.start).map((w) => w.name);
/** The words of his recordings that these parts of the player play. */
function played(parts, { s: { take }, doc }, wordsByTake) {
  const inTake = (t) => (take.roll ? take.roll.at(t) : { takeId: doc.takeId, time: t });
  return parts.flatMap((p) => {
    const { takeId, time } = inTake((p.from + p.to) / 2);
    const [from, to] = [time - (p.to - p.from) / 2 - (p.lead ?? 0), time + (p.to - p.from) / 2 + (p.tail ?? 0)];
    return wordsByTake[takeId].flatMap((w, i) => { const at = (w.start + w.end) / 2; return at > from && at < to ? [`${takeId} ${i}`] : []; });
  });
}

test('each opening, also one on top of another, is heard as the server would make it', async () => {
  const count = { heard: 0, second: 0, left: 0 };
  const wrong = [];
  for (let seed = 1; seed <= 70; seed += 1) {
    const roll = dice(seed * 7919);
    const v = withDraft(recordedVideo(Array.from({ length: 1 + roll(2) }, () => takeOf(roll))));
    const ask = openingsRoute(v);
    for (let step = 0; step < 3; step += 1) {
      const { lines } = v.pkg().takePlan;
      const own = lines[roll(lines.length)].id;
      const page = pageOf(v);
      for (const query of ['plan=asis', `line=${lines[roll(lines.length)].id}`, `line=${own}`]) {
        const { body } = await ask(`?rev=${v.draft().rev}&${query}`);
        for (const { key, plan, left } of (body.data?.openings ?? []).filter((o) => o.plan)) {
          const clock = planClock(plan, page.doc, page.s.take.roll ?? null);
          for (const [what, at] of [['heard', firstSeconds(clock)], ...(typeof left === 'number' ? [['left', placeLeft(clock, left)]] : [])]) {
            const [mine, his] = [played(partsBetween(clock.pieces, at.from, at.to), page, v.wordsByTake), wanted(plan, at)];
            count[what] += 1;
            count.second += step ? 1 : 0;
            if (mine.join() !== his.join()) wrong.push(`seed ${seed}, step ${step}, ${key} ${what}: player ${mine.map((x) => x.split(' ')[1])}, video ${his.map((x) => x.split(' ')[1])}`);
          }
        }
      }
      try { v.send({ type: 'opening.use', kind: 'own', lineId: own }); } catch (err) { if (!(err instanceof AppError) || err.status >= 500) throw err; }
    }
  }
  assert.ok(count.heard > 400 && count.left > 200 && count.second > 400, JSON.stringify(count));
  assert.deepEqual(wrong, [], `${wrong.length} of ${JSON.stringify(count)}`);
});
