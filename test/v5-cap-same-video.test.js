// The captions on the player of the Edit screen and in the finished video, for the same made-up recording: the same words together, and each caption comes and goes with the
// same spoken word, within one frame. Both sides are the app's own code: the join cuts the pauses on the sound (planStoryJoin) and the render makes its captions from the words
// it joined (videoCaptions); the page adds up the times the recogniser wrote. So the pauses of the two are not equally long, and that must not move a caption. Where a word
// stands in the video is the clock's own test (v5-edit-clock); here every time is told from the word that is said.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baseProject } from './edit-diff-helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { nowIso } from '../src/core/util.js';
import { applyCaptionLine, captionLinesFor } from '../src/content/caption-lines.js';
import { captionStill } from '../src/content/caption-still.js';
import { joinedCaptionWords } from '../src/content/caption-words.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { planStoryJoin, storyPlan } from '../src/content/story-plan.js';
import { captionLimits, timeWords } from '../src/media/captions.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { faceCaptionZone } from '../src/media/face-caption-zone.js';
import { measure } from '../src/media/fonts.js';
import { captionWords, videoCaptions } from '../src/media/shown-words.js';
import { layoutFrame } from '../src/media/slides.js';
import { captionCues } from '../public/v5/features/edit/cap.cues.js';
import { captionRows, captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionSpot } from '../public/v5/features/edit/cap.sample.js';
import { outputClock, pauseRules, videoClock } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';

const FRAME = 1 / 30;
const TAKE = 'tk_talk';

/**
 * Points of sentences. "|0.85" is a pause as the recogniser wrote it; "|0.85+0.1": the word before it sounds 0.1 s longer than he wrote, so the quiet is 0.75 s; "-0.1": it is over
 * sooner. A pause over 0.8 s is made shorter in the video: these are on both sides of that line, and the two sides do not always agree which.
 */
const TALK = [
  ['Aaj main apna chhota garden |0.85+0.1 ek page pe plan karta hoon.', 'Pehle teen crops chunta hoon |0.79 aur unke naam likhta hoon.'],
  ['Phir har crop ka ek |0.78-0.1 alag bed banata hoon.', 'Tomato ko sabse zyada |0.81+0.06 dhoop chahiye |0.3 to usko south side pe rakhta hoon.', 'Umm beans |0.82-0.05 aur peas ek saath |0.85+0.12 achhe se badhte hain.'],
  ['Last mein 2 din ka |0.8 watering chart banata hoon.', 'Yeh pura kaam |0.84+0.08 aadhe ghante mein |0.77-0.09 ho jaata hai.'],
];
const BETWEEN = 1.1; // seconds between two sentences

/** { words: [{ text, start, end }] as the recogniser wrote them, levels: the sound (10 ms), seconds }. */
function recorded(talk) {
  const words = [];
  const sounds = [];
  let t = 0.6;
  for (const token of talk.flat().join(` |${BETWEEN} `).split(' ')) {
    if (token[0] === '|') {
      const [, pause, rings = '0'] = token.match(/^\|([\d.]+)([+-][\d.]+)?$/);
      sounds.at(-1)[1] += Number(rings);
      t += Number(pause) - 0.04;
      continue;
    }
    const seconds = 0.12 + token.length * 0.035;
    words.push({ text: token, start: t, end: t + seconds });
    sounds.push([t, t + seconds]);
    t += seconds + 0.04;
  }
  const seconds = Math.ceil(t + 1);
  const levels = new Float64Array(seconds * 100).fill(-60);
  for (const [from, to] of sounds) levels.fill(-20, Math.round(from * 100), Math.round(to * 100));
  return { words, levels, seconds };
}

/** The made-up video of a talk; edit(pkg, words): his changes. */
function video(talk, edit = (pkg) => pkg) {
  const { words, levels, seconds } = recorded(talk);
  const db = freshDb('cap-same-video');
  const settings = settingsFor(db);
  const base = baseProject().package;
  const scenes = talk.map((sentences, i) => {
    const { broll: _b, shot: _s, ...rest } = base.scenes[i];
    return { ...rest, layout: 'face', beats: [], narration: sentences.join(' ').replace(/ \|\S+/g, '') };
  });
  const { editSettings: _e, ...rest } = base;
  const planned = storyPlan({ scenes, takes: [{ id: TAKE, words }] });
  const pkg = edit({ ...rest, scenes, takePlan: { ...planned, madeAt: nowIso(), by: 'test' } }, words);
  return { db, settings: withEditSettings(settings, pkg), pkg, words, levels, seconds };
}

/** What the finished video burns: { cues: [{ from, to, words: [{ text, from, to }] }], said: when it says each heard word, by its number in the recording }. */
async function finished({ db, settings, pkg, words, levels, seconds }) {
  const takeRows = { [TAKE]: { id: TAKE, path: `${TAKE}.mp4`, original_name: 'talk.mp4', meta: { takeLook: { seconds } } } };
  const { edit, geometry } = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: () => ({ words }), levelsOf: async () => levels, shiftOf: async () => 0 });
  const joined = joinedCaptionWords({ db, pkg, joinedFrom: { engine: 'lines', ...geometry, lines: edit.lines }, words: edit.words });
  const bounds = [0, ...edit.markers, edit.seconds];
  const timings = pkg.scenes.map((s, i) => ({ sceneId: s.id, narration: s.narration, start: bounds[i], end: bounds[i + 1], speech: bounds[i + 1] - bounds[i] }));
  const shown = captionWords({ timing: { scriptWords: joined.words, onScreen: joined.onScreen }, words: null }, pkg.scenes);
  const { settings: zone } = faceCaptionZone(settings, { face: true, faceMeasured: false });
  const cues = videoCaptions({ timings, shown, onScreen: joined.onScreen, lookOf: () => ({ limits: captionLimits(zone, layoutFrame(zone)) }), layouts: [] })
    .map(({ start, end, text, wordTimes }) => ({ from: start, to: end, words: text.split(' ').map((word, i) => ({ text: word, from: wordTimes[i].start, to: wordTimes[i].end })) }));
  let from = -1; // the joined words come in the order of the recording here
  const said = new Map(edit.words.map((w) => [(from = words.findIndex((x, i) => i > from && x.text === w.text)), w.start]));
  return { cues, said, seconds: edit.seconds };
}

/** What the player of the Edit screen shows: the same shape. */
function onPage({ settings, pkg, words }) {
  const captionLines = captionLinesFor(pkg, { [TAKE]: words });
  const rules = pauseRules(settings.aiEdit.pauseScale);
  const doc = buildDoc({ pkg, take: { id: TAKE, words }, rules, captionLines });
  const rows = captionRows(doc, captionLines);
  const look = captionStyle(pkg, settings);
  const clock = videoClock(doc, rows, outputClock(doc, { rules, speed: settings.aiEdit.speed }));
  const cues = captionCues(doc, rows, look, { clock, width: (text) => measure(text, look.size, 800), room: captionSpot(pkg, settings).room }).filter((c) => c.words.length);
  return { cues, said: new Map(clock.starts.flatMap((at, i) => (at === null ? [] : [[i, at]]))), seconds: clock.end };
}

/** A time told by the words: how long after the word before it, and how long before the word that comes. */
const told = (said, t) => {
  const all = [...said].sort((a, b) => a[1] - b[1]);
  const [before, after] = [all.findLast(([, at]) => at <= t + FRAME / 2), all.find(([, at]) => at >= t - FRAME / 2)];
  return [before && [before[0], t - before[1]], after && [after[0], after[1] - t]];
};
/** The same moment, within one frame, told from the word before it or from the one after it: the pause between the two may be longer on one side. */
const near = (a, b) => a.some((x, i) => x && b[i] && x[0] === b[i][0] && Math.abs(x[1] - b[i][1]) <= FRAME);
const lineOf = (cue) => cue.words.map((w) => w.text).join(' ');

/** The same words together, and every caption and every lit word with the same spoken word. */
function assertSame(page, film) {
  assert.deepEqual(page.cues.map(lineOf), film.cues.map(lineOf));
  /** When a caption goes: as the next one comes, with the end of the video, or some time after its last word. */
  const goes = ({ cues, seconds }, n) => {
    const [cue, next] = [cues[n], cues[n + 1]];
    if (next && next.from - cue.to < FRAME / 2) return 'as the next one comes';
    return cue.to >= seconds - FRAME / 2 ? 'with the video' : cue.to - cue.words.at(-1).to;
  };
  page.cues.forEach((cue, n) => {
    cue.words.forEach((w, i) => {
      const [a, b] = [told(page.said, w.from), told(film.said, film.cues[n].words[i].from)];
      assert.ok(near(a, b), `"${lineOf(cue)}": "${w.text}" lights up at ${JSON.stringify(a)} on the page and at ${JSON.stringify(b)} in the video`);
    });
    const [a, b] = [goes(page, n), goes(film, n)];
    assert.ok(a === b || Math.abs(a - b) <= FRAME, `"${lineOf(cue)}" goes ${a} on the page and ${b} in the video`);
  });
}

test('the made-up recording is the case: the two sides make other pauses shorter', async () => {
  const w = video(TALK);
  const [page, film] = [onPage(w), await finished(w)];
  const longer = (side) => [...side.said].map(([i, at], n, all) => (all[n + 1] ? all[n + 1][1] - at - (w.words[i].end - w.words[i].start) : 0));
  const [a, b] = [longer(page), longer(film)];
  assert.equal(page.said.size, film.said.size);
  assert.ok(a.filter((gap, i) => Math.abs(gap - b[i]) > 0.3).length >= 3, 'three pauses at least are long on one side and short on the other');
});

test('a recording as it is: the player and the finished video show the same captions', async () => {
  const w = video(TALK);
  assertSame(onPage(w), await finished(w));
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
  const page = onPage(w);
  assert.ok(!page.cues.map(lineOf).join(' ').match(/chhota|Umm|crops chunta|aadhe/), 'what he took out is in no caption');
  assertSame(page, await finished(w));
});

test('corrected captions: his words, fewer, more and joined, come with the same spoken words', async () => {
  const typed = { 0: 'Aaj main apna 12 beds wala garden ek page pe plan karta hoon.', 3: 'Tomato ko sabse zyada dhoop chahiye, isliye usko south side pe rakhta hoon.', 5: 'Last mein 2-din ka chart banata hoon.' };
  const w = video(TALK, (pkg, words) => Object.entries(typed).reduce((p, [n, text]) => applyCaptionLine(p, { lineId: p.takePlan.lines[n].id, text }, { takeWords: words }), pkg));
  const page = onPage(w);
  assert.match(page.cues.map(lineOf).join(' '), /12 beds wala garden .* isliye usko .* 2-din ka chart/);
  assertSame(page, await finished(w));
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
  const same = async (w, what) => assert.deepEqual(onPage(w).cues.map(lineOf), (await finished(w)).cues.map(lineOf), what);
  await same(video(talk), 'nothing cut');
  for (const word of ['sirf', 'dekho', 'farak', 'apna', 'wahan', 'karna', 'phir', 'naye']) {
    await same(video(talk, (pkg, words) => {
      const i = words.findIndex((w) => w.text === word);
      return { ...pkg, takePlan: { ...pkg.takePlan, wordCuts: [{ takeId: TAKE, ranges: [{ firstWord: i, lastWord: i, from: words[i].start, to: words[i].end }] }] } };
    }), `without "${word}"`);
  }
});
