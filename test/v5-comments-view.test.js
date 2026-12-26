// v5 Comments: what each state draws (markup only). Made-up people and words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from '../public/v5/features/comments/comments.model.js';
import { trayView, tabsView, emptyView, failedView, loadingView, noteView, leaveView, moreView, headView } from '../public/v5/features/comments/comments.view.js';
import { sheetView } from '../public/v5/features/comments/sheet.view.js';
import { compareView } from '../public/v5/features/comments/compare.flow.js';
import { homeLine } from '../public/v5/features/comments/comments.waiting.js';
import { pageTitle } from '../public/v5/core/page-title.js';
import { currentPage } from '../public/v5/ui/top-bar.js';
import { row } from './v5-comments-fake.mjs';

const posts = [{ id: 'p1', content_id: 'c1', title: 'Phone tricks', platform: 'youtube', remote_id: 'abcdefgh123' }];
const videos = [{ id: 'c1', coverUrl: '/files/covers/c1.jpg' }];
const itemOf = (category, more = {}, id = 'a') => buildBoard({ rows: [row(id, category, more)], posts, videos, now: Date.parse('2026-12-20T12:00:00Z') }).items[0];
const sheet = (item, more = {}) => String(sheetView({ item, ...more }));
const mains = (markup) => markup.match(/cm-main/g)?.length ?? 0;

test('a new comment: its video print, the link to it, an empty box and one main button that writes', () => {
  const out = sheet(itemOf('question'));
  assert.match(out, /<img src="\/files\/covers\/c1\.jpg" alt=""/);
  assert.match(out, /Open on YouTube/);
  assert.match(out, /Write a reply for me/);
  assert.match(out, /0 of 500 characters/);
  assert.equal(mains(out), 1);
});

test('with a text the button says Send; a pasted one says Copy and why', () => {
  assert.match(sheet(itemOf('question'), { text: 'Yes' }), /data-act="main"[^>]*>Send this reply</);
  const pasted = sheet(itemOf('question', { source: 'manual_import', remote_comment_id: 'manual:1' }), { text: 'Yes' });
  assert.match(pasted, />Copy this reply</);
  assert.match(pasted, /You pasted this comment/);
});

test('platform not connected: which one, a way to Settings, and Copy', () => {
  const out = sheet(itemOf('question'), { text: 'Yes', connected: false });
  assert.match(out, /YouTube is not connected/);
  assert.match(out, /href="#\/settings"/);
  assert.match(out, />Copy this reply</);
});

test('too long and a placeholder left in: said in words, and the button cannot be pressed', () => {
  const long = sheet(itemOf('question'), { text: 'a'.repeat(512) });
  assert.match(long, /Too long by 12\. A reply from this app can have 500 characters\./);
  assert.match(long, /data-act="main"[^>]* disabled/);
  assert.match(sheet(itemOf('question'), { text: 'Short answer: [your answer].' }), /Fill in the part in \[square brackets\]/);
});

test('standard text, a failed send and a written reply that waits are each said', () => {
  const out = sheet(itemOf('question', {}, 'a'), { text: 'x', standard: true, failedWhy: 'No permission.', ready: 'Other words' });
  assert.match(out, /not written by AI/);
  assert.match(out, /No permission\./);
  assert.match(out, /data-act="use-ready"/);
  assert.match(sheet(itemOf('question'), { drafting: true }), /aria-busy="true">Writing…/);
});

test('flagged: one clear sentence, no answer box, no main button', () => {
  const out = sheet(itemOf('spam', { status: 'flagged' }));
  assert.match(out, /looks like spam/);
  assert.doesNotMatch(out, /<textarea/);
  assert.equal(mains(out), 0);
  assert.doesNotMatch(out, /Two versions/);
  assert.match(out, />Ignore</);
  assert.match(sheet(itemOf('sensitive', { status: 'flagged' })), /sensitive comment/);
});

test('the check: two answers, no main button; a reply held as sending cannot be edited or ignored', () => {
  const out = sheet(itemOf('question', { status: 'sending', needsCheck: true, draft_reply: 'Hi' }), { text: 'Hi' });
  assert.match(out, /It is there: mark it sent/);
  assert.match(out, /It is not there: send again/);
  assert.doesNotMatch(out, /data-act="main"/);
  assert.match(out, /<textarea[^>]* readonly/);
  assert.doesNotMatch(out, />Ignore</);
});

test('the eight seconds: the count, Undo as the one button, the box stands still', () => {
  const out = sheet(itemOf('question'), { text: 'Yes', wait: { phase: 'wait', seconds: 8, left: 8000 } });
  assert.match(out, /Sending in 8 s/);
  assert.match(out, /data-act="undo-send"[^>]*>Undo</);
  assert.doesNotMatch(out, /data-act="main"|data-act="ignore"/);
  assert.match(out, /readonly/);
  assert.match(sheet(itemOf('question'), { wait: { phase: 'sending', seconds: 0, left: 0 } }), /Sending now/);
});

test('Hindi, emoji and unknown video: the language is tagged and nothing breaks', () => {
  assert.match(sheet(itemOf('question', { text: 'यह कैसे करें?' })), /class="cm-said" lang="hi"/);
  assert.match(sheet(itemOf('praise', { text: '🔥🔥🔥' })), /🔥🔥🔥/);
  const lost = sheet(itemOf('other', { post_id: 'nope' }));
  assert.match(lost, /Video not known/);
  assert.doesNotMatch(lost, /Open on YouTube/);
  assert.match(sheet(itemOf('other', { post_id: null })), /No video picked/);
});

test('a very long comment is set smaller and can be scrolled by keyboard', () => {
  assert.match(sheet(itemOf('other', { text: 'word '.repeat(300) })), /class="cm-said cm-long"[^>]*tabindex="0"/);
});

test('every word of a comment is escaped', () => {
  const item = itemOf('other', { text: '<img src=x onerror=alert(1)>', author: '"><script>' });
  assert.doesNotMatch(sheet(item, { text: '</textarea><script>' }) + String(trayView([item], { currentId: 'a', limit: 30 })), /<script>|<img src=x|<\/textarea><script/);
});

test('the tray draws in parts and marks the chosen slip; tabs carry their numbers', () => {
  const rows = Array.from({ length: 200 }, (_, i) => row(`m${i}`, 'other'));
  const { items } = buildBoard({ rows, posts, videos, now: 0 });
  const out = String(trayView(items, { currentId: 'm0', limit: 30 }));
  assert.equal(out.match(/class="cm-slip/g).length, 30);
  assert.match(out, /Show 30 more/);
  assert.equal(out.match(/aria-current="true"/g).length, 1);
  assert.match(String(tabsView([{ key: 'all', label: 'All', n: 200, current: true }], { cut: { more: true, total: 208, wrong: 1 } })), /All <b>200\+<\/b>/);
  const kinds = [['question', 195], ['correction', 1], ['praise', 2]].map(([key, n]) => ({ key, label: key, n, current: false }));
  const cutTabs = (cut) => [...String(tabsView(kinds, { cut })).matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(cutTabs({ more: true, total: 208, wrong: 1 }), ['195+', '1', '2+'], 'older ones of a kind may still wait; the server says how many are wrong');
  assert.deepEqual(cutTabs({ more: true, total: 208, wrong: 3 }), ['195+', '1+', '2+']);
  assert.deepEqual(cutTabs({ more: false, total: 190 }), ['195', '1', '2'], 'only flagged ones are missing');
  assert.deepEqual(cutTabs(null), ['195', '1', '2']);
  assert.match(String(trayView([], { currentId: null, limit: 30 })), /Nothing in this group/);
});

test('nothing waits, loading and failed', () => {
  const calm = String(emptyView({ lookedText: '2 h ago', looking: false, note: '', fetchOn: false, missing: ['instagram'], later: 2 }));
  assert.match(calm, /No comments wait for an answer/);
  assert.match(calm, /Last looked 2 h ago\./);
  assert.match(calm, />Look now</);
  assert.match(calm, /2 comments wait in Later/);
  assert.match(calm, /switched off/);
  assert.match(calm, /Instagram is not connected/);
  assert.match(String(emptyView({ lookedText: '', looking: true, note: '', fetchOn: true })), /has not looked.*disabled aria-busy="true">Looking…/s);
  assert.match(String(failedView('No connection')), /role="alert".*No connection.*Try again/s);
  assert.match(String(loadingView()), /Getting your comments/);
});

test('the note strip, the question before leaving, the row of smaller tools', () => {
  const out = String(noteView(null, [{ id: 'b', name: 'Ravi', seconds: 5 }], { text: 'Ignored the comment from Asha.', undo() {} }));
  assert.match(out, /Reply to Ravi: sending in 5 s/);
  assert.match(out, /data-act="undo"/);
  assert.equal(noteView(null, []), '');
  assert.match(String(leaveView()), /role="alertdialog".*Leave, do not send/s);
  assert.doesNotMatch(String(headView({ line: 'x', onWay: { queued: 0, paused: 2 } })), /wait to be sent/, 'held replies are said once, by their own list');
  for (const tool of ['paste', 'corrections', 'dm']) assert.match(String(moreView()), new RegExp(`#/comments\\?view=${tool}`));
});

test('Two versions: cannot, ready, the two drafts and a phone', () => {
  assert.equal(compareView(null), '');
  assert.match(String(compareView({ phase: 'cannot', why: 'Free AI is off.' })), /cannot run now: Free AI is off\./);
  assert.match(String(compareView({ phase: 'ready', summary: '2 AI calls, free.', notice: '' })), /Write two versions/);
  const results = String(compareView({ phase: 'results', entries: [{ label: 'A', preview: { reply: 'One' } }, { label: 'B', preview: null, error: 'quota' }] }));
  assert.match(results, /Use version A/);
  assert.match(results, /could not write a reply: quota\./);
  assert.match(results, />Neither</);
  assert.match(String(compareView({ phase: 'laptop' })), /made on the laptop/);
});

test('the line on Home only when somebody waits; the tab is Results', () => {
  assert.equal(homeLine({ waiting: 0, wrong: 0 }), '');
  assert.equal(homeLine(null), '');
  assert.match(String(homeLine({ waiting: 3, wrong: 1 })), /3 comments wait for an answer\. 1 says something is wrong\..*href="#\/comments">Answer them/s);
  assert.match(String(homeLine({ waiting: 1, wrong: 0 })), /1 comment waits for an answer\..*Answer it/s);
  assert.equal(currentPage('comments'), 'results');
  assert.equal(pageTitle('comments'), 'Comments · AI PopUp');
});

test('during the eight seconds nothing on the sheet offers another text', () => {
  const more = { text: 'Yes', ready: 'Another text', compare: '<div id="cmp">two versions</div>' };
  assert.match(sheet(itemOf('question'), more), /data-act="use-ready"/);
  const out = sheet(itemOf('question'), { ...more, wait: { phase: 'wait', seconds: 8, left: 8000 } });
  assert.doesNotMatch(out, /data-act="use-ready"|id="cmp"|two versions/);
});

test('a failed reading: a short heading, the reason as its own sentence', () => {
  const out = String(failedView('The app is busy'));
  assert.match(out, /<p class="cm-calm-h">Could not get your comments<\/p><p>The app is busy\.<\/p>/);
});

test('after a look the calm page says one thing about it, not two', () => {
  const before = String(emptyView({ lookedText: '', looking: false, note: '', fetchOn: true }));
  assert.match(before, /has not looked for comments yet/);
  const after = String(emptyView({ lookedText: '', looking: false, note: 'No new comments.', fetchOn: true }));
  assert.match(after, /No new comments\./);
  assert.doesNotMatch(after, /has not looked|cm-calm-when/);
});
