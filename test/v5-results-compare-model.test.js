// UI3 step 10: two posts compared at the same age (24 hours, 72 hours, 7 days). The pure part: who is compared, what each cell says, who is ahead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_VIEWS } from '../public/v5/features/results/results.model.js';
import { atAge, defaultHours, pairPlan } from '../public/v5/features/results/compare.model.js';
import { checkEntry, entryPlan } from '../public/v5/features/results/compare.entry.js';

const T0 = Date.parse('2026-12-20T00:00:00Z');
const HOUR = 3_600_000;
const row = (id, platform, contentId = 'v' + id) => ({ id: platform + id, contentId, title: 'Clip ' + id, platform, publishedAt: new Date(T0 - id * 86400000).toISOString(), sample: false, durationSeconds: 20 + id });
const reading = (value, ageHours, source = 'api') => ({ value, ageHours, source });
const side = (id, extra = {}) => ({ id, title: 'Clip ' + id, platform: 'youtube', publishedAt: new Date(T0 - 10 * 86400000).toISOString(), trial: null, tracked: false,
  currentHours: null, availableHours: [24, 72, 168], ...extra });
const check = (a24 = {}, b24 = {}, a72 = {}, b72 = {}) => [{ hours: 24, a: a24, b: b24 }, { hours: 72, a: a72, b: b72 }, { hours: 168, a: {}, b: {} }];
const answer = (checkIns, a = {}, b = {}) => ({ a: side('a', a), b: side('b', b), checkIns });
const cells = (table, key) => table.rows.find(r => r.key === key);

test('the pair: the newest post of each video on every platform both are on; only YouTube and Instagram can be read at an age', () => {
  const posts = [row(1, 'youtube'), row(2, 'youtube'), row(1, 'instagram'), row(2, 'instagram'), row(1, 'facebook'), row(2, 'facebook'), row(3, 'youtube')];
  const plan = pairPlan(posts, ['v1', 'v2']);
  assert.deepEqual(plan.titles, ['Clip 1', 'Clip 2']);
  assert.deepEqual(plan.shared.map(s => [s.platform, s.a, s.b]), [['youtube', 'youtube1', 'youtube2'], ['instagram', 'instagram1', 'instagram2']]);
  assert.deepEqual(plan.unsupported, ['facebook']);
  assert.deepEqual(plan.shared.map(s => s.lengths), [[21, 22], [21, 22]], 'the length of each video comes with the pair');
  assert.deepEqual(pairPlan([{ ...row(1, 'youtube'), durationSeconds: undefined }, row(2, 'youtube')], ['v1', 'v2']).shared[0].lengths, [null, 22]);
  const none = pairPlan([row(1, 'youtube'), row(2, 'instagram')], ['v1', 'v2']);
  assert.deepEqual([none.shared, none.unsupported], [[], []]);
});

test('samples and a second post of the same video: the newest wins, a sample is never used', () => {
  const newer = { ...row(1, 'youtube'), id: 'new', publishedAt: new Date(T0).toISOString() };
  const sample = { ...row(2, 'youtube'), id: 'sample', sample: true };
  const plan = pairPlan([row(1, 'youtube'), newer, row(2, 'youtube'), sample], ['v1', 'v2']);
  assert.deepEqual(plan.shared.map(s => [s.a, s.b]), [['new', 'youtube2']]);
});

test('a reading at the age asked for is shown plainly; a reading of another age says when it was read', () => {
  const data = answer(check({ views: reading(300, 24.4), shownInFeed: reading(900, 30, 'manual_form') }, { views: reading(100, 24) }));
  const table = atAge(data, 24);
  assert.deepEqual(cells(table, 'views').a, { kind: 'read', value: 300, ageHours: 24.4, typed: false, off: false });
  assert.deepEqual(cells(table, 'shownInFeed').a, { kind: 'read', value: 900, ageHours: 30, typed: true, off: true });
});

test('no reading is said as no reading, never zero; a post that is too young says so; a real zero stays a number', () => {
  const data = answer(check({ views: reading(0, 24) }, {}), {}, { availableHours: [] });
  const views = cells(atAge(data, 24), 'views');
  assert.deepEqual([views.a.kind, views.a.value, views.b.kind], ['read', 0, 'young']);
  const old = atAge(answer(check({ views: reading(5, 24) }, {})), 24);
  assert.equal(cells(old, 'views').b.kind, 'none');
});

test('rows: YouTube starts with Shown in feed; rows nobody has are left out; Instagram skip rate counts lower as better', () => {
  const yt = atAge(answer(check({ shownInFeed: reading(900, 24), shares: reading(3, 24) }, { shownInFeed: reading(400, 24) })), 24);
  assert.deepEqual(yt.rows.map(r => r.key), ['shownInFeed', 'shares']);
  const ig = (key, a, b) => atAge({ a: side('a', { platform: 'instagram' }), b: side('b', { platform: 'instagram' }), checkIns: check({ [key]: reading(a, 24), views: reading(500, 24) }, { [key]: reading(b, 24), views: reading(500, 24) }) }, 24);
  assert.equal(cells(ig('reels_skip_rate', 30, 40), 'reels_skip_rate').ahead, 'a');
  assert.equal(cells(ig('reach', 300, 400), 'reach').ahead, 'b');
  assert.equal(cells(ig('ig_reels_avg_watch_time', 6400, 7000), 'ig_reels_avg_watch_time').a.value, 6400);
  assert.equal(cells(ig('ig_reels_avg_watch_time', 6400, 7000), 'ig_reels_avg_watch_time').divisor, 1000);
});

test('ahead needs both readings, a real difference, readings of about the same age, and enough views', () => {
  const at = (a, b) => cells(atAge(answer(check({ views: a }, { views: b })), 24), 'views');
  assert.equal(at(reading(300, 24), reading(200, 24)).ahead, 'a');
  assert.equal(at(reading(200, 24), reading(200, 24)).ahead, null);
  assert.equal(at(reading(300, 24), undefined).ahead, null);
  const far = at(reading(300, 17), reading(200, 31));
  assert.equal(far.ahead, null);
  assert.equal(atAge(answer(check({ views: reading(300, 17) }, { views: reading(200, 31) })), 24).mixedAge, true);
  const few = atAge(answer(check({ views: reading(MIN_VIEWS - 1, 24) }, { views: reading(5, 24) })), 24);
  assert.deepEqual([cells(few, 'views').ahead, few.tooFew], [null, true]);
  const enough = atAge(answer(check({ views: reading(MIN_VIEWS, 24) }, { views: reading(MIN_VIEWS + 5, 24) })), 24);
  assert.deepEqual([cells(enough, 'views').ahead, enough.tooFew], ['b', false]);
});

test('a trial reel in the pair: nobody is ahead, and each post says its audience when it is known', () => {
  const ig = extra => side('x', { platform: 'instagram', ...extra });
  const data = { a: ig({ id: 'a', trial: 'MANUAL' }), b: ig({ id: 'b' }), checkIns: check({ views: reading(500, 24) }, { views: reading(200, 24) }) };
  const table = atAge(data, 24);
  assert.deepEqual(table.audiences, ['trial', 'normal']);
  assert.equal(table.trialInPair, true);
  assert.equal(cells(table, 'views').ahead, null);
  const link = atAge({ ...data, a: ig({ id: 'a', tracked: true }), b: ig({ id: 'b', tracked: true }) }, 24);
  assert.deepEqual(link.audiences, [null, null], 'a post followed from outside has no known audience');
  assert.deepEqual(atAge(answer(check()), 24).audiences, [null, null], 'YouTube has no trial setting');
});

test('nothing read at the age at all is its own answer', () => {
  assert.equal(atAge(answer(check()), 72).anyReading, false);
  assert.equal(atAge(answer(check({ views: reading(1, 24) })), 24).anyReading, true);
});

test('the age to open at: the oldest one where a platform has a reading for both, else the oldest both are old enough for', () => {
  const both = { views: reading(10, 24) };
  assert.equal(defaultHours([answer(check(both, both, both, both))]), 72);
  assert.equal(defaultHours([answer(check(both, both))]), 24);
  assert.equal(defaultHours([answer(check({}, {}), { availableHours: [24, 72] }, { availableHours: [24] })]), 24);
  assert.equal(defaultHours([answer(check(), { availableHours: [] }, { availableHours: [] })]), 24);
});

const plan = (extra = {}, hours = 24, readings = {}) => entryPlan(side('a', extra), hours, readings, T0);
test('Add the numbers: only for an age the post has reached, only for numbers still missing, and the reading age only for a past check-in', () => {
  const youtube = plan({ currentHours: 24 });
  assert.deepEqual(youtube.fields.map(f => f.name), ['shownInFeed', 'stayedPct']);
  assert.equal(youtube.needsAge, false);
  assert.deepEqual(plan({ currentHours: 72 }, 24).window, [15.6, 32.4]);
  assert.equal(plan({ currentHours: 72 }, 24).needsAge, true);
  assert.deepEqual(plan({ currentHours: 24 }, 24, { shownInFeed: reading(1, 24) }).fields.map(f => f.name), ['stayedPct']);
  assert.equal(plan({ currentHours: 24 }, 24, { shownInFeed: reading(1, 24), stayedToWatchPct: reading(1, 24) }), null);
  assert.equal(plan({ availableHours: [24] }, 72), null, 'not 72 hours old yet');
  assert.deepEqual(plan({ platform: 'instagram', currentHours: 24 }).fields.map(f => f.name), ['skipRate']);
});

test('the numbers are checked before they are sent, and what is sent is exactly what the numbers route reads', () => {
  const p = plan({ currentHours: 24 });
  assert.deepEqual(checkEntry(p, { values: { shownInFeed: '540', stayedPct: '' }, readingAgeHours: '' }), { errors: [], body: { hours: 24, values: { shownInFeed: 540 } } });
  assert.equal(checkEntry(p, { values: { shownInFeed: '', stayedPct: '  ' } }).errors[0].field, 'form');
  const bad = field => checkEntry(p, { values: { [field[0]]: field[1] } }).errors[0];
  assert.equal(bad(['shownInFeed', '-1']).field, 'shownInFeed');
  assert.ok(bad(['shownInFeed', '1.2K']).message.includes('Digits only, for example 2400'));
  assert.equal(bad(['shownInFeed', '3.5']).field, 'shownInFeed');
  assert.equal(bad(['shownInFeed', 'abc']).field, 'shownInFeed');
  assert.equal(bad(['stayedPct', '101']).field, 'stayedPct');
  assert.deepEqual(checkEntry(p, { values: { stayedPct: '33.4' } }).body.values, { stayedPct: 33.4 });
  assert.equal(checkEntry(p, { values: { shownInFeed: '0' } }).body.values.shownInFeed, 0, 'a typed zero is a number');
  assert.equal(checkEntry(p, { values: { shownInFeed: '9e99' } }).errors.length, 1);
});

test('a past check-in needs the age of the post when it was read: inside the window and not in the future', () => {
  const past = entryPlan(side('a', { currentHours: 72, availableHours: [24, 72], publishedAt: new Date(T0 - 80 * HOUR).toISOString() }), 24, {}, T0);
  const send = age => checkEntry(past, { values: { shownInFeed: '10' }, readingAgeHours: age });
  assert.equal(send('').errors[0].field, 'readingAgeHours');
  assert.equal(send('10').errors[0].field, 'readingAgeHours', 'before the window');
  assert.equal(send('40').errors[0].field, 'readingAgeHours', 'after the window');
  assert.deepEqual(send('26').body, { hours: 24, readingAgeHours: 26, values: { shownInFeed: 10 } });
  const young = entryPlan(side('a', { currentHours: 72, availableHours: [24, 72], publishedAt: new Date(T0 - 25 * HOUR).toISOString() }), 24, {}, T0);
  assert.equal(checkEntry(young, { values: { shownInFeed: '10' }, readingAgeHours: '30' }).errors[0].field, 'readingAgeHours', 'not in the future');
});

const ig = (a, b) => ({ a: side('a', { platform: 'instagram' }), b: side('b', { platform: 'instagram' }), checkIns: check(a, b) });
test('a post whose size is not known: nobody is ahead, and it is not said as too few views', () => {
  const skip = value => ({ reels_skip_rate: reading(value, 24) });
  const none = atAge(ig(skip(30), skip(60)), 24);
  assert.deepEqual([cells(none, 'reels_skip_rate').ahead, none.unknownSize, none.tooFew], [null, true, false]);
  const one = atAge(ig({ ...skip(30), views: reading(900, 24) }, skip(60)), 24);
  assert.deepEqual([cells(one, 'reels_skip_rate').ahead, one.unknownSize], [null, true]);
  const known = atAge(ig({ ...skip(30), reach: reading(900, 24) }, { ...skip(60), views: reading(800, 24) }), 24);
  assert.deepEqual([cells(known, 'reels_skip_rate').ahead, known.unknownSize], ['a', false]);
});

test('close numbers name nobody: the shown numbers are equal, or the gap is under 2% of the larger one', () => {
  const at = (a, b, key = 'views') => cells(atAge(answer(check({ views: reading(900, 24), [key]: reading(a, 24) }, { views: reading(900, 24), [key]: reading(b, 24) })), 24), key).ahead;
  assert.equal(at(1000, 1001), null);
  assert.equal(at(1000, 1019), null);
  assert.equal(at(1000, 1030), 'b');
  assert.equal(at(30.04, 30.01, 'stayedToWatchPct'), null, 'both read 30');
  assert.equal(at(30, 35, 'stayedToWatchPct'), 'b');
  assert.equal(at(0, 5, 'shares'), 'b');
});

test('average watch time in seconds says nobody is ahead unless both videos are known to be the same length', () => {
  const data = answer(check({ averageViewDuration: reading(20, 24), views: reading(900, 24) }, { averageViewDuration: reading(10, 24), views: reading(900, 24) }));
  const lead = lengths => cells(atAge(data, 24, lengths), 'averageViewDuration').ahead;
  assert.equal(lead([30, 30]), 'a');
  assert.equal(lead([30, 45]), null, 'the lengths differ');
  assert.equal(lead([30, null]), null, 'a length is not known');
  assert.equal(lead(undefined), null);
  assert.equal(atAge(data, 24, [30, 45]).lengthNote, true);
  assert.equal(atAge(data, 24, [30, 30]).lengthNote, false);
});

test('numbers copied from Studio: plain thousands groups and a % on the percent boxes are read; anything unclear is refused', () => {
  const p = plan({ currentHours: 24 });
  const sent = (name, text) => checkEntry(p, { values: { [name]: text } });
  assert.equal(sent('shownInFeed', '2,400').body.values.shownInFeed, 2400);
  assert.equal(sent('shownInFeed', '1,20,000').body.values.shownInFeed, 120000);
  assert.equal(sent('shownInFeed', '1,234,567').body.values.shownInFeed, 1234567);
  assert.equal(sent('stayedPct', '35%').body.values.stayedPct, 35);
  assert.equal(sent('stayedPct', '33.4 %').body.values.stayedPct, 33.4);
  for (const text of ['35,5', '1.2K', '2,40', '12,34,5', '-1', '12 3', ',5', '5,', '0,500', '00,500']) {
    const out = sent('shownInFeed', text);
    assert.equal(out.body, null, text);
    assert.ok(out.errors[0].message.includes('Digits only, for example 2400'), text);
  }
  assert.equal(sent('shownInFeed', '5%').body, null, 'a % belongs to the percent boxes only');
});

test('YouTube without views: the number that stands in for the size of the audience is named, never called views', () => {
  const by = (a, b) => atAge(answer(check(a, b)), 24);
  const stayed = (value, extra) => ({ stayedToWatchPct: reading(value, 24, 'manual_form'), ...extra });
  const feed = n => ({ shownInFeed: reading(n, 24, 'manual_form') });
  const views = n => ({ views: reading(n, 24) });
  const typed = by(stayed(40, feed(500)), stayed(70, feed(500)));
  assert.deepEqual([cells(typed, 'stayedToWatchPct').ahead, typed.standIns, typed.tooFew], ['b', ['shownInFeed'], false]);
  const one = by(stayed(40, views(500)), stayed(70, feed(500)));
  assert.deepEqual([cells(one, 'stayedToWatchPct').ahead, one.standIns], ['b', ['shownInFeed']], 'one side by views, the other by the feed');
  assert.deepEqual(by(stayed(40, { ...views(500), ...feed(900) }), stayed(70, views(500))).standIns, [], 'with views on both sides nothing stands in');
  assert.deepEqual(by(stayed(40, feed(500)), stayed(40, feed(500))).standIns, [], 'nobody is ahead: nothing to explain');
  const few = by(stayed(40, feed(60)), stayed(70, feed(500)));
  assert.deepEqual([few.tooFew, few.fewBy, few.standIns], [true, ['shownInFeed'], []]);
  assert.deepEqual(by(stayed(40, views(60)), stayed(70, feed(60))).fewBy, ['views', 'shownInFeed'], 'each side is low by its own number');
  assert.deepEqual(by(stayed(40, views(60)), stayed(70, feed(500))).fewBy, ['views']);
});
