// The real Edit route on a video made of several takes, with a stand-in page and server (v5-edit-route-kit.js), and
// with one take: the requests of the page are the ones it made before this existed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, TAKE_ID, open, fakeVideo, settle } from './v5-edit-route-kit.js';
import { baseProject } from './edit-diff-helpers.js';
import { LINES, TAKES, ROLL, A, B } from './v5-edit-roll-fixture.js';
import { createRoll } from '../public/v5/features/edit/roll.model.js';

const EDITOR_TAKES = TAKES.map((t) => ({ id: t.id, name: `${t.id}.mp4`, seconds: ROLL.takes.find((x) => x.id === t.id).seconds, clock: 'file', words: t.words }));
function severalTakes() {
  const pkg = baseProject().package;
  const sceneId = pkg.scenes[0].id;
  return { ...pkg, takePlan: { ...pkg.takePlan, engine: 'lines', lines: LINES.map((l) => ({ ...l, sceneId })), pieces: [], leftOut: [], lineChoices: [] } };
}
/** GET .../takes as the server answers it for a video of several takes; `roll` is read at each ask. */
function answers(roll = () => ROLL) {
  const asked = [];
  return {
    asked,
    reads: {
      [`/api/content/${ID}/takes`]: () => { asked.push(1); return { takes: EDITOR_TAKES.map((t) => ({ id: t.id, url: `/files/uploads/${t.id}.mp4`, seconds: t.seconds })), pauses: { face: 1 }, speed: 1, roll: roll() }; },
      '/api/assets/ta/waveform': () => ({ peaks: [0.2, 0.4] }),
      '/api/assets/tb/waveform': () => ({ peaks: [0.5, 0.5] }),
      '/api/assets/tc/waveform': () => ({ peaks: [0.9, 0.1] }),
    },
  };
}
const several = (t, over = {}, roll) => {
  const got = answers(roll);
  return open(t, { editorTakes: EDITOR_TAKES, pkg: severalTakes(), reads: got.reads, video: fakeVideo(), ...over }).then((page) => ({ ...page, asked: got.asked }));
};
const screen = createRoll({ pkg: severalTakes(), takes: EDITOR_TAKES, roll: ROLL });
const cutsOf = (page) => (page.truth().takePlan.wordCuts ?? []).map((c) => [c.takeId, c.ranges.map((r) => [r.firstWord, r.lastWord])]);
const command = `/api/content/${ID}/editor/command`;

test('the words stand in the video\'s order, the player plays the roll, and nothing asks for a take called roll', async (t) => {
  const page = await several(t);
  const doc = page.shown('#e-doc').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(doc.indexOf('Open') < doc.indexOf('Last') && doc.indexOf('Last') < doc.indexOf('green'), 'the order of the video');
  assert.match(page.shown('#e-preview'), /id="e-video" src="\/files\/uploads\/roll_1\.mp4"/);
  assert.match(page.shown('#e-tline'), /\/api\/takes\/tb\/frame\?t=/);
  assert.match(page.shown('#e-tline'), /\/api\/takes\/ta\/frame\?t=/);
  assert.doesNotMatch(page.shown('#e-tline') + page.shown('#e-preview'), /takes\/roll\//);
  assert.match(page.shown('#e-preview'), /poster="\/api\/takes\/ta\/frame/);
  assert.deepEqual(page.gets.filter((p) => p.includes('/waveform')).sort(), ['/api/assets/ta/waveform', '/api/assets/tb/waveform', '/api/assets/tc/waveform']);
  assert.equal(page.writes.length, 0, 'no light copy of one take is asked for');
});

test('a word cut in the second take reaches the server with that take\'s own number, and one Undo brings it back', async (t) => {
  const page = await several(t);
  const i = screen.toWords('tb', 2, 2)[0];
  await page.click({ w: String(i) });
  assert.deepEqual(page.writes.map((w) => [w.path, w.body.command]), [[command, { type: 'words.cut', takeId: 'tb', ranges: [{ firstWord: 2, lastWord: 2 }], cut: true }]]);
  assert.deepEqual(cutsOf(page), [['tb', [[2, 2]]]]);
  await page.ctrlZ();
  assert.deepEqual(cutsOf(page), []);
});

test('Shift+click over a border sends two commands in one go, and one Undo takes both back', async (t) => {
  const page = await several(t);
  const from = screen.toWords('ta', 11, 11)[0]; // the word before "here." of take A; take B's first words stand right after A's intro
  const to = screen.toWords('tb', 5, 5)[0];
  await page.click({ w: String(from) });
  await page.click({ w: String(to) }, { shiftKey: true });
  const last = page.writes.at(-1);
  assert.equal(last.path, `${command}s`);
  assert.deepEqual(last.body.commands.map((c) => [c.takeId, c.ranges]), [['ta', [{ firstWord: 12, lastWord: 12 }]], ['tb', [{ firstWord: 4, lastWord: 5 }]]]);
  assert.deepEqual(cutsOf(page), [['ta', [[11, 12]]], ['tb', [[4, 5]]]]);
  await page.ctrlZ();
  assert.deepEqual(cutsOf(page), [['ta', [[11, 11]]]], 'both of the two, and only those');
  assert.equal(A[12].text, 'here.');
  assert.equal(B[4].text, 'Then');
});

test('while the preview is being made the player says so, the text can be changed, and it comes by itself', async (t) => {
  let state = 'making';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = await several(t, {}, () => (state === 'ready' ? ROLL : { state, takes: ROLL.takes.map((x) => ({ id: x.id })) }));
  assert.match(page.shown('#e-preview'), /Making the preview of your 3 takes/);
  assert.doesNotMatch(page.shown('#e-preview'), /<video/);
  await page.click({ w: String(screen.toWords('tc', 1, 1)[0]) });
  assert.equal(page.writes.at(-1).body.command.takeId, 'tc');
  const before = page.asked.length;
  state = 'ready';
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(page.asked.length, before + 1);
  assert.match(page.shown('#e-preview'), /src="\/files\/uploads\/roll_1\.mp4"/);
});

test('"Play what changed" stays while the preview of the same words comes, and goes when the takes come in another order', async (t) => {
  let answer = { state: 'making', takes: ROLL.takes.map((x) => ({ id: x.id })) };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = await several(t, {}, () => answer);
  await page.click({ w: String(screen.toWords('tc', 1, 1)[0]) });
  assert.match(page.shown('#e-part'), /Play what changed/);
  answer = ROLL;
  t.mock.timers.tick(4000); await settle();
  assert.match(page.shown('#e-preview'), /roll_1/);
  assert.match(page.shown('#e-part'), /Play what changed/, 'the same words');

  answer = { state: 'making', takes: ROLL.takes.map((x) => ({ id: x.id })) };
  const more = { ...EDITOR_TAKES[2], id: 'td', name: 'td.mp4' }; // a take none of his sentences uses, which the next answer has in the video
  const again = await several(t, { editorTakes: [...EDITOR_TAKES, more] }, () => answer);
  await again.click({ w: String(screen.toWords('tc', 1, 1)[0]) });
  assert.match(again.shown('#e-part'), /Play what changed/);
  answer = { ...ROLL, takes: [{ id: 'td', from: 20, seconds: 6 }, ...ROLL.takes] };
  t.mock.timers.tick(4000); await settle();
  assert.doesNotMatch(again.shown('#e-part'), /Play what changed/, 'the same numbers are other words now');
});

test('no preview could be made: the takes\' own files play one after the other and nothing is said', async (t) => {
  for (const state of ['failed', 'skipped']) {
    const page = await several(t, {}, () => ({ state, takes: [] }));
    const shown = page.shown('#e-preview');
    assert.match(shown, /<video/, state);
    assert.doesNotMatch(shown, /could not|Try again|rollwait/, state);
  }
});

test('one take: the page asks the server for what it always asked, and for the plan of each new draft', async (t) => {
  const page = await open(t, { video: fakeVideo() });
  await page.click({ w: '1' });
  await page.ctrlZ();
  const plan = `/api/content/${ID}/editor/plan`;
  // without the app's own look at its jobs: one for the whole app, it comes when it comes
  assert.deepEqual(page.gets.filter((p) => !p.startsWith('/api/jobs')), [
    `/api/content/${ID}`, '/api/accounts', '/api/settings', '/api/posts?covers=0',
    `/api/content/${ID}/editor`, `/api/content/${ID}/takes`, '/api/preflight', plan, `/api/assets/${TAKE_ID}/waveform`,
    // the music row and the saved looks, read after the first change (capsound.route.js)
    `/api/editor/media?contentId=${ID}&kind=music`, '/api/editor/presets', plan, plan,
  ]);
  assert.deepEqual(page.writes.map((w) => [w.path, Object.keys(w.body)]), [
    [command, ['rev', 'command']], [`/api/content/${ID}/editor/undo`, ['rev']],
  ]);
});

test('Preview this section and Compare takes name no screen take: his sentence, and the take and number of the last word he chose', async (t) => {
  const page = await several(t);
  await page.key('ArrowRight', { shift: true, word: 12 });
  await page.click({}, { id: 'e-winbtn' });
  const section = page.writes.find((w) => w.path.endsWith('/window-preview'));
  assert.deepEqual(Object.keys(section.body), ['rev', 'line', 'until']);
  assert.ok(section.body.until.takeId !== 'roll' && section.body.until.word < 13, JSON.stringify(section.body));
  await page.click({ lineAction: 'compare' });
  const compare = page.writes.find((w) => w.path.endsWith('/line-actions/compare'));
  assert.deepEqual(Object.keys(compare.body), ['rev', 'lineId']);
  const slots = [...page.places.values()].map((p) => p.innerHTML).join('\n');
  assert.doesNotMatch(slots, /takes\/roll|assets\/roll|takeId=roll/);
});

test('the preview file stops playing: the takes\' own files take over and nothing is said', async (t) => {
  const page = await several(t);
  assert.match(page.shown('#e-preview'), /roll_1\.mp4/);
  page.video.play();
  page.video.emit('error');
  await settle();
  assert.equal(page.video.paused, false, 'it goes on playing');
  const shown = page.shown('#e-preview');
  assert.match(shown, /src="\/files\/uploads\/t[abc]\.mp4"/);
  assert.doesNotMatch(shown, /could not|rollwait/);
});
