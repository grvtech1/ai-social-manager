// "Show over these words" on the Edit screen, press by press (public/v5/features/edit/over.route.js), on a stand-in screen
// that keeps the draft with the server's own rules. Made-up words and files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CLIP, PICTURE } from './v5-over-fixture.js';
import { screen } from './v5-over-screen.js';

const file = (over = {}) => ({ assetId: CLIP.id, start: 0, place: 'full', ...over });
const at = (fromWord, toWord, over) => ({ fromWord, toWord, file: file(over) });
const starts = (s) => s.sent.flat().map((c) => c.file?.start);

test('words, then one press on a file: it stands over them and plays once', async () => {
  const s = await screen();
  assert.deepEqual(s.asked, [], 'a video without such a file asks nothing');
  await s.open(14, 19);
  assert.deepEqual(s.asked, [{ takeId: 'tk1', fromWord: '14', toWord: '19' }]);
  assert.match(s.text(), /Over w14 w15 w16 w17 w18 w19 2\.9 s/);
  assert.deepEqual(s.me.chosen(), [14, 15, 16, 17, 18, 19], 'they are marked in the text');
  await s.press({ ovFile: CLIP.id });
  assert.deepEqual(s.sent, [[{ type: 'insert.set', takeId: 'tk1', fromWord: 14, toWord: 19, look: 'file', file: file() }]]);
  assert.match(s.text(), /Your clip Close .*It stands over these words now\./);
  assert.deepEqual(s.told, ['seek 7.02', 'seek 7', 'play']);
  assert.equal(s.only.key(), 'over');
  assert.deepEqual(s.stage.plan.list.map((x) => [x.item.id, x.place]), [[CLIP.id, 'full']]);
});

test('it plays when the file can be seen, and not much later when it cannot', async () => {
  const s = await screen({ seen: false });
  await s.open(14, 19);
  await s.press({ ovFile: CLIP.id });
  assert.equal(s.told.includes('play'), false);
  s.stage.seen = true;
  s.stage.hooks.onReady();
  assert.equal(s.told.at(-1), 'play');
  const slow = await screen({ seen: false });
  await slow.open(14, 19);
  await slow.press({ ovFile: CLIP.id });
  await slow.pass(2000);
  assert.equal(slow.told.at(-1), 'play');
});

test('with less movement asked for, nothing starts by itself: the player only goes to the words', async () => {
  const s = await screen({ calm: true });
  await s.open(14, 19);
  await s.press({ ovFile: CLIP.id });
  await s.pass(3000);
  assert.deepEqual(s.told, ['seek 7.02']);
  await s.press({ ovDo: 'play' });
  assert.equal(s.told.at(-1), 'play');
});

test('a refusal is said in the panel, in the words of the app, and his files stay there', async () => {
  const s = await screen({ refuse: 'This file is gone from this computer.' });
  await s.open(14, 19);
  await s.press({ ovFile: CLIP.id });
  assert.match(s.text(), /This file is gone from this computer\./);
  assert.match(s.html(), /data-ov-file=/);
  assert.deepEqual(s.inserts(), []);
});

test('words something else stands on: he is told, and a press on words chooses others', async () => {
  const s = await screen({ answer: (q) => ({ taken: q.fromWord === '14' ? 'Your opening clip plays over these words.' : null }) });
  assert.equal(s.me.picking(3), null, 'a press on a word is the text\'s own');
  await s.open(14, 19);
  assert.match(s.text(), /Your opening clip plays over these words\..*press the first one and the last one/);
  assert.doesNotMatch(s.html(), /data-ov-file/);
  assert.deepEqual(s.me.picking(30), { from: 30, to: 30 });
  s.select(30, 30);
  s.me.ranged();
  assert.doesNotMatch(s.text(), /These words last/, 'one press is not a choice yet');
  assert.deepEqual(s.me.picking(28), { from: 28, to: 30 }, 'the second press ends the run, either way round');
  s.select(28, 30);
  s.me.ranged();
  await s.settle();
  assert.equal(s.asked.at(-1).fromWord, '28');
  assert.match(s.html(), /data-ov-file=/);
  assert.equal(s.range(), null, 'the bar under the words goes');
});

test('words that are too few, or of two takes, say so', async () => {
  const s = await screen();
  await s.open(14, 14);
  assert.match(s.text(), /These words last 0\.4 s\. Choose words that last at least 0\.8 s\./);
  assert.deepEqual(s.asked, []);
  const two = await screen({ asked: () => { throw new Error('These words are in two takes. Choose words of one take.'); } });
  await two.open(14, 19);
  assert.match(two.text(), /These words are in two takes/);
  assert.deepEqual(two.asked, []);
});

test('a whole sentence from its tools', async () => {
  const s = await screen({ cut: [[12, 13]] });
  await s.press({ ovOpen: 'line 1' });
  assert.deepEqual(s.asked, [{ takeId: 'tk1', fromWord: '14', toWord: '23' }]);
});

test('dragging the part: seen at once, one step when he lets go, and it plays', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  s.me.openInsert(1, false);
  assert.equal(s.told.at(-1), 'seek 7.02', 'the player goes to the words');
  s.down(0.02); // in the frame: it does not jump
  assert.equal(s.stage.plan.list[0].start, 0);
  s.move(0.22);
  s.move(0.42);
  assert.equal(s.stage.plan.list[0].start, 12);
  assert.match(s.html(), /aria-valuenow="12"/);
  assert.deepEqual(s.sent, []);
  await s.up();
  assert.deepEqual(starts(s), [12]);
  assert.equal(s.told.at(-1), 'play');
  s.down(0.9); // beside the frame: it comes to his finger
  assert.ok(Math.abs(s.stage.plan.list[0].start - (27 - 1.45)) < 0.06, String(s.stage.plan.list[0].start));
  s.move(5);
  await s.up();
  assert.deepEqual(starts(s), [12, 27.1], 'never further than its last fitting second');
  s.down(0.95);
  await s.up();
  assert.equal(s.sent.length, 2, 'nothing moved, nothing is sent');
});

test('arrow keys on the part: a tenth of a second, with Shift a whole one, saved once when he rests', async () => {
  const s = await screen({ inserts: [at(14, 19, { start: 5 })] });
  s.me.openInsert(1, true);
  for (let i = 0; i < 3; i += 1) assert.equal(await s.key('ArrowRight'), true);
  await s.key('ArrowRight', { shift: true });
  assert.equal(s.stage.plan.list[0].start, 6.3);
  assert.equal(s.me.unsaved(), 1);
  assert.deepEqual(s.sent, []);
  await s.pass(400);
  assert.deepEqual(starts(s), [6.3]);
  assert.equal(s.me.unsaved(), 0);
  await s.key('Home');
  await s.key('ArrowLeft');
  assert.equal(s.stage.plan.list[0].start, 0);
  await s.key('End');
  s.me.flush(); // Next, Undo or another panel does not wait for him to rest
  await s.settle();
  assert.deepEqual(starts(s), [6.3, 27.1]);
});

test('where it stands: the player shows it at once, and one step is sent', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  s.me.openInsert(1, false);
  s.video.currentTime = 1;
  s.me.click({ detail: 1 }, { dataset: { ovPlace: 'above' }, getAttribute: () => null });
  assert.equal(s.stage.plan.list[0].place, 'above');
  assert.equal(s.told.at(-1), 'seek 7.02');
  await s.settle();
  assert.deepEqual(s.sent.flat().map((c) => c.file.place), ['above']);
  const { bottom, inserts } = s.me.above();
  assert.deepEqual([bottom, inserts.map((x) => x.fromWord)], [1172, [14]], 'his captions stand on the line between the two');
});

test('a refused change goes back to what the video has', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  s.me.openInsert(1, false);
  s.refuse('This edit changed in another window');
  await s.press({ ovPlace: 'print' });
  assert.equal(s.stage.plan.list[0].place, 'full');
  assert.match(s.text(), /changed in another window/);
});

test('a clip that is over before the words are: fewer words, or an earlier part', async () => {
  const s = await screen({ inserts: [at(14, 19)], files: [{ ...CLIP, seconds: 2.1 }] });
  s.me.openInsert(1, false);
  assert.match(s.text(), /This clip is 2\.1 s, the words are 2\.9 s\. Its last picture stays for 0\.8 s\. Use fewer words/);
  await s.press({ ovDo: 'fewer' });
  assert.deepEqual(s.inserts().map((x) => [x.fromWord, x.toWord]), [[14, 17]]);
  const late = await screen({ inserts: [at(14, 19, { start: 29 })] });
  late.me.openInsert(1, false);
  await late.press({ ovDo: 'earlier' });
  assert.deepEqual(starts(late), [27.1]);
});

test('putting it on other words is one step, and Escape leaves it where it is', async () => {
  const s = await screen({ inserts: [at(14, 19, { start: 4, place: 'above' })] });
  s.me.openInsert(1, false);
  await s.press({ ovDo: 'move' });
  assert.equal(s.me.moving(), true);
  assert.deepEqual(s.me.picking(30), { from: 30, to: 30 });
  await s.key('Escape', { strip: false });
  assert.match(s.text(), /Your clip Close/);
  assert.equal(s.me.moving(), false);
  await s.press({ ovDo: 'move' });
  s.select(17, 22);
  s.me.ranged();
  assert.match(s.text(), /Over w17 w18 w19 w20 w21 w22 2\.9 s .*Put it here/, 'its own words are free for it');
  await s.press({ ovDo: 'here' });
  assert.deepEqual(s.sent.map((list) => list.map((c) => [c.type, c.fromWord])), [[['insert.clear', 14], ['insert.set', 17]]]);
  assert.deepEqual(s.inserts(), [{ fromWord: 17, toWord: 22, look: 'file', file: file({ start: 4, place: 'above' }) }]);
  assert.match(s.text(), /It stands over the new words now/);
  assert.equal(s.range(), null);
});

test('another file takes its words and its place; the one in use can be kept', async () => {
  const s = await screen({ inserts: [at(14, 19, { start: 4, place: 'above' })] });
  s.me.openInsert(1, false);
  await s.press({ ovDo: 'other' });
  assert.match(s.html(), /class="ov-use"/);
  await s.press({ ovDo: 'back' });
  assert.match(s.text(), /Your clip Close/);
  await s.press({ ovDo: 'other' });
  await s.press({ ovFile: PICTURE.id });
  assert.deepEqual(s.inserts(), [{ fromWord: 14, toWord: 19, look: 'file', file: { assetId: PICTURE.id, start: 0, place: 'above' } }]);
  assert.match(s.text(), /Your picture Close/);
});

test('taking it off closes the panel; Undo brings it back', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  s.me.openInsert(1, false);
  await s.press({ ovDo: 'off' });
  assert.deepEqual(s.sent, [[{ type: 'insert.clear', takeId: 'tk1', fromWord: 14 }]]);
  assert.equal(s.html(), '');
  assert.equal(s.stage.plan, null);
  await s.pass(30);
  assert.match(s.slots['#e-ovsay'].textContent, /Undo brings it back/);
  await s.undo();
  assert.equal(s.stage.plan.list.length, 1);
});

test('Undo of the file he has just chosen closes its panel', async () => {
  const s = await screen();
  await s.open(14, 19);
  await s.press({ ovFile: CLIP.id });
  await s.undo();
  assert.equal(s.html(), '');
});

test('a card that was never drawn gives its words to a file of his, in one step', async () => {
  const s = await screen({ inserts: [{ fromWord: 14, toWord: 19, look: '3d' }] });
  assert.deepEqual(s.asked, []);
  await s.press({ ovOpen: 'card 1' });
  await s.press({ ovFile: CLIP.id });
  assert.deepEqual(s.inserts(), [{ fromWord: 14, toWord: 19, look: 'file', file: file() }]);
});

test('a new file he brings in goes over the words by itself; the way in is there only while he chooses', async () => {
  const s = await screen();
  assert.equal(s.adders.length, 0);
  await s.open(14, 19);
  await s.press({ ovDo: 'bring' });
  assert.equal(s.adders[0].chosen, 1);
  await s.adders[0].deps.added(PICTURE.id, { last: true, name: 'receipt.png' });
  await s.settle();
  assert.deepEqual(s.inserts().map((x) => x.file.assetId), [PICTURE.id]);
  assert.equal(s.adders[0].on, false, 'a file dropped on the page later is not taken here');
  assert.equal(s.adders[0].deps.only.accept, '.png,.jpg,.jpeg,.mp4,.mov,.webm');
});

test('a search asks once, a moment after his last letter', async () => {
  const s = await screen();
  await s.open(14, 19);
  s.type('re');
  s.type('rec');
  assert.equal(s.asked.length, 1);
  await s.pass(250);
  assert.equal(s.asked[1].q, 'rec');
});

test('a file that is gone, and one the app does not have any more', async () => {
  const s = await screen({ inserts: [at(14, 19), at(30, 35, { assetId: 'ast_away' })], files: [{ ...CLIP, url: null, why: 'This file is gone from this computer.' }] });
  s.me.openInsert(1, false);
  assert.match(s.text(), /This file is gone from this computer\. Choose another Take it off/);
  s.me.openInsert(2, false);
  assert.match(s.text(), /not in the app any more/);
  assert.equal(s.stage.plan.list.length, 0);
});

test('words that are all cut: it says so and offers other words', async () => {
  const s = await screen({ inserts: [at(14, 19)], cut: [[14, 19]], notes: [{ takeId: 'tk1', fromWord: 14, code: 'all-cut' }] });
  s.me.openInsert(1, false);
  assert.match(s.text(), /all its words are cut/i);
  assert.match(s.html(), /data-ov-do="move"/);
});

test('keys: Escape closes, the form of a new file keeps its own, other keys are the page\'s', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  assert.equal(await s.key('Escape'), false);
  s.me.openInsert(1, false);
  assert.equal(await s.key('x'), false);
  s.slots['#e-ovadd'].open = true;
  assert.equal(await s.key('Escape'), false, 'the dialog closes itself');
  assert.notEqual(s.html(), '');
  s.slots['#e-ovadd'].open = false;
  assert.equal(await s.key('Escape'), true);
  assert.equal(s.html(), '');
});

test('leaving the screen saves the part he moved last', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  s.me.openInsert(1, true);
  await s.key('ArrowRight', { shift: true });
  s.leave();
  await s.settle();
  assert.deepEqual(starts(s), [1]);
});

const PAGE = Object.freeze({ id: 'ast_page', kind: 'page_still', name: 'example.org (2026-01-02).png', addedAt: '2026-01-02T10:00:00.000Z', moving: false, seconds: null, ai: false, url: '/files/uploads/pages/ast_page.png' });
const LINK = 'https://example.org/seeds';
/** The list of files with the form for a web page open, and a link in it. */
async function linked(over) {
  const s = await screen({ capture: async (body, add) => { add(PAGE); return PAGE; }, ...over });
  await s.open(14, 19);
  await s.press({ ovDo: 'web' });
  s.typeWeb('url', ` ${LINK} `);
  return s;
}

test('a web page: its link, one press, and its picture stands over the words', async () => {
  const s = await screen();
  await s.open(14, 19);
  assert.doesNotMatch(s.html(), /data-ov-web=/, 'the form comes when he asks for it');
  await s.press({ ovDo: 'web' });
  assert.match(s.html(), /data-ov-do="web" aria-expanded="true"/);
  assert.equal(s.focused.at(-1), '#ov-weblink');
  await s.press({ ovDo: 'getpage' });
  assert.match(s.text(), /Paste the full link of the page/);
  assert.deepEqual(s.captured, [], 'no site is opened without a link');
  const t = await linked();
  t.typeWeb('top', 'Water them');
  await t.press({ ovDo: 'getpage' });
  await t.settle(); // the page, then the step in the queue
  assert.deepEqual(t.captured, [{ url: LINK, top: 'Water them', tall: true }]);
  assert.deepEqual(t.inserts(), [{ fromWord: 14, toWord: 19, look: 'file', file: file({ assetId: PAGE.id }) }]);
  assert.match(t.text(), /Your picture Close/);
});

test('a page that cannot be taken says so, and the link stays', async () => {
  const s = await linked({ capture: async () => { throw Object.assign(new Error('blocked'), { code: 'capture_blocked' }); } });
  await s.press({ ovDo: 'getpage' });
  assert.match(s.text(), /This site does not let the app in\. Paste the link of another page\./);
  assert.match(s.html(), new RegExp(`value=" ${LINK} "`));
  assert.deepEqual(s.inserts(), []);
});

test('while the page is taken he can go on: a picture that comes too late is among his files, and changes nothing', async () => {
  let come;
  const s = await linked({ capture: (body, add) => new Promise((done) => { come = () => { add(PAGE); done(PAGE); }; }) });
  await s.press({ ovDo: 'getpage' });
  assert.match(s.text(), /This can take a minute/);
  await s.press({ ovDo: 'getpage' });
  assert.equal(s.captured.length, 1, 'one page at a time');
  await s.press({ ovFile: CLIP.id });
  come();
  await s.settle();
  assert.deepEqual(s.inserts().map((x) => x.file.assetId), [CLIP.id]);
  await s.press({ ovDo: 'other' });
  assert.match(s.html(), /data-ov-file="ast_page"/);
});

test('one word alone: he presses it twice', async () => {
  const s = await screen({ answer: (q) => ({ taken: q.fromWord === '14' ? 'Your opening clip plays over these words.' : null }) });
  await s.open(14, 19);
  const press = async (i) => { const { from, to } = s.me.picking(i); s.select(from, to); s.me.ranged(); await s.settle(); };
  await press(30);
  assert.equal(s.asked.length, 1, 'the app is asked when he has chosen');
  await press(30);
  assert.match(s.text(), /These words last 0\.4 s\. Choose words that last at least 0\.8 s\./);
  await press(28);
  await press(31);
  assert.equal(s.asked.at(-1).fromWord, '28', 'after a choice that would not do he begins again');
});

test('a finger that scrolls the page over the strip changes nothing; one that goes sideways drags it, a tap beside the frame brings it', async () => {
  const s = await screen({ inserts: [at(14, 19, { start: 6 })] });
  s.me.openInsert(1, false);
  const start = () => s.stage.plan.list[0].start;
  s.down(0.9, 'touch');
  assert.equal(start(), 6, 'the finger is down, nothing moves yet');
  s.move(0.905);
  assert.equal(start(), 6);
  await s.cancel();
  assert.deepEqual([start(), s.sent], [6, []]);
  s.down(0.21, 'touch');
  s.move(0.5);
  assert.ok(start() > 14, String(start()));
  await s.cancel();
  assert.deepEqual([start(), s.sent], [6, []], 'taken away in the middle: as it was');
  s.down(0.21, 'touch');
  s.move(0.41);
  await s.up(0.41);
  assert.deepEqual(starts(s), [12]);
  s.down(0.9, 'touch');
  await s.up(0.9);
  assert.equal(s.sent.length, 2, 'a tap');
  assert.ok(start() > 25, String(start()));
});

test('a second finger, on the strip or beside it, does not touch what the first one drags', async () => {
  const s = await screen({ inserts: [at(14, 19, { start: 6 })] });
  s.me.openInsert(1, false);
  s.down(0.21, 'touch');
  s.move(0.41);
  s.down(0.9, 'touch', 2);
  s.move(0.95, 2);
  await s.cancel(2);
  await s.up(0.9, 2);
  assert.deepEqual([s.stage.plan.list[0].start, s.sent], [12, []], 'still in his hand');
  s.move(0.51);
  await s.up(0.51);
  assert.deepEqual(starts(s), [15]);
});

test('a refusal that comes while he drags the part is still there when he lets go', async () => {
  const s = await screen({ inserts: [at(14, 19, { start: 6 })] });
  s.me.openInsert(1, false);
  s.refuse('This file is gone from this computer.');
  const answer = s.press({ ovPlace: 'above' });
  s.down(0.21);
  s.move(0.3);
  await answer;
  s.refuse('');
  s.move(0.41);
  await s.up(0.41);
  assert.match(s.text(), /This file is gone from this computer\./);
});

test('while the file is taken off nothing brings it back', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  s.me.openInsert(1, false);
  const off = s.press({ ovDo: 'off' });
  await s.press({ ovPlace: 'above' });
  await off;
  assert.deepEqual([s.inserts(), s.sent.length], [[], 1]);
});

test('his files that could not be read once: the panel says why, and "Try again" asks at once', async () => {
  let down = true;
  const s = await screen({ inserts: [at(14, 19)], answer: () => { if (down) throw new Error('The app did not answer.'); return {}; } });
  s.me.openInsert(1, false);
  await s.settle();
  assert.match(s.text(), /Your files could not be read\. The app did not answer\. Try again/);
  assert.doesNotMatch(s.text(), /Reading the clip/);
  down = false;
  await s.press({ ovDo: 'again' });
  assert.match(s.text(), /Your clip Close .*Where it stands/);
});

test('fewer words count from the second he chose; when none are left there, starting earlier helps', async () => {
  const s = await screen({ inserts: [at(14, 19, { start: 1 })], files: [{ ...CLIP, seconds: 2.6 }] });
  s.me.openInsert(1, false);
  assert.match(s.text(), /The clip ends before the words do\. Its last picture stays for 1\.3 s\. Use fewer words/);
  await s.press({ ovDo: 'fewer' });
  assert.deepEqual(s.inserts().map((x) => [x.fromWord, x.toWord, x.file.start]), [[14, 16, 1]]);
  assert.match(s.text(), /it moves until the end/);
  assert.doesNotMatch(s.text(), /Its last picture stays/, 'and that is true');
  const late = await screen({ inserts: [at(14, 19, { start: 2 })], files: [{ ...CLIP, seconds: 2.6 }] });
  late.me.openInsert(1, false);
  assert.match(late.text(), /Its last picture stays for 2\.3 s\. Start it earlier/);
  await late.press({ ovDo: 'earlier' });
  assert.deepEqual(starts(late), [0]);
  assert.match(late.text(), /This clip is 2\.6 s, the words are 2\.9 s\. .*Use fewer words/);
});

test('other words: the search box is a new one, so what it shows is what is searched', async () => {
  const s = await screen();
  // a page that keeps what he has typed when the panel is drawn over (core/draw-parts.js): the stand-in changes nothing then
  Object.assign(s.slots['#e-ov'], { childNodes: [], ownerDocument: { createElement: () => ({ content: { childNodes: [] } }) } });
  await s.open(14, 19);
  s.type('receipt');
  await s.pass(250);
  await s.open(30, 35);
  assert.match(s.html(), /<q>w30 /, 'drawn anew');
  assert.deepEqual([s.asked.at(-1).fromWord, s.asked.at(-1).q ?? ''], ['30', '']);
  await s.pass(1000);
  assert.equal(s.asked.length, 3, 'and an old search does not come after it');
});

test('a page that comes after he chose other words: the list is read again and says that it is there', async () => {
  let come;
  const s = await linked({ capture: (body, add) => new Promise((done) => { come = () => { add(PAGE); done(PAGE); }; }) });
  await s.press({ ovDo: 'getpage' });
  await s.open(30, 35);
  assert.doesNotMatch(s.html(), /data-ov-file="ast_page"/);
  come();
  await s.settle();
  await s.settle();
  assert.match(s.html(), /data-ov-file="ast_page"/);
  assert.match(s.text(), /The picture of the web page is in your files now\./);
  assert.deepEqual(s.inserts(), [], 'he chose it for other words');
});

test('while a page is being taken for his words, leaving Edit has something to lose; once he chose other words it only comes to his files', async () => {
  let come;
  const s = await linked({ capture: (body, add) => new Promise((done) => { come = () => { add(PAGE); done(PAGE); }; }) });
  assert.equal(s.me.unsaved(), 0);
  await s.press({ ovDo: 'getpage' });
  assert.equal(s.me.unsaved(), 1, 'the page would not go over his words');
  await s.open(30, 35);
  assert.equal(s.me.unsaved(), 0);
  come();
  await s.settle();
  assert.equal(s.me.unsaved(), 0);
});

test('a clip that cannot be shown: the browser that does not play it is one thing, a file that cannot be read another', async () => {
  const s = await screen({ inserts: [at(14, 19)] });
  s.me.openInsert(1, false);
  s.stage.hooks.onTrouble(CLIP.id, 'still');
  assert.match(s.text(), /This browser cannot play this clip/);
  s.stage.hooks.onTrouble(CLIP.id, 'unread');
  assert.match(s.text(), /The app could not read this clip/);
  assert.doesNotMatch(s.text(), /This browser cannot play/);
  s.stage.hooks.onTrouble(CLIP.id, '');
  assert.doesNotMatch(s.text(), /could not read|cannot play/, 'it was read after all');
});

test('he chooses other words while the list is read for his new file: it does not go over those', async () => {
  const s = await screen();
  await s.open(14, 19);
  const came = s.adders[0].deps.added(PICTURE.id, { last: true, name: 'receipt.png' });
  await s.open(30, 35);
  await came;
  await s.settle();
  assert.deepEqual([s.inserts(), s.sent], [[], []]);
  assert.match(s.html(), /<q>w30 /);
});

test('a new file that is still on its way counts as not saved, also when the panel has gone', async () => {
  const s = await screen();
  await s.open(14, 19);
  assert.equal(s.me.unsaved(), 0);
  s.adders[0].sending = true;
  assert.equal(s.me.unsaved(), 1);
  await s.press({ ovDo: 'close' });
  assert.equal(s.me.unsaved(), 1);
  s.adders[0].sending = false;
  assert.equal(s.me.unsaved(), 0);
});
