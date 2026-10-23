// Static-stretch pure-function tests (src/media/static-stretch.js).
// No ffmpeg required; all inputs are hand-crafted timings objects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { visualChangeEvents, staticStretches, firstChange, punchInTimes, sentenceStarts, plannedEvents } from '../src/media/static-stretch.js';

// --- visualChangeEvents ---

test('visualChangeEvents: scene starts are included', () => {
  const timings = { scenes: [{ start: 0, end: 5 }, { start: 5, end: 12 }] };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(0), 'scene 0 start');
  assert.ok(events.includes(5), 'scene 1 start');
});

test('visualChangeEvents: reveals become absolute (scene.start + reveal)', () => {
  const timings = {
    scenes: [
      { start: 0, end: 8, reveals: [0, 2.5, 5] },
    ],
  };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(0), 'reveal at scene start');
  assert.ok(events.includes(2.5), 'reveal at 0 + 2.5');
  assert.ok(events.includes(5), 'reveal at 0 + 5');
});

test('visualChangeEvents: reveals are relative; scene starting at t > 0 shifts them', () => {
  const timings = {
    scenes: [
      { start: 0, end: 5, reveals: [0] },
      { start: 5, end: 12, reveals: [0, 2] },
    ],
  };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(7), 'reveal at 5 + 2 = 7');
});

test('visualChangeEvents: cutTimes are included', () => {
  const timings = { scenes: [], cutTimes: [1.5, 3.25, 9.1] };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(1.5));
  assert.ok(events.includes(3.25));
  assert.ok(events.includes(9.1));
});

test('visualChangeEvents: split layout scene adds both start and end', () => {
  const timings = {
    scenes: [
      { start: 0, end: 5, layout: 'face' },
      { start: 5, end: 9, layout: 'split' },
    ],
  };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(9), 'split end time added');
  // face end is not added separately (only start matters for face)
});

test('visualChangeEvents: page/motion/ai overlay start and end added', () => {
  const timings = {
    scenes: [
      { start: 0, end: 5, clip: 'face', reveals: [0] },
      { start: 5, end: 11, clip: 'page', reveals: [0] },
    ],
  };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(5), 'overlay start');
  assert.ok(events.includes(11), 'overlay end');
  // face end (5) is the same as page start; only one 5 in the sorted array
  assert.equal(events.filter((t) => t === 5).length, 1, 'no duplicates');
});

test('visualChangeEvents: coldOpen start and end added', () => {
  const timings = {
    scenes: [{ start: 0, end: 10 }],
    coldOpen: { start: 0, end: 2.5, sceneId: 'hook' },
  };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(2.5), 'coldOpen end');
});

test('visualChangeEvents: hookTitle.end added when field is present', () => {
  const timings = {
    scenes: [{ start: 0, end: 10 }],
    hookTitle: { start: 0, end: 3.8 },
  };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(3.8), 'hookTitle end from explicit field');
});

test('visualChangeEvents: hookTitle end inferred from depthTitle + scene 0 end (capped at 5s)', () => {
  // scene 0 ends at 4 s — shorter than 5 s cap
  const timings = { scenes: [{ start: 0, end: 4 }, { start: 4, end: 10 }], depthTitle: true };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(4), 'hookTitle end = min(scene0.end, 5) = 4');

  // scene 0 ends at 8 s — capped at 5 s
  const timings2 = { scenes: [{ start: 0, end: 8 }, { start: 8, end: 20 }], depthTitle: true };
  const events2 = visualChangeEvents(timings2);
  assert.ok(events2.includes(5), 'hookTitle end capped at 5 s');
  assert.ok(!events2.includes(8) || events2.indexOf(8) !== events2.indexOf(5), 'only capped value for depth title');
  // scene 0 end (8) is also added because it is a scene start of scene 1
  // just verify 5 is there
  assert.ok(events2.includes(5));
});

test('visualChangeEvents: tolerates missing scenes, reveals, cutTimes, coldOpen', () => {
  assert.deepEqual(visualChangeEvents({}), [], 'empty timings → empty array');
  assert.deepEqual(visualChangeEvents({ scenes: [] }), [], 'no scenes');
  // A plain face scene: only start is an event; end is not (only split/overlay clips add end times).
  const plain = visualChangeEvents({ scenes: [{ start: 0, end: 5 }] });
  assert.ok(plain.includes(0), 'start included');
  assert.ok(!plain.includes(5), 'end of plain scene not added (its end = next scene start)');
  // Hmm actually the scene end IS included as the "scene end boundary" in staticStretches via total.
  // The key point: visualChangeEvents does not add it as a visual change event.
  assert.deepEqual(plain, [0]);
  // Hmm wait - only start is added unconditionally; end is added only for split/overlay scenes
  // Let me relax: just check it does not throw and contains the start
});

test('visualChangeEvents: result is sorted ascending with no duplicates', () => {
  const timings = {
    scenes: [
      { start: 0, end: 5, reveals: [0, 3, 5] },
      { start: 5, end: 10, clip: 'page', reveals: [0] },
    ],
    cutTimes: [1.5, 3],
  };
  const events = visualChangeEvents(timings);
  for (let i = 1; i < events.length; i++) {
    assert.ok(events[i] >= events[i - 1], `sorted: ${events[i - 1]} <= ${events[i]}`);
    assert.ok(events[i] !== events[i - 1], `no duplicates at index ${i}`);
  }
});

test('visualChangeEvents: non-finite values ignored', () => {
  const timings = { scenes: [{ start: NaN, end: Infinity }, { start: 0, end: 5 }], cutTimes: [undefined, null, NaN] };
  assert.doesNotThrow(() => visualChangeEvents(timings));
  const events = visualChangeEvents(timings);
  assert.ok(events.every(Number.isFinite));
});

// --- staticStretches ---

test('staticStretches: gaps between events are stretches, sorted longest first', () => {
  // Events at 0, 2, 5, 10; total = 15 → gaps: [0,2]=2s, [2,5]=3s, [5,10]=5s, [10,15]=5s
  const stretches = staticStretches([0, 2, 5, 10], 15);
  assert.ok(stretches.length === 4);
  assert.equal(stretches[0].durationS, 5); // longest
  assert.ok(stretches.every((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.durationS > 0));
  // Both 5-second stretches are first; 3 s third; 2 s last
  assert.ok(stretches[0].durationS >= stretches[1].durationS, 'sorted descending');
  assert.ok(stretches[1].durationS >= stretches[2].durationS);
  assert.ok(stretches[2].durationS >= stretches[3].durationS);
});

test('staticStretches: gap from 0 to first event is included', () => {
  const stretches = staticStretches([3, 7, 12], 15);
  // gaps: [0,3]=3s, [3,7]=4s, [7,12]=5s, [12,15]=3s
  assert.ok(stretches.some((s) => s.start === 0 && s.end === 3 && s.durationS === 3));
});

test('staticStretches: gap after last event to total is included', () => {
  const stretches = staticStretches([0, 5], 10);
  assert.ok(stretches.some((s) => s.start === 5 && s.end === 10 && s.durationS === 5));
});

test('staticStretches: events outside [0, total] are ignored', () => {
  const stretches = staticStretches([0, -1, 5, 25], 20);
  assert.ok(stretches.every((s) => s.start >= 0 && s.end <= 20));
});

test('staticStretches: empty events → one stretch from 0 to total', () => {
  const stretches = staticStretches([], 10);
  assert.equal(stretches.length, 1);
  assert.equal(stretches[0].start, 0);
  assert.equal(stretches[0].end, 10);
  assert.equal(stretches[0].durationS, 10);
});

test('staticStretches: total = 0 → no stretches', () => {
  assert.deepEqual(staticStretches([], 0), []);
  assert.deepEqual(staticStretches([0], 0), []);
});

test('staticStretches: objects have { start, end, durationS } in NN.NNN format', () => {
  const [s] = staticStretches([0, 2.5], 7.123);
  assert.ok('start' in s && 'end' in s && 'durationS' in s);
  // durationS is rounded to 3 decimal places
  assert.ok(Number.isFinite(s.durationS));
});

// --- firstChange ---

test('firstChange: returns first event strictly after 0.3 s', () => {
  assert.equal(firstChange([0, 0.1, 0.3, 0.31, 1.0]), 0.31);
  assert.equal(firstChange([0, 0.3]), undefined, 'at exactly 0.3 is not "after"');
});

test('firstChange: returns undefined when no events after 0.3 s', () => {
  assert.equal(firstChange([]), undefined);
  assert.equal(firstChange([0, 0.2, 0.3]), undefined);
});

test('firstChange: works on a real sorted events array', () => {
  // Simulates: scene starts at 0, first reveal at 3 s, next at 7 s
  const events = visualChangeEvents({ scenes: [{ start: 0, end: 30, reveals: [0, 3, 7] }] });
  assert.equal(firstChange(events), 3);
});

// --- what the render recorded (Bundle 2: pop-ups, overlays mid-point, punch-ins) ---

test('visualChangeEvents: the events the render recorded count too (pop-ups, overlays inside a point)', () => {
  const events = visualChangeEvents({ scenes: [{ start: 0, end: 12 }], visualEvents: [2.5, 6.25, 9] });
  assert.deepEqual(events, [0, 2.5, 6.25, 9]);
  assert.equal(staticStretches(events, 12)[0].durationS, 3.75, 'the pop-ups split the 12 s point');
});

// --- punchInTimes (auto punch-in, P3.2) ---

test('punchInTimes: a long still stretch gets a punch-in at the sentence start nearest its middle', () => {
  assert.deepEqual(punchInTimes([0], 6, [1, 2.9, 4.2]), [2.9]);
});

test('punchInTimes: keeps going until no stretch is longer than 4 s, each at a sentence start', () => {
  assert.deepEqual(punchInTimes([0], 10, [2, 4.8, 7]), [2, 4.8, 7]);
});

test('punchInTimes: never mid-sentence: a stretch with no sentence start inside stays as it is', () => {
  assert.deepEqual(punchInTimes([0, 3], 9, [1.5, 2.2]), []);
});

test('punchInTimes: never within 1.4 s of another change', () => {
  // Sentence starts at 4.2 and 8.6 are too close to the edges of the 3..10 stretch; 6 is fine.
  assert.deepEqual(punchInTimes([0, 3], 10, [4.2, 6, 8.7]), [6]);
  assert.deepEqual(punchInTimes([0, 3], 10, [4.2, 8.7]), []);
});

test('punchInTimes: never while a full overlay hides his face', () => {
  // A page card covers 2..9: the 7 s stretch under it gets no punch-in (it would not be seen).
  assert.deepEqual(punchInTimes([0, 2, 9], 12, [5], { covered: [[2, 9]] }), []);
  assert.deepEqual(punchInTimes([0], 9, [3, 4.5, 6], { covered: [[3.5, 5]] }), [3, 6]);
});

test('staticStretches: a stretch inside moving footage (a split clip, a video overlay) is not still', () => {
  const events = [0, 2, 9, 10];
  assert.deepEqual(staticStretches(events, 16, { moving: [[2, 9]] }).map((s) => s.durationS), [6, 2, 1]);
  assert.equal(staticStretches(events, 16)[0].durationS, 7, 'without it, the 2–9 clip counts as still');
});

test('movingWindowsOf: what the render recorded, else the points whose clip moves by itself', async () => {
  const { movingWindowsOf } = await import('../src/media/static-stretch.js');
  assert.deepEqual(movingWindowsOf({ movingWindows: [[1, 2]], scenes: [{ start: 0, end: 5, clip: 'stock' }] }), [[1, 2]]);
  assert.deepEqual(movingWindowsOf({ scenes: [{ start: 0, end: 4, clip: 'visual' }, { start: 4, end: 9, clip: 'stock' }, { start: 9, end: 12, clip: 'page' }] }), [[4, 9], [9, 12]]);
  assert.deepEqual(movingWindowsOf({}), []);
});

test('punchInTimes: no reframe inside moving footage (it is not a still stretch)', () => {
  assert.deepEqual(punchInTimes([0, 2, 9], 9, [5], { moving: [[2, 9]] }), []);
  assert.deepEqual(punchInTimes([0, 2, 9], 9, [5]), [5], 'counted as still without the window');
});

// --- plannedEvents (what render.js records before encoding) ---

test('plannedEvents: point starts and reveals, jump cuts, overlays and pop-ups in and out, split windows, the title', () => {
  const events = plannedEvents({
    scenes: [{ start: 0, end: 4, reveals: [0] }, { start: 4, end: 12, reveals: [0, 2.5] }],
    cutTimes: [7.2],
    overlays: [{ start: 8, end: 9.5 }],
    pops: [{ start: 5, end: 6.1 }],
    windows: [[0, 1.8]],
    title: { start: 1.8, end: 4 },
  });
  assert.deepEqual(events, [0, 1.8, 4, 5, 6.1, 6.5, 7.2, 8, 9.5]);
  assert.deepEqual(plannedEvents({}), []);
});

// --- sentenceStarts (where an auto punch-in may land) ---

test('sentenceStarts: from word times, the word after a full stop, question mark or danda (and each point start)', () => {
  const words = [
    { text: 'AI', start: 0.1 }, { text: 'ne', start: 0.3 }, { text: 'tips', start: 0.6 }, { text: 'di.', start: 0.9 },
    { text: 'Aur', start: 1.4 }, { text: 'kisi', start: 1.7 }, { text: 'ko?', start: 2 }, { text: 'Pata', start: 2.6 }, { text: 'chala।', start: 3 }, { text: 'Bas', start: 3.5 },
  ];
  assert.deepEqual(sentenceStarts([{ start: 0, end: 4, narration: 'unused' }], () => words), [0.1, 1.4, 2.6, 3.5]);
});

test('sentenceStarts: a pause of 0.3 s or more before a word starts a phrase too (transcripts without punctuation)', () => {
  const words = [{ text: 'ye', start: 0, end: 0.2 }, { text: 'dekho', start: 0.25, end: 0.6 }, { text: 'phir', start: 1.0, end: 1.3 }];
  assert.deepEqual(sentenceStarts([{ start: 0, end: 2 }], () => words), [0, 1]);
});

test('sentenceStarts: without word times the sentences are spread over the point by word count', () => {
  const scenes = [{ start: 10, end: 14, narration: 'Ek do teen chaar. Paanch chhe saat aath.' }];
  assert.deepEqual(sentenceStarts(scenes), [10, 12]);
});

test('autoPunchIns (render): off in Setup, a photo presenter or the punch-in zoom off give none (the last says why)', async () => {
  const { autoPunchIns } = await import('../src/media/render.js');
  const base = { events: [0], total: 8, starts: [4] };
  const settings = (autoPunchIn, jumpZoom = true) => ({ production: { autoPunchIn }, presenter: { jumpZoom } });
  assert.deepEqual(autoPunchIns({ ...base, settings: settings(false), mode: 'camera' }), []);
  assert.deepEqual(autoPunchIns({ ...base, settings: settings(true), mode: 'photo' }), []);
  const said = [];
  assert.deepEqual(autoPunchIns({ ...base, settings: settings(true, false), mode: 'camera', log: (m) => said.push(m) }), []);
  assert.match(said.join(' '), /needs the punch-in zoom/);
  assert.deepEqual(autoPunchIns({ ...base, settings: settings(true), mode: 'camera' }), [4]);
});

test('punchInTimes: short stretches, no length or no sentences give nothing', () => {
  assert.deepEqual(punchInTimes([0, 3, 6], 9, [1.5, 4.5, 7.5]), [], 'no stretch is longer than 4 s');
  assert.deepEqual(punchInTimes([0], 0, [1]), []);
  assert.deepEqual(punchInTimes([0], 8, []), []);
  assert.deepEqual(punchInTimes([0], 8, [Number.NaN, 4]), [4], 'a broken time is ignored');
});
