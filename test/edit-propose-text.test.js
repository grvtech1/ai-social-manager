// R5 P3a: the text rules of the proposal core (src/content/edit-propose/text.js) — what may reach the model, what a reason may hold.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-text.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlainCaption, isSpellingOnly, plainText, scrub, unsafeKind } from '../src/content/edit-propose/text.js';

test('unsafeKind names markup, links, emails, paths and tokens', () => {
  const cases = [
    ['markup', '<script>alert(1)</script>'],
    ['markup', 'nice <img src=x onerror=alert(1)>'],
    ['markup', 'closing </b> tag'],
    ['markup', 'comment <!-- x -->'],
    ['markup', 'encoded &lt;b&gt; tag'],
    ['markup', 'numeric &#60;script&#62;'],
    ['link', 'see https://evil.example/x'],
    ['link', 'go to www.example.com now'],
    ['link', 'javascript:alert(1)'],
    ['link', 'open evil.com/path'],
    ['link', '\uFF48\uFF54\uFF54\uFF50\uFF53\uFF1A//evil.example'],
    ['email', 'mail me at someone@example.org please'],
    ['path', 'see C:\\Users\\someone\\secret.txt'],
    ['path', 'forward c:/Users/x/y.mp4'],
    ['path', 'share \\\\server\\share\\x'],
    ['path', 'read /etc/passwd now'],
    ['path', 'open ~/notes.txt'],
    ['path', 'use ../../x'],
    ['token', 'key sk-abcdef1234567890ABCD'],
    ['token', 'key AIzaSyA-1234567890abcdefghij'],
    ['token', `blob ${'A1b2'.repeat(12)}`],
  ];
  for (const [kind, text] of cases) assert.equal(unsafeKind(text), kind, text);
});

test('unsafeKind leaves ordinary reasons alone', () => {
  for (const text of ['Repeated word', 'Gemni -> Gemini', 'cut 0:12.4-0:13.1', 'filler and/or pause', 'a < b and c > d', 'Q&A part', "fix 'teh' to 'the'", 'Node.js tips', 'cuts 0.7 s', '']) {
    assert.equal(unsafeKind(text), null, text);
  }
  assert.equal(unsafeKind(undefined), null);
  assert.equal(unsafeKind(42), null);
});

test('scrub removes what must never reach a model and tidies the rest', () => {
  const dirty = 'Mail  a@b.co\tand https://x.example/y or C:\\Users\\Me\\f.mp4 key sk-abcdef1234567890ABCD end';
  const clean = scrub(dirty, 400);
  for (const bad of ['a@b.co', 'https://', 'C:\\Users', 'sk-abcdef']) assert.ok(!clean.includes(bad), `${bad} left in: ${clean}`);
  assert.match(clean, /\[removed\]/);
  assert.equal(scrub('a\u0000b\u202Ec\u200Bd', 50), 'abcd');
  assert.equal(scrub('  many \n\n   spaces   here ', 50), 'many spaces here');
  assert.equal(scrub('word '.repeat(100), 40).length, 40);
  assert.equal(scrub('x'.repeat(500), 40), '[removed]', 'one 500-letter run is token-like and goes');
  assert.equal(scrub(null, 10), '');
  assert.equal(scrub({ a: 1 }, 10), '');
});

test('plainText gives plain text only', () => {
  assert.equal(plainText('Fix <b>this</b> now', 100), 'Fix this now');
  assert.equal(plainText('<script>alert(1)</script>', 100), 'alert(1)');
  assert.equal(plainText('see https://evil.example/x ok', 100), 'see ok');
  assert.equal(plainText('read C:\\Users\\someone\\a.txt ok', 100).includes('Users'), false);
  assert.equal(plainText('a < b', 100), 'a b');
  assert.equal(plainText('word '.repeat(60), 20).length, 20);
  assert.equal(plainText(undefined, 20), '');
  assert.equal(plainText(12, 20), '');
});

test('isSpellingOnly accepts a spelling fix and nothing more', () => {
  assert.equal(isSpellingOnly('Gemni is the free AI', 'Gemini is the free AI'), true);
  assert.equal(isSpellingOnly('teh cat', 'the cat'), true);
  assert.equal(isSpellingOnly('every one can try it', 'everyone can try it'), true, 'one word fewer is allowed');
  assert.equal(isSpellingOnly('so just ship it', 'So, just ship it!'), true, 'case and punctuation only');
});

test('isSpellingOnly refuses a change of meaning', () => {
  assert.equal(isSpellingOnly('I love cats and tokens', 'I hate cats and tokens'), false, 'one word swapped for another');
  assert.equal(isSpellingOnly('it costs 20 dollars a month', 'it costs 200 dollars a month'), false, 'a number changed');
  assert.equal(isSpellingOnly('tokens are not words', 'tokens are words'), false, 'a word dropped changes the claim');
  assert.equal(isSpellingOnly('so just ship it', 'never ship anything again today'), false);
  assert.equal(isSpellingOnly('so just ship it', ''), false);
  assert.equal(isSpellingOnly('so just ship it', 'so just ship it now please sir'), false);
  assert.equal(isSpellingOnly(undefined, 'x'), false);
  assert.equal(isSpellingOnly('x', null), false);
});

test('isSpellingOnly gives up on a text far longer than any caption, quickly', () => {
  const long = 'word '.repeat(2000);
  const started = process.hrtime.bigint();
  assert.equal(isSpellingOnly(long, `${long}x`), false);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 200);
});

test('isSpellingOnly works on non-latin letters and combining marks', () => {
  assert.equal(isSpellingOnly('\u0928\u092E\u0938\u094D\u0924\u0947 \u0926\u0941\u0928\u093F\u092F\u093E', '\u0928\u092E\u0938\u094D\u0924\u0947 \u0926\u0941\u0928\u093F\u092F\u093E!'), true);
  assert.equal(isSpellingOnly('\u0928\u092E\u0938\u094D\u0924\u0947 \u0926\u0941\u0928\u093F\u092F\u093E', '\u0905\u0932\u0935\u093F\u0926\u093E \u0926\u094B\u0938\u094D\u0924'), false);
});

test('isPlainCaption refuses markup, subtitle override tags, invisible characters and the removed marker', () => {
  assert.equal(isPlainCaption('Gemini is the free AI.'), true);
  assert.equal(isPlainCaption("it's 20% off, ok? (yes) - really: \"fine\""), true);
  for (const bad of ['Gemini <b>', 'Gemini {\\an8}', 'a \\N b', 'a | b', 'visit www.x.example', 'mail a@b.org', 'C:\\x\\y',`zero${String.fromCharCode(0x200b)}width`, `bidi${String.fromCharCode(0x202e)}x`, 'say [removed] now', 'tab\there']) {
    assert.equal(isPlainCaption(bad), false, JSON.stringify(bad));
  }
  assert.equal(isPlainCaption(7), false);
});

test('a very long or hostile text cannot make the patterns slow', () => {
  const started = process.hrtime.bigint();
  const hostile = ['a.'.repeat(60000), `${'a'.repeat(60000)}!`, `<${'a '.repeat(30000)}`, `C:\\${'x\\'.repeat(30000)}`, 'a@'.repeat(30000), `${'1'.repeat(60000)}@`];
  for (const text of hostile) {
    unsafeKind(text);
    scrub(text, 400);
    plainText(text, 160);
  }
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2000);
});
