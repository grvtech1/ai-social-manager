// App v5 (UI3 Settings fix round, B-2 and B-5): what the server's refusal says on the Settings screen, in plain words. A refusal of one
// field names that field (its label from the older screens) and the rule; a stale page says "out of date", never "CSRF". Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { refusalOf, ruleText } from '../public/v5/features/settings/settings.refusal.js';
import { refusalText } from '../public/v5/features/settings/settings.model.js';

// The shape of the real answer: AppError('validation_failed', 'Settings are invalid', { status: 422, details }) as the page's ApiError carries it.
const refused = (details, message = 'Settings are invalid') => Object.assign(new Error(message), { code: 'validation_failed', status: 422, details });

test('B-2: a 422 for one field says which field and what the rule is, and names the field to focus', () => {
  const r = refusalOf(refused([{ path: 'production.tighten.maxPause', message: 'Too big: expected number to be <=2' }]));
  assert.equal(r.text, 'Longest pause kept (seconds): use a number of 2 or less.');
  assert.equal(r.path, 'production.tighten.maxPause');
  assert.equal(refusalOf(refused([{ path: 'production.tighten.maxPause', message: 'Too small: expected number to be >=0.2' }])).text, 'Longest pause kept (seconds): use a number of 0.2 or more.');
});

test('B-2: several fields are all named (once each, at most three), the first one is focused', () => {
  const r = refusalOf(refused([
    { path: 'production.tighten.maxPause', message: 'Too big: expected number to be <=2' },
    { path: 'production.tighten.maxPause', message: 'Too big: expected number to be <=2' },
    { path: 'production.voice.kokoroSpeed', message: 'Too small: expected number to be >=0.7' },
  ]));
  assert.equal(r.path, 'production.tighten.maxPause');
  assert.equal((r.text.match(/Longest pause kept/g) ?? []).length, 1, 'a repeated field is named once');
  assert.match(r.text, /Longest pause kept \(seconds\): use a number of 2 or less\. .+: use a number of 0\.7 or more\.$/);
  const many = refusalOf(refused(['a', 'b', 'c', 'd', 'e'].map((x) => ({ path: `production.${x}`, message: 'Too big: expected number to be <=2' }))));
  assert.match(many.text, /And 2 more\.$/);
});

test('B-2: a path that is a part of a field (a list item) names the field; a path the screen does not draw names its area, and nothing is focused', () => {
  const item = refusalOf(refused([{ path: 'production.screenTutorial.alwaysBlur.3', message: 'Too small: expected string to have >=2 characters' }]));
  assert.match(item.text, /: use at least 2 characters\.$/);
  assert.equal(item.path, 'production.screenTutorial.alwaysBlur');
  const odd = refusalOf(refused([{ path: 'budget.cap', message: 'Invalid input: expected number, received string' }]));
  assert.match(odd.text, /^Spending limits: use a number\.$/);
  assert.equal(odd.path, null);
  const none = refusalOf(refused([{ path: '', message: 'Invalid input' }]));
  assert.match(none.text, /^all settings: |^All settings: /i);
});

test('B-2: the server\'s own sentence wins when it is not the plain "Settings are invalid" (it already says what is wrong)', () => {
  const r = refusalOf(refused([{ path: 'a.b', message: 'x' }], 'Turn off the free-only limit first'));
  assert.equal(r.text, 'Turn off the free-only limit first.');
  assert.equal(r.path, null);
});

test('ruleText: every common rule of the server\'s checks becomes a plain sentence; an unknown shape never leaks the checker\'s words', () => {
  const cases = {
    'Too big: expected number to be <=2': 'use a number of 2 or less',
    'Too small: expected number to be >=0.2': 'use a number of 0.2 or more',
    'Too small: expected string to have >=2 characters': 'use at least 2 characters',
    'Too big: expected string to have <=60 characters': 'use at most 60 characters',
    'Too big: expected array to have <=20 items': 'use at most 20 items',
    'Too small: expected array to have >=1 items': 'use at least 1 item',
    'Invalid option: expected one of "x"|"y"': 'choose one of the listed options',
    'Invalid input: expected int, received number': 'use a whole number',
    'Invalid input: expected number, received string': 'use a number',
    'Invalid input: expected boolean, received string': 'turn it on or off',
    'Invalid input': 'this value is not accepted',
    'Invalid string: must match pattern /^[a-z0-9-]{2,40}$/': 'this value is not accepted',
  };
  for (const [message, plain] of Object.entries(cases)) assert.equal(ruleText(message), plain, message);
  assert.equal(ruleText('Pick at most three platforms'), 'Pick at most three platforms', 'a custom plain sentence is kept');
  for (const text of Object.values(cases)) assert.doesNotMatch(text, /expected|received|zod|<=|>=/);
});

test('ruleText: a count of one is singular ("1 item"), every other count is plural ("2 items", "0 items", "20 items")', () => {
  const at = (bound, n) => ruleText(`Too ${bound === '>=' ? 'small' : 'big'}: expected array to have ${bound}${n} items`);
  assert.equal(at('>=', 1), 'use at least 1 item');
  assert.equal(at('<=', 1), 'use at most 1 item');
  for (const n of [0, 2, 6, 20, 100]) {
    assert.equal(at('>=', n), `use at least ${n} items`);
    assert.equal(at('<=', n), `use at most ${n} items`);
  }
  assert.equal(at('>=', 10), 'use at least 10 items', 'a number that only ends in 1 is not singular');
  assert.equal(at('>=', 11), 'use at least 11 items');
});

test('B-5: a stale page (csrf, bad_origin) says it is out of date and what to do; the word CSRF is not on screen', () => {
  for (const code of ['csrf', 'bad_origin']) {
    const err = Object.assign(new Error('Missing or invalid CSRF token — reload the page'), { code, status: 403 });
    assert.equal(refusalText(err), 'This page is out of date. Reload it, then save again.', code);
    assert.equal(refusalOf(err).text, 'This page is out of date. Reload it, then save again.', code);
    assert.doesNotMatch(refusalOf(err).text, /csrf|token|origin/i);
  }
});

test('the laptop-only and local-only refusals keep their own sentences; any other answer keeps its words with a full stop', () => {
  assert.equal(refusalOf(Object.assign(new Error('x'), { code: 'laptop_only', status: 403 })).text, 'Change this at the laptop.');
  assert.match(refusalOf(Object.assign(new Error('data\\local-tools.json'), { code: 'local_only' })).text, /^This setting can only be changed on the laptop itself/);
  assert.equal(refusalOf(Object.assign(new Error('Disk is full'), { code: 'x', status: 500 })).text, 'Disk is full.');
  assert.equal(refusalOf(new Error('')).text, 'The app did not accept this change.');
  assert.equal(refusalOf(undefined).text, 'The app did not accept this change.');
});

test('a refusal with details that is not a list, or has odd entries, does not throw', () => {
  for (const details of [null, 'text', 5, {}, [null], [5], [{}], [{ path: 3, message: 4 }]]) {
    const r = refusalOf(refused(details));
    assert.equal(typeof r.text, 'string');
    assert.ok(r.text.length > 0);
  }
});
