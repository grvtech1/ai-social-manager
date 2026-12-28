// "Try another opening" (?ui=3): what he hears is the video he would get. Over many made-up recordings, with short and long pauses, and an opening on top of another one: the
// words the player says for "Hear it" and "Hear the place it leaves" are the words of the server's own plan, in its order, none left out and none more. And Play from a
// sentence starts at that sentence.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withDraft, openingsRoute, scriptShop } from './opening-helpers.js';
import { recordedVideo, saidAs, sentences } from './real-clock-helpers.js';
import { AppError } from '../src/core/errors.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { firstSeconds, partsBetween, placeLeft } from '../public/v5/features/edit/openings.model.js';
import { planClock } from '../public/v5/features/edit/plan.model.js';
import { playFrom } from '../public/v5/features/edit/play.model.js';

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

/** The words he hears when he presses Play at this second of the screen: the rest of the part it stands in, then the parts after it. */
function playedFrom(t, clock, page, wordsByTake) {
  const { part, seek } = playFrom(clock.pieces, t);
  const rest = clock.pieces.slice(clock.pieces.indexOf(part) + 1);
  return played([seek === null ? { ...part, from: t, lead: 0 } : part, ...rest], page, wordsByTake);
}

test('Play from any sentence starts at that sentence and goes on as the video does: videos of one and two takes, with a script, after another opening, with a point moved', async () => {
  const count = { plain: 0, opened: 0, moved: 0 };
  const short = (v, list) => list.slice(0, 9).map((x) => `${Object.keys(v.wordsByTake).indexOf(x.split(' ')[0]) + 1}/${x.split(' ')[1]}`).join(' ');
  const wrong = [];
  for (let seed = 1; seed <= 60; seed += 1) {
    const roll = dice(seed * 104729);
    const v = seed % 3 ? withDraft(recordedVideo(Array.from({ length: 1 + roll(2) }, () => takeOf(roll)))) : scriptShop(undefined, { pause: PAUSES[roll(PAUSES.length)] });
    const ask = openingsRoute(v);
    const any = (list) => list[roll(list.length)];
    const steps = [['plain'], ['opened', () => ({ type: 'opening.use', kind: 'own', lineId: any(v.pkg().takePlan.lines).id })],
      ['moved', () => ({ type: 'point.move', sceneId: any(v.pkg().scenes).id, toIndex: roll(v.pkg().scenes.length) })], ['opened', () => ({ type: 'opening.use', kind: 'own', lineId: any(v.pkg().takePlan.lines).id })]];
    for (const [what, make] of steps) {
      try { if (make) v.send(make()); } catch (err) { if (!(err instanceof AppError) || err.status >= 500) throw err; continue; }
      const { body } = await ask(`?rev=${v.draft().rev}&plan=asis`);
      const plan = body.data?.openings.find((o) => o.key === 'asis')?.plan;
      if (!plan) continue;
      const page = pageOf(v);
      const clock = planClock(plan, page.doc, page.s.take.roll ?? null);
      const all = wanted(plan, { from: -1, to: Infinity });
      for (const line of page.doc.lines) {
        const first = line.words.find((i) => typeof clock.starts[i] === 'number');
        if (first === undefined) continue;
        const { takeId, word: nth } = page.s.take.roll?.toTake(first) ?? { takeId: page.doc.takeId, word: first };
        const mine = playedFrom(page.doc.words[first].start, clock, page, v.wordsByTake);
        const his = all.slice(all.indexOf(`${takeId} ${nth}`));
        count[what] += 1;
        if (mine.join() !== his.join()) wrong.push(`seed ${seed}, ${what}, ${line.id}: player ${short(v, mine)}, video ${short(v, his)}`);
      }
    }
  }
  assert.ok(count.plain > 200 && count.opened > 300 && count.moved > 100, JSON.stringify(count));
  assert.deepEqual(wrong, [], `${wrong.length} of ${JSON.stringify(count)}`);
});
