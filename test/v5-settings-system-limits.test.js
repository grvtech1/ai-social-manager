// App v5 (UI3 Settings B3 fix round, LOW-1): the System fields refuse early, with plain words, what the server would refuse, and never more.
// Whole-number fields ask the browser for whole numbers (step 1, a number keypad). The lists have the server's own limits (how many entries, how
// long a line, which numbers). The server stays the authority: for every value at the edge of a limit (the lowest, the highest, one below, one above)
// the page's check and the server's check must agree, so a value the server takes is never refused here. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CARDS, defOf, parseFor } from '../public/v5/features/settings/settings.model.js';
import { SYSTEM_DEFS, parseNumbers } from '../public/v5/features/settings/system.model.js';
import { controlView, errorText } from '../public/v5/features/settings/settings.view.js';
import { ruleText } from '../public/v5/features/settings/settings.refusal.js';
import { system as S } from '../public/v5/strings/en.system.js';
import { defaultSettings, validateSettings } from '../src/core/settings.js';

const FIRE = String.fromCodePoint(0x1F525); // the app counts an emoji as one character, a browser as two
const NUMBER_DEFS = SYSTEM_DEFS.filter((d) => d.kind === 'number');

function withValue(path, value) {
  const settings = structuredClone(defaultSettings());
  const keys = path.split('.');
  const last = keys.pop();
  let at = settings;
  for (const k of keys) at = at[k];
  at[last] = value;
  return settings;
}

/** Does the server's own check refuse this value AT this setting? (The sum rule of the content mix is not about one setting, so it does not count.) */
function serverRefuses(path, value) {
  try {
    validateSettings(withValue(path, value));
    return false;
  } catch (err) {
    return (err.details ?? []).some((d) => d.path === path || d.path.startsWith(`${path}.`));
  }
}
const serverMessages = (path, value) => {
  try { validateSettings(withValue(path, value)); return []; } catch (err) { return (err.details ?? []).map((d) => d.message); }
};
const clientRefuses = (path, raw) => parseFor(defOf(path), raw, undefined).error !== null;

test('every System number is a whole number on the server, and the page knows it (the fraction probe is the server\'s own answer)', () => {
  assert.equal(NUMBER_DEFS.length, 13);
  for (const def of NUMBER_DEFS) {
    const half = Math.floor((def.min + def.max) / 2) + 0.5;
    assert.equal(serverRefuses(def.path, half), true, `${def.path}: the server refuses ${half}`);
    assert.equal(def.int, true, `${def.path}: the page says whole number`);
  }
  assert.ok(SYSTEM_DEFS.filter((d) => d.kind !== 'number').every((d) => d.int === undefined), 'only numbers carry the whole-number mark');
});

test('a whole-number field asks the browser for whole numbers (step 1, a number keypad); every other number field is left as it was', () => {
  for (const def of NUMBER_DEFS) {
    const markup = String(controlView(def, def.min));
    assert.match(markup, /step="1"/, def.path);
    assert.match(markup, /inputmode="numeric"/, def.path);
    assert.doesNotMatch(markup, /step="any"|inputmode="decimal"/, def.path);
  }
  const other = CARDS.filter((c) => c.group !== 'system').flatMap((c) => c.defs).filter((d) => d.kind === 'number' && d.step === undefined);
  assert.ok(other.length > 5, 'there are other number fields to hold unchanged');
  for (const def of other) assert.match(String(controlView(def, 1)), /step="any" inputmode="decimal"/, def.path);
});

test('a number with a fraction is refused with the server\'s own plain wording ("use a whole number"), before the range is looked at', () => {
  const server = serverMessages('backup.keep', 10.5);
  assert.equal(server.length, 1);
  const wording = ruleText(server[0]);
  assert.equal(wording, 'use a whole number');
  const def = defOf('backup.keep');
  for (const raw of ['10.5', '0.5', '61.5', '1e-1']) {
    const { error } = parseFor(def, raw);
    assert.equal(error, 'whole', raw);
    assert.equal(errorText(error, def), `${wording.charAt(0).toUpperCase()}${wording.slice(1)}.`, 'the same words as the server, as a sentence');
  }
  assert.equal(parseFor(def, '10.0').error, null, '10.0 is the whole number 10 (the server gets 10)');
  assert.equal(parseFor(def, '1e1').error, null, '1e1 is the whole number 10');
  assert.equal(parseFor(def, '').error, 'number');
  assert.equal(parseFor(def, 'ten').error, 'number');
});

test('the page never refuses a number the server takes, and refuses what the server refuses, at both edges and just outside them', () => {
  for (const def of NUMBER_DEFS) {
    for (const value of [def.min, def.max, def.min - 1, def.max + 1, Math.floor((def.min + def.max) / 2), def.min + 0.5, def.max - 0.5]) {
      assert.equal(clientRefuses(def.path, String(value)), serverRefuses(def.path, value), `${def.path} = ${value}`);
    }
  }
});

test('when to measure a post: whole hours from 1 to 2160, one to six of them; an empty list is refused (the server wants at least one)', () => {
  const path = 'analytics.snapshotAgesHours';
  const lines = (n, hour = 24) => Array.from({ length: n }, () => String(hour)).join('\n');
  for (const [raw, value] of [[lines(0), []], [lines(1), [24]], [lines(6), Array(6).fill(24)], [lines(7), Array(7).fill(24)],
    ['1', [1]], ['2160', [2160]], ['0', [0]], ['2161', [2161]], ['-1', [-1]], ['1.5', [1.5]], ['24\n6.25', [24, 6.25]], ['1\n2160', [1, 2160]], ['1\n2161', [1, 2161]]]) {
    assert.equal(clientRefuses(path, raw), serverRefuses(path, value), JSON.stringify(raw));
  }
  assert.deepEqual(parseNumbers('1\n6\n24'), { value: [1, 6, 24], error: null });
  assert.deepEqual(parseNumbers(' 1 \r\n\r\n 6 '), { value: [1, 6], error: null });
  assert.equal(parseNumbers('').error, 'itemsFew', 'an empty list is refused here');
  assert.equal(parseNumbers(' \n \r\n').error, 'itemsFew', 'blank lines are an empty list');
  assert.equal(parseNumbers(lines(7)).error, 'itemsMany');
  assert.equal(parseNumbers('0').error, 'entryRange');
  assert.equal(parseNumbers('2161').error, 'entryRange');
  assert.equal(parseNumbers('1.5').error, 'whole');
  assert.equal(parseNumbers('1\nsoon').error, 'numbers');
});

test('the two topic lists: at most 100 and 50 lines, a line at most 80 and 120 characters; an empty list is fine', () => {
  const rows = (n, width = 3) => Array.from({ length: n }, (_, i) => `${i}`.padStart(width, 'x'));
  const cases = [
    ['research.excludeTopics', [[rows(0)], [rows(1)], [rows(100)], [rows(101)], [['x'.repeat(80)]], [['x'.repeat(81)]], [['ok', 'y'.repeat(80), 'ok']], [['ok', 'y'.repeat(81)]], [['x'.repeat(79) + FIRE]], [['x'.repeat(80) + FIRE]], [[FIRE.repeat(80)]], [[FIRE.repeat(81)]]]],
    ['research.competitors', [[rows(0)], [rows(50)], [rows(51)], [['x'.repeat(120)]], [['x'.repeat(121)]], [['x'.repeat(119) + FIRE]], [['x'.repeat(120) + FIRE]], [[FIRE.repeat(120)]], [[FIRE.repeat(121)]]]],
  ];
  for (const [path, list] of cases) {
    for (const [value] of list) assert.equal(clientRefuses(path, value.join('\n')), serverRefuses(path, value), `${path} (${value.length} lines, longest ${Math.max(0, ...value.map((v) => [...v].length))} characters)`);
  }
  assert.equal(parseFor(defOf('research.excludeTopics'), rows(101).join('\n')).error, 'linesMany');
  assert.equal(parseFor(defOf('research.competitors'), rows(51).join('\n')).error, 'linesMany');
  assert.equal(parseFor(defOf('research.excludeTopics'), 'x'.repeat(81)).error, 'lineLong');
  assert.equal(parseFor(defOf('research.competitors'), 'x'.repeat(121)).error, 'lineLong');
  assert.equal(parseFor(defOf('research.excludeTopics'), 'x'.repeat(79) + FIRE).error, null, 'letters and an emoji: 80 characters');
  assert.equal(parseFor(defOf('research.excludeTopics'), 'x'.repeat(80) + FIRE).error, 'lineLong');
  assert.equal(parseFor(defOf('research.competitors'), 'x'.repeat(119) + FIRE).error, null);
  assert.equal(parseFor(defOf('research.competitors'), 'x'.repeat(120) + FIRE).error, 'lineLong');
  assert.deepEqual(parseFor(defOf('research.competitors'), ''), { value: [], error: null });
  assert.deepEqual(parseFor(defOf('research.excludeTopics'), ' a \n\n b\r\nc '), { value: ['a', 'b', 'c'], error: null }, 'blank lines are dropped and each line trimmed, as before');
  assert.equal(parseFor(defOf('research.excludeTopics'), `${' '.repeat(5)}${'x'.repeat(80)}${' '.repeat(5)}`).error, null, 'spaces round a line are not counted (the page sends the trimmed line)');
  assert.equal(parseFor(defOf('research.excludeTopics'), 'x'.repeat(80) + '\n' + rows(99).join('\n')).error, null, '100 lines with the longest 80 characters');
});

test('every refusal here is a plain sentence of its own, with the limit filled in, and no word of the checker or a field path', () => {
  const sayings = [
    ['whole', defOf('backup.keep'), 'Use a whole number.'],
    ['numbers', defOf('analytics.snapshotAgesHours'), 'Use numbers only, one on each line.'],
    ['entryRange', defOf('analytics.snapshotAgesHours'), 'Each number must be from 1 to 2160.'],
    ['itemsFew', defOf('analytics.snapshotAgesHours'), 'Add a number. This list cannot be empty.'],
    ['itemsMany', defOf('analytics.snapshotAgesHours'), 'Use at most 6 numbers.'],
    ['linesMany', defOf('research.excludeTopics'), 'Use at most 100 lines.'],
    ['linesMany', defOf('research.competitors'), 'Use at most 50 lines.'],
    ['lineLong', defOf('research.excludeTopics'), 'Each line must be at most 80 characters.'],
    ['lineLong', defOf('research.competitors'), 'Each line must be at most 120 characters.'],
  ];
  for (const [code, def, text] of sayings) {
    assert.equal(errorText(code, def), text, `${code} ${def.path}`);
    assert.doesNotMatch(errorText(code, def), /\{|expected|received|zod|<=|>=|undefined|NaN/);
  }
  assert.equal(S.errors.whole, 'Use a whole number.');
});
