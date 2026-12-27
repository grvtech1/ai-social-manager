// "Your files": the free clip box and the replace box, as words and rules (public/v5/features/files/stock.*, replace.*).
// Made-up answers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stockBodyView } from '../public/v5/features/files/stock.view.js';
import { addable, replaceAddress, replaceLinks, replaceOfAddress } from '../public/v5/features/files/replace.model.js';
import { replaceBodyView } from '../public/v5/features/files/replace.view.js';
import { addFormView } from '../public/v5/features/files/add.view.js';

const clips = (over = {}) => ({ phase: 'found', clips: [{ id: '4242', author: 'A. Maker', duration: 8, quality: '1080×1920', pageUrl: 'https://www.pexels.com/video/4242/', image: 'https://images.pexels.com/x.jpg' }], why: '', busy: '', done: new Set(), notes: new Map(), ...over });

test('each free clip shows its licence and its credit before he takes it', () => {
  const view = String(stockBodyView(clips()));
  assert.match(view, /Pexels licence/);
  assert.match(view, /Credit: Video by A\. Maker on Pexels/);
  assert.match(view, /data-put="4242"/);
  assert.match(String(stockBodyView(clips({ done: new Set(['4242']) }))), /In your files/);
  assert.doesNotMatch(String(stockBodyView(clips({ clips: [{ id: '1', author: 'x', pageUrl: 'javascript:alert(1)', image: 'http://example.org/x.jpg' }] }))), /javascript:|example\.org/);
});

test('no key, no search: it says where the free key goes', () => {
  const view = String(stockBodyView({ phase: 'noKey' }));
  assert.match(view, /none is saved yet/);
  assert.match(view, /href="#\/settings\/accounts\?field=pexels_api_key"/);
});

const choice = (id, why = null, over = {}) => ({ id, kind: 'screen_recording', name: `${id}.mp4`, addedAt: '2026-12-20T08:00:00Z', seconds: 90, url: `/files/${id}.mp4`, why, other: '', ...over });
const data = (over = {}) => ({ missing: { id: 'ast_gone', kind: 'screen_recording', name: 'lost.mp4', seconds: 60 }, video: { id: 'cnt_1', title: 'A made-up video' }, problem: null, tolerance: 9, choices: [], ...over });
const ui = (over = {}) => ({ busy: '', problem: '', done: '', failed: '', note: '', ...over });

test('the ones that fit can be used; each other one says why not, in plain words', () => {
  const view = String(replaceBodyView(data({ choices: [choice('ok'), choice('long', 'length'), choice('far', 'otherVideo', { other: 'Second video' }), choice('clip', 'kind', { kind: 'ai_video' })] }), ui()));
  assert.equal([...view.matchAll(/data-use=/g)].length, 1);
  assert.match(view, /press Next in Edit/);
  assert.match(view, /It is 1:30 long and the missing one was 1:00\. They may differ by 9 seconds at most\./);
  assert.match(view, /added for the video “Second video”/);
  assert.match(view, /Its type is “AI clip”\. Only the type “Screen recording” fits here\./);
  assert.match(view, /3 that do not fit/);
});

test('when none fits, the way to get one that does is offered for that sort of file', () => {
  assert.match(String(replaceBodyView(data(), ui())), /None of your files fits yet.*data-rep="add"/s);
  const kind = (k) => String(replaceBodyView(data({ missing: { id: 'a', kind: k, name: 'x', seconds: 1 } }), ui()));
  assert.match(kind('stock_video'), /data-rep="clip"/);
  assert.match(kind('take_video'), /href="#\/takes\/cnt_1"/);
  assert.doesNotMatch(kind('take_video'), /data-rep="add"/);
  assert.ok(addable('screenshot') && !addable('audio_narration'), 'a voice or a take starts work when added');
  assert.match(String(replaceBodyView(data({ problem: 'here' }), ui())), /nothing needs replacing/);
});

test('after the press it says where the change is and how the video gets it', () => {
  assert.match(String(replaceBodyView(data(), ui({ done: 'new.mp4' }))), /“new\.mp4” is in the place of “lost\.mp4” in your Edit work\. Open Edit and press Next/);
});

test('a missing file of a video links to its replace box by its own address', () => {
  assert.equal(replaceAddress('ast_1', 'cnt_1'), '#/files?replace=ast_1&video=cnt_1');
  assert.deepEqual(replaceOfAddress({ replace: 'ast_1', video: 'cnt_1' }), { assetId: 'ast_1', contentId: 'cnt_1' });
  assert.equal(replaceOfAddress({ kind: 'clips' }), null);
  const item = { id: 'ast_1', kind: 'image', missing: true, video: { id: 'cnt_1' }, usedIn: [{ type: 'video', id: 'cnt_1', title: 'One', now: true }, { type: 'edit', id: 'cnt_1', title: 'One' }, { type: 'video', id: 'cnt_2', title: 'Two', now: true }] };
  assert.deepEqual(replaceLinks(item), [{ href: '#/files?replace=ast_1&video=cnt_1', title: 'One' }]);
  assert.deepEqual(replaceLinks({ ...item, missing: false }), []);
});

test('a file added for a missing one has its sort chosen already and says which video it is for', () => {
  const view = String(addFormView({ file: { name: 'r.mp4', size: 5 } }, 'blob:x', { want: 'screen_recording', video: 'A made-up video' }));
  assert.match(view, /value="screen_recording" checked/);
  assert.match(view, /added for the video “A made-up video”/);
});

test('a file whose length is not known is not listed as one that fits, and can still be picked', () => {
  const view = String(replaceBodyView(data({ choices: [choice('ok'), choice('dark', null, { seconds: null, unsure: true })] }), ui()));
  assert.ok(view.indexOf('These fit') < view.indexOf('data-use="ok"'));
  assert.ok(view.indexOf('data-use="ok"') < view.indexOf('Length not known'), 'under its own heading, after the ones that fit');
  assert.ok(view.indexOf('Length not known') < view.indexOf('data-use="dark"'));
  const only = String(replaceBodyView(data({ choices: [choice('dark', null, { seconds: null, unsure: true })] }), ui()));
  assert.doesNotMatch(only, /These fit/);
  assert.match(only, /id="fl-rep-before"/);
});

test('another reading of a lost take says why it cannot stand in', () => {
  const view = String(replaceBodyView(data({ missing: { id: 'a', kind: 'take_video', name: 'take.mp4', seconds: 40 }, choices: [choice('again', 'otherTake', { kind: 'take_video' })] }), ui()));
  assert.doesNotMatch(view, /data-use=/);
  assert.match(view, /Only the very same file fits/);
});
