// Pure helpers for the screen-tutorial panel: no browser / DOM needed.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/screen-panel.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { screenSummary, formatSpan, kindName, parseAlwaysBlur } from '../public/js/views/screen-panel-text.js';

// ── screenSummary: state strings before screen is available ─────────────────

test('screenSummary: none returns not-scanned text', () => {
  assert.equal(screenSummary(null, 'none'), 'Not scanned yet');
});

test('screenSummary: queued returns scanning text', () => {
  assert.equal(screenSummary(null, 'queued'), 'Scanning…');
});

test('screenSummary: running returns scanning text', () => {
  assert.equal(screenSummary(null, 'running'), 'Scanning…');
});

test('screenSummary: failed with no screen returns generic error', () => {
  const s = screenSummary(null, 'failed');
  assert.match(s, /Could not scan/);
  assert.doesNotMatch(s, /Windows OCR/);
});

// ── screenSummary: done state — privacy status ───────────────────────────────

const base = { camera: { stabilized: false }, idle: { seconds: 0 }, clean: null, cursor: null };

test('screenSummary: done + no_ocr status mentions Windows OCR', () => {
  const screen = { ...base, privacy: { status: 'no_ocr', frames: 0, items: [] } };
  assert.match(screenSummary(screen, 'done'), /Windows OCR missing/);
});

test('screenSummary: done + failed status does not mention OCR', () => {
  const screen = { ...base, privacy: { status: 'failed', frames: 0, items: [] } };
  const s = screenSummary(screen, 'done');
  assert.match(s, /Could not scan/);
  assert.doesNotMatch(s, /Windows OCR/);
});

test('screenSummary: done + off status notes blur is off', () => {
  const screen = { ...base, privacy: { status: 'off', frames: 3, items: [
    { id: 'p1', kind: 'email', label: 'g•••@gmail.com', t0: 1, t1: 3, keep: false },
  ] } };
  const s = screenSummary(screen, 'done');
  assert.match(s, /blur.*off/i);
});

test('screenSummary: done + ok + no items returns nothing-private text', () => {
  const screen = { ...base, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.match(screenSummary(screen, 'done'), /Nothing private/);
});

test('screenSummary: done + ok + blurred items counts by kind', () => {
  const screen = { ...base, privacy: { status: 'ok', frames: 5, items: [
    { id: 'p1', kind: 'email', label: 'a', t0: 1, t1: 3, keep: false },
    { id: 'p2', kind: 'email', label: 'b', t0: 2, t1: 4, keep: false },
    { id: 'p3', kind: 'phone', label: 'c', t0: 5, t1: 7, keep: false },
  ] } };
  const s = screenSummary(screen, 'done');
  assert.match(s, /3 private detail/);
  assert.match(s, /2 email/);
  assert.match(s, /1 phone/);
});

test('screenSummary: kept items are excluded from blurred count', () => {
  const screen = { ...base, privacy: { status: 'ok', frames: 5, items: [
    { id: 'p1', kind: 'email', label: 'a', t0: 1, t1: 3, keep: false },
    { id: 'p2', kind: 'phone', label: 'b', t0: 5, t1: 7, keep: true },
  ] } };
  const s = screenSummary(screen, 'done');
  assert.match(s, /1 private detail/);
  assert.doesNotMatch(s, /2 private/);
});

test('screenSummary: partial status adds coverage note', () => {
  const screen = { ...base, privacy: { status: 'partial', frames: 3, items: [] } };
  const s = screenSummary(screen, 'done');
  assert.match(s, /first 15 min/);
});

// ── screenSummary: done state — extra details ────────────────────────────────

test('screenSummary: stabilized camera adds steadied', () => {
  const screen = { ...base, camera: { stabilized: true }, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.match(screenSummary(screen, 'done'), /steadied/);
});

test('screenSummary: no camera stabilization omits steadied', () => {
  const screen = { ...base, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.doesNotMatch(screenSummary(screen, 'done'), /steadied/);
});

test('screenSummary: idle seconds adds loading line', () => {
  const screen = { ...base, idle: { seconds: 4.2 }, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.match(screenSummary(screen, 'done'), /4\.2 s sped through/);
});

test('screenSummary: zero idle seconds omits loading line', () => {
  const screen = { ...base, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.doesNotMatch(screenSummary(screen, 'done'), /sped through/);
});

test('screenSummary: cursor clicks plural', () => {
  const screen = { ...base, cursor: { clicks: 12 }, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.match(screenSummary(screen, 'done'), /12 clicks for zoom/);
});

test('screenSummary: cursor single click singular', () => {
  const screen = { ...base, cursor: { clicks: 1 }, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.match(screenSummary(screen, 'done'), /1 click for zoom/);
});

test('screenSummary: no cursor omits zoom line', () => {
  const screen = { ...base, privacy: { status: 'ok', frames: 5, items: [] } };
  assert.doesNotMatch(screenSummary(screen, 'done'), /zoom/);
});

test('screenSummary: full line with all parts uses middot separator', () => {
  const screen = {
    privacy: { status: 'ok', frames: 5, items: [
      { id: 'p1', kind: 'email', label: 'a', t0: 1, t1: 3, keep: false },
    ] },
    camera: { stabilized: true },
    idle: { seconds: 3.0 },
    clean: { blurred: 1, stabilized: true },
    cursor: { clicks: 5 },
  };
  const s = screenSummary(screen, 'done');
  assert.match(s, /·/); // · separator
  assert.match(s, /steadied/);
  assert.match(s, /3\.0 s sped through/);
  assert.match(s, /5 clicks for zoom/);
});

// ── formatSpan ───────────────────────────────────────────────────────────────

test('formatSpan: 0 to 3 seconds', () => {
  assert.equal(formatSpan(0, 3), '0:00–0:03');
});

test('formatSpan: crosses a minute', () => {
  assert.equal(formatSpan(61, 65.5), '1:01–1:05');
});

test('formatSpan: fractional seconds are floored', () => {
  assert.equal(formatSpan(1.25, 4.75), '0:01–0:04');
});

test('formatSpan: same-minute span', () => {
  assert.equal(formatSpan(90, 95), '1:30–1:35');
});

// ── kindName ─────────────────────────────────────────────────────────────────

test('kindName: all eleven kinds return friendly labels', () => {
  const cases = [
    ['email', 'email'],
    ['upi', 'UPI ID'],
    ['phone', 'phone'],
    ['otp', 'OTP'],
    ['card', 'card number'],
    ['aadhaar', 'Aadhaar'],
    ['pan', 'PAN'],
    ['bank', 'bank number'],
    ['secret', 'secret'],
    ['link', 'link'],
    ['phrase', 'phrase'],
    ['chat_list', 'chat list'],
  ];
  for (const [kind, expected] of cases) {
    assert.equal(kindName(kind), expected, `kindName('${kind}')`);
  }
});

// ── parseAlwaysBlur ───────────────────────────────────────────────────────────

test('parseAlwaysBlur: empty string returns empty entries, no error', () => {
  const { entries, error } = parseAlwaysBlur('');
  assert.deepEqual(entries, []);
  assert.equal(error, null);
});

test('parseAlwaysBlur: trims whitespace from each entry', () => {
  const { entries } = parseAlwaysBlur('  hello  \n  world  ');
  assert.deepEqual(entries, ['hello', 'world']);
});

test('parseAlwaysBlur: drops blank lines', () => {
  const { entries } = parseAlwaysBlur('hello\n\n\nworld\n');
  assert.deepEqual(entries, ['hello', 'world']);
});

test('parseAlwaysBlur: deduplicates entries (case-sensitive)', () => {
  const { entries } = parseAlwaysBlur('hello\nhello\nHello\nworld');
  assert.deepEqual(entries, ['hello', 'Hello', 'world']);
});

test('parseAlwaysBlur: caps at 20 entries', () => {
  const text = Array.from({ length: 25 }, (_, i) => `word${i}`).join('\n');
  const { entries } = parseAlwaysBlur(text);
  assert.equal(entries.length, 20);
  assert.equal(entries[0], 'word0');
  assert.equal(entries[19], 'word19');
});

test('parseAlwaysBlur: rejects entries shorter than 2 chars and reports error', () => {
  const { entries, error } = parseAlwaysBlur('a\nhello');
  assert.deepEqual(entries, ['hello']);
  assert.ok(error, 'should have an error message');
});

test('parseAlwaysBlur: rejects entries longer than 60 chars and reports error', () => {
  const long = 'x'.repeat(61);
  const { entries, error } = parseAlwaysBlur(`hello\n${long}`);
  assert.deepEqual(entries, ['hello']);
  assert.ok(error, 'should have an error message');
});

test('parseAlwaysBlur: exactly 2-char entry is kept', () => {
  const { entries } = parseAlwaysBlur('ab\nhello');
  assert.deepEqual(entries, ['ab', 'hello']);
});

test('parseAlwaysBlur: exactly 60-char entry is kept', () => {
  const sixty = 'x'.repeat(60);
  const { entries } = parseAlwaysBlur(`${sixty}\nhello`);
  assert.deepEqual(entries, [sixty, 'hello']);
});

test('parseAlwaysBlur: no error when all entries are valid', () => {
  const { error } = parseAlwaysBlur('hello\nworld\ntest');
  assert.equal(error, null);
});

test('parseAlwaysBlur: only whitespace-only lines returns empty', () => {
  const { entries, error } = parseAlwaysBlur('   \n\t\n  ');
  assert.deepEqual(entries, []);
  assert.equal(error, null);
});
