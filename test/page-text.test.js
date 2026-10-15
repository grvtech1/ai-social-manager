// The text layer of a captured web page: finding the line a video highlights, the boxes it covers,
// private details to blur, and the cookie buttons that decline (src/media/page-text.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normToken, tokensOf, findPhrase, lineRects, piiBoxes, isRejectLabel, wordAt, wordsText } from '../src/media/page-text.js';

// [text, x, y, w, h, block] in CSS px of the captured region.
const W = (text, x, y, w = text.length * 9, h = 20, block = 0) => [text, x, y, w, h, block];

test('normToken: quotes, dashes, case, edge punctuation and width are normalised; inner marks stay', () => {
  assert.equal(normToken('“Hello,”'), 'hello');
  assert.equal(normToken('can’t'), "can't");
  assert.equal(normToken('Real-Time'), 'real-time');
  assert.equal(normToken('Oct.'), 'oct');
  assert.equal(normToken('(8477)'), '8477');
  assert.equal(normToken('$20K'), '$20k');
  assert.equal(normToken('ＡＩ'), 'ai'); // full-width letters (NFKC)
  assert.equal(normToken('—'), '');
  assert.equal(normToken('...'), '');
  assert.equal(normToken('U.S.'), 'u.s');
});

test('tokensOf: a phrase becomes its comparable words (punctuation-only pieces dropped)', () => {
  assert.deepEqual(tokensOf('The tip — flagged as “spam”.'), ['the', 'tip', 'flagged', 'as', 'spam']);
  assert.deepEqual(tokensOf('   '), []);
});

test('findPhrase: matches across a line break and returns one box per line', () => {
  const words = [
    W('The', 10, 100), W('tip', 50, 100), W('was', 90, 100), W('flagged', 130, 100),
    W('as', 10, 128), W('spam', 40, 128), W('and', 90, 128),
  ];
  const hit = findPhrase(words, 'tip was flagged as spam');
  assert.ok(hit);
  assert.equal(hit.start, 1);
  assert.equal(hit.end, 6);
  assert.equal(hit.rects.length, 2);
  assert.deepEqual(hit.rects[0], [50, 100, 130 + 7 * 9 - 50, 20]);
  assert.deepEqual(hit.rects[1], [10, 128, 40 + 4 * 9 - 10, 20]);
});

test('findPhrase: curly quotes, case and trailing punctuation do not stop a match', () => {
  const words = [W('Police', 0, 0), W('called', 70, 0), W('it', 140, 0), W('“unacceptable”,', 170, 0)];
  const hit = findPhrase(words, 'police called it "Unacceptable"');
  assert.ok(hit);
  assert.equal(hit.start, 0);
  assert.equal(hit.end, 4);
});

test('findPhrase: a repeated phrase picks the occurrence nearest `near`, else the first', () => {
  const words = [W('form', 0, 0), W('submit', 50, 0), W('x', 0, 40), W('form', 0, 80), W('submit', 50, 80)];
  assert.equal(findPhrase(words, 'form submit').start, 0);
  assert.equal(findPhrase(words, 'form submit', { near: 3 }).start, 3);
});

test('findPhrase: nothing found, or an empty phrase, gives null', () => {
  const words = [W('alpha', 0, 0), W('beta', 60, 0)];
  assert.equal(findPhrase(words, 'beta alpha'), null);
  assert.equal(findPhrase(words, ' — '), null);
  assert.equal(findPhrase([], 'alpha'), null);
});

test('findPhrase: reports the block (paragraph) the phrase sits in, for framing the whole column', () => {
  const words = [W('a', 10, 10, 9, 20, 2), W('b', 30, 10, 9, 20, 2)];
  const blocks = [[0, 0, 10, 10], [0, 0, 10, 10], [5, 5, 700, 300]];
  assert.deepEqual(findPhrase(words, 'a b', { blocks }).block, [5, 5, 700, 300]);
  assert.equal(findPhrase(words, 'a b').block, null);
});

test('lineRects: words on one line merge; a new line starts a new box', () => {
  const words = [W('one', 0, 0, 30, 20), W('two', 40, 2, 30, 18), W('three', 0, 26, 50, 20)];
  assert.deepEqual(lineRects(words, 0, 3), [[0, 0, 70, 20], [0, 26, 50, 20]]);
});

test('piiBoxes: emails and phone numbers (10+ digits, across tokens) are found; years and codes are not', () => {
  const words = [
    W('Mail', 0, 0), W('tips@phillypolice.com', 50, 0, 200),
    W('Call', 0, 30), W('215-686-3334', 50, 30, 110),
    W('or', 0, 60), W('+91', 30, 60, 30), W('98765', 70, 60, 50), W('43210', 130, 60, 50),
    W('In', 0, 90), W('2026', 30, 90, 40), W('code', 80, 90), W('215-686-TIPS', 130, 90, 110),
  ];
  const boxes = piiBoxes(words);
  assert.equal(boxes.length, 3);
  assert.deepEqual(boxes[0], [50, 0, 200, 20, 'email']);
  assert.deepEqual(boxes[1], [50, 30, 110, 20, 'phone']);
  assert.deepEqual(boxes[2], [30, 60, 150, 20, 'phone']);
});

test('piiBoxes: an email or number in brackets or quotes, after a label, and an IP address are found too', () => {
  // 15 Oct security review: a reporter's "(jane@example.com)" was left readable.
  const hidden = ['(jane@example.com)', '<jane@example.com>', '"jane@example.com"', 'jane@example.com),', 'Email:jane@example.com', 'mailto=jane@example.com', 'Phone:+919876543210', 'Mob.9876543210', '(9876543210)', '203.0.113.7', '[192.168.1.20]'];
  for (const text of hidden) assert.equal(piiBoxes([W(text, 10, 10, 200)]).length, 1, text);
  for (const text of ['v2.0', '1.2.3', '₹1,499', '2025-26', '(2026)', 'Email:', '999.1.1.1']) assert.deepEqual(piiBoxes([W(text, 10, 10, 200)]), [], text);
  assert.equal(piiBoxes([W('203.0.113.7', 10, 10, 120)])[0][4], 'ip');
});

test('isRejectLabel: a page cannot stall the capture with a huge label', () => {
  const t0 = Date.now();
  assert.equal(isRejectLabel(`Reject all${'.'.repeat(200_000)}x`), false);
  assert.equal(isRejectLabel(`${' '.repeat(100_000)}Reject`), false);
  assert.ok(Date.now() - t0 < 50, `took ${Date.now() - t0} ms`);
});

test('isRejectLabel: only buttons that decline (the privacy-preserving choice)', () => {
  for (const yes of ['Reject all cookies', 'Reject', 'REJECT ALL', 'Decline', 'Decline all', 'Only necessary', 'Necessary only', 'Don’t accept', "Don't Accept", 'Deny', 'Refuse all', 'Reject non-essential', 'Use necessary cookies only']) {
    assert.equal(isRejectLabel(yes), true, yes);
  }
  for (const no of ['Accept all', 'Accept', 'Customize cookie settings', 'Manage preferences', 'OK', 'I agree', 'Reject all and subscribe for ₹99', '']) {
    assert.equal(isRejectLabel(no), false, no);
  }
});

test('wordAt: the word under a click, else the nearest one on that line', () => {
  const words = [W('alpha', 0, 0, 50, 20), W('beta', 60, 0, 40, 20), W('gamma', 0, 30, 60, 20)];
  assert.equal(wordAt(words, 70, 10), 1);
  assert.equal(wordAt(words, 105, 12), 1); // just right of "beta"
  assert.equal(wordAt(words, 5, 45), 2);
  assert.equal(wordAt([], 5, 5), -1);
});

test('wordsText: the page words between two indexes, as one line of text', () => {
  const words = [W('The', 0, 0), W('tip,', 40, 0), W('filed', 0, 30), W('July', 50, 30)];
  assert.equal(wordsText(words, 1, 3), 'tip, filed');
  assert.equal(wordsText(words, 2, 1), '');
});
