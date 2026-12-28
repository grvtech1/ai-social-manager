// UI3 step 10: the drawing of two posts at the same age.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS, fmt } from '../public/v5/strings/en.js';
import { MIN_SAMPLE } from '../public/v5/features/results/results.model.js';
import { compareBody, compareShell } from '../public/v5/features/results/compare.view.js';

const S = STRINGS.results.same;
const NOW = Date.parse('2026-12-20T00:00:00Z');
const text = markup => String(markup).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const reading = (value, ageHours, source = 'api') => ({ value, ageHours, source });
const post = (id, extra = {}) => ({ id, title: 'Clip ' + id, platform: 'youtube', publishedAt: new Date(NOW - 10 * 86400000).toISOString(), trial: null,
  tracked: false, currentHours: null, availableHours: [24, 72, 168], ...extra });
const answer = (checkIns, a = {}, b = {}) => ({ a: post('a', a), b: post('b', b), checkIns });
const at = (hours, a, b) => [24, 72, 168].map(h => ({ hours: h, a: h === hours ? a : {}, b: h === hours ? b : {} }));
const state = (results, extra = {}) => ({ phase: 'ready', titles: ['Clip a', 'Clip b'], results: results.map(data => ({ platform: data.a.platform, data })), hours: 24,
  drafts: {}, notice: null, now: NOW, unsupported: [], ...extra });

test('the shell has the title to focus and the Close button; the body has its own place', () => {
  const out = String(compareShell());
  assert.match(out, /id="res-compare-title" tabindex="-1"/);
  assert.match(out, /data-compare-close/);
  assert.match(out, /id="res-compare-body"/);
});

test('loading says so as a status; failed says so and offers Try again', () => {
  assert.match(String(compareBody({ phase: 'loading' })), /role="status"[^>]*>[^<]*Loading the numbers/);
  const failed = String(compareBody({ phase: 'failed' }));
  assert.ok(text(failed).includes(S.failed) && failed.includes('data-compare-retry') && text(failed).includes(S.retry));
});

test('one table at one age: the age buttons say which is chosen, each post is a column, and Shown in feed leads on YouTube', () => {
  const data = answer(at(24, { shownInFeed: reading(900, 24), views: reading(300, 24) }, { shownInFeed: reading(400, 24), views: reading(500, 25.5) }));
  const out = String(compareBody(state([data])));
  const buttons = [...out.matchAll(/<button[^>]*data-hours="(\d+)"[^>]*>/g)].map(m => [m[1], /aria-pressed="true"/.test(m[0])]);
  assert.deepEqual(buttons, [['24', true], ['72', false], ['168', false]]);
  assert.match(out, /role="group"/);
  assert.ok(text(out).includes('YouTube: compare at 24 hours'));
  assert.equal(out.match(/scope="col"/g).length, 3);
  const rows = [...out.matchAll(/<tr><th scope="row">([^<]*)/g)].map(m => m[1]);
  assert.deepEqual(rows.slice(0, 2), [S.metrics.shownInFeed, S.metrics.views]);
  assert.ok(text(out).includes(S.shownHelp));
  assert.ok(text(out).includes('Clip a') && text(out).includes('Clip b'));
});

test('the winner is named in words, once per row, and a number that cannot be called says nothing', () => {
  const data = answer(at(24, { shownInFeed: reading(900, 24), views: reading(300, 24) }, { shownInFeed: reading(400, 24), views: reading(300, 24) }));
  const out = String(compareBody(state([data])));
  assert.equal(out.split('>' + STRINGS.results.all.ahead + '<').length - 1, 1);
  assert.ok(text(out).includes('900 ahead'));
});

test('a reading from another age says when it was read, a typed one says so, and a missing one is words, never 0', () => {
  const data = answer(at(24, { views: reading(300, 30), shares: reading(0, 24, 'manual_form') }, { shares: reading(2, 24) }));
  const out = text(compareBody(state([data])));
  assert.ok(out.includes('300') && out.includes(fmt(S.readAt, { age: fmt(S.ageHours, { n: 30 }) })));
  assert.ok(out.includes(S.typed));
  assert.ok(out.includes(S.noReading));
  assert.doesNotMatch(out, /NaN|undefined|null|Infinity/);
});

test('a reading after days says days, and a post that is too young says how old it must be', () => {
  const out = text(compareBody(state([answer(at(168, { views: reading(500, 220) }, {}), {}, { availableHours: [24, 72] })], { hours: 168 })));
  assert.ok(out.includes(fmt(S.readAt, { age: fmt(S.ageDays, { n: 9.2 }) })));
  assert.ok(out.includes(fmt(S.young, { age: S.ages[168] })));
});

test('nothing at this age for either post is one plain line, not an empty table', () => {
  const out = String(compareBody(state([answer(at(24, {}, {}))], { hours: 72 })));
  assert.ok(text(out).includes(fmt(S.noneAtAge, { age: S.ages[72] })));
  assert.doesNotMatch(out, /<table/);
});

test('two posts are a hint: the caution is always there, with the sample size; too few views and mixed ages say why nobody leads', () => {
  const few = text(compareBody(state([answer(at(24, { views: reading(5, 24) }, { views: reading(9, 24) }))])));
  assert.ok(few.includes(fmt(S.sample, { n: MIN_SAMPLE })));
  assert.ok(few.includes(fmt(S.tooFew.views, { n: 100 })));
  const mixed = text(compareBody(state([answer(at(24, { views: reading(500, 17) }, { views: reading(300, 31) }))])));
  assert.ok(mixed.includes(S.mixedAge) && !mixed.includes(S.tooFew.views.slice(0, 20)));
});

test('a trial reel is labelled, the note is said once, and nobody is called ahead; a normal Instagram reel is labelled too', () => {
  const ig = extra => ({ platform: 'instagram', ...extra });
  const data = answer(at(24, { views: reading(500, 24) }, { views: reading(200, 24) }), ig({ trial: 'MANUAL' }), ig({}));
  const out = String(compareBody(state([data])));
  assert.equal(text(out).split(S.audience.trial).length - 1, 1);
  assert.equal(text(out).split(S.audience.normal).length - 1, 1);
  assert.equal(text(out).split(S.trialNote).length - 1, 1);
  assert.ok(!out.includes('>' + STRINGS.results.all.ahead + '<'));
  const yt = text(compareBody(state([answer(at(24, { views: reading(500, 24) }, { views: reading(200, 24) }))])));
  assert.ok(!yt.includes(S.audience.trial) && !yt.includes(S.audience.normal), 'YouTube has no audience setting to show');
});

test('different platforms, Facebook and no platform in common each get a plain reason and no table', () => {
  const none = text(compareBody(state([], { unsupported: [] })));
  assert.ok(none.includes(STRINGS.results.all.noShared));
  const facebook = String(compareBody(state([], { unsupported: ['facebook'] })));
  assert.ok(text(facebook).includes(S.facebook) && !facebook.includes('<table') && !facebook.includes('data-hours'));
  const both = text(compareBody(state([answer(at(24, { views: reading(500, 24) }, { views: reading(200, 24) }))], { unsupported: ['facebook'] })));
  assert.ok(both.includes(S.facebook) && both.includes('500'), 'YouTube is still compared when Facebook cannot be');
});

test('titles are escaped and Hinglish titles carry their language; no inline styles', () => {
  const out = String(compareBody(state([{ ...answer(at(24, { views: reading(500, 24) }, { views: reading(200, 24) })), a: post('a', { title: 'Kya hai <img>' }) }])));
  assert.ok(out.includes('&lt;img&gt;') && !out.includes('<img') && out.includes('lang="hi-Latn"'));
  assert.doesNotMatch(out, /style=/);
});

const past = { currentHours: 72, availableHours: [24, 72] };
test('Add the numbers: a fold for each post that has an open check-in, named for its post; the age box only for a past check-in', () => {
  const data = answer(at(24, { views: reading(500, 24) }, { views: reading(200, 24), shownInFeed: reading(7, 24) }), past, { ...past });
  const out = String(compareBody(state([data])));
  assert.equal(out.match(/<details class="res-add"/g).length, 2);
  assert.ok(text(out).includes('Add Shown in feed and Stayed to watch for Clip a'), 'it says what is missing');
  assert.ok(text(out).includes('Add Stayed to watch for Clip b'), 'and only what is missing');
  assert.match(out, /<div class="res-adds">[\s\S]*<details[\s\S]*<details/, 'the folds sit in one row');
  const forms = [...out.matchAll(/<form[^>]*data-add="(\w)"[\s\S]*?<\/form>/g)];
  assert.deepEqual(forms.map(f => f[1]), ['a', 'b']);
  assert.match(forms[0][0], /name="shownInFeed"/);
  assert.doesNotMatch(forms[1][0], /name="shownInFeed"/, 'a number that is already there is not asked for again');
  assert.match(forms[0][0], /name="readingAgeHours"/);
  assert.match(forms[0][0], /type="submit"/);
  assert.ok(forms.every(f => !/type="number"/.test(f[0])), 'plain text boxes keep what was typed, even when it is not a number');
  const now = String(compareBody(state([answer(at(24, {}, {}), { currentHours: 24 }, { currentHours: 24 })])));
  assert.doesNotMatch(now, /name="readingAgeHours"/);
  const young = String(compareBody(state([answer(at(72, {}, {}), { availableHours: [24] }, { availableHours: [24] })], { hours: 72 })));
  assert.doesNotMatch(young, /<details class="res-add"/);
});

test('after a wrong entry the fold stays open, keeps the typed text, and says what is wrong next to the box', () => {
  const data = answer(at(24, {}, {}), { currentHours: 24, id: 'pa' }, { currentHours: 24, id: 'pb' });
  const drafts = { 'pa:24': { values: { shownInFeed: '12x' }, readingAgeHours: '', errors: [{ field: 'shownInFeed', message: 'Shown in feed: enter a number, 0 or more.' }] } };
  const out = String(compareBody(state([data], { drafts })));
  const fold = out.match(/<details class="res-add"[^>]*>[\s\S]*?<\/details>/)[0];
  assert.match(fold, /^<details class="res-add"[^>]* open/);
  assert.match(fold, /name="shownInFeed"[^>]*value="12x"/);
  assert.match(fold, /aria-invalid="true"/);
  assert.ok(text(fold).includes('Shown in feed: enter a number, 0 or more.'));
  assert.doesNotMatch(out.split('</details>')[1], /open/, 'the other post stays closed');
});

test('the notice is a status that can take focus; a failed refresh offers Try again', () => {
  const ok = String(compareBody(state([answer(at(24, {}, {}))], { notice: { kind: 'ok', text: S.add.saved } })));
  assert.match(ok, /id="res-compare-notice"[^>]*role="status"[^>]*tabindex="-1"|role="status"[^>]*id="res-compare-notice"[^>]*tabindex="-1"/);
  assert.ok(text(ok).includes(S.add.saved));
  const stale = String(compareBody(state([answer(at(24, {}, {}))], { notice: { kind: 'retry', text: S.add.refreshFailed } })));
  assert.ok(stale.includes('data-compare-retry') && text(stale).includes(S.add.refreshFailed));
});

test('the note on Shown in feed is said once under the table, not inside a row name', () => {
  const out = String(compareBody(state([answer(at(24, { shownInFeed: reading(900, 24) }, { shownInFeed: reading(400, 24) }))])));
  assert.equal(out.split(S.shownHelp).length - 1, 1);
  assert.doesNotMatch(out, /<th scope="row">[^<]*<small>/);
  assert.ok(out.indexOf(S.shownHelp) > out.indexOf('</table>'));
});

test('a long real title: the column name holds it in two lines (a class), the whole title stays in the text and in the title tip', () => {
  const long = 'Invented clip with a very long name that goes on and on and on'.slice(0, 60);
  const data = { ...answer(at(24, { views: reading(500, 24) }, { views: reading(200, 24) })), a: post('a', { title: long }) };
  const out = String(compareBody(state([data])));
  assert.match(out, new RegExp('<span class="res-title" title="' + long + '"[^>]*>' + long + '</span>'));
});

test('a post of unknown size and an average watch time between different lengths each say why nobody leads', () => {
  const skip = value => ({ reels_skip_rate: reading(value, 24) });
  const unknown = answer(at(24, skip(30), skip(60)), { platform: 'instagram' }, { platform: 'instagram' });
  const out = text(compareBody(state([unknown])));
  assert.ok(out.includes(S.unknownSize));
  assert.ok(!out.includes(fmt(S.tooFew.views, { n: 100 })));
  const length = (a, b) => text(compareBody({ ...state([answer(at(24, { averageViewDuration: reading(20, 24), views: reading(900, 24) }, { averageViewDuration: reading(10, 24), views: reading(900, 24) }))]), lengths: { youtube: [a, b] } }));
  assert.ok(length(30, 45).includes(S.lengthNote));
  assert.ok(!length(30, 30).includes(S.lengthNote));
});

test('two posts that are both too young say they are not that old yet; a platform that could not load says so with Try again', () => {
  const young = text(compareBody(state([answer(at(24, {}, {}), { availableHours: [] }, { availableHours: [] })])));
  assert.ok(young.includes(fmt(S.bothYoung, { age: S.ages[24] })));
  const partial = String(compareBody(state([answer(at(24, { views: reading(500, 24) }, { views: reading(200, 24) }))], { missing: ['instagram'] })));
  assert.ok(text(partial).includes(fmt(S.partial, { platform: 'Instagram' })) && partial.includes('data-compare-retry') && partial.includes('<table'));
});

test('the size check says which number it used: views, accounts reached or times shown in the feed', () => {
  const draw = (platform, a, b) => text(compareBody(state([answer(at(24, a, b), { platform }, { platform })])));
  const stayed = (value, extra) => ({ stayedToWatchPct: reading(value, 24, 'manual_form'), ...extra });
  const skip = (value, extra) => ({ reels_skip_rate: reading(value, 24, 'manual_form'), ...extra });
  const feed = n => ({ shownInFeed: reading(n, 24, 'manual_form') });
  const lead = draw('youtube', stayed(40, feed(500)), stayed(70, feed(500)));
  assert.ok(lead.includes(S.standIn.shownInFeed) && lead.includes(STRINGS.results.all.ahead));
  const few = draw('youtube', stayed(40, feed(60)), stayed(70, feed(60)));
  assert.ok(few.includes(fmt(S.tooFew.shownInFeed, { n: 100 })));
  assert.ok(!few.includes('under 100 views'), 'nobody measured views here');
  const reach = draw('instagram', skip(30, { reach: reading(60, 24) }), skip(60, { reach: reading(900, 24) }));
  assert.ok(reach.includes(fmt(S.tooFew.reach, { n: 100 })) && !reach.includes('under 100 views'));
  const known = draw('youtube', stayed(40, { views: reading(500, 24), ...feed(900) }), stayed(70, { views: reading(500, 24) }));
  assert.ok(!Object.values(S.standIn).some(words => known.includes(words)));
});
