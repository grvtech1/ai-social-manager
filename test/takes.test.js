// His takes against the script (AI Edit plan, stage 4): every attempt at a point found in a take's
// transcript and scored from the words alone; the best attempts chosen together with few jumps
// between takes; cuts never inside a word, on frames; the joined clip's words on its own clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addedRuns, attemptsIn, findAttempts, localAlign, saidTokens, scoreAttempt, scriptTokens } from '../src/media/takes.js';
import { chooseTakes, cutList, CUT, joinedWords } from '../src/media/take-choice.js';

/** Words said one after another from `t0`, `dur` each with a `gap` between; "|" marks a long pause. */
function speak(text, t0 = 0, { dur = 0.32, gap = 0.08, pause = 1.5 } = {}) {
  let t = t0;
  const out = [];
  for (const w of text.split(/\s+/)) {
    if (w === '|') {
      t += pause;
      continue;
    }
    out.push({ text: w, start: Math.round(t * 1000) / 1000, end: Math.round((t + dur) * 1000) / 1000 });
    t += dur + gap;
  }
  return out;
}

const LINE = 'Claude ne police ko ek fake tip bhej di';
const SCENES = [
  { id: 'hook', narration: LINE },
  { id: 'ctx', narration: 'July 18 ko test mein ye hua aur kisi ko pata nahi chala' },
  { id: 'cta', narration: 'Comment mein batao aap kya karte' },
];

test('attemptsIn: a false start, then the full line, are told apart; the full one is the attempt', () => {
  const said = saidTokens(speak(`Claude ne police ko sorry | ${LINE}`));
  const point = scriptTokens(LINE);
  const attempts = attemptsIn(point, said);
  assert.equal(attempts.length, 1, 'the false start says too little of the line to count');
  assert.equal(said[attempts[0].from].text, 'Claude');
  assert.ok(attempts[0].from >= 5, 'the attempt is the second one');
  const twice = attemptsIn(point, saidTokens(speak(`${LINE} | ${LINE}`)));
  assert.equal(twice.length, 2, 'two whole attempts in one file');
  assert.ok(twice[0].to < twice[1].from, 'in the order he said them');
  assert.equal(localAlign(point, saidTokens(speak('kuch aur hi baat'))), null);
});

test('attemptsIn: a misheard first or last word right next to the line is kept in the attempt (no cut drops it)', () => {
  const point = scriptTokens(LINE);
  const said = saidTokens(speak('klaud ne police ko ek fake tip bhej dee | aur phir'));
  const [a] = attemptsIn(point, said);
  assert.equal(said[a.from].text, 'klaud', 'the misheard "Claude" is in');
  assert.equal(said[a.to].text, 'dee', 'the misheard "di" is in');
  assert.deepEqual(a.core.map((j) => said[j].text), ['ne', 'bhej']);
  const s = scoreAttempt(a, point, said);
  assert.equal(s.ended, true);
  assert.equal(s.fillers + s.repeats, 0, 'the edge words are not counted as stumbles');
  // A word after a real pause is not taken in.
  const apart = saidTokens(speak('klaud | ne police ko ek fake tip bhej di'));
  assert.equal(apart[attemptsIn(point, apart)[0].from].text, 'ne');
});

test('scoreAttempt: a clean line scores above one with fillers, a repeat and a long pause', () => {
  const point = scriptTokens(LINE);
  const clean = saidTokens(speak(LINE));
  const messy = saidTokens(speak('Claude ne um police ko police ko ek | fake tip bhej di'));
  const a = scoreAttempt(attemptsIn(point, clean)[0], point, clean);
  const b = scoreAttempt(attemptsIn(point, messy)[0], point, messy);
  assert.equal(a.coverage, 1);
  assert.equal(a.ended, true);
  assert.deepEqual([b.fillers, b.repeats, b.gaps], [1, 1, 1]);
  assert.ok(a.score > b.score + 0.1, `${a.score} vs ${b.score}`);
  assert.equal(scoreAttempt(attemptsIn(point, clean)[0], point, clean, { clipped: true }).score < a.score, true, 'a clipped take loses a little');
});

test('addedRuns: three or more words he added inside a line are named; fillers alone are not', () => {
  const point = scriptTokens(LINE);
  const said = saidTokens(speak('Claude ne police ko maine khud dekha tha ek fake tip bhej di'));
  const attempt = attemptsIn(point, said)[0];
  const runs = addedRuns(attempt, said);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].text, 'maine khud dekha tha');
  assert.equal(addedRuns(attemptsIn(point, saidTokens(speak('Claude ne police ko um uh ek fake tip bhej di')))[0], saidTokens(speak('Claude ne police ko um uh ek fake tip bhej di'))).length, 0);
});

function twoTakes() {
  // Take A: all three points, the second one stumbled; take B: only the second point, clean.
  const a = speak(`${LINE} | July 18 ko um test test mein ye hua | aur kisi ko pata nahi chala | Comment mein batao aap kya karte`);
  const b = speak('July 18 ko test mein ye hua aur kisi ko pata nahi chala', 0.5);
  return [{ id: 'A', words: a }, { id: 'B', words: b }];
}

test('chooseTakes: the best attempt per point, staying in one take unless another is clearly better; excluded parts never', () => {
  const takes = twoTakes();
  const attempts = findAttempts(SCENES, takes);
  const picks = chooseTakes(SCENES, attempts);
  assert.deepEqual(picks.map((p) => p.attempt?.takeId), ['A', 'B', 'A'], 'B is clean where A stumbled');
  assert.ok(picks[1].alternatives.some((a) => a.takeId === 'A'));
  const sticky = chooseTakes(SCENES, attempts, { switchCost: 2 });
  assert.deepEqual(sticky.map((p) => p.attempt?.takeId), ['A', 'A', 'A'], 'a high switch cost keeps one take');
  const bAttempt = attempts.find((a) => a.takeId === 'B');
  const excluded = chooseTakes(SCENES, attempts, { exclude: { B: [{ from: bAttempt.start + 0.5, to: bAttempt.start + 1 }] } });
  assert.equal(excluded[1].attempt.takeId, 'A', 'the excluded part of B is never used');
  const none = chooseTakes([...SCENES, { id: 'extra', narration: 'ye line kabhi boli hi nahi gayi thi' }], attempts);
  assert.equal(none[3].attempt, null, 'a point no take has: record it again');
});

test('cutList: cuts fall between words on frames, a breath after the last word; a dropped run splits the part', () => {
  const takes = twoTakes();
  const byId = Object.fromEntries(takes.map((t) => [t.id, { words: t.words, duration: 30 }]));
  const picks = chooseTakes(SCENES, findAttempts(SCENES, takes));
  const segs = cutList(picks, byId, { fps: 30 });
  assert.equal(segs.length, 3);
  for (const s of segs) {
    const words = byId[s.takeId].words;
    const inside = (t) => words.some((w) => t > w.start + 1e-6 && t < w.end - 1e-6);
    assert.ok(!inside(s.in) && !inside(s.out), `cut inside a word: ${s.in}–${s.out}`);
    assert.ok(Math.abs(s.in * 30 - Math.round(s.in * 30)) < 1e-6 && Math.abs(s.out * 30 - Math.round(s.out * 30)) < 1e-6, 'on frames');
    assert.ok(s.out >= s.words.at(-1).end && s.out <= s.words.at(-1).end + CUT.breath + 1 / 30 + 1e-6, 'a breath after the last word');
    assert.ok(s.in <= s.words[0].start && s.in >= s.words[0].start - CUT.lead - 1 / 30 - 1e-6);
  }
  // He added "maine khud dekha tha" and it is dropped: the part is cut round it.
  const added = speak('Claude ne police ko maine khud dekha tha ek fake tip bhej di');
  const one = [{ id: 'C', words: added }];
  const pick = chooseTakes([SCENES[0]], findAttempts([SCENES[0]], one));
  const run = { start: added[4].start, end: added[7].end };
  const split = cutList(pick, { C: { words: added, duration: 10 } }, { drop: { hook: [run] } });
  assert.equal(split.length, 2);
  assert.ok(split[0].out <= added[4].start + 1e-6 && split[1].in >= added[7].end - 1e-6);
  assert.deepEqual(joinedWords(split).map((w) => w.text).join(' '), LINE);
});

test('cutList: a part to leave out that is not inside the chosen attempt never pulls in words outside it', () => {
  // The take says the line, then goes on; the drop list names a run after the line (left from an earlier plan).
  const words = speak('Claude ne police ko ek fake tip bhej di aur phir maine socha ki ye sach hai');
  const take = { T: { words, duration: 12 } };
  const choice = [{ sceneId: 'hook', attempt: { takeId: 'T', start: words[0].start, end: words[8].end } }];
  const stale = cutList(choice, take, { drop: { hook: [{ start: words[11].start, end: words[13].end }] } });
  assert.equal(stale.length, 1);
  assert.equal(stale[0].words.map((w) => w.text).join(' '), LINE);
  assert.ok(stale[0].out <= words[9].start - CUT.guard + 1e-6, 'the cut ends before the next word');
  // A run reaching past the attempt's last word would cut script words: the line is kept whole.
  const edge = cutList(choice, take, { drop: { hook: [{ start: words[7].start, end: words[10].end }] } });
  assert.deepEqual([edge.length, edge[0].words.map((w) => w.text).join(' ')], [1, LINE]);
});

test('joinedWords: each part\'s words move to where the part lands, in order', () => {
  const segs = [
    { in: 1, out: 2.5, words: [{ text: 'a', start: 1.1, end: 1.4 }, { text: 'b', start: 1.5, end: 2.2 }] },
    { in: 10, out: 11, words: [{ text: 'c', start: 10.12, end: 10.6 }] },
  ];
  assert.deepEqual(joinedWords(segs), [{ text: 'a', start: 0.1, end: 0.4 }, { text: 'b', start: 0.5, end: 1.2 }, { text: 'c', start: 1.62, end: 2.1 }]);
});

test('chooseTakes: a stumble outweighs two cuts between takes of one set-up, even when their looks are unknown', () => {
  const attempts = findAttempts(SCENES, twoTakes());
  const picks = chooseTakes(SCENES, attempts, { framing: () => 0.2 });
  assert.deepEqual(picks.map((p) => p.attempt?.takeId), ['A', 'B', 'A']);
  const apart = chooseTakes(SCENES, attempts, { framing: () => 1 });
  assert.deepEqual(apart.map((p) => p.attempt?.takeId), ['A', 'A', 'A'], 'takes that look very different: it stays in one');
});
