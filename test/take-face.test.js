// His face through each take, measured on this PC (eyes on the lens, eyes open, a sharp face, where
// it sits): a small picture part in each attempt's score — the words still come first — the jump of
// a cut between takes, and "eyes on the lens" in the test-take check. Never shown to the AI.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { faceJump, faceOver, faceSpot, GAZE_ON, headOver, pictureOf, scanTakeFace } from '../src/media/take-face.js';
import { planTakes } from '../src/content/take-plan.js';
import { eyesAdvice, takeVerdict } from '../src/media/take-check.js';

/** A scan: one row every half second from t0 to t1 — [t, gaze, down, open, sharp, cx, cy, h, alone]. */
const scan = (t0, t1, { gaze = 0.05, down = 0, open = 0.32, sharp = 120, cy = 0.4, h = 0.28 } = {}) => {
  const rows = [];
  for (let t = t0; t <= t1 + 1e-9; t += 0.5) rows.push([Math.round(t * 100) / 100, gaze, down, open, sharp, 0.5, cy, h, 1]);
  return rows;
};

test('faceOver and pictureOf: eyes on the lens, eyes shut and sharpness over a stretch of a take', () => {
  const s = { fps: 2, rows: [...scan(0, 4.5), ...scan(5, 9.5, { gaze: 0.3, down: 0.09, open: 0.08, sharp: 40 })] };
  const good = faceOver(s, 0, 4.5);
  assert.deepEqual([good.onLens, good.shut, good.sharp, good.cy, good.h], [1, 0, 1, 0.4, 0.28]);
  assert.equal(pictureOf(good), 1);
  const bad = faceOver(s, 5, 9.5);
  assert.deepEqual([bad.onLens, bad.shut, bad.down], [0, 1, 0.09]);
  assert.ok(pictureOf(bad) < 0.2, String(pictureOf(bad)));
  assert.equal(faceOver(s, 20, 30), null, 'no samples there');
  assert.equal(faceOver(null, 0, 1), null);
  assert.equal(pictureOf(null), null);
  assert.ok(GAZE_ON > 0.05 && GAZE_ON < 0.3);
});

test('faceJump: the same place and size is no jump; a tenth of the frame up or a quarter bigger is a full one', () => {
  assert.equal(faceJump({ cy: 0.4, h: 0.28 }, { cy: 0.4, h: 0.28 }), 0);
  assert.equal(faceJump({ cy: 0.4, h: 0.28 }, { cy: 0.5, h: 0.28 }), 1);
  assert.equal(faceJump({ cy: 0.4, h: 0.28 }, { cy: 0.4, h: 0.21 }), 1);
  assert.ok(faceJump({ cy: 0.4, h: 0.28 }, { cy: 0.42, h: 0.28 }) < 0.25);
  assert.equal(faceJump(null, { cy: 0.4, h: 0.3 }), null);
  assert.deepEqual(faceSpot({ rows: scan(0, 2, { cy: 0.45, h: 0.3 }) }), { cy: 0.45, h: 0.3 });
});

test('scanTakeFace: the scan script\'s JSON is read; malformed rows are dropped; no Python on this PC: null', async () => {
  let seen = null;
  const run = async (args) => {
    seen = args;
    return { stdout: `noise\n${JSON.stringify({ fps: 2, width: 360, height: 640, rows: [[0, 0.05, 0, 0.3, 100, 0.5, 0.4, 0.28, 1], [0.5, 'x'], [1, 0.05, 0, 0.3, 100, 0.5, 0.4, 0.28]] })}` };
  };
  const out = await scanTakeFace('C:/takes/a.mp4', { seconds: 30, run });
  assert.deepEqual(out, { fps: 2, width: 360, height: 640, rows: [[0, 0.05, 0, 0.3, 100, 0.5, 0.4, 0.28, 1]] });
  assert.ok(seen[0].endsWith('take_scan.py') && seen.includes('C:/takes/a.mp4') && seen[seen.indexOf('--fps') + 1] === '2');
  assert.ok(!seen.includes('--max-seconds'), 'no cap asked: none passed');
  await scanTakeFace('x.mp4', { seconds: 900, maxSeconds: 120.4, run });
  assert.equal(seen[seen.indexOf('--fps') + 1], '1', 'a long take is scanned at 1 fps');
  assert.equal(seen[seen.indexOf('--max-seconds') + 1], '121', 'read no further than asked');
  await assert.rejects(scanTakeFace('x.mp4', { run: async () => ({ stdout: 'Traceback: no module named mediapipe' }) }), /face scan gave no result: Traceback/);
  assert.equal(await scanTakeFace('x.mp4'), null, 'the tests have no Python named: left out');
});

test('headOver: his head over the parts a video shows: the middle of his face, his hair at its highest, his beard at its lowest; one leaning moment does not count', () => {
  const near = (head, want) => { for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(head[k] - v) < 0.0011, `${k} ${head[k]} is not ${v}`); };
  const talk = { fps: 2, rows: [...scan(0, 4.5, { cy: 0.3 }), ...scan(5, 24.5, { cy: 0.47, h: 0.18 }), [25, 0, 0, 0.3, 100, 0.5, 0.2, 0.18, 1]] };
  near(headOver([{ scan: talk, start: 5, end: 25 }]), { faceY: 0.47, headTop: 0.47 - 0.85 * 0.18, neck: 0.47 + 0.55 * 0.18 });
  const low = { fps: 2, rows: scan(0, 20, { cy: 0.55, h: 0.18 }) };
  near(headOver([{ scan: talk, start: 5, end: 25 }, { scan: low, start: 0, end: 20 }]), { headTop: 0.47 - 0.85 * 0.18, neck: 0.55 + 0.55 * 0.18 });
  assert.equal(headOver([{ scan: talk, start: 5, end: 25 }, { scan: null, start: 0, end: 9 }]), null, 'one take was not scanned: nobody knows');
  assert.equal(headOver([{ scan: talk, start: 60, end: 70 }]), null, 'his face was not found in that part');
  assert.equal(headOver([]), null);
  // A take taller than 9:16 is shown by its 9:16 middle: a row at 47 % of a 20:9 picture is at 46 % of what is shown.
  near(headOver([{ scan: { ...low, tall: 20 / 9 }, start: 0, end: 20 }]), { faceY: 0.5 + 0.05 * 1.25 });
});

test('scanTakeFace keeps how much taller than 9:16 a take is, and nothing about the usual ones', async () => {
  const of = async (width, height) => (await scanTakeFace('x.mp4', { run: async () => ({ stdout: JSON.stringify({ fps: 2, width, height, rows: [] }) }) })).tall;
  assert.equal(await of(360, 800), 2.222);
  assert.equal(await of(360, 640), undefined);
  assert.equal(await of(360, 202), undefined);
});

const speak = (text, t0) => text.split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.38) * 1000) / 1000, end: Math.round((t0 + i * 0.38 + 0.3) * 1000) / 1000 }));
const LINE = 'Claude ne police ko ek fake tip bhej di';

test('planTakes: between two equally said attempts, the one with his eyes on the lens wins; the words still come first', async () => {
  const scenes = [{ id: 'hook', narration: LINE }];
  const words = [...speak(LINE, 0), ...speak(LINE, 10)];
  // First attempt: eyes down at a script; second: on the lens.
  const face = { fps: 2, rows: [...scan(0, 3.5, { gaze: 0.35, down: 0.12 }), ...scan(10, 13.5)] };
  const plan = await planTakes({ scenes, takes: [{ id: 'A', words, look: null, face }] });
  assert.equal(plan.points[0].start, 10, 'the attempt with his eyes on the lens');
  assert.deepEqual([plan.points[0].said.onLens, plan.points[0].alternatives[0].said.onLens], [1, 0]);
  // A clearly better-said attempt still wins over a better look.
  const stumbles = [...speak('Claude ne police ko um ek ek fake tip', 0), ...speak(LINE, 10)];
  const swapped = { fps: 2, rows: [...scan(0, 3.5), ...scan(10, 13.5, { gaze: 0.35 })] };
  const p2 = await planTakes({ scenes, takes: [{ id: 'A', words: stumbles, look: null, face: swapped }] });
  assert.equal(p2.points[0].start, 10, 'the whole line, said cleanly');
  // The AI never sees the face measures — not even folded into a score: it is shown the words' score.
  let prompt = '';
  await planTakes({ scenes, takes: [{ id: 'A', words, look: null, face }], call: async ({ user, system, schema }) => {
    prompt = `${system}\n${user}`;
    return { provider: 'gemini', model: 'm', usd: 0, data: schema.parse({ points: [] }) };
  } });
  assert.ok(prompt.length && !/lens|gaze|eyes|onLens|face/i.test(prompt.replace(/never his face or voice/i, '')), 'no face measure in the AI prompt');
  const shown = [...prompt.matchAll(/score="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.equal(shown.length, 2);
  assert.equal(shown[0], shown[1], `both attempts say the line alike, so the AI sees the same score (${shown})`);
});

test('eyesAdvice and takeVerdict: eyes below the lens most of the test take, or half closed, are named; too few samples or no scan: nothing', () => {
  assert.deepEqual(eyesAdvice({ samples: 20, onLens: 0.3, shut: 0, down: 0.1 }).map((a) => a.id), ['eyes']);
  assert.match(eyesAdvice({ samples: 20, onLens: 0.3, shut: 0, down: 0.1 })[0].issue, /below the lens/);
  assert.match(eyesAdvice({ samples: 20, onLens: 0.3, shut: 0, down: 0 })[0].issue, /away from the lens/);
  assert.deepEqual(eyesAdvice({ samples: 20, onLens: 0.9, shut: 0.5, down: 0 }).map((a) => a.id), ['squint']);
  assert.deepEqual(eyesAdvice({ samples: 3, onLens: 0, shut: 1, down: 0.2 }), []);
  assert.deepEqual(eyesAdvice(null), []);
  const base = { width: 1080, height: 1920, fps: 30, seconds: 8, hasAudio: true, dark: 30, youLuma: 120, roomLuma: 110, rawLufs: -20, truePeakDbfs: -6, speechDb: -20, floorDb: -55 };
  const v = takeVerdict({ ...base, eyes: { samples: 16, onLens: 0.25, shut: 0, down: 0.11 } });
  assert.ok(v.advice.some((a) => a.id === 'eyes'));
  assert.equal(v.measured.eyesOnLensPct, 25);
  assert.equal(takeVerdict(base).measured.eyesOnLensPct, null);
});
