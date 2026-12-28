// The captions on the player of the Edit screen and in the finished video, for the same made-up recording: the same words together, and each caption comes and goes with the
// same spoken word, within one frame. Both sides are the app's own code: the join cuts the pauses on the sound (planStoryJoin) and the render makes its captions from the words
// it joined (videoCaptions); the page has the join's plan as its clock (editor-plan.js, plan.model.js). Until that plan is there the page shows an estimate, and that can break
// a caption elsewhere: the last test says by how much.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nowIso } from '../src/core/util.js';
import { applyCaptionLine } from '../src/content/caption-lines.js';
import { captionStill } from '../src/content/caption-still.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { captionLimits, timeWords } from '../src/media/captions.js';
import { captionWords, videoCaptions } from '../src/media/shown-words.js';
import { layoutFrame } from '../src/media/slides.js';
import { TAKE, finished, onPage, textOf, video } from './same-video-helpers.js';

const FRAME = 1 / 30;

/**
 * Points of sentences. "|0.85" is a pause as the recogniser wrote it; "|0.85+0.1": the word before it sounds 0.1 s longer than he wrote, so the quiet is 0.75 s; "-0.1": it is over
 * sooner. A pause over 0.8 s is made shorter in the video: these are on both sides of that line, and the two sides do not always agree which.
 */
const TALK = [
  ['Aaj main apna chhota garden |0.85+0.1 ek page pe plan karta hoon.', 'Pehle teen crops chunta hoon |0.79 aur unke naam likhta hoon.'],
  ['Phir har crop ka ek |0.78-0.1 alag bed banata hoon.', 'Tomato ko sabse zyada |0.81+0.06 dhoop chahiye |0.3 to usko south side pe rakhta hoon.', 'Umm beans |0.82-0.05 aur peas ek saath |0.85+0.12 achhe se badhte hain.'],
  ['Last mein 2 din ka |0.8 watering chart banata hoon.', 'Yeh pura kaam |0.84+0.08 aadhe ghante mein |0.77-0.09 ho jaata hai.'],
];

/** The same words together on the same lines, and every caption and every lit word at the same second of the video, within one frame. */
function assertSame(page, film) {
  assert.deepEqual(page.cues.map((c) => c.lines), film.cues.map((c) => c.lines));
  const near = (a, b, what) => assert.ok(Math.abs(a - b) <= FRAME, `${what} at ${a} s on the page and at ${b} s in the video`);
  near(page.seconds, film.seconds, 'the end');
  page.cues.forEach((cue, n) => {
    const other = film.cues[n];
    near(cue.from, other.from, `"${textOf(cue.words)}" comes`);
    near(Math.min(cue.to, page.seconds), Math.min(other.to, film.seconds), `"${textOf(cue.words)}" goes`); // the last one goes with the video
    cue.words.forEach((w, i) => { near(w.from, other.words[i].from, `"${w.text}" lights up`); near(w.to, other.words[i].to, `"${w.text}" goes out`); });
  });
}

test('a recording as it is: the player and the finished video show the same captions', async () => {
  const w = video(TALK);
  const film = await finished(w);
  assertSame(onPage(w, film), film);
});

/** A talk of five sentences as a voice said it and the recogniser wrote it: [word, second it starts], and when there was sound. */
const GARDEN = {
  words: [['Every', 0.1], ['spring', 0.41], ['I', 0.78], ['plan', 0.905], ['my', 1.24], ['small', 1.395], ['garden', 1.8], ['on', 2.21], ['one', 2.39], ['page.', 2.615],
    ['This', 3.905], ['page', 4.115], ['shows', 4.41], ['each', 4.73], ['bed', 4.935], ['and', 5.195], ['what', 5.36], ['grows', 5.555], ['in', 5.935], ['it.', 6.055],
    ['The', 7.135], ['list', 7.245], ['on', 7.525], ['my', 7.67], ['wall', 7.835], ['says', 8.115], ['what', 8.44], ['to', 8.645], ['sow', 8.76], ['this', 9.03], ['week.', 9.22],
    ['Then', 10.415], ['I', 10.64], ['only', 10.775], ['wait', 11.08], ['and', 11.35], ['the', 11.495], ['first', 11.58], ['leaves', 11.955], ['come', 12.26], ['up.', 12.485],
    ['In', 13.635], ['the', 13.775], ['end', 13.905], ['it', 14.135], ['needs', 14.265], ['ten', 14.56], ['minutes', 14.795], ['a', 15.13], ['day.', 15.205]],
  sound: [[0.11, 3.03], [3.92, 6.17], [7.15, 9.5], [10.44, 12.64], [13.64, 15.44]],
};

/** The garden talk as a video from his recording, which has the short pauses (pause-rule.js). */
function gardenVideo() {
  const words = GARDEN.words.map(([text, start], i, all) => ({ text, start, end: Math.min(start + 0.08 + text.length * 0.075, all[i + 1]?.[1] ?? 16) }));
  const levels = new Float64Array(1622).fill(-60);
  for (const [from, to] of GARDEN.sound) levels.fill(-20, Math.round(from * 100), Math.round(to * 100));
  const talk = words.reduce((out, w) => [...out.slice(0, -1), [...out.at(-1), w.text], ...(w.text.endsWith('.') ? [[]] : [])], [[]]).slice(0, -1).map((s) => [s.join(' ')]);
  return video([[...talk[0], ...talk[1]], [...talk[2], ...talk[3]], talk[4]], (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, pauseRule: 'tight' } }), { words, levels, seconds: 16.22 });
}

test('a short end of a sentence: the player breaks it where the video does, also before the join\'s plan is there', async () => {
  const w = gardenVideo();
  const film = await finished(w);
  const page = onPage(w, film);
  assertSame(page, film);
  assert.ok(film.cues.some((c) => textOf(c.words) === 'says what to sow this week.'), JSON.stringify(film.cues.map((c) => c.lines)));
  assert.deepEqual(onPage(w).cues.map((c) => textOf(c.words)), film.cues.map((c) => textOf(c.words)), 'with the times of the estimate');
});

/** His edit: a sentence out, two words cut, a caption hidden and one a little earlier. */
function edited(pkg, words) {
  const [out, hidden, moved] = [pkg.takePlan.lines[1], pkg.takePlan.lines[6], pkg.takePlan.lines[3]];
  const cut = (text) => { const i = words.findIndex((w) => w.text === text); return { firstWord: i, lastWord: i, from: words[i].start, to: words[i].end }; };
  const takePlan = { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l === out ? { ...l, status: 'dropped', decision: 'drop' } : l)), wordCuts: [{ takeId: TAKE, ranges: [cut('chhota'), cut('Umm')] }] };
  const settled = { ...pkg, takePlan };
  return applyCaptionLine(applyCaptionLine(settled, { lineId: hidden.id, hide: true }, { takeWords: words }), { lineId: moved.id, shift: -3 }, { takeWords: words });
}

test('a recording edited by hand: a sentence out, words cut, a caption hidden and one earlier', async () => {
  const w = video(TALK, edited);
  const film = await finished(w);
  const page = onPage(w, film);
  assert.ok(!page.cues.map((c) => textOf(c.words)).join(' ').match(/chhota|Umm|crops chunta|aadhe/), 'what he took out is in no caption');
  assertSame(page, film);
});

test('corrected captions: his words, fewer, more and joined, come with the same spoken words', async () => {
  const typed = { 0: 'Aaj main apna 12 beds wala garden ek page pe plan karta hoon.', 3: 'Tomato ko sabse zyada dhoop chahiye, isliye usko south side pe rakhta hoon.', 5: 'Last mein 2-din ka chart banata hoon.' };
  const w = video(TALK, (pkg, words) => Object.entries(typed).reduce((p, [n, text]) => applyCaptionLine(p, { lineId: p.takePlan.lines[n].id, text }, { takeWords: words }), pkg));
  const film = await finished(w);
  const page = onPage(w, film);
  assert.match(page.cues.map((c) => textOf(c.words)).join(' '), /12 beds wala garden .* isliye usko .* 2-din ka chart/);
  assertSame(page, film);
});

test('an AI voice: the sample of the Captions screen shows a caption of the finished video, on the same lines, whether the voice was measured or not', () => {
  const w = video(TALK);
  const { presenter: _p, takePlan: _t, ...script } = w.pkg;
  const speech = 6.4;
  const estimated = timeWords(script.scenes[0].narration, 0, speech);
  const measured = estimated.map((x, i) => ({ start: x.start + (i % 2) * 0.03, end: x.end - (i % 3) * 0.02 })); // as a voice says it
  const zone = w.settings;
  for (const times of [null, measured]) {
    const { db } = w;
    const item = createContentItem(db, { title: 'Made-up AI voice', series: 'ai-in-30', pillar: 'tutorial' });
    const version = addVersion(db, item.id, { ...script, presenter: { mode: 'none' } }, { createdBy: 'test' });
    const timings = [{ sceneId: script.scenes[0].id, narration: script.scenes[0].narration, start: 0, end: speech + 0.3, speech }];
    db.run("INSERT INTO renders (id, content_id, version_id, status, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?)", `rnd_${item.id}`, item.id, version.id ?? version, JSON.stringify({ scenes: timings }), nowIso());
    const still = captionStill(db, w.settings, item.id);
    const shown = captionWords({ timing: {}, words: [times] }, script.scenes.slice(0, 1));
    const cues = videoCaptions({ timings, shown, onScreen: null, lookOf: () => ({ limits: captionLimits(zone, layoutFrame(zone)) }), layouts: [] });
    assert.equal(still.caption.lines.flat().join(' '), cues.find((c) => c.text.includes(' ')).text);
  }
});

test('"Rs. 500", "no. 2", a number before a number, and words cut out of a sentence: the same captions on both sides', async () => {
  const talk = [
    ['Yeh sirf Rs. 500 mein milta hai yaar.', 'Phir phase no. 2 dekho aur wahan se aage badho.'],
    ['ChatGPT vs. Claude ka farak 4. 5 minute mein samajh lo.', 'Uske baad |0.3 apna page kholo |0.5 aur wahan pe naam likho.'],
    ['Bas itna hi karna hai aaj ke liye.', 'Kal phir milte hain ek naye idea ke saath.'],
  ];
  const same = async (w, what) => assert.deepEqual(onPage(w).cues.map((c) => textOf(c.words)), (await finished(w)).cues.map((c) => textOf(c.words)), what);
  await same(video(talk), 'nothing cut');
  for (const word of ['sirf', 'dekho', 'farak', 'apna', 'wahan', 'karna', 'phir', 'naye']) {
    await same(video(talk, (pkg, words) => {
      const i = words.findIndex((w) => w.text === word);
      return { ...pkg, takePlan: { ...pkg.takePlan, wordCuts: [{ takeId: TAKE, ranges: [{ firstWord: i, lastWord: i, from: words[i].start, to: words[i].end }] }] } };
    }), `without "${word}"`);
  }
});
