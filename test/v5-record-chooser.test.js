// UI3 step 6 (parity row 62): Home offers the scripts that wait for his recording, up to eight, each opening the Record screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recordChoices, MAX_CHOICES } from '../public/v5/features/record/chooser.model.js';
import { chooserView } from '../public/v5/features/record/chooser.view.js';

const video = (id, over = {}) => ({ id, title: `Video ${id}`, lang: 'hinglish', state: 'scripted', jobs: [], posts: [], updatedAt: `2026-12-${String(10 + Number(id.slice(1))).padStart(2, '0')}`, editable: false, fromRecording: false, ...over });

test('only scripts that wait for a recording are offered, newest first', () => {
  const list = [video('a1'), video('a2'), video('a3', { state: 'approved' }), video('a4', { state: 'idea' }), video('a5', { fromRecording: true }), video('a6', { state: 'cancelled' })];
  const { rows, total } = recordChoices(list);
  assert.deepEqual(rows.map((r) => r.id), ['a2', 'a1']);
  assert.equal(total, 2);
  assert.equal(rows[0].href, '#/record/a2');
});

test('a script still being written is not offered', () => {
  const writing = video('a1', { jobs: [{ type: 'content.script', status: 'running' }] });
  assert.equal(recordChoices([writing]).total, 0);
});

test('no more than eight rows, and the total says how many wait', () => {
  const many = Array.from({ length: 11 }, (_, i) => video(`b${i}`));
  const { rows, total } = recordChoices(many);
  assert.equal(rows.length, MAX_CHOICES);
  assert.equal(MAX_CHOICES, 8);
  assert.equal(total, 11);
});

test('the list is escaped, each row is a link with a 44 px button, and it says when more wait', () => {
  const list = [video('a1', { title: '<img src=x onerror=alert(1)>' }), ...Array.from({ length: 9 }, (_, i) => video(`b${i}`))];
  const out = String(chooserView(recordChoices(list)));
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /&lt;img/);
  assert.match(out, /Showing 8 of 10/);
  assert.equal((out.match(/class="btn sm" href="#\/record\//g) ?? []).length, 8);
  assert.doesNotMatch(out, /\sstyle=/);
});

test('with nothing waiting it says so and still has no dead end', () => {
  const out = String(chooserView(recordChoices([])));
  assert.match(out, /No script is waiting for your recording yet/);
  assert.match(out, /href="#\/videos"/);
});

test('a title with no text still has a name', () => {
  assert.match(String(chooserView(recordChoices([video('a1', { title: '' })]))), /Untitled video/);
});

test('the Record button keeps its own width: a long title gives way, never the button', () => {
  const css = readFileSync(new URL('../public/v5/css/record.css', import.meta.url), 'utf8');
  const rule = (selector) => css.split(/\r?\n/).find((line) => line.startsWith(`${selector} {`)) ?? '';
  assert.match(rule('.rec-choices li'), /grid-template-columns: minmax\(0, 1fr\) auto;/);
  assert.doesNotMatch(rule('.rec-choose .btn'), /min-width/); // a set min-width let the row squeeze the button below its word
});
