// Record before the first take (the slip) and the sheet to print: the models and views with made-up data. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BEFORE, SHEET } from '../public/v5/strings/en.record-before.js';
import { beforeModel, lineIndex } from '../public/v5/features/record/before.model.js';
import { beforeView } from '../public/v5/features/record/before.view.js';
import { cardView } from '../public/v5/features/record/card.view.js';

const detail = { version: { package: { scenes: [{ id: 'hook', narration: 'A made up first line.' }, { id: 'gap', narration: ' ' }, { id: 'ctx', narration: 'Let us delve into it / today.' }] } } };
const verdicts = (...warn) => ({ verdicts: ['hook.formula', 'hook.first_frame', 'title.keyword'].map((id) => ({ id, status: warn.includes(id) ? 'warn' : 'pass', hint: 'SERVER SENTENCE', detail: 'SERVER SENTENCE' })) });
const written = { line: 'delve into', phrase: 'delve into', fix: 'SERVER SENTENCE' };
const rhythm = { line: 'narration rhythm (spread 0.10)', phrase: 'Every sentence is 4–5 words', fix: 'SERVER SENTENCE' };
const none = { warnings: [] };

test('at most three things, in own words, the written line named by its number', () => {
  const model = beforeModel({ detail, hooks: verdicts('hook.formula', 'hook.first_frame', 'title.keyword'), quality: { warnings: [rhythm, written] } });
  assert.deepEqual(model.items.map((i) => i.what), [BEFORE.opening, BEFORE.written, BEFORE.noWord]);
  assert.equal(model.items[1].quote, 'Line 2: “delve into”');
  const html = beforeView({ id: 'v1', model, first: true, sheet: 'ready' });
  assert.doesNotMatch(html, /SERVER SENTENCE|score/i);
  assert.equal(html.match(/href="#\/script\/v1"/g).length, 3);
  assert.match(html, /data-before="print"/);
});

test('a phrase in no line he reads is not listed; the even rhythm is said when it is all there is', () => {
  const elsewhere = { line: 'game changer', phrase: 'game changer', fix: 'x' };
  assert.deepEqual(beforeModel({ detail, hooks: verdicts(), quality: { warnings: [elsewhere] } }).items, []);
  assert.deepEqual(beforeModel({ detail, hooks: verdicts(), quality: { warnings: [rhythm] } }).items.map((i) => i.what), [BEFORE.even]);
});

test('a line with no verb at its end is called a line that stops short', () => {
  const stops = { line: 'A made up first line.', phrase: 'A made up first line.', fix: 'line ends without a verb — end on hai' };
  assert.equal(beforeModel({ detail, hooks: verdicts(), quality: { warnings: [stops] } }).items[0].what, BEFORE.stops);
});

test('nothing to change is one line; a check that could not be read or a video with no script says nothing', () => {
  const clean = beforeModel({ detail, hooks: verdicts(), quality: none });
  assert.match(beforeView({ id: 'v1', model: clean, first: true, sheet: 'reading' }), new RegExp(BEFORE.nothing));
  assert.equal(beforeModel({ detail, hooks: null, quality: none }), null);
  assert.equal(beforeModel({ detail: { version: { package: { scenes: [] } } }, hooks: verdicts(), quality: none }), null);
});

test('after the first take the slip is gone and the sheet stays', () => {
  const model = beforeModel({ detail, hooks: verdicts('hook.formula'), quality: none });
  const html = beforeView({ id: 'v1', model, first: false, sheet: 'ready' });
  assert.doesNotMatch(html, /rec-before-slip/);
  assert.match(html, /data-before="print"/);
  assert.match(beforeView({ id: 'v1', model: null, first: true, sheet: 'failed' }), /data-before="retry"/);
});

test('the line asked for is counted among the lines Record shows', () => {
  assert.equal(lineIndex(detail, 'ctx'), 1);
  assert.equal(lineIndex(detail, 'nope'), -1);
  assert.equal(lineIndex(detail, undefined), -1);
});

test('the sheet holds each line, how to say it, what to keep, what is seen and the seconds', () => {
  const card = {
    title: 'A made up title', seconds: 31, fbCut: { needed: true },
    checklist: [{ id: 'light', text: 'SERVER' }, { id: 'exact', text: 'SERVER' }, { id: 'new', text: 'A new check from the server' }],
    shots: [{ n: 1, energy: 'high', pace: 'slow', tone: 'warm', cue: '*Hello* there // friend', facts: ['40%'], quote: { text: 'Forty in a hundred', publisher: 'Example News' }, unproven: ['2 days'], screen: 'Your face', seconds: 4.4, exact: true, inFbCut: true }],
  };
  const html = cardView(card);
  for (const part of ['A made up title', '<u>Hello</u>', '//', '40%', 'Example News', '2 days', 'Your face', '4 s', 'strong, slow, warm', SHEET.fb, SHEET.checklist.light, SHEET.checklist.exact, 'A new check from the server']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes('SERVER'));
  assert.doesNotMatch(cardView({ ...card, shots: [{ ...card.shots[0], exact: false, facts: [] }] }), /keep those words/);
  assert.equal(cardView(null), '');
  assert.doesNotMatch(cardView({ ...card, title: '<img src=x>' }), /<img/);
});
