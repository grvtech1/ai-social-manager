// v5 Comments, what the independent review found: a public reply goes out only as he saw it and only when he meant it, nothing gets out of
// reach, and the Comment to DM tool says the truth. Made-up people, a stand-in server, a clock moved by hand: nothing is ever sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { listen } from '../public/v5/features/comments/comments.events.js';
import { SEND_DELAY_MS, WATCH_MS, WATCH_TRIES } from '../public/v5/features/comments/send.flow.js';
import { replyProblem, buildBoard } from '../public/v5/features/comments/comments.model.js';
import { noteView, heldView, ignoredView } from '../public/v5/features/comments/comments.view.js';
import { sheetView } from '../public/v5/features/comments/sheet.view.js';
import { checkView } from '../public/v5/features/comments/dm.page.js';
import { asksFirst, askText, formOf, ruleOf } from '../public/v5/features/comments/dm.model.js';
import { quoteView, formView } from '../public/v5/features/comments/corrections.page.js';
import { leftOver } from '../public/v5/features/comments/paste.page.js';
import { row, openScreen } from './v5-comments-fake.mjs';

const WAITING = 'GET /api/comments?waiting=1';
const calls = (t, method, ending) => t.server.calls.filter((c) => c.method === method && c.path.endsWith(ending));

// ---------------------------------------------------------------- 1: a held key, a double click

function wired() {
  const handlers = { view: {}, doc: {}, win: {} };
  const target = (name) => ({
    addEventListener(type, fn) { handlers[name][type] = fn; }, removeEventListener() {},
  });
  const doc = target('doc');
  const view = { ...target('view'), ownerDocument: doc, contains: () => true, querySelector: () => ({ hidden: false }) };
  const pressed = [];
  const controller = { state: {}, look: () => ({ item: null }), main: () => pressed.push('main'), undoSend: () => pressed.push('undo-send') };
  listen({ view, win: target('win'), controller, session: { asking: () => false }, narrow: { ...target('win'), matches: false }, paint: () => {}, typed: () => {}, shownId: () => 'a', composing: () => {} });
  const button = (act) => ({ dataset: { act, id: 'a' }, matches: () => false, closest(sel) { return /button|data-act/.test(sel) ? this : null; } });
  return { handlers, pressed, button };
}

test('1: a held Enter does not press the focused button again and again', () => {
  const t = wired();
  let stopped = 0;
  t.handlers.doc.keydown({ key: 'Enter', repeat: true, target: t.button('main'), preventDefault: () => { stopped += 1; } });
  assert.equal(stopped, 1);
});

test('1: the second click of a double click on Send does not take it back', () => {
  const t = wired();
  const undo = t.button('undo-send');
  t.handlers.view.click({ target: undo, detail: 2 });
  assert.deepEqual(t.pressed, []);
  const later = wired(); // a single, meant press
  later.handlers.view.click({ target: later.button('undo-send'), detail: 1 });
  assert.deepEqual(later.pressed, ['undo-send']);
});

// ---------------------------------------------------------------- 2, 3: what goes out, and when

test('2: a reply the server holds as sending is shown as stored, whatever this tab had typed', async () => {
  const t = await openScreen({ rows: [row('a', 'question', { status: 'sending', needsCheck: true, draft_reply: 'The stored words' })] });
  t.session.drafts.set('a', 'What this tab typed');
  assert.equal(t.ctl.textOf(t.ctl.look().item), 'The stored words');
});

test('3: a phone that slept does not send hours later', async () => {
  const t = await openScreen();
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  t.clock.sleepFor(3 * 3_600_000);
  await t.clock.tick(0);
  assert.equal(t.server.writes().length, 0);
  assert.equal(t.chosen(), 'a');
  assert.match(t.ctl.state.strip.text, /Not sent: the page was asleep/);
});

test('11: a reply whose request is out still counts as unfinished, so closing the tab warns', async () => {
  let done;
  const t = await openScreen({ answers: { 'PUT /api/comments/a': () => new Promise((r) => { done = r; }) } });
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  await t.clock.tick(SEND_DELAY_MS);
  assert.deepEqual(t.session.flow.unfinished(), ['a']);
  done({});
});

// ---------------------------------------------------------------- 5 to 8: nothing gets out of reach

test('5: "Neither" tells the server none, and no text changes', async () => {
  const t = await openScreen({ answers: { 'GET /api/ai/compare/plan?task=comments&target=a': { canRun: true }, 'POST /api/ai/compare': { runId: 'run1' }, 'GET /api/ai/compare/run1': { status: 'ready', entries: [{ label: 'A', preview: { reply: 'One' } }, { label: 'B', preview: { reply: 'Two' } }] } } });
  await t.ctl.openCompare('a');
  const started = t.ctl.startCompare();
  await t.clock.tick(5_000);
  await started;
  await t.ctl.pickCompare('none');
  assert.deepEqual(calls(t, 'POST', '/pick').map((c) => c.body), [{ label: 'none' }]);
  assert.equal(t.session.drafts.get('a'), undefined);
});

test('6: after "slow", a comment the server gives back is in the pile again', async () => {
  const t = await openScreen({ answers: { 'GET /api/jobs/job_12345678': { job: { id: 'job_12345678', status: 'running' } } } });
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  await t.clock.tick(SEND_DELAY_MS + WATCH_MS * (WATCH_TRIES + 2));
  await t.ctl.refresh(); // the job failed meanwhile: the server lists the comment as waiting
  assert.equal(t.ids().includes('a'), true);
});

test('7: a held reply is listed with its words and "Do not send" cancels its job', async () => {
  const held = row('h', 'question', { status: 'approved', sendJob: 'paused', sendJobId: 'job_held0001', draft_reply: 'Hello there' });
  const t = await openScreen({ rows: [row('a', 'question'), held] });
  assert.deepEqual(t.ctl.look().held.map((h) => [h.id, h.name, h.text, h.paused]), [['h', 'Person h', 'Hello there', true]]);
  const out = String(heldView(t.ctl.look().held));
  assert.match(out, /Person h[\s\S]*Hello there[\s\S]*Do not send/);
  await t.ctl.doNotSend('h');
  assert.equal(calls(t, 'POST', '/api/jobs/job_held0001/cancel').length, 1);
  assert.match(t.ctl.state.strip.text, /Not sent/);
});

test('7: board keeps a queued reply out of the pile', () => {
  const board = buildBoard({ rows: [row('q', 'question', { status: 'approved', sendJob: 'queued', sendJobId: 'job_q0000001' })], now: 0 });
  assert.equal(board.items.length, 0);
  assert.equal(board.held.length, 1);
});

test('8: the Undo of Ignore stays when a later send has something to say', async () => {
  const t = await openScreen();
  t.ctl.ignore('a');
  t.ctl.setText('b', 'Yes.');
  t.ctl.select('b');
  t.ctl.main('b');
  await t.clock.tick(SEND_DELAY_MS + WATCH_MS);
  assert.equal(typeof t.ctl.state.aside.undo, 'function');
  assert.match(String(noteView(t.ctl.state.strip, [], t.ctl.state.aside)), /Ignored|ignored[\s\S]*data-act="undo"/);
});

test('8: ignored and copied comments can be found again and put back', async () => {
  const t = await openScreen({ answers: {
    'GET /api/comments?status=ignored': [row('x', 'question', { status: 'ignored' })],
    'GET /api/comments?status=approved': [row('p', 'other', { status: 'approved', source: 'manual_import', draft_reply: 'Copied words' }), row('q', 'other', { status: 'approved' })],
  } });
  await t.ctl.loadAside();
  assert.deepEqual(t.ctl.state.ignored.map((r) => r.id), ['x', 'p']);
  assert.match(String(ignoredView(t.ctl.state.ignored)), /Person x[\s\S]*Put back/);
  await t.ctl.putBack('p');
  await t.ctl.putBack('x');
  assert.deepEqual(calls(t, 'PUT', '/api/comments/p').map((c) => c.body), [{ status: 'drafted' }]);
  assert.deepEqual(calls(t, 'PUT', '/api/comments/x').map((c) => c.body), [{ status: 'new' }]);
});

// ---------------------------------------------------------------- 12, 15, 17, 19

test('12: a standard text that was saved is still said to be standard after a reload', async () => {
  const t = await openScreen({ rows: [row('a', 'question', { status: 'drafted', draft_reply: 'Standard words', standardDraft: true })] });
  assert.equal(t.ctl.isStandard(t.ctl.look().item), true);
  t.ctl.setText('a', 'My own words');
  assert.equal(t.ctl.isStandard(t.ctl.look().item), false);
});

test('15: "Look now" says when some videos could not be read', async () => {
  const t = await openScreen({ answers: { 'POST /api/comments/fetch': { id: 'job_look0001', status: 'succeeded', result: { added: 0, failed: 2 } } } });
  await t.ctl.lookNow();
  assert.match(t.ctl.state.lookNote, /Could not read comments for 2 videos/);
});

test('17: a draft still being written is not asked for a second time after he went away and came back', async () => {
  let done;
  const answers = { 'POST /api/comments/a/draft': () => new Promise((r) => { done = r; }) };
  const first = await openScreen({ answers });
  const running = first.ctl.draft('a');
  first.ctl.destroy();
  const second = await openScreen({ answers, session: first.session, clock: first.clock });
  assert.equal(second.ctl.state.drafting.has('a'), true);
  second.ctl.draft('a');
  assert.equal(calls(second, 'POST', '/draft').length, 0);
  done({ reply: 'Written', method: 'ai:test' });
  await running;
});

test('19: any part left in square brackets stops the reply, and an unsure draft is said', () => {
  assert.equal(replyProblem('The price is [price] per month.', 500)?.kind, 'placeholder');
  assert.equal(replyProblem('Link: [link]', 500)?.kind, 'placeholder');
  assert.equal(replyProblem('All fine.', 500), null);
  const item = buildBoard({ rows: [row('a', 'question')], now: 0 }).items[0];
  assert.match(String(sheetView({ item, text: 'x', unsure: true })), /not sure of the facts/);
});

// ---------------------------------------------------------------- 4, 9, 10: Comment to DM

test('4: a check that skipped some comments still shows who would get the message', () => {
  const out = String(checkView({ skipped: 3, wouldSend: [{ username: 'demo_viewer', text: 'guide please' }], problems: [] }, String));
  assert.match(out, /demo_viewer/);
  assert.match(String(checkView({ skipped: 'Comment to DM is switched off', problems: [] }, String)), /switched off/);
});

const rule = { enabled: 1, every_comment: 0, keywords_json: '["guide"]', message: 'Here it is.\n\nhttps://example.com/g', public_reply: null };

test('9: a rule that is on asks again before it widens', () => {
  const same = formOf(rule);
  assert.equal(asksFirst(same, rule), false);
  assert.equal(asksFirst({ ...same, every: true }, rule), true);
  assert.equal(asksFirst({ ...same, publicReply: 'Check your messages' }, rule), true);
  assert.match(askText({ ...same, publicReply: 'Check your messages' }), /Check your messages/);
});

test('10: an unchanged message goes back as it was, blank line and all', () => {
  assert.equal(ruleOf({ ...formOf(rule), enabled: false }, rule).message, rule.message);
  assert.equal(ruleOf({ ...formOf(rule), message: 'New words' }, rule).message, 'New words\nhttps://example.com/g');
});

// ---------------------------------------------------------------- 13, 18: the other tools

test('13: the lines that did not fit stay in the box', () => {
  assert.equal(leftOver('a\n\nb\nc\nd', 2), 'c\nd');
  assert.equal(leftOver('a\nb', 0), '');
});

test('18: a stranger’s words are shown as a quote, never typed into "What is true"', () => {
  assert.match(String(quoteView('You said it is free')), /<blockquote[\s\S]*You said it is free/);
  assert.match(String(formView()), /name="reason"[^>]*><\/textarea>/);
});

