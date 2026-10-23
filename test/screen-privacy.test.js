// screen-privacy.test.js — pure logic: every test is synthetic OCR pages, no disk or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import {
  findPrivate,
  maskLabel,
  privacyTracks,
  blurWindows,
  blurGraph,
} from '../src/media/screen-privacy.js';

// ---------------------------------------------------------------------------
// Page-building helpers
// ---------------------------------------------------------------------------

const FW = 1080;
const FH = 1920;

function mkPage(lines, w = FW, h = FH) {
  return { w, h, lines };
}

// One line, one word — the simplest case
function oneLine(text, x = 10, y = 100, ww = 300, wh = 24) {
  return mkPage([{ text, words: [{ t: text, x, y, w: ww, h: wh }] }]);
}

// Multi-word single line
function multiWord(lineText, wordDefs) {
  // wordDefs = [{ t, x, y, w, h }]
  return mkPage([{ text: lineText, words: wordDefs }]);
}

// ---------------------------------------------------------------------------
// A. Positives — every kind
// ---------------------------------------------------------------------------

test('findPrivate: email', () => {
  const items = findPrivate(oneLine('user@example.com'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'email');
  assert.ok(items[0].label.includes('•'));
  assert.ok(items[0].box.w > 0 && items[0].box.h > 0);
});

test('findPrivate: UPI id (localpart@provider, no TLD)', () => {
  const items = findPrivate(oneLine('asha@paytm'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'upi');
});

test('findPrivate: Indian phone +91 with spaces', () => {
  const items = findPrivate(oneLine('+91 98765 43210'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phone');
});

test('findPrivate: Indian phone without country code', () => {
  const items = findPrivate(oneLine('9876543210'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phone');
});

test('findPrivate: international phone +1', () => {
  const items = findPrivate(oneLine('+1 8005551234'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phone');
});

test('findPrivate: OTP on same line (keyword present)', () => {
  const items = findPrivate(oneLine('Your OTP is 482913'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'otp');
});

test('findPrivate: verification code on next line after keyword', () => {
  const pg = mkPage([
    { text: 'Enter verification code', words: [{ t: 'Enter', x: 10, y: 100, w: 50, h: 20 }, { t: 'verification', x: 65, y: 100, w: 90, h: 20 }, { t: 'code', x: 160, y: 100, w: 40, h: 20 }] },
    { text: '482913', words: [{ t: '482913', x: 10, y: 130, w: 80, h: 20 }] },
  ]);
  const items = findPrivate(pg);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'otp');
});

test('findPrivate: card number 4-4-4-4', () => {
  const items = findPrivate(oneLine('4111 1111 1111 1111'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'card');
});

test('findPrivate: aadhaar 4-4-4 (12 digits)', () => {
  const items = findPrivate(oneLine('1234 5678 9012'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'aadhaar');
});

test('findPrivate: PAN ABCDE1234F', () => {
  const items = findPrivate(oneLine('ABCDE1234F'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'pan');
});

test('findPrivate: bank account number near "Account:" keyword', () => {
  const pg = mkPage([{ text: 'Account: 123456789012', words: [
    { t: 'Account:', x: 10, y: 100, w: 80, h: 20 },
    { t: '123456789012', x: 95, y: 100, w: 120, h: 20 },
  ]}]);
  const items = findPrivate(pg);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'bank');
});

test('findPrivate: IFSC code', () => {
  const items = findPrivate(oneLine('HDFC0001234'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'bank');
});

test('findPrivate: sk- OpenAI key', () => {
  const key = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefg';
  const items = findPrivate(oneLine(key));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'secret');
});

test('findPrivate: AWS AKIA key', () => {
  const items = findPrivate(oneLine('AKIAIOSFODNN7EXAMPLE'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'secret');
});

test('findPrivate: JWT token eyJ…', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const items = findPrivate(oneLine(jwt));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'secret');
});

test('findPrivate: URL with token= param', () => {
  const items = findPrivate(oneLine('https://api.example.com/auth?token=abc123'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'link');
});

test('findPrivate: URL with long random path part (>=24 chars)', () => {
  const items = findPrivate(oneLine('https://example.com/reset/aB3dE5fG7hI9jK1lM3nO5pQ7'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'link');
});

test('findPrivate: phrase match (exact, case-insensitive)', () => {
  const items = findPrivate(oneLine('MySecretPassword'), { phrases: ['mysecretpassword'] });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phrase');
});

test('findPrivate: chat_list under "Today" header blurs column', () => {
  const pg = mkPage([
    { text: 'Today', words: [{ t: 'Today', x: 10, y: 100, w: 50, h: 20 }] },
    { text: 'Alice Johnson', words: [{ t: 'Alice', x: 10, y: 130, w: 55, h: 20 }, { t: 'Johnson', x: 70, y: 130, w: 65, h: 20 }] },
    { text: 'Hey there!', words: [{ t: 'Hey', x: 10, y: 155, w: 35, h: 16 }, { t: 'there!', x: 50, y: 155, w: 45, h: 16 }] },
    { text: 'Bob Smith', words: [{ t: 'Bob', x: 10, y: 180, w: 40, h: 20 }, { t: 'Smith', x: 55, y: 180, w: 55, h: 20 }] },
  ]);
  const items = findPrivate(pg);
  const chatItems = items.filter((i) => i.kind === 'chat_list');
  assert.ok(chatItems.length >= 1, `expected chat_list, got kinds: ${items.map((i) => i.kind).join(', ')}`);
  assert.equal(chatItems[0].label, 'chat list');
  // The box must start below the header line (y > 100+20)
  assert.ok(chatItems[0].box.y > 120, `box.y ${chatItems[0].box.y} should be below header`);
});

test('findPrivate: chat_list under "Recents" header', () => {
  const pg = mkPage([
    { text: 'Recents', words: [{ t: 'Recents', x: 10, y: 50, w: 70, h: 20 }] },
    { text: 'Priya Sharma', words: [{ t: 'Priya', x: 10, y: 80, w: 50, h: 18 }, { t: 'Sharma', x: 65, y: 80, w: 60, h: 18 }] },
    { text: 'Loan EMI question', words: [{ t: 'Loan', x: 12, y: 108, w: 40, h: 18 }, { t: 'EMI', x: 56, y: 108, w: 30, h: 18 }, { t: 'question', x: 90, y: 108, w: 70, h: 18 }] },
  ]);
  const items = findPrivate(pg);
  const chatItems = items.filter((i) => i.kind === 'chat_list');
  assert.ok(chatItems.length >= 1, 'should detect chat_list under Recents');
});

// Seen on 23 Oct footage of a phone filming the laptop: a features card beside the header and a keyboard key OCR'd
// far below were swept into one huge blur.
test('findPrivate: a chat list is only its own column, and stops at a big gap', () => {
  const w = (t, x, y) => ({ t, x, y, w: 10 * t.length, h: 20 });
  const pg = { w: 1080, h: 1920, lines: [
    { text: 'Today', words: [w('Today', 20, 400)] },
    { text: 'Trip plan Goa', words: [w('Trip', 22, 432), w('plan', 70, 432), w('Goa', 118, 432)] },
    { text: 'Salary hike mail', words: [w('Salary', 21, 462), w('hike', 90, 462), w('mail', 140, 462)] },
    { text: 'Top features', words: [w('Top', 870, 410), w('features', 910, 410)] },
    { text: 'Cancel anytime', words: [w('Cancel', 868, 470), w('anytime', 940, 470)] },
    { text: 'Old chat far below', words: [w('Old', 20, 900), w('chat', 60, 900)] },
    { text: '7', words: [w('7', 22, 1897)] },
  ] };
  const lists = findPrivate(pg).filter((i) => i.kind === 'chat_list');
  assert.equal(lists.length, 1);
  const box = lists[0].box;
  assert.ok(box.x < 100 && box.x + box.w < 300, `only the left column: ${JSON.stringify(box)}`);
  assert.ok(box.y + box.h < 520, `stops before the gap: ${JSON.stringify(box)}`);
});

test('findPrivate: a header with a single line of OCR noise under it is not a chat list', () => {
  const pg = mkPage([
    { text: 'Recents', words: [{ t: 'Recents', x: 10, y: 50, w: 70, h: 20 }] },
    { text: '7', words: [{ t: '7', x: 12, y: 80, w: 10, h: 18 }] },
  ]);
  assert.equal(findPrivate(pg).filter((i) => i.kind === 'chat_list').length, 0);
});

test('findPrivate: word@word OCR noise is not a UPI ID; a real handle or a phone-number ID is', () => {
  assert.equal(findPrivate(oneLine('and answers@Qbre explore ideas')).filter((i) => i.kind === 'upi').length, 0);
  assert.equal(findPrivate(oneLine('Pay to asha@okaxis now')).filter((i) => i.kind === 'upi').length, 1);
  // A phone-number ID is caught as the phone number it holds (checked first): hidden either way.
  assert.deepEqual(findPrivate(oneLine('UPI 9876543210@abcbank')).map((i) => i.kind), ['phone']);
});

// ---------------------------------------------------------------------------
// B. OCR-slip tolerance
// ---------------------------------------------------------------------------

test('findPrivate: phone with O→0 OCR slip', () => {
  // "+91 9O765 43210" — O is a slip for 0
  const items = findPrivate(oneLine('+91 9O765 43210'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phone');
});

test('findPrivate: phone with l→1 OCR slip', () => {
  const items = findPrivate(oneLine('+91 9876543l10'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phone');
});

test('findPrivate: card with l→1 OCR slip in first group', () => {
  // "4l11 1111 1111 1111" — l is a slip for 1 → 4111 1111 1111 1111
  const items = findPrivate(oneLine('4l11 1111 1111 1111'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'card');
});

test('findPrivate: sk- key with pr0j OCR slip (spike finding)', () => {
  // Spike found the OCR engine misread "proj" as "pr0j"
  const items = findPrivate(oneLine('sk-pr0j-ABCDEFGHIJKLMNOPQRSTUVWXYZab'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'secret');
});

test('findPrivate: phone with dashes as separators', () => {
  const items = findPrivate(oneLine('+91-98765-43210'));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phone');
});

// ---------------------------------------------------------------------------
// C. Negatives — must NOT be flagged
// ---------------------------------------------------------------------------

test('findPrivate: version number "Gemini 3.8" — not flagged', () => {
  assert.equal(findPrivate(oneLine('Gemini 3.8')).length, 0);
});

test('findPrivate: price ₹1,999 — not flagged', () => {
  assert.equal(findPrivate(oneLine('₹1,999')).length, 0);
});

test('findPrivate: date 23/10/2026 — not flagged', () => {
  assert.equal(findPrivate(oneLine('23/10/2026')).length, 0);
});

test('findPrivate: time 10:45 — not flagged', () => {
  assert.equal(findPrivate(oneLine('10:45')).length, 0);
});

test('findPrivate: year 2026 alone — not flagged as OTP', () => {
  assert.equal(findPrivate(oneLine('2026')).length, 0);
});

test('findPrivate: 3-digit count — not flagged', () => {
  assert.equal(findPrivate(oneLine('123')).length, 0);
});

test('findPrivate: plain domain openai.com — not flagged', () => {
  assert.equal(findPrivate(oneLine('openai.com')).length, 0);
});

test('findPrivate: social handle @aipop_up — not flagged', () => {
  assert.equal(findPrivate(oneLine('@aipop_up')).length, 0);
});

test('findPrivate: chat_list absent without a recognized header', () => {
  const pg = mkPage([
    { text: 'Messages', words: [{ t: 'Messages', x: 10, y: 100, w: 80, h: 20 }] },
    { text: 'Alice Johnson', words: [{ t: 'Alice', x: 10, y: 130, w: 55, h: 20 }] },
  ]);
  const chatItems = findPrivate(pg).filter((i) => i.kind === 'chat_list');
  assert.equal(chatItems.length, 0, '"Messages" is not a recognized header');
});

// ---------------------------------------------------------------------------
// D. Phrase matching with 1-char OCR slip
// ---------------------------------------------------------------------------

test('findPrivate: phrase with 1-char OCR slip (edit distance ≤ max(1, floor(len/8)))', () => {
  // "MyPassword" len=10, max ed=max(1,floor(10/8))=1
  // "MyPassw0rd" differs by one: o→0, edit distance 1
  const items = findPrivate(oneLine('MyPassw0rd'), { phrases: ['MyPassword'] });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'phrase');
});

test('findPrivate: phrase with 2-char slip beyond tolerance is not flagged', () => {
  // "Word" len=4, max ed=max(1,floor(4/8))=1
  // "Wabd" differs by 2 (a≠o, b≠r) → edit distance 2 > 1
  const items = findPrivate(oneLine('Wabd'), { phrases: ['Word'] });
  assert.equal(items.length, 0, 'two-char diff should exceed tolerance');
});

// ---------------------------------------------------------------------------
// E. maskLabel — never the full value, never more than 2 visible chars before/after bullets in the sensitive segment
// ---------------------------------------------------------------------------

test('maskLabel: email shows up to 1 char of local part and @ domain', () => {
  const label = maskLabel('email', 'user@example.com');
  assert.ok(label.includes('•'), 'must have masking');
  assert.ok(!label.includes('user@example.com'), 'full value must not appear');
  // Local part "user" must not appear intact
  assert.ok(!label.includes('ser'), 'most of local part must be masked');
});

test('maskLabel: phone shows country code context and masks middle', () => {
  const label = maskLabel('phone', '+91 9876543210');
  assert.ok(label.includes('•'), 'must have masking');
  assert.ok(!label.includes('987654321'), 'must mask the number body');
});

test('maskLabel: secret shows prefix only', () => {
  const label = maskLabel('secret', 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZabc');
  assert.ok(label.includes('•'));
  assert.ok(label.startsWith('sk'), 'should show sk prefix for recognizability');
  assert.ok(!label.includes('ABCDE'), 'body must be masked');
});

test('maskLabel: chat_list returns "chat list"', () => {
  assert.equal(maskLabel('chat_list', 'chat list'), 'chat list');
});

test('maskLabel: aadhaar masks most digits', () => {
  const label = maskLabel('aadhaar', '1234 5678 9012');
  assert.ok(label.includes('•'));
  assert.ok(!label.includes('5678'), 'middle group must be masked');
});

test('maskLabel: never the full value for any kind', () => {
  const cases = [
    ['email', 'johndoe@gmail.com'],
    ['phone', '+91 9876543210'],
    ['card', '4111 1111 1111 1111'],
    ['aadhaar', '1234 5678 9012'],
    ['pan', 'ABCDE1234F'],
    ['bank', '123456789012'],
    ['secret', 'sk-ABCDEFGHIJKLMNOPQRSTUVWXYZabc'],
    ['otp', '482913'],
    ['upi', 'asha@paytm'],
  ];
  for (const [kind, value] of cases) {
    const label = maskLabel(kind, value);
    assert.ok(label.includes('•'), `${kind}: must have bullets`);
    assert.ok(label !== value, `${kind}: label must differ from raw value`);
  }
});

// ---------------------------------------------------------------------------
// F. privacyTracks — item lifecycle across frames
// ---------------------------------------------------------------------------

test('privacyTracks: item tracked across frames, time window extends', () => {
  const phoneText = '+91 98765 43210';
  const box = { x: 10, y: 100, w: 200, h: 24 };
  const pg = mkPage([{ text: phoneText, words: [{ t: phoneText, ...box }] }]);

  const samples = [
    { t: 0.5, page: pg },
    { t: 1.0, page: pg },
    { t: 1.5, page: mkPage([]) }, // phone gone
  ];
  const items = privacyTracks(samples, { step: 0.5, duration: 3, phrases: [] });
  const phone = items.find((i) => i.kind === 'phone');
  assert.ok(phone, `expected phone, got ${JSON.stringify(items.map((i) => i.kind))}`);
  // t0 = max(0, 0.5 - 0.5) = 0
  assert.equal(phone.t0, 0);
  // t1 = min(3, 1.0 + 0.5 + 0.15) = 1.65
  assert.ok(Math.abs(phone.t1 - 1.65) < 0.01, `t1=${phone.t1}`);
});

test('privacyTracks: ids are p1, p2… per scan (the Studio "Not private" route takes exactly that), the same every time', () => {
  const phone = mkPage([{ text: '+91 98765 43210', words: [{ t: '+91 98765 43210', x: 10, y: 100, w: 200, h: 24 }] }]);
  const email = mkPage([{ text: 'a.person@gmail.com', words: [{ t: 'a.person@gmail.com', x: 10, y: 300, w: 260, h: 24 }] }]);
  const samples = [{ t: 0, page: phone }, { t: 0.5, page: email }];
  const first = privacyTracks(samples, { step: 0.5, duration: 2 }).map((i) => i.id);
  const again = privacyTracks(samples, { step: 0.5, duration: 2 }).map((i) => i.id);
  assert.deepEqual(first, ['p1', 'p2']);
  assert.deepEqual(again, first, 'no state carried between scans');
  for (const id of first) assert.match(id, /^p\d{1,4}$/);
});

test('privacyTracks: a detail gone for over 3 s and back is a new blur; one frame OCR missed is not', () => {
  const box = { x: 10, y: 100, w: 200, h: 24 };
  const shown = mkPage([{ text: '+91 98765 43210', words: [{ t: '+91 98765 43210', ...box }] }]);
  const gone = mkPage([]);
  // As a scan reads: the still screen in between is read at its 3 s refreshes (4.5 s), and shows nothing.
  const twice = privacyTracks([{ t: 1, page: shown }, { t: 1.5, page: gone }, { t: 3, page: null }, { t: 4.5, page: gone }, { t: 6, page: shown }], { step: 0.5, duration: 10 });
  assert.equal(twice.length, 2, 'two appearances, two blurs');
  assert.ok(twice[0].t1 < 3 && twice[1].t0 >= 4.5, `nothing blurred in between: ${JSON.stringify(twice.map((x) => [x.t0, x.t1]))}`);
  // Between two frames read nobody knows when it appeared: the blur covers that whole gap.
  assert.equal(twice[1].t0, 4.5);
  const flaky = privacyTracks([{ t: 1, page: shown }, { t: 1.5, page: gone }, { t: 2, page: shown }], { step: 0.5, duration: 10 });
  assert.equal(flaky.length, 1, 'a missed frame stays one track');
});

test('privacyTracks: null page means unchanged — carries detection forward', () => {
  const emailText = 'test@example.com';
  const box = { x: 10, y: 100, w: 200, h: 24 };
  const pg = mkPage([{ text: emailText, words: [{ t: emailText, ...box }] }]);

  const samples = [
    { t: 0.0, page: pg },
    { t: 0.5, page: null }, // unchanged
    { t: 1.0, page: null }, // still unchanged
  ];
  const items = privacyTracks(samples, { step: 0.5, duration: 2, phrases: [] });
  const emailItem = items.find((i) => i.kind === 'email');
  assert.ok(emailItem, 'email should be detected');
  // null pages carry the detection forward, so lastT should be 1.0
  // t1 = min(2, 1.0 + 0.5 + 0.15) = 1.65
  assert.ok(emailItem.t1 >= 1.0, `t1=${emailItem.t1} should extend past null pages`);
});

test('privacyTracks: scrolling item tracked as same item by value hash', () => {
  const phoneText = '+91 98765 43210';
  const box1 = { x: 10, y: 100, w: 200, h: 24 };
  const box2 = { x: 10, y: 200, w: 200, h: 24 }; // scrolled down

  const pg1 = mkPage([{ text: phoneText, words: [{ t: phoneText, ...box1 }] }]);
  const pg2 = mkPage([{ text: phoneText, words: [{ t: phoneText, ...box2 }] }]);

  const samples = [
    { t: 0.5, page: pg1 },
    { t: 1.0, page: pg2 },
  ];
  const items = privacyTracks(samples, { step: 0.5, duration: 2, phrases: [] });
  // Should be ONE phone item, not two
  const phones = items.filter((i) => i.kind === 'phone');
  assert.equal(phones.length, 1, 'same value scrolled = one item');
  assert.ok(phones[0].keys.length >= 2, 'two positions recorded in keys');
});

test('privacyTracks: raw OCR text not in JSON.stringify of items', () => {
  const phoneText = '+91 98765 43210';
  const box = { x: 10, y: 100, w: 200, h: 24 };
  const pg = mkPage([{ text: phoneText, words: [{ t: phoneText, ...box }] }]);

  const items = privacyTracks([{ t: 0.5, page: pg }], { step: 0.5, duration: 2, phrases: [] });
  const json = JSON.stringify(items);
  assert.ok(!json.includes('9876543210'), `raw phone number found in serialised items: ${json}`);
});

test('privacyTracks: items have id, kind, label, t0, t1, keys', () => {
  const emailText = 'user@example.com';
  const box = { x: 10, y: 100, w: 200, h: 24 };
  const pg = mkPage([{ text: emailText, words: [{ t: emailText, ...box }] }]);
  const items = privacyTracks([{ t: 1.0, page: pg }], { step: 0.5, duration: 5, phrases: [] });
  const item = items.find((i) => i.kind === 'email');
  assert.ok(item, 'email item expected');
  assert.ok(typeof item.id === 'string' && item.id.length > 0, 'id must be a string');
  assert.ok(typeof item.t0 === 'number' && typeof item.t1 === 'number');
  assert.ok(Array.isArray(item.keys) && item.keys.length > 0);
  assert.ok(typeof item.keys[0].t === 'number');
  assert.ok(typeof item.keys[0].box.x === 'number');
});

// ---------------------------------------------------------------------------
// G. blurWindows — padding, clamping, keep list, swept area
// ---------------------------------------------------------------------------

test('blurWindows: padded box, minimum 12×12, clamped 1 px inside frame', () => {
  const items = [{
    id: 'p1', kind: 'email', label: 'u•••@example.com', t0: 1, t1: 3,
    keys: [{ t: 1.5, box: { x: 10, y: 100, w: 200, h: 24 } }],
  }];
  const [win] = blurWindows(items, { w: 1080, h: 1920, step: 0.5 });
  // Padding: vpad = 0.35*24=8.4, hpad = 0.15*24+6=9.6
  // Expected padded: x=0.4→clamped to 1, y=91.6, w=219.2, h=40.8
  assert.ok(win.x >= 1, `x=${win.x} must be ≥1`);
  assert.ok(win.y >= 1, `y=${win.y} must be ≥1`);
  assert.ok(win.w >= 12 && win.h >= 12, 'minimum 12×12');
  assert.ok(win.x + win.w <= 1080 - 1, `right edge ${win.x + win.w} must be ≤ ${1080 - 1}`);
  assert.equal(win.t0, 1);
  assert.equal(win.t1, 3);
  assert.equal(win.item, 'p1');
});

test('blurWindows: keep frees that value only (by its vk), never every value with the same masked label', () => {
  const key = (y) => [{ t: 1.5, box: { x: 10, y, w: 200, h: 24 } }];
  const items = [
    { id: 'p1', kind: 'email', label: 's•••@•••.com', vk: 'aaaa', t0: 1, t1: 3, keys: key(100) },
    { id: 'p2', kind: 'email', label: 's•••@•••.com', vk: 'bbbb', t0: 1, t1: 3, keys: key(300) },
  ];
  const windows = blurWindows(items, { w: 1080, h: 1920, keep: [{ kind: 'email', vk: 'aaaa' }] });
  assert.deepEqual(windows.map((x) => x.item), ['p2'], 'the other value with the same label stays blurred');
  // An old keep entry with only a label frees nothing.
  assert.equal(blurWindows(items, { w: 1080, h: 1920, keep: [{ kind: 'email', label: 's•••@•••.com' }] }).length, 2);
});

test('findPrivate: every value on a line is found, and the whole line is covered', () => {
  const words = [['To:', 10], ['a.one@x.com,', 60], ['b.two@y.com', 260], ['sk-proj-AbC123xyz456DEF789ghi012', 460]].map(([t, x]) => ({ t, x, y: 100, w: 180, h: 24 }));
  const found = findPrivate({ w: 1080, h: 1920, lines: [{ text: words.map((w) => w.t).join(' '), words }] }, { salt: 's' });
  assert.deepEqual(found.map((f) => f.kind).sort(), ['email', 'email', 'secret']);
  for (const f of found) assert.deepEqual(f.box, { x: 10, y: 100, w: 630, h: 24 }, 'the whole line');
  assert.notEqual(found[0].vk, found[1].vk, 'two emails are two values');
  assert.ok(!JSON.stringify(found).includes('a.one') && !JSON.stringify(found).includes('AbC123'), 'never the values');
});

test('findPrivate: an OTP after "code", and his words labelled by place, never by their letters', () => {
  assert.deepEqual(findPrivate(oneLine('Your Instagram code is 482913')).map((f) => f.kind), ['otp']);
  const [p] = findPrivate(oneLine('Signed in as Asha Verma,'), { phrases: ['Asha Verma'] }).filter((f) => f.kind === 'phrase');
  assert.equal(p.label, 'always-blur word #1');
});

test('maskLabel: Aadhaar shows its last 4 only; an email never its domain', () => {
  assert.equal(maskLabel('aadhaar', '2345 6789 0123'), '•••• •••• 0123');
  assert.equal(maskLabel('email', 'asha@bigcorp.co.in'), 'a•••@•••.in');
  assert.equal(maskLabel('email', 'a@x.com'), 'a•••@•••.com');
});

test('blurWindows: swept area covers union of all key boxes', () => {
  const items = [{
    id: 'p1', kind: 'phone', label: '+91 9•••••••10', t0: 0.5, t1: 1.65,
    keys: [
      { t: 0.5, box: { x: 10, y: 100, w: 200, h: 24 } },
      { t: 1.0, box: { x: 10, y: 200, w: 200, h: 24 } }, // scrolled 100 px down
    ],
  }];
  const [win] = blurWindows(items, { w: 1080, h: 1920, step: 0.5 });
  // Union y spans from 100 to 200+24=224, so win.h should cover that distance
  assert.ok(win.h > 24, 'window height must exceed a single line when swept');
  // After padding the union spans at least y=100 to y+h=224
  const rawUnionH = 224 - 100; // 124 px
  assert.ok(win.h >= rawUnionH, `win.h=${win.h} should be ≥ raw union ${rawUnionH}`);
});

test('blurWindows: box near left edge is clamped to x=1', () => {
  const items = [{
    id: 'p1', kind: 'email', label: 'u•••@x.com', t0: 0, t1: 1,
    keys: [{ t: 0.5, box: { x: 0, y: 100, w: 100, h: 20 } }], // starts at left edge
  }];
  const [win] = blurWindows(items, { w: 1080, h: 1920, step: 0.5 });
  assert.ok(win.x >= 1, `x=${win.x} must be ≥1 (kept inside the frame)`);
});

test('blurWindows: box near right edge is clamped to frame.w-1', () => {
  const items = [{
    id: 'p1', kind: 'email', label: 'u•••@x.com', t0: 0, t1: 1,
    keys: [{ t: 0.5, box: { x: 950, y: 100, w: 200, h: 20 } }], // extends past frame
  }];
  const [win] = blurWindows(items, { w: 1080, h: 1920, step: 0.5 });
  assert.ok(win.x + win.w <= 1079, `right edge ${win.x + win.w} must be ≤1079`);
});

// ---------------------------------------------------------------------------
// H. blurGraph — one feathered box per window, for its time (pixels: test/screen-blur.test.js)
// ---------------------------------------------------------------------------

test('blurGraph: one mask box per window, enabled for its time, feathered outside the box', () => {
  const graph = blurGraph([
    { x: 10, y: 100, w: 200, h: 30, t0: 1, t1: 3, item: 'p1' },
    { x: 50, y: 200, w: 100, h: 20, t0: 4.25, t1: 6.5, item: 'p2' },
  ], { w: 1080, h: 1920 });
  assert.equal((graph.match(/color=white:t=fill/g) ?? []).length, 2);
  assert.ok(graph.includes("enable='between(t,1.00,3.00)'") && graph.includes("enable='between(t,4.25,6.50)'"));
  assert.ok(graph.includes('drawbox=x=4:y=94:w=212:h=42:color=white'), `the box grows by its feather: ${graph}`);
  assert.ok(graph.endsWith('[v]') && graph.startsWith('[0:v]split=3'));
});
