// App v5 P1A: the Home model. The preflight band (GET /api/preflight checks -> block rows, then warn rows; nothing when the answer is
// missing or broken), the 6 looks (Paper drawing can be picked by hand, but "Mix looks for me" never uses it), the topic check that
// mirrors POST /api/topics, and the "things need you" line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { preflightRows, LOOKS, MIX_LOOKS, checkTopic, needsText, checksText, isSubmitKey } from '../public/v5/features/home/home.model.js';

test('preflightRows: block rows first, then warn rows; ok checks are not shown', () => {
  const rows = preflightRows({ checks: [
    { id: 'disk', ok: false, level: 'warn', message: 'C: is low', fix: 'Free 2 GB' },
    { id: 'ffmpeg', ok: true, level: 'ok', message: 'FFmpeg found', fix: '' },
    { id: 'kaggle', ok: false, level: 'block', message: 'Kaggle hours are used up', fix: 'Wait for Monday' },
  ] });
  assert.deepEqual(rows.map((r) => [r.id, r.level]), [['kaggle', 'block'], ['disk', 'warn']]);
  assert.deepEqual({ ...rows[1] }, { id: 'disk', level: 'warn', message: 'C: is low', fix: 'Free 2 GB' });
  assert.ok(Object.isFrozen(rows) && Object.isFrozen(rows[0]));
});

test('preflightRows: no endpoint, a failed read or a broken answer gives no rows (the band is hidden)', () => {
  for (const bad of [null, undefined, {}, { checks: 'x' }, { checks: [null, 7, { level: 'odd', message: 'x' }] }, 'html']) {
    assert.deepEqual(preflightRows(bad), [], JSON.stringify(bad));
  }
});

test('preflightRows: text fields are strings, a missing fix is empty', () => {
  const [row] = preflightRows({ checks: [{ id: 3, level: 'block', message: 12 }] });
  assert.deepEqual({ ...row }, { id: '3', level: 'block', message: '12', fix: '' });
});

test('LOOKS: the 6 looks in the agreed order, each with a tag colour and what it is best for', () => {
  assert.deepEqual(LOOKS.map((l) => l.label), ['Your face', '3D', 'Real screen', 'Paper drawing', 'AI clip', 'Text card']);
  for (const look of LOOKS) {
    assert.ok(look.key && look.use && look.tag.startsWith('t-'), look.key);
    assert.ok(Object.isFrozen(look));
  }
  assert.ok(Object.isFrozen(LOOKS));
});

test('every look with a still has its bundled picture under public/v5/looks, each under 80 KB', () => {
  for (const look of LOOKS.filter((l) => l.still)) {
    const file = path.resolve('public/v5/looks', look.still);
    assert.ok(fs.existsSync(file), look.still);
    assert.ok(fs.statSync(file).size < 80_000, `${look.still}: ${fs.statSync(file).size} bytes`);
  }
  assert.equal(LOOKS.find((l) => l.key === 'text').still, null, 'the text card is drawn by the page');
});

test('MIX_LOOKS: "Mix looks for me" leaves Paper drawing out; it is still a look he can pick by hand', () => {
  assert.ok(LOOKS.some((l) => l.key === 'riso'));
  assert.ok(!MIX_LOOKS.some((l) => l.key === 'riso'));
  assert.equal(MIX_LOOKS.length, LOOKS.length - 1);
  assert.ok(Object.isFrozen(MIX_LOOKS));
});

test('checkTopic mirrors the server: 5 to 120 characters after trimming', () => {
  assert.deepEqual(checkTopic('  Gemini free tricks  '), { ok: true, title: 'Gemini free tricks', error: '' });
  assert.equal(checkTopic('abcd').ok, false);
  assert.match(checkTopic('').error, /5/);
  assert.equal(checkTopic('x'.repeat(120)).ok, true);
  assert.equal(checkTopic('x'.repeat(121)).ok, false);
  assert.equal(checkTopic(undefined).ok, false);
});

test('needsText: plain English, nothing when no rows', () => {
  assert.equal(needsText(0), '');
  assert.equal(needsText(1), '1 thing needs you');
  assert.equal(needsText(3), '3 things need you');
});

test('checksText: a hook score has no number yet, so it reads "N of M checks"', () => {
  assert.equal(checksText(4, 5), '4 of 5 checks');
  assert.equal(checksText(1, 1), '1 of 1 check');
  assert.equal(checksText(null, 5), '');
});

test('isSubmitKey: Enter submits, but not with Shift and not while an IME is composing a word', () => {
  assert.equal(isSubmitKey({ key: 'Enter', shiftKey: false, isComposing: false }), true);
  assert.equal(isSubmitKey({ key: 'Enter' }), true);
  assert.equal(isSubmitKey({ key: 'Enter', shiftKey: true }), false);
  assert.equal(isSubmitKey({ key: 'Enter', isComposing: true }), false);
  assert.equal(isSubmitKey({ key: 'a' }), false);
});
