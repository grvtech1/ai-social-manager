// "Suggest places" in the panel: the button, the slips and what See it, Add and No thanks do. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { FX } from '../public/v5/strings/en.effects.js';
import { screen } from './v5-fx-screen-helpers.js';

const SENTENCES = [
  ['s1', 'Seeds sleep inside tiny brown shells all winter long.'],
  ['s2', 'we walk slowly past the old wooden shed and look around.'],
  ['s2', 'Almost 90% of them wake up in spring.'],
  ['s2', 'we walk slowly past the old wooden shed and look around.'],
  ['s2', 'lekin the cold ones keep waiting for weeks.'],
  ['s2', 'we walk slowly past the old wooden shed and look around.'],
];
const open = async (extra = {}) => {
  const p = screen({ effects: [], sentences: SENTENCES, ...extra });
  await p.outside({ fxSuggest: '' });
  return p;
};
const slips = (p) => [...p.html().matchAll(/data-fx-slip="add" data-of="([a-z]+)"/g)].map((m) => m[1]);

test('the button opens at most three slips, each with its picture, his words, what was seen and three buttons', async () => {
  const p = await open();
  assert.ok(slips(p).includes('stamp') && slips(p).includes('snap'), slips(p).join());
  assert.ok(slips(p).length <= 3);
  assert.match(p.html(), /<img src="\/v5\/features\/edit\/fx-strips\/stamp\.webp"/);
  assert.match(p.html(), /<b>Stamp<\/b> <q>90%<\/q>/);
  assert.match(p.html(), /You say &quot;90%&quot; here\. A stamp makes the number land\./);
  assert.match(p.html(), />See it<[\s\S]*?>Add<[\s\S]*?>No thanks</);
  assert.doesNotMatch(p.html(), / style=| on[a-z]+=/);
  assert.deepEqual([p.sent.length, p.posted.length], [0, 0], 'nothing is added or saved by itself');
});

test('See it is a try: nothing is sent, and the button says Stop until pressed again', async () => {
  const p = await open();
  await p.press({ fxSlip: 'see', of: 'stamp' });
  assert.match(p.html(), /data-fx-slip="see" data-of="stamp">Stop</);
  assert.equal(p.sent.length, 0);
  await p.press({ fxSlip: 'see', of: 'stamp' });
  assert.match(p.html(), /data-fx-slip="see" data-of="stamp">See it</);
});

test('Add sends the ordinary effect.set once; the panel stays on the slips and says so', async () => {
  const p = await open();
  await p.press({ fxSlip: 'add', of: 'stamp' });
  await p.press({ fxSlip: 'add', of: 'stamp' });
  assert.equal(p.sent.length, 1, 'a double press is one effect');
  assert.deepEqual([p.sent[0].type, p.sent[0].effect, p.sent[0].params.word], ['effect.set', 'stamp', '90%']);
  await p.answer();
  assert.equal(p.say.textContent, FX.added);
  assert.match(p.html(), /fxs-list/);
});

test('No thanks is kept by the server and the slip goes; when that fails it stays and says so', async () => {
  const p = await open();
  await p.press({ fxSlip: 'no', of: 'stamp' });
  assert.equal(p.posted[0].path, '/api/content/cnt1/editor/effects/dismiss');
  assert.match(p.posted[0].data.key, /^take1:stamp:\d+-\d+:90%$/);
  assert.ok(!slips(p).includes('stamp'));
  assert.equal(p.say.textContent, FX.leftOutKept);

  const broken = await open({ refuse: new Error('offline') });
  await broken.press({ fxSlip: 'no', of: 'stamp' });
  assert.ok(slips(broken).includes('stamp'));
  assert.equal(broken.say.textContent, FX.noThanksFailed);
});

test('a place he refused before, and a word the video pops up, are not offered', async () => {
  const first = await open();
  await first.press({ fxSlip: 'no', of: 'stamp' });
  const again = await open({ info: { popups: [], dismissed: [first.posted[0].data.key] } });
  assert.ok(!slips(again).includes('stamp'));
  const popped = await open({ info: { popups: [{ sceneId: 's2', word: '90%' }], dismissed: [] } });
  assert.ok(!slips(popped).includes('stamp'));
});

test('nothing fits: it says so, with how many he has; the server not answering says what to do', async () => {
  const plain = await open({ sentences: [['s1', 'Seeds sleep inside shells.'], ['s2', 'Water wakes them up.']] });
  assert.match(plain.html(), /No place needs an effect right now\./);
  const down = await open({ info: new Error('offline') });
  assert.match(down.html(), /Could not load the places\. Check that the app is running, then try again\./);
  assert.match(down.html(), /data-fx-do="suggestretry">Try again</);
});

test('the button stands on the Effects tab, and not on an approved or locked video', async () => {
  const doc = { effects: [], elsewhere: [], lines: [], words: [], pauses: [], counts: { all: 0, effects: 0 }, inserts: [] };
  const tab = (suggest) => String(docView(doc, { tab: 'effects', clock: { starts: {} }, suggest }));
  assert.match(tab(true), /data-fx-suggest>Suggest places</);
  assert.doesNotMatch(tab(false), /data-fx-suggest/);
  const approved = screen({ approved: true, sentences: SENTENCES });
  await approved.outside({ fxline: '1' });
  assert.match(approved.html(), /data-fx-lib=/);
  assert.doesNotMatch(approved.html(), /data-fx-suggest/);
  const fresh = screen({ sentences: SENTENCES });
  await fresh.outside({ fxline: '1' });
  assert.match(fresh.html(), /data-fx-suggest>/, 'and it stands above the library');
});
