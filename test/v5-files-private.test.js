// Private text in a screen recording, as "Your files" says it (public/v5/features/files/private.*). The rule under test:
// "nothing private found" is said only for a finished look through the whole recording; a look that failed, is running, is
// out of date or only read a part says "not looked through", in words. Made-up labels only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canChoose, changesOf, copyOf, itemsOf, redrawLines, spanText, verdictOf, verdictText } from '../public/v5/features/files/private.model.js';
import { filesApi as filesCalls } from '../public/v5/features/files/files.api.js';
import { privateSummaryView, scanBodyView } from '../public/v5/features/files/private.view.js';
import { detailBodyView } from '../public/v5/features/files/detail.view.js';

const item = (id, over = {}) => ({ id, kind: 'email', label: 'a•••@example.com', t0: 5, t1: 12, keep: false, ...over });
const answer = ({ state = 'done', status = 'ok', frames = 8, items = [], stale = false, blurred = 0, cleanUrl = null, screen } = {}) => ({
  state, stale, cleanUrl, redraw: { video: null, again: false },
  screen: screen === null ? null : { privacy: { status, frames, items }, clean: blurred ? { blurred } : null },
});
const ui = (over = {}) => ({ picked: new Set(), at: '', busy: '', problem: '', failed: '', ...over });

const UNFINISHED = {
  'never looked': answer({ state: 'none', screen: null }),
  'waiting': answer({ state: 'queued', screen: null }),
  'looking again, old all clear': answer({ state: 'running' }),
  'the last try failed, old all clear': answer({ state: 'failed' }),
  'the scan says failed': answer({ status: 'failed', frames: 0 }),
  'no frame read': answer({ frames: 0 }),
  'no reader on the laptop': answer({ status: 'no_ocr', frames: 0 }),
  'settings changed since': answer({ stale: true }),
  'hiding switched off': answer({ status: 'off' }),
  'only the first 15 minutes': answer({ status: 'partial' }),
  'a status the screen does not know': answer({ status: 'half' }),
  'done but nothing stored': answer({ screen: null }),
  'no answer at all': null,
};

test('only a finished look through the whole recording says nothing was found', () => {
  assert.equal(verdictOf(answer()).code, 'nothing');
  assert.match(verdictText(verdictOf(answer())), /nothing private found/i);
  for (const [name, value] of Object.entries(UNFINISHED)) {
    const verdict = verdictOf(value);
    assert.ok(verdict.code !== 'nothing' && verdict.code !== 'found', `${name}: ${verdict.code}`);
    assert.doesNotMatch(verdictText(verdict), /nothing/i, name);
    assert.doesNotMatch(String(privateSummaryView(verdict)), /nothing private found/i, name);
    if (value) assert.doesNotMatch(String(scanBodyView(value, ui())), /nothing private found/i, name);
  }
  assert.doesNotMatch(String(privateSummaryView(null)), /nothing/i);
  assert.doesNotMatch(String(privateSummaryView({ code: 'unknown', count: 0 })), /nothing private/i);
});

test('each thing found: its kind, the masked label, from when to when, and whether it is hidden', () => {
  const found = answer({ items: [item('p1'), item('p2', { kind: 'phone', label: '98••••••10', t0: 61, t1: 61.4, keep: true })] });
  const view = String(scanBodyView(found, ui()));
  assert.match(view, /2 private things found/);
  assert.match(view, /Email address.*a•••@example\.com/s);
  assert.match(view, /from 0:05 to 0:12.*Hidden/s);
  assert.match(view, /at 1:01.*Shown: you said it is not private/s);
  assert.equal([...view.matchAll(/data-pick=/g)].length, 2);
  assert.equal(spanText(0, 75), 'from 0:00 to 1:15');
});

test('several are chosen at once; each button counts only what it would change, and says what is drawn again first', () => {
  const found = answer({ items: [item('p1'), item('p2'), item('p3', { keep: true })] });
  const picked = new Set(['p1', 'p3']);
  assert.deepEqual(changesOf(itemsOf(found), picked, true).map((i) => i.id), ['p1']);
  assert.deepEqual(changesOf(itemsOf(found), picked, false).map((i) => i.id), ['p3']);
  const view = String(scanBodyView({ ...found, redraw: { video: { id: 'c1', title: 'A made-up video' }, again: true } }, ui({ picked })));
  assert.ok(view.indexOf('is made again') < view.indexOf('data-scan="show"'), 'said above the press');
  assert.match(view, /Not private: show 1/);
  assert.match(view, /Hide 1 again/);
  const none = String(scanBodyView(found, ui()));
  assert.match(none, /data-scan="show"[^>]*aria-disabled="true"/);
  assert.match(none, /Tick what you want to change/);
});

test('a list that does not stand cannot be chosen from', () => {
  for (const over of [{ state: 'running' }, { state: 'failed' }, { stale: true }, { status: 'off' }]) {
    const view = String(scanBodyView(answer({ items: [item('p1')], ...over }), ui({ picked: new Set(['p1']) })));
    assert.doesNotMatch(view, /data-pick=|data-scan="show"/, JSON.stringify(over));
    assert.match(view, /From the last time/);
  }
  assert.ok(canChoose('found') && canChoose('partial') && !canChoose('running'));
});

test('what is drawn again: the video, or why it stays, and other videos that use the recording', () => {
  const video = { id: 'c1', title: 'A made-up video' };
  assert.deepEqual(redrawLines({ video, again: true }), ['Then the video “A made-up video” is made again.']);
  assert.match(redrawLines({ video, again: false })[0], /approved, scheduled or posted, so it stays as it is/);
  assert.match(redrawLines({ video: null, again: false })[0], /No video is made again/);
  assert.equal(redrawLines({ video, again: true }, [{ type: 'video', id: 'c2', now: true }]).length, 2);
});

test('the copy beside the list is the hidden one only when something is hidden on it', () => {
  const hidden = answer({ items: [item('p1')], blurred: 1, cleanUrl: '/files/clean.mp4' });
  assert.deepEqual(copyOf(hidden, '/files/orig.mp4'), { src: '/files/clean.mp4', caption: 'The hidden copy: this is what a video shows.' });
  assert.match(copyOf({ ...hidden, state: 'running' }, '/files/orig.mp4').caption, /may change/);
  assert.deepEqual(copyOf(answer(), '/files/orig.mp4'), { src: '/files/orig.mp4', caption: 'The recording as it is. Nothing is hidden on it.' });
});

test('his "I looked" waits while the app is looking, and says when the app never finished', () => {
  const recording = { id: 'a', kind: 'screen_recording', name: 'r.mp4', url: '/files/r.mp4', needsLook: true, checked: false, missing: false, usedIn: [], canDelete: true };
  const view = (scan) => String(detailBodyView(recording, { played: true, busy: '', scan }));
  const held = /data-act="looked"[^>]*aria-disabled="true"/;
  assert.match(view(null), held);
  assert.match(view({ code: 'running', count: 0 }), held);
  for (const code of ['failed', 'none', 'unknown', 'partial', 'stale', 'noReader', 'off']) {
    assert.doesNotMatch(view({ code, count: 0 }), held, code);
    assert.match(view({ code, count: 0 }), /Only your own eyes check it/, code);
  }
  assert.doesNotMatch(view({ code: 'nothing', count: 0 }), /Only your own eyes/);
});

test('a choice that was never drawn: said so, and it can be pressed again', () => {
  const lost = { ...answer({ state: 'failed', stale: true, items: [item('p1')] }), drawn: false };
  assert.equal(verdictOf(lost).code, 'notDrawn');
  assert.match(verdictText(verdictOf(lost)), /not in the hidden copy/);
  assert.match(String(scanBodyView(lost, ui({ picked: new Set(['p1']) }))), /data-pick=/);
  assert.equal(verdictOf({ ...lost, state: 'running' }).code, 'running');
  assert.doesNotMatch(String(privateSummaryView(verdictOf(lost))), /nothing private found/i);
});

test('a press carries the time of the look it was made on', () => {
  const sent = [];
  const calls = filesCalls((method, url, body) => { sent.push([method, url, body]); return Promise.resolve({}); });
  calls.keep('ast_1', 'p1', false, 'made-up-time');
  assert.deepEqual(sent, [['POST', '/api/assets/ast_1/screen/items/p1', { keep: false, at: 'made-up-time' }]]);
});
