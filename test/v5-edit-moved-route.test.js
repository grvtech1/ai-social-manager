// The real Edit route on a recording of one take whose fourth sentence opens the video (v5-edit-openings-fixture.js): what the page asks for, plays, says and sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settle } from './v5-edit-route-kit.js';
import { FIRST_MOVED, MOVED, SENTENCES, TAKE, WORDS } from './v5-edit-openings-fixture.js';
import { opened as openRecording, sentences } from './v5-edit-openings-page.js';

const { first } = SENTENCES[MOVED];
const opened = (t, over = {}) => openRecording(t, { order: FIRST_MOVED, ...over });

test('the page shows the moved sentence first, and its time is the start of the video', async (t) => {
  const page = await opened(t);
  const rows = sentences(page);
  assert.equal(rows[0].text, `0:00 ${SENTENCES[MOVED].text}`);
  assert.match(rows[1].text, /Namaste doston/);
  assert.doesNotMatch(page.shown('#e-tline') + page.shown('#e-preview'), /takes\/roll\//);
  assert.deepEqual(page.gets.filter((p) => p.includes('/waveform')), [`/api/assets/${TAKE}/waveform`]);
  assert.match(page.shown('#e-preview'), /src="\/files\/uploads\/tk_a-light\.mp4"/, 'his own light copy plays');
});

test('a word of the moved sentence that he cuts is cut in his recording, and Undo brings it back', async (t) => {
  const page = await opened(t);
  await page.click({ w: String(sentences(page)[0].words[2]) });
  assert.deepEqual(page.writes.at(-1).body.command, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: first + 2, lastWord: first + 2 }], cut: true });
  assert.match(page.shown('#e-doc'), /class="w cut"[^>]*>mahine</);
  await page.ctrlZ();
  assert.doesNotMatch(page.shown('#e-doc'), /class="w cut"/);
});

test('Play starts with the moved sentence and goes on with the first one he said', async (t) => {
  const page = await opened(t);
  await page.click({}, { id: 'e-vplay' });
  const { video } = page;
  assert.ok(Math.abs(video.currentTime - (WORDS[first].start - 0.1)) < 0.11, `it starts at ${video.currentTime} of his recording`);
  video.currentTime = WORDS[SENTENCES[MOVED].last].end + 0.1;
  page.runFrames();
  await settle();
  assert.ok(Math.abs(video.currentTime - (WORDS[0].start - 0.1)) < 0.11, `then ${video.currentTime}`);
  assert.equal(video.paused, false);
});

test('without a light copy it is asked for by the name of his recording, and plays from the next jump on', async (t) => {
  const page = await opened(t, { light: false, posts: { [`/api/takes/${TAKE}/proxy`]: () => ({ state: 'ready', url: '/files/uploads/tk_a-light.mp4' }) } });
  assert.deepEqual(page.writes.map((w) => w.path), [`/api/takes/${TAKE}/proxy`]);
  assert.match(page.shown('#e-preview'), /src="\/files\/uploads\/tk_a\.mp4"/);
  await page.click({}, { id: 'e-vplay' });
  assert.equal(page.video.src, '/files/uploads/tk_a-light.mp4');
});
