// App v5 P1B (PR B5): the Home board's Scripts column links into the Script screen. A video that starts from his recording
// (Edit can open it) keeps its Edit link: it has no script to show here. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boardView } from '../public/v5/features/home/home.view.js';

const row = (over = {}) => ({ id: 'cnt_1', title: 'A script', lang: '', coverUrl: null, stage: 'record', note: 'Script ready', tone: '', editable: false, ...over });
const board = (key, rows) => ({ total: rows.length, searching: false, columns: [{ key, label: key, count: rows.length, hidden: 0, rows }] });

test('a video in the Scripts column links to its Script screen; the id is encoded', () => {
  const out = String(boardView(board('scripts', [row({ id: 'cnt_a&1' })])));
  assert.match(out, /<a class="vl" href="#\/script\/cnt_a%261">A script<\/a>/);
});

test('an idea that has no script yet also opens the Script screen (it says "No script yet" with a Write button)', () => {
  const out = String(boardView(board('scripts', [row({ stage: 'idea', note: 'Waiting for a script' })])));
  assert.match(out, /href="#\/script\/cnt_1"/);
});

test('a Scripts column video that Edit can open (his recording) keeps its Edit link', () => {
  const out = String(boardView(board('scripts', [row({ editable: true })])));
  assert.match(out, /href="#\/edit\/cnt_1"/);
  assert.doesNotMatch(out, /#\/script\//);
});

// W3.2 S3: a Posted video opens its Post screen too, where its posts' states are shown.
test('the other columns: Ready and Posted link to Post', () => {
  assert.match(String(boardView(board('ready', [row({ stage: 'ready' })]))), /href="#\/post\/cnt_1"/);
  assert.match(String(boardView(board('posted', [row({ stage: 'live' })]))), /<a class="vl go" href="#\/post\/cnt_1">/);
});

test('Being made links to the Make screen (P1D D8); a video from his recording keeps its Edit link', () => {
  assert.match(String(boardView(board('making', [row({ id: 'cnt_a&1', stage: 'editing' })]))), /<a class="vl" href="#\/make\/cnt_a%261">A script<\/a>/);
  assert.match(String(boardView(board('making', [row({ stage: 'editing', editable: true })]))), /href="#\/make\/cnt_1"/, 'a lines video from a script: Make');
  const rec = String(boardView(board('making', [row({ stage: 'editing', editable: true, fromRecording: true })])));
  assert.match(rec, /href="#\/edit\/cnt_1"/);
  assert.doesNotMatch(rec, /#\/make\//);
});

// W3.2 S4: a video waiting for review opens the Review screen; its Edit or Make link stays as a second, smaller link.
test('a video in review links to Review, with its Make or Edit link beside it', () => {
  const made = String(boardView(board('making', [row({ stage: 'review' })])));
  assert.match(made, /<a class="vl" href="#\/review\/cnt_1">A script<\/a>/);
  assert.match(made, /<a class="vl2" href="#\/make\/cnt_1">Make<\/a>/);
  const rec = String(boardView(board('making', [row({ stage: 'review', fromRecording: true })])));
  assert.match(rec, /<a class="vl2" href="#\/edit\/cnt_1">Edit<\/a>/);
  const editing = String(boardView(board('making', [row({ stage: 'editing' })])));
  assert.doesNotMatch(editing, /#\/review\/|class="vl2"/);
});
