// "Play a part" and the Play of a line in "What changed" (Edit screen): two presses on the text choose from which sentence to which, that part alone plays in the
// one player, and a section says when the part is longer than it can be. Made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeWords, rowsOf } from '../public/v5/features/edit/changes.model.js';
import { insertSpan } from '../public/v5/features/edit/clock.model.js';
import { sectionOf, statusText } from '../public/v5/features/edit/window.model.js';
import { PART } from '../public/v5/strings/en.part.js';
import { TAKE_ID, fakeVideo, open, place } from './v5-edit-route-kit.js';
import { CLIP, LAY, PLACES, world } from './v5-over-fixture.js';

// "Try another opening" stands in the same row (v5-edit-openings-route.test.js)
const part = (p) => p.shown('#e-part').replace(/<button[^>]*data-opening.*?<\/button>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('where words are heard in the video, and that a part can be longer than a section', () => {
  const { doc, clock } = world({ cut: [[5, 6]] });
  const all = insertSpan(doc, clock, { fromWord: 0, toWord: 39 });
  assert.equal(all.from, clock.starts[0]);
  assert.ok(all.to > clock.starts[39]);
  assert.equal(insertSpan(doc, clock, { fromWord: 5, toWord: 6 }), null, 'all of them are out');
  assert.equal(sectionOf(doc, clock, { fromWord: 0, toWord: 39 }).over, true);
  assert.equal(sectionOf(doc, clock, { fromWord: 12, toWord: 14 }).over, false);
  assert.ok(statusText({ phase: 'making', from: 1, preview: null, over: true }).endsWith(PART.over));
  assert.ok(!statusText({ phase: 'making', from: 1, preview: null }).includes(PART.over));
});

test('the place of a change: its own words, a file to its end, a cut as far as it goes, a sentence whole; a change of the whole video has none', () => {
  const { doc } = world({ cut: [[5, 7]], inserts: [{ fromWord: 14, toWord: 19, file: { assetId: 'ast_clip01', start: 0, place: 'full' } }] });
  const at = (word) => ({ takeId: 'tk1', word });
  assert.deepEqual(placeWords([at(5)], doc), { fromWord: 5, toWord: 7 });
  assert.deepEqual(placeWords([at(14)], doc), { fromWord: 14, toWord: 19 });
  assert.deepEqual(placeWords([{ lineId: 'l3' }, at(5)], doc), { fromWord: 5, toWord: 7 }, 'the first place, which is the one the line names');
  assert.deepEqual(placeWords([{ lineId: 'l2' }], doc), { fromWord: 12, toWord: 23 });
  assert.equal(placeWords(undefined, doc), null);
  const history = [{ type: 'words.cut', at: '2026-12-27T11:55:00.000Z', by: 'owner', applied: false, spots: [at(5)] }];
  assert.equal(rowsOf({ history, doc, now: Date.now() })[0].play, null, 'what was taken back is not in the video');
});

test('two presses choose a part, in any order, and cut nothing; it plays alone; Clear puts it away', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video });
  assert.equal(part(p), PART.open);
  await p.click({ part: 'pick' });
  assert.match(part(p), new RegExp(PART.first));
  await p.click({ w: '30' });
  assert.match(part(p), /Now press the last sentence/);
  await p.click({ w: '14' });
  assert.equal(p.writes.length, 0, 'a press on a word is not a cut now');
  assert.match(part(p), /^\d:\d\d to \d:\d\d, \d+ seconds Play this part Clear$/);
  await p.click({ part: 'play' });
  assert.equal(video.paused, false);
  assert.ok(Math.abs(video.currentTime - 4) < 0.3, `from word 8, the first of its sentence: ${video.currentTime}`);
  assert.match(part(p), /Stop/);
  await p.click({ part: 'play' });
  assert.equal(video.paused, true);
  await p.click({ part: 'clear' });
  assert.equal(part(p), PART.open);
  await p.click({ w: '14' });
  assert.equal(p.writes.length, 1, 'and a press on a word cuts it again');
});

test('a sentence that is out is not taken, and is said; Escape gives up', async (t) => {
  const p = await open(t, { video: fakeVideo() });
  await p.click({ part: 'pick' });
  await p.click({ goline: '99' });
  assert.match(part(p), new RegExp(PART.out));
  await p.key('Escape');
  assert.equal(part(p), PART.open);
});

test('Preview this section takes the chosen part, and says that a section is shorter', async (t) => {
  const p = await open(t, { video: fakeVideo(), realCommands: false });
  await p.click({ part: 'pick' });
  await p.click({ w: '1' });
  await p.click({ w: '30' });
  await p.click({}, { id: 'e-winbtn' });
  const { body } = p.writes.find((w) => w.path.endsWith('/window-preview'));
  assert.deepEqual(body, { rev: 2, line: body.line, until: { takeId: TAKE_ID, word: 31 } }, 'what he chose (whole sentences), no time');
  assert.ok(p.texts('#e-winsay').some((said) => said.includes(PART.over)));
});

test('in What changed: Play plays the place of that change, a second press stops it', async (t) => {
  const video = fakeVideo();
  const p = await open(t, { video, history: true, spots: [[{ takeId: TAKE_ID, word: 20 }]] });
  await p.click({ w: '20' });
  await p.click({ chg: 'toggle' });
  const list = p.shown('#e-changes');
  assert.match(list, /data-chg="play:0"[^>]*>Play</);
  await p.click({ chg: 'play:0' });
  assert.equal(video.paused, false);
  assert.ok(Math.abs(video.currentTime - 9) < 0.2, `a second before word 20 (10 s): ${video.currentTime}`);
  assert.match(p.shown('#e-changes'), /data-chg="play:0"[^>]*>Stop</);
  await p.click({ chg: 'play:0' });
  assert.equal(video.paused, true);
});

const over = { files: [CLIP], reads: { '/api/content/cnt_1/editor/over': () => ({ taken: null, places: PLACES, lay: LAY, used: [CLIP], files: [CLIP], next: null }) } };
/** He begins to choose a part; `first`: he has pressed its first sentence too. */
async function choosing(p, first) { await p.click({ part: 'pick' }); if (first) await p.click({ w: '30' }); }

test('another panel opens: "Play a part" ends, so his presses and Escape are the panel\'s', async (t) => {
  for (const [name, press, slot] of [['effects', { fxline: '1' }, '#e-fx'], ['captions', { cs: 'open:captions' }, '#e-cs'], ['what changed', { chg: 'toggle' }, '#e-changes'], ['ask', { askfor: 'open' }, '#e-ask'], ['a file over his words', { ovOpen: 'line 1' }, '#e-ov']]) {
    const p = await open(t, { ...over, video: fakeVideo(), history: true });
    p.node('#e-fx').querySelector = () => place(); // the box of the effects' panel
    await choosing(p, name !== 'ask');
    await p.click(press);
    assert.notEqual(p.shown(slot), '', name);
    assert.equal(part(p), PART.open, `${name}: nothing is chosen under it`);
    await p.key('Escape');
    assert.equal(p.shown(slot), '', `${name}: Escape closes the panel`);
  }
});

test('"Put it on other words" gets both presses, and "Preview this section" takes the words of the file, although a part was chosen before', async (t) => {
  const p = await open(t, { ...over, video: fakeVideo() });
  await p.click({ goline: '0' });
  await p.click({ ovOpen: 'line 0' });
  await p.click({ ovFile: CLIP.id });
  await p.key('Escape');
  await choosing(p, true);
  await p.click({ w: '40' });
  assert.match(part(p), /Play this part/);
  await p.click({ ins: '1', over: '0' });
  await p.click({}, { id: 'e-winbtn' });
  assert.equal(p.writes.find((w) => w.path.endsWith('/window-preview')).body.fromWord ?? 0, 0);
  assert.ok(!p.texts('#e-winsay').some((said) => said.includes(PART.over)), 'the short file, not the long part');
  await p.click({ ovDo: 'move' });
  await p.click({ w: '1' });
  await p.click({ w: '4' });
  assert.match(p.shown('#e-doc'), /data-sel="over">Put it here</);
});

test('without a video on the page there is nothing to play: no part, no last change, no Play in What changed and in the bar over chosen words', async (t) => {
  const p = await open(t, { history: true, spots: [[{ takeId: TAKE_ID, word: 20 }]] });
  await p.click({ w: '20' });
  assert.equal(part(p), '');
  await p.click({ chg: 'toggle' });
  assert.doesNotMatch(p.shown('#e-changes'), /data-chg="play/);
  await p.key('ArrowRight', { shift: true, word: 2 });
  assert.match(p.shown('#e-doc'), /data-sel="apply"/);
  assert.doesNotMatch(p.shown('#e-doc'), /data-sel="play"/);
});
