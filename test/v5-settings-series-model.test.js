// App v5 (UI3 Settings B3 fix round): the pure side of the Series list card in Settings > System. The list is not one of the 201 settings the
// screen draws as fields (it is a list of items, saved on its own as { series: [...] }), so the field count must stay exactly 201. The rules of an
// item are the app's own (src/core/settings.js: seriesSchema, 1 to 20 items); the page may refuse only what the app refuses, and every value at the
// edge of a limit is asked of the app's own check. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS } from '../public/v2/features/settings/settings-b.fields.js';
import { ALL_AI_FIELDS } from '../public/v2/features/settings/ai.model.js';
import { ALL_SYSTEM_FIELDS } from '../public/v2/features/settings/system.model.js';
import { INDEX } from '../public/v2/features/settings/settings-index.js';
import { CARDS, GROUPS, defOf, fieldHref, resolveTarget } from '../public/v5/features/settings/settings.model.js';
import {
  LIMITS, PILLARS, FIELD_NAMES, readSeries, draftOf, blankItem, listOf, sameList, checkItem, checkDraft, problemsOf, requestOf, itemWords, refusalText, seriesHref,
} from '../public/v5/features/settings/series.model.js';
import { ruleText } from '../public/v5/features/settings/settings.refusal.js';
import { series as S } from '../public/v5/strings/en.series.js';
import { defaultSettings, validateSettings } from '../src/core/settings.js';

const HOSTILE = '"><img src=x onerror=alert(1)>';
const SAVED = () => structuredClone(defaultSettings().series);
const uids = () => { let n = 0; return () => `u${(n += 1)}`; };
// The app counts characters as code points (an emoji is ONE), a browser counts UTF-16 units (an emoji is two): the page must side with the app.
const EMOJI = String.fromCodePoint(0x1F600);
const EMOJI_NAMES = [EMOJI, `a${EMOJI}`, 'x'.repeat(59) + EMOJI, 'x'.repeat(60) + EMOJI, EMOJI.repeat(30), EMOJI.repeat(60), EMOJI.repeat(61)];
const EMOJI_FORMATS = ['x'.repeat(39) + EMOJI, 'x'.repeat(40) + EMOJI, EMOJI.repeat(40), EMOJI.repeat(41)];
const base = () => ({ id: 'ab', name: 'ab', pillar: 'tutorial', format: '', durationSeconds: 10, needsDemo: false });
const asDraft = (item, uid = 'u1') => ({ uid, ...item, durationSeconds: String(item.durationSeconds) });

/** The app's own check of a list: the paths it refuses (each "series.<index>.<field>", or "series" for the size of the list). */
function serverRefuses(list) {
  try {
    validateSettings({ ...structuredClone(defaultSettings()), series: list });
    return [];
  } catch (err) {
    return (err.details ?? []).map((d) => d.path).filter((p) => p === 'series' || p.startsWith('series.'));
  }
}
const serverMessages = (list) => {
  try { validateSettings({ ...structuredClone(defaultSettings()), series: list }); return []; } catch (err) { return (err.details ?? []).map((d) => d.message); }
};
const serverFields = (item) => new Set(serverRefuses([item]).map((p) => p.split('.')[2]));
const clientFields = (item) => new Set(checkItem(asDraft(item)).map((p) => p.field));

test('a name and a format are counted in characters as the app counts them (an emoji is one): the page takes 59 letters and an emoji, refuses one emoji alone as too short, takes 60 and refuses 61', () => {
  const name = (s) => checkItem({ ...asDraft(base()), name: s }).find((p) => p.field === 'name')?.rule ?? null;
  const format = (s) => checkItem({ ...asDraft(base()), format: s }).find((p) => p.field === 'format')?.rule ?? null;
  assert.equal(name(EMOJI), 'nameShort');
  assert.equal(name(`a${EMOJI}`), null);
  assert.equal(name('x'.repeat(59) + EMOJI), null);
  assert.equal(name(EMOJI.repeat(60)), null);
  assert.equal(name(EMOJI.repeat(61)), 'nameLong');
  assert.equal(format('x'.repeat(39) + EMOJI), null);
  assert.equal(format(EMOJI.repeat(41)), 'formatLong');
});

test('a long name in a sentence is cut by characters, never through the middle of an emoji', () => {
  const words = itemWords([{ name: 'a' + EMOJI.repeat(45) }], 0);
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(words), false, 'no half of an emoji');
  assert.ok(words.includes('a' + EMOJI.repeat(39) + '…'));
});

// ---------- the count of fields stays 201: the list is not a field ----------
test('the 201 count is untouched: the series list is not one of the settings drawn as fields (138 + 32 + 31)', () => {
  const drawn = CARDS.flatMap((c) => c.defs);
  assert.equal(drawn.length, 201);
  assert.equal(new Set(drawn.map((d) => d.path)).size, 201);
  const older = Object.values(FIELDS).flatMap((tabs) => Object.values(tabs).flat()).length;
  assert.equal(older + ALL_AI_FIELDS.length + ALL_SYSTEM_FIELDS.length, 201, `${older} + ${ALL_AI_FIELDS.length} + ${ALL_SYSTEM_FIELDS.length}`);
  assert.equal(Object.keys(INDEX).length, 201);
  assert.ok(!drawn.some((d) => d.path === 'series' || d.path.startsWith('series.')), 'no definition is the series list or a part of it');
  assert.ok(!Object.keys(INDEX).some((path) => path === 'series' || path.startsWith('series.')), 'the older registry of settings does not hold it either');
  assert.equal(defOf('series'), null);
  assert.equal(defOf('series.0.name'), null);
  assert.equal(fieldHref('series'), '#/settings', 'a field address is only for the 201');
  const stands = ALL_SYSTEM_FIELDS.map((d) => GROUPS.find((g) => g.cards.some((c) => c.defs.some((x) => x.path === d.path)))?.id);
  assert.equal(stands.filter((id) => id === 'system').length, 30);
  assert.equal(stands.filter((id) => id === 'reel-engine').length, 1, 'the switch of the paper reels stands with the drawn reels: the 31 are all there');
});

test('its own deep link opens the System group and only names the part (it scrolls; it changes and reads nothing)', () => {
  assert.equal(seriesHref, '#/settings/system?field=series');
  assert.deepEqual(resolveTarget(['system'], { field: 'series' }), { group: 'system', field: 'series' });
  assert.deepEqual(resolveTarget([], { field: 'series' }), { group: 'system', field: 'series' });
  assert.deepEqual(resolveTarget(['rules'], { field: 'series' }), { group: 'system', field: 'series' }, 'the part decides the group, as a field does');
  assert.deepEqual(resolveTarget(['system'], {}), { group: 'system', field: null });
  for (const odd of ['__proto__', 'constructor', '../x', '%2e%2e', 'series.0', 'SERIES', 'x'.repeat(500)]) assert.deepEqual(resolveTarget(['system'], { field: odd }), { group: 'system', field: null }, odd);
});

// ---------- reading the list ----------
test('the list is read field by field: only the six known fields with the right types are kept; anything damaged reads as unknown (null)', () => {
  const list = readSeries(SAVED());
  assert.equal(list.length, SAVED().length);
  assert.deepEqual(list[0], SAVED()[0]);
  assert.ok(Object.isFrozen(list) && Object.isFrozen(list[0]));
  assert.deepEqual(Object.keys(list[0]), FIELD_NAMES);
  const extra = readSeries([{ ...base(), secret: 'x', __proto__: { y: 1 } }]);
  assert.deepEqual(Object.keys(extra[0]), FIELD_NAMES, 'an extra field is dropped');
  for (const bad of [undefined, null, 'x', 7, {}, [], [null], [1], ['a'], [{ ...base(), id: 5 }], [{ ...base(), name: null }], [{ ...base(), pillar: 'other' }], [{ ...base(), pillar: '__proto__' }],
    [{ ...base(), format: undefined }], [{ ...base(), durationSeconds: '40' }], [{ ...base(), durationSeconds: NaN }], [{ ...base(), durationSeconds: Infinity }], [{ ...base(), needsDemo: 'true' }], [{ ...base(), needsDemo: 1 }], [base(), null]]) {
    assert.equal(readSeries(bad), null, JSON.stringify(bad));
  }
  assert.equal(readSeries(Array.from({ length: 21 }, () => base())), null, 'a list the app could not hold is damaged');
  assert.notEqual(readSeries(Array.from({ length: 20 }, () => base())), null);
  assert.notEqual(readSeries([{ ...base(), durationSeconds: 5, id: 'A' }]), null, 'a value out of range is still READ (the app decides at save); only a wrong kind of value is damage');
});

test('a draft gives every item its own name for the page (uid), keeps the typed length as text, and turns back into the list the app sends', () => {
  const next = uids();
  const draft = draftOf(readSeries(SAVED()), next);
  assert.deepEqual(draft.map((d) => d.uid), SAVED().map((_, i) => `u${i + 1}`));
  assert.equal(typeof draft[0].durationSeconds, 'string');
  assert.deepEqual(listOf(draft), SAVED(), 'untouched, the draft is the saved list');
  assert.deepEqual(Object.keys(listOf(draft)[0]), FIELD_NAMES, 'no uid is ever sent');
  assert.deepEqual(blankItem('u9'), { uid: 'u9', id: '', name: '', pillar: 'tutorial', format: '', durationSeconds: '40', needsDemo: false });
  assert.ok(Object.isFrozen(draft) && Object.isFrozen(draft[0]) && Object.isFrozen(blankItem('u9')));
  assert.ok(sameList(listOf(draft), SAVED()));
  assert.ok(!sameList(listOf(draft), SAVED().slice(1)));
  assert.ok(!sameList(listOf(draft), SAVED().map((s, i) => (i === 0 ? { ...s, name: `${s.name} ` } : s))));
  assert.ok(!sameList(listOf(draft), SAVED().map((s, i) => (i === 1 ? { ...s, needsDemo: !s.needsDemo } : s))));
  assert.ok(!sameList(listOf(draft), [...SAVED()].reverse()), 'the order is part of the list');
  assert.ok(!sameList([{ ...base(), durationSeconds: NaN }], [{ ...base(), durationSeconds: NaN }]), 'a length that is not a number is never "the same as saved"');
});

test('the request is one PUT of the whole list under one key: nothing else of the settings can travel with it', () => {
  const req = requestOf(SAVED());
  assert.deepEqual(Object.keys(req).sort(), ['body', 'method', 'path']);
  assert.equal(req.method, 'PUT');
  assert.equal(req.path, '/api/settings');
  assert.deepEqual(Object.keys(req.body), ['series']);
  assert.deepEqual(req.body.series, SAVED());
  assert.ok(Object.isFrozen(req));
  assert.deepEqual(Object.keys(requestOf([{ ...base(), uid: 'u1', extra: 1 }]).body.series[0]), FIELD_NAMES, 'only the six fields of an item');
});

// ---------- the rules are the app's own ----------
test('limits: one to twenty series; a code of 2 to 40; a name of 2 to 60; a format up to 40; a length of 10 to 180 whole seconds; three kinds', () => {
  assert.deepEqual(LIMITS, { items: { min: 1, max: 20 }, id: { min: 2, max: 40 }, name: { min: 2, max: 60 }, format: { max: 40 }, seconds: { min: 10, max: 180 } });
  assert.deepEqual([...PILLARS], ['tutorial', 'news', 'experiment']);
});

test('item by item the page agrees with the app at the edge of every limit: no value the app takes is refused, none it refuses is taken', () => {
  const cases = {
    id: ['', 'a', 'ab', 'a-', '--', '09', 'a'.repeat(40), 'a'.repeat(41), 'AB', 'a_b', 'a b', 'é1', 'ab\n', ' ab', 'ab '],
    name: ['', 'a', 'ab', '  ', ' a ', 'x'.repeat(60), 'x'.repeat(61), HOSTILE, ...EMOJI_NAMES],
    pillar: ['tutorial', 'news', 'experiment', 'Tutorial', '', 'other', '__proto__', 'constructor', 'toString'],
    format: ['', 'x', 'x'.repeat(40), 'x'.repeat(41), ...EMOJI_FORMATS],
    durationSeconds: [9, 10, 11, 100, 179, 180, 181, 0, -5, 9.5, 10.5, 179.5, 1000, 1e3],
    needsDemo: [true, false, 'yes', 1, null, 'false'],
  };
  for (const [field, values] of Object.entries(cases)) {
    for (const value of values) {
      const item = { ...base(), [field]: value };
      const draft = field === 'durationSeconds' ? asDraft(item) : { uid: 'u1', ...item };
      const found = new Set(checkItem(draft).map((p) => p.field));
      assert.equal(found.has(field), serverFields(item).has(field), `${field} = ${JSON.stringify(value)}`);
    }
  }
  assert.deepEqual([...clientFields(base())], [], 'a good item has no problem');
  assert.deepEqual([...clientFields({ id: 'A', name: 'x', pillar: 'z', format: 'f'.repeat(41), durationSeconds: 9.5, needsDemo: 'y' })].sort(), [...serverFields({ id: 'A', name: 'x', pillar: 'z', format: 'f'.repeat(41), durationSeconds: 9.5, needsDemo: 'y' })].sort(), 'all six wrong together');
});

test('a length typed as text: a number with a fraction is "use a whole number" (before the range), no number is "use a number", and 1e1 is the whole number 10', () => {
  const rule = (text) => checkItem({ uid: 'u1', ...base(), durationSeconds: text }).find((p) => p.field === 'durationSeconds')?.rule ?? null;
  assert.equal(rule('40'), null);
  assert.equal(rule(' 40 '), null);
  assert.equal(rule('1e1'), null);
  assert.equal(rule('10.0'), null);
  assert.equal(rule('9.5'), 'whole');
  assert.equal(rule('181.5'), 'whole');
  assert.equal(rule('9'), 'low');
  assert.equal(rule('181'), 'high');
  assert.equal(rule(''), 'number');
  assert.equal(rule('abc'), 'number');
  assert.equal(rule('Infinity'), 'number');
  assert.equal(rule(undefined), 'number');
});

test('the size of the list: 1 to 20, as the app holds it', () => {
  for (const n of [0, 1, 2, 19, 20, 21, 25]) {
    const list = Array.from({ length: n }, (_, i) => ({ ...base(), id: `ab${i}` }));
    const draft = list.map((s, i) => asDraft(s, `u${i}`));
    assert.equal(checkDraft(draft).count, serverRefuses(list).includes('series') ? (n < 1 ? 'few' : 'many') : null, `${n} series`);
  }
});

test('every rule is said in the app\'s own plain words: the sentence is the one the Settings screen says for the app\'s own message, with the limit filled in', () => {
  const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (w, k) => vars[k] ?? w);
  const messageOf = (item, field) => serverMessages([item]).find((m, i) => serverRefuses([item])[i]?.endsWith(`.${field}`));
  const said = (item, field) => ruleText(messageOf(item, field));
  assert.equal(said({ ...base(), name: 'a' }, 'name'), fill(S.rules.nameShort, { min: LIMITS.name.min }));
  assert.equal(said({ ...base(), name: 'x'.repeat(61) }, 'name'), fill(S.rules.nameLong, { max: LIMITS.name.max }));
  assert.equal(said({ ...base(), format: 'x'.repeat(41) }, 'format'), fill(S.rules.formatLong, { max: LIMITS.format.max }));
  assert.equal(said({ ...base(), pillar: 'x' }, 'pillar'), S.rules.pillar);
  assert.equal(said({ ...base(), durationSeconds: 9.5 }, 'durationSeconds'), S.rules.whole);
  assert.equal(said({ ...base(), durationSeconds: 9 }, 'durationSeconds'), fill(S.rules.low, { min: LIMITS.seconds.min }));
  assert.equal(said({ ...base(), durationSeconds: 181 }, 'durationSeconds'), fill(S.rules.high, { max: LIMITS.seconds.max }));
  assert.equal(said({ ...base(), needsDemo: 'y' }, 'needsDemo'), S.rules.demo);
  assert.equal(ruleText(messageOf({ ...base(), id: 'A' }, 'id')), 'this value is not accepted', 'the app\'s pattern message never reaches the screen');
  assert.match(S.rules.id, /^use 2 to 40 small letters, numbers or dashes$/);
});

// ---------- what the app's refusal names ----------
test('the app\'s refusal names items by their place: "series.2.durationSeconds" is the third item\'s length; anything else is ignored', () => {
  const draft = draftOf(readSeries(SAVED()), uids());
  const found = problemsOf(['series.2.durationSeconds', 'series.0.id', 'series.2.durationSeconds'], draft);
  assert.deepEqual(found.items.map((p) => [p.index, p.uid, p.field]), [[0, 'u1', 'id'], [2, 'u3', 'durationSeconds']], 'in list order, once each');
  assert.equal(found.count, null);
  for (const path of ['series.99.id', 'series.-1.id', 'series.1.__proto__', 'series.1.constructor', 'series.x.id', 'series..id', 'series.1', 'series.1.id.extra', 'backup.keep', '', null, 7, {}, 'SERIES.0.id', '../x', 'series.1e0.id', 'series.01.id'.replace('01', '00')]) {
    assert.deepEqual(problemsOf([path], draft).items, [], String(path));
  }
  const big = Array.from({ length: 21 }, (_, i) => ({ uid: `b${i}`, ...base() }));
  assert.equal(problemsOf(['series'], big).count, 'many', 'the whole list, with more than the app holds');
  assert.equal(problemsOf(['series'], []).count, 'few');
  assert.equal(problemsOf(['series'], draft).count, null, 'a list within the limits: the size is not blamed');
  assert.deepEqual(problemsOf('not a list', draft), { items: [], count: null });
  assert.deepEqual(problemsOf(undefined, draft), { items: [], count: null });
});

test('a place exactly one past the end of the list (and far past it) names nothing and does not throw', () => {
  const draft = SAVED().map((x, i) => ({ uid: `u${i}`, ...x, durationSeconds: String(x.durationSeconds) }));
  for (const path of [`series.${draft.length}.id`, `series.${draft.length + 1}.name`, 'series.999999999999.id', `series.${draft.length - 1}.id`]) {
    const found = problemsOf([path], draft);
    assert.deepEqual(found.items.map((p) => `${p.index}.${p.field}`), path.endsWith(`${draft.length - 1}.id`) ? [`${draft.length - 1}.id`] : [], path);
  }
  assert.equal(refusalText(problemsOf([`series.${draft.length}.id`], draft), draft), S.said.refused, 'a refusal that names nothing on the list is said generally');
});

test('the words of a refusal name the item by its place and its name, say which field and the rule, never the app\'s own text, and stop at three', () => {
  const draft = draftOf(readSeries(SAVED()), uids()).map((d, i) => (i === 1 ? { ...d, name: HOSTILE, durationSeconds: '9.5' } : i === 2 ? { ...d, id: 'Bad Id' } : d));
  const found = problemsOf(['series.1.durationSeconds', 'series.2.id'], draft);
  const text = refusalText(found, draft);
  assert.equal(text, `Series 2 ("${HOSTILE}"): Length in seconds: use a whole number. Series 3 ("${draft[2].name}"): Code: use 2 to 40 small letters, numbers or dashes.`);
  assert.equal(itemWords(draft, 0), 'Series 1 ("AI in Under a Minute")');
  assert.equal(itemWords([{ name: '' }], 0), 'Series 1');
  assert.equal(itemWords([{ name: 'x'.repeat(100) }], 0), `Series 1 ("${'x'.repeat(40)}…")`, 'a long name is cut');
  const many = problemsOf(['series.0.id', 'series.1.id', 'series.2.id', 'series.3.id', 'series.4.id'], draft.map((d) => ({ ...d, id: 'A' })));
  assert.match(refusalText(many, draft), /And 2 more\.$/);
  assert.equal((refusalText(many, draft).match(/Series \d/g) ?? []).length, 3);
  assert.equal(refusalText({ items: [], count: 'many' }, draft), 'The list can hold at most 20 series.');
  assert.equal(refusalText({ items: [], count: 'few' }, []), 'The list needs at least 1 series.');
  assert.equal(refusalText({ items: [], count: null }, draft), S.said.refused);
  assert.doesNotMatch(refusalText(found, draft), /series\.\d|zod|expected|received|<=|>=|undefined/);
});

test('the checker of a draft returns the same problems the app\'s refusal would name, in list order, with the rule', () => {
  const draft = [asDraft({ ...base(), id: 'good-one' }, 'u1'), asDraft({ ...base(), id: 'A', durationSeconds: 9 }, 'u2'), asDraft({ ...base(), name: '' }, 'u3')];
  const found = checkDraft(draft);
  assert.deepEqual(found.problems.map((p) => [p.index, p.uid, p.field, p.rule]), [[1, 'u2', 'id', 'id'], [1, 'u2', 'durationSeconds', 'low'], [2, 'u3', 'name', 'nameShort']]);
  assert.equal(found.count, null);
  const serverSays = serverRefuses(listOf(draft)).sort();
  assert.deepEqual(found.problems.map((p) => `series.${p.index}.${p.field}`).sort(), serverSays, 'the same places the app names');
  assert.deepEqual(checkDraft([]).problems, []);
  assert.equal(checkDraft([]).count, 'few');
});
