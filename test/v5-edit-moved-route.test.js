// The real Edit route on a recording of one take whose fourth sentence opens the video (v5-edit-openings-fixture.js): what the page asks for, plays, says and sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, fakeVideo, open, settle } from './v5-edit-route-kit.js';
import { FIRST_MOVED, MOVED, SENTENCES, TAKE, WORDS, planOf, raw, recording } from './v5-edit-openings-fixture.js';
import { baseProject } from './edit-diff-helpers.js';

const { first } = SENTENCES[MOVED];
/** The made-up recording on a package the real command function takes. */
export function valid(pkg) {
  const base = baseProject().package;
  const [scene] = base.scenes;
  return { ...base, ...pkg, scenes: pkg.scenes.map((s, n) => ({ ...(base.scenes[n] ?? scene), ...s })), takePlan: { ...base.takePlan, ...pkg.takePlan, pieces: [], leftOut: [], lineChoices: [] } };
}
function opened(t, { order = FIRST_MOVED, light = true, ...over } = {}) {
  const answer = raw(recording(order), { file: light });
  return open(t, {
    pkg: valid(recording(order)), words: WORDS, video: fakeVideo(),
    editorTakes: [{ id: TAKE, name: 'rec.mp4', seconds: answer.takes.takes[0].seconds, clock: 'file', words: WORDS }],
    plan: (state) => ({ rev: state.rev, ...planOf(state.pkg) }),
    reads: { [`/api/content/${ID}/takes`]: () => answer.takes, [`/api/assets/${TAKE}/waveform`]: () => ({ peaks: [0.1, 0.5, 0.9, 0.2] }) },
    ...over,
  });
}
const sentences = (page) => [...page.shown('#e-doc').matchAll(/<p class="ln(?: focus)?" data-line="(\d+)".*?<\/p>/gs)].map(([p, k]) => ({ k: Number(k), text: p.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), words: [...p.matchAll(/data-w="(\d+)"/g)].map((m) => Number(m[1])) }));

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
