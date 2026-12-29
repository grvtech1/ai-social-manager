// R5 P3a review fixes 5 and the path/link LOW items: what counts as a link, a path or a secret, and what is only scrubbed
// from the model's input. Attack inputs are the reviewer's own ('evil.ru', 'saved to:C:\...', 'file:///C:/...').
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-text-coverage.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as text from '../src/content/edit-propose/text.js';

const { plainText, scrub, unsafeKind } = text;

test('any name.tld with a letter-only ending, any scheme://, www. and an IP address is a link', () => {
  const links = [
    'evil.ru', 'paypa1-secure.top', 'evil.co', 'visit evil.ru now', 'sub.evil.ru/x?y=1', 'EVIL.RU', 'Evil.Ru',
    'hello,evil.ru', 'see (evil.ru)', 'ssh://host/x', 'gopher://x', 'chrome-extension://abc', 'WWW.EVIL.COM', 'www.x',
    '192.168.0.1', 'http://10.0.0.1:8080/x', 'go to 8.8.8.8 now', 'evil.xn--p1ai', 'paypal-login.help',
    'file:x', 'javascript:alert(1)', 'data:text/html,x',
  ];
  for (const link of links) {
    assert.equal(unsafeKind(link), 'link', link);
    assert.ok(!/evil|10\.0|8\.8|abc|host|gopher|www\.x|help|alert|text\/html|:x/i.test(scrub(link, 400)), `${link} -> ${scrub(link, 400)}`);
  }
});

test('file: swallows to the end of the line, spaces in a folder name included, and keeps the next line', () => {
  const dirty = 'open file:///C:/Users/someone/My Documents/a.mp4\ntrim point 2';
  const clean = scrub(dirty, 400);
  assert.ok(!/someone|Documents|a\.mp4|Users/.test(clean), clean);
  assert.ok(clean.endsWith('trim point 2'), clean);
  assert.ok(!/Documents/.test(plainText(dirty, 400)), plainText(dirty, 400));
});

test('ordinary dotted words are not links (versions, numbers, tech names, abbreviations)', () => {
  for (const ok of ['Node.js tips', 'Next.js and config.ts', 'cuts 0.7 s', 'score 0.7/1.0', '3.5 mm', 'v2.5 is out', 'e.g. this', 'i.e. that', 'U.S.A', '1.5x faster', '12.5%', 'a.m. and p.m.', 'Q&A part', 'cut 0:12.4-0:13.1', 'GPT-4.5 vs 4.1', 'Mr. Smith']) {
    assert.equal(unsafeKind(ok), null, ok);
    assert.equal(scrub(ok, 400), ok, ok);
  }
});

test('a path glued to a letter, a colon or a comma is still a path', () => {
  for (const glued of ['saved to:C:\\Users\\someone\\x.mp4', 'file,C:\\Users\\someone\\x.mp4', 'toC:\\Users\\someone\\x.mp4', 'at:D:/Users/someone/x.mp4', '(C:\\Users\\someone\\x.mp4)']) {
    assert.equal(unsafeKind(glued), 'path', glued);
    assert.ok(!/Users|someone/.test(scrub(glued, 400)), `${glued} -> ${scrub(glued, 400)}`);
  }
  assert.equal(unsafeKind('see https://evil.example/x'), 'link', 'a URL is not read as a drive path');
});

test('a path ends where the path ends: the rest of the request is kept', () => {
  assert.equal(scrub('open C:\\Users\\someone\\x.mp4 and trim point 2 please', 400), 'open [removed] and trim point 2 please');
  assert.equal(scrub('open C:\\Users\\someone\\My Documents\\a.mp4 and trim point 2', 400), 'open [removed] and trim point 2');
  assert.equal(scrub('see \\\\server\\share\\x and fix it', 400), 'see [removed] and fix it');
  assert.equal(scrub('use ../../x then cut', 400), 'use [removed] then cut');
  assert.equal(scrub('C:\\x\\y.mp4, then cut', 400).endsWith('then cut'), true);
});

test('file names with media or archive endings are scrubbed from the model input', () => {
  for (const name of ['IMG_2031.mp4', 'finalcutv2.MOV', 'song.m4a', 'backup.7z', 'photo.HEIC', 'a.tar.gz', 'clip(1).webm', 'voice-note.opus', 'my_reel_final.mkv', 'DSC0042.jpg', 'take_3.wav']) {
    assert.equal(scrub(`use ${name} here`, 400), 'use [removed] here', name);
  }
  assert.equal(scrub('say video.mp4 is fine', 400), 'say [removed] is fine');
  assert.equal(scrub('the mp4 format and a zip file', 400), 'the mp4 format and a zip file', 'the word alone is not a file name');
});

test('phone numbers are scrubbed from the model input, and numbers that are not phones stay', () => {
  for (const phone of ['+91 98765 43210', '(555) 123-4567', '555-123-4567', '9876543210', '+1-555-123-4567', '+44 20 7946 0958', '98765 43210']) {
    const clean = scrub(`call ${phone} now`, 400);
    assert.equal(clean, 'call [removed] now', phone);
  }
  const keep = 'it costs 20 dollars, 1,000 views, 2026-11-24, 0:12.4-0:13.1, 12.5% and 150000 likes';
  assert.equal(scrub(keep, 400), keep);
});

test('a bearer token and a whole JWT-shaped token are secrets, in a reason and in the prompt', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  assert.equal(unsafeKind('Bearer x.y.z'), 'token');
  assert.equal(unsafeKind('bearer abc123'), 'token');
  for (const secret of ['Bearer x.y.z', 'bearer abc123', jwt, `Authorization: Bearer ${jwt}`, 'abcdefgh.ijklmnop.qrstuvwx']) {
    assert.notEqual(unsafeKind(secret), null, secret);
    const clean = scrub(`header ${secret} end`, 400);
    assert.ok(!/x\.y\.z|abc123|eyJ|dBjft|ijklmnop/.test(clean), `${secret} -> ${clean}`);
    assert.ok(clean.endsWith('end'), clean);
  }
});

test('a caption may hold a joiner (ZWJ, ZWNJ) between letters of one Indic or Arabic script, or between emoji: nothing else invisible', () => {
  const ok = {
    'Devanagari conjunct (kssa)': 'क्‍ष', 'Devanagari with ZWNJ': 'क्‌ष है', 'Persian ZWNJ': 'می‌خواهم',
    'Bengali ZWNJ': 'র‌য', 'emoji family': '\u{1F468}‍\u{1F469}‍\u{1F467}', 'emoji with selector': '❤️‍\u{1F525}',
    'a whole sentence': 'Say क्‍ष now',
  };
  for (const [name, caption] of Object.entries(ok)) assert.equal(text.isPlainCaption(caption), true, name);
  const bad = {
    'joiner between Latin letters': 'a‍b', 'ZWNJ between Latin letters': 'Gem‌ini', 'zero-width space in Devanagari': 'क्​ष',
    'joiner at the start': '‍ष', 'joiner at the end': 'क‍', 'two joiners': 'क्‍‍ष', 'joiner between two scripts': 'क‍a',
    'bidi override in Devanagari': 'क्‮ष', 'soft hyphen': 'Gem­ini', 'tag character': `Gemini${String.fromCodePoint(0xE0041)}`, 'a key split by a joiner': 'sk-‍abcd1234EFGH5678',
    'joiner between a letter and an emoji': 'a‍\u{1F468}', 'null': 'ab\u0000c',
  };
  for (const [name, caption] of Object.entries(bad)) assert.equal(text.isPlainCaption(caption), false, name);
});

test('every pattern stays linear on a 100,000-character text (under 100 ms each)', () => {
  assert.ok(Array.isArray(text.PATTERNS) && text.PATTERNS.length >= 8, 'PATTERNS is exported for this check');
  const N = 100000;
  const hostile = {
    dots: 'a.'.repeat(N / 2), letters: 'a'.repeat(N), digits: '1'.repeat(N), ats: 'a@'.repeat(N / 2), runAt: `${'1'.repeat(N)}@`, atRun: `a@${'b'.repeat(N)}`,
    drive: `C:\\${'x '.repeat(N / 2)}`, drives: 'a:\\'.repeat(N / 3), slashes: '/'.repeat(N), unc: '\\\\'.repeat(N / 2), spaces: ' '.repeat(N), spacedSlash: 'a: \\ '.repeat(N / 6),
    scheme: `${'a'.repeat(N)}://`, schemes: 'a://'.repeat(N / 4), tags: `<${'a '.repeat(N / 2)}`, ents: '&#1'.repeat(N / 3), entRun: `&#${'1'.repeat(N)}`,
    token: 'A1b2'.repeat(N / 4), plusRun: 'a+'.repeat(N / 2), dashes: '-'.repeat(N), jwt: 'abcdefgh.'.repeat(N / 9), jwtRun: `${'a'.repeat(N)}.`,
    bearer: `Bearer${' '.repeat(N)}`, bearers: 'Bearer '.repeat(N / 7), files: 'a.mp4'.repeat(N / 5), fileRun: `${'a.'.repeat(N / 2)}`, phone: '1 '.repeat(N / 2), phone2: '(1)'.repeat(N / 3),
    labels: 'a-'.repeat(N / 2), ipv4: '1.1.1.'.repeat(N / 6), file: `file:${'x'.repeat(N)}`, files2: 'file:'.repeat(N / 5), www: 'www.'.repeat(N / 4),
    joiners: `${String.fromCharCode(0x915)}${String.fromCharCode(0x200D)}`.repeat(N / 2), hidden: String.fromCharCode(0x200B).repeat(N), tags: String.fromCodePoint(0xE0041).repeat(N / 2),
  };
  const slow = [];
  for (const [kind, re] of text.PATTERNS) {
    for (const [name, input] of Object.entries(hostile)) {
      const started = process.hrtime.bigint();
      input.replace(new RegExp(re.source, `${re.flags.replace('g', '')}g`), '');
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (ms > 100) slow.push(`${kind} on ${name}: ${ms.toFixed(0)} ms`);
    }
  }
  assert.deepEqual(slow, []);
});

test('every public text function answers a 100,000-character text in under 100 ms', () => {
  const N = 100000;
  const texts = {
    dots: 'a.'.repeat(N / 2), runAt: `${'1'.repeat(N)}@`, drive: `C:\\${'x '.repeat(N / 2)}`, scheme: `${'a'.repeat(N)}://`, jwt: 'abcdefgh.'.repeat(N / 9),
    hidden: String.fromCharCode(0x200B).repeat(N), joiners: `${String.fromCharCode(0x915)}${String.fromCharCode(0x200D)}`.repeat(N / 2), words: 'word '.repeat(N / 5), file: `file:${'x'.repeat(N)}`,
  };
  const functions = {
    unsafeKind: (t) => text.unsafeKind(t), scrub: (t) => text.scrub(t, 400), plainText: (t) => text.plainText(t, 160), withoutAddresses: (t) => text.withoutAddresses(t),
    isPlainCaption: (t) => text.isPlainCaption(t), isSpellingOnly: (t) => text.isSpellingOnly(t, `${t}x`), isSpellingOnlyShort: (t) => text.isSpellingOnly(t.slice(0, 400), t.slice(1, 401)), // 400 letters: the longest caption the editor takes
  };
  const slow = [];
  for (const [fn, call] of Object.entries(functions)) {
    for (const [name, input] of Object.entries(texts)) {
      const started = process.hrtime.bigint();
      call(input);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (ms > 100) slow.push(`${fn} on ${name}: ${ms.toFixed(0)} ms`);
    }
  }
  assert.deepEqual(slow, []);
});
