// UI3 step 5b (F14, D7): the folded decisions of the Post screen, the sentence beside the main button, and the screen while it loads.
// Pure models and views. How the route folds them is in v5-post-route-gate.test.js. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { uploadsEarly } from '../public/js/publish-spacing.js';
import { goLine, goNotes, planRows, PLAN_ROWS } from '../public/v5/features/post/plan.model.js';
import { goView, planRowView } from '../public/v5/features/post/plan.view.js';
import { createPlanDraw } from '../public/v5/features/post/plan.draw.js';
import { plainPage, postPage } from '../public/v5/features/post/page.view.js';
import { mainAction } from '../public/v5/features/post/post.model.js';
import { timeText } from '../public/v5/core/clock.js'; // Home's clock (home/week.model.js uses it too)
import { LOADING } from '../public/v5/strings/en.loading.js';
import { PLAN as W } from '../public/v5/strings/en.post-plan.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-12-07T04:30:00Z'); // Mon 7 Dec, 10:00 in India
const row = (key, over = {}) => ({ key, on: true, canPost: true, fix: null, reason: '', ...over });
const ALL = [row('instagram'), row('youtube'), row('facebook')];
const RULES = { paused: false, exportOnly: false, youtubeAs: 'public', publicOnTime: false };
const SLOT = { date: '2026-12-07', time: '18:30', ms: Date.parse('2026-12-07T13:00:00Z'), planned: false };
const base = (over = {}) => ({ rows: ALL.slice(0, 2), choice: 'slot', slot: SLOT, picked: { date: '', time: '' }, tz: TZ, now: NOW, trial: null, rules: RULES,
  covers: { chosen: { run: 'r1', id: 'c2', url: '/files/covers/c2.jpg' }, chosenBy: 'ai', runs: [{ run: 'r1', candidates: [{ id: 'c1', url: '/files/covers/c1.jpg' }, { id: 'c2', url: '/files/covers/c2.jpg' }] }] },
  coverMaking: false, coverNeeds: false, typed: { instagram: { caption: 'Line one\n\nline <two>', hashtags: '' }, youtube: { title: 'T', description: '' } }, lang: 'hi-Latn', unsaved: false, captionNeeds: false, open: '', ...over });
const byKey = (over) => Object.fromEntries(planRows(base(over)).map((r) => [r.key, r]));

test('the sentence says where and when, in the clock of Home', () => {
  const line = (over) => goLine(base(over));
  assert.equal(line(), 'Goes to Instagram and YouTube today, 6:30 pm.');
  assert.equal(line({ slot: { ...SLOT, date: '2026-12-08' } }), 'Goes to Instagram and YouTube tomorrow, 6:30 pm.');
  assert.equal(line({ rows: ALL, slot: { ...SLOT, date: '2026-12-10', time: '16:30' } }), 'Goes to Instagram, YouTube, and Facebook on Thu, 4:30 pm.');
  assert.equal(line({ choice: 'pick', picked: { date: '2026-12-24', time: '09:05' } }), 'Goes to Instagram and YouTube on Thu 24 Dec, 9:05 am.');
  assert.equal(line({ choice: 'now' }), 'Goes to Instagram and YouTube now.');
  assert.equal(line({ choice: 'pick' }), 'Goes to Instagram and YouTube. Pick a day and time first.');
  assert.equal(line({ rows: ALL.map((r) => ({ ...r, on: false })) }), 'Choose where to post');
  assert.ok(line().includes(timeText('18:30')), 'the same words for the same time');
});

test('the sentence and the request never disagree: the same platforms, the same time', () => {
  for (const over of [{}, { choice: 'now' }, { rows: ALL }, { choice: 'pick', picked: { date: '2026-12-09', time: '07:15' } }, { rows: [row('instagram', { on: false }), row('youtube'), row('facebook', { canPost: false })] }]) {
    const s = base(over);
    const { body } = mainAction({ ...s, approvalId: 'a1' });
    const line = goLine(s);
    for (const [key, name] of [['instagram', 'Instagram'], ['youtube', 'YouTube'], ['facebook', 'Facebook']]) assert.equal(line.includes(name), body.platforms.includes(key), `${name}: ${line}`);
    assert.equal(/ now\.$/.test(line), body.date === undefined);
  }
});

test('over midnight the request stays the same and the sentence does not: one drawn before it is wrong after it', () => {
  const s = base({ slot: { ...SLOT, date: '2026-12-08' }, now: Date.parse('2026-12-07T18:20:00Z') }); // 23:50 in India
  const later = { ...s, now: s.now + 20 * 60_000 };
  assert.deepEqual(mainAction({ ...s, approvalId: 'a1' }).body, mainAction({ ...later, approvalId: 'a1' }).body);
  assert.match(goLine(s), /tomorrow, 6:30 pm\.$/);
  assert.match(goLine(later), /today, 6:30 pm\.$/); // how the press meets this is in v5-post-route-gate.test.js
});

test('what the Settings change is said: paused, export only, and a YouTube video that is not public', () => {
  const notes = (rules, over = {}) => goNotes(base({ rules: { ...RULES, ...rules }, ...over }));
  assert.deepEqual(notes({}), []);
  assert.match(notes({ paused: true })[0], /Publishing is paused/);
  assert.match(notes({ exportOnly: true, paused: true })[0], /Export only/);
  assert.deepEqual(notes({ youtubeAs: 'private' }), [W.youtubeAs.private]);
  assert.deepEqual(notes({ youtubeAs: 'unlisted' }, { choice: 'now' }), [W.youtubeAs.unlisted]);
  assert.deepEqual(notes({ youtubeAs: 'private', publicOnTime: true }), [], 'YouTube opens it at the time');
  assert.deepEqual(notes({ youtubeAs: 'private', publicOnTime: true }, { choice: 'now' }), [W.youtubeAs.private]);
  assert.deepEqual(notes({ youtubeAs: 'private' }, { rows: [row('instagram')] }), [], 'not when YouTube is off');
  // too near for "upload early": the server sends it without a time to open, so it stays private (publisher.js, the same uploadsEarly)
  const inMinutes = (n) => ({ choice: 'pick', picked: { date: '2026-12-07', time: `10:${String(n).padStart(2, '0')}` } });
  for (const n of [10, 15]) assert.deepEqual(notes({ youtubeAs: 'private', publicOnTime: true }, inMinutes(n)), [W.youtubeAs.private], `${n} minutes away`);
  assert.deepEqual(notes({ youtubeAs: 'private', publicOnTime: true }, inMinutes(16)), []);
  assert.deepEqual(notes({ youtubeAs: 'unlisted', publicOnTime: true }, { slot: { ...SLOT, time: '10:10' } }), [W.youtubeAs.unlisted], 'the planned slot too');
  assert.deepEqual(notes({ youtubeAs: 'private', publicOnTime: true }, { choice: 'pick' }), [], 'no time yet: nothing to say');
});

test('one limit for "upload early": the publisher has no number of its own', () => {
  const now = Date.parse('2026-12-07T04:30:00Z');
  assert.deepEqual([15 * 60_000, 15 * 60_000 + 1].map((ms) => uploadsEarly(true, now + ms, now)), [false, true]);
  assert.equal(uploadsEarly(false, now + 86_400_000, now), false);
  const source = fs.readFileSync(new URL('../src/publishing/publisher.js', import.meta.url), 'utf8');
  assert.equal(source.match(/uploadsEarly\(/g).length, 3);
  assert.doesNotMatch(source, /Date\.now\(\) \+ 15 \* 60/);
});

test('the time zone is named when this computer has another one, and only when a time is shown', () => {
  const notes = (localTz, over = {}) => goNotes(base({ localTz, ...over }));
  assert.deepEqual(notes('America/New_York'), ['The times on this page are in India Standard Time, not in this computer\'s time.']);
  assert.deepEqual(notes('Asia/Calcutta'), [], 'the same zone under its older name');
  assert.deepEqual(notes('America/New_York', { choice: 'now' }), []);
});

test('all four decisions are folded into one line when nothing needs him', () => {
  const rows = planRows(base());
  assert.deepEqual(rows.map((r) => r.key), [...PLAN_ROWS]);
  assert.deepEqual(rows.map((r) => r.open), [false, false, false, false]);
  assert.deepEqual(rows.map((r) => r.text), ['Instagram and YouTube', 'Today 6:30 pm', 'Cover 2 of 2', 'Line one line <two>']);
  assert.deepEqual([rows[1].note, rows[2].note, rows[2].thumb], ['next free day', W.coverAi, '/files/covers/c2.jpg']);
});

test('Change opens one decision; one that needs him opens by itself and cannot be folded away', () => {
  const open = (over) => planRows(base(over)).filter((r) => r.open).map((r) => r.key);
  assert.deepEqual(open({ open: 'when' }), ['when']);
  assert.deepEqual(open({ rows: ALL.map((r) => ({ ...r, on: false })) }), ['where']);
  assert.deepEqual(open({ choice: 'pick' }), ['when']);
  assert.deepEqual(open({ choice: 'pick', picked: { date: '2026-12-01', time: '10:00' } }), ['when'], 'a time that has passed');
  assert.deepEqual(open({ coverNeeds: true }), ['cover']);
  assert.deepEqual(open({ captionNeeds: true, open: 'where' }), ['where', 'caption']);
  assert.deepEqual(open({ unsaved: true }), ['caption']);
  assert.equal(byKey({ unsaved: true }).caption.note, W.unsaved);
});

test('what is missing is said in the folded line: Facebook waiting for him, no cover, no caption', () => {
  assert.equal(byKey({ rows: [...ALL.slice(0, 2), row('facebook', { on: false, canPost: false, fix: 'make' })] }).where.note, W.fbWaits);
  assert.equal(byKey({ covers: null }).cover.text, W.noCover);
  assert.equal(byKey({ covers: { ...base().covers, chosen: null } }).cover.text, W.noCoverChosen);
  assert.equal(byKey({ typed: { instagram: { caption: ' ' }, youtube: { title: '' } } }).caption.text, W.noCaption);
});

test('the caption line shows the words of a platform that is on, and what is wrong with any that is on', () => {
  const only = (...keys) => ALL.map((r) => ({ ...r, on: keys.includes(r.key) }));
  const typed = { instagram: { caption: 'The caption', hashtags: '' }, youtube: { title: 'The title', description: '' } };
  assert.equal(byKey({ rows: only('youtube'), typed }).caption.text, 'The title');
  assert.equal(byKey({ rows: only('facebook'), typed }).caption.text, 'The caption', 'Facebook takes the Instagram words');
  const noTitle = { ...typed, youtube: { title: '', description: '' } };
  assert.match(byKey({ rows: only('instagram', 'youtube'), typed: noTitle }).caption.note, /^YouTube: .+/);
  assert.equal(byKey({ rows: only('instagram'), typed: noTitle }).caption.note, '', 'not of a platform that is off');
  assert.equal(byKey({ rows: only('youtube'), typed: noTitle }).caption.text, W.noCaption);
  assert.match(byKey({ rows: only('facebook'), typed: { ...typed, instagram: { caption: '', hashtags: '' } } }).caption.note, /^Facebook: .+/);
});

test('a folded line: the name, the choice escaped in its own language, and a Change button that says what it changes', () => {
  const out = String(planRowView(byKey().caption));
  assert.match(out, /<h3 class="pr-n" id="pr-caption">Caption<\/h3>/);
  assert.match(out, /lang="hi-Latn">Line one line &lt;two&gt;</);
  assert.match(out, /data-plan="caption" aria-expanded="false" aria-controls="pb-caption">Change<span class="sr"> the caption<\/span>/);
  assert.match(String(planRowView(byKey({ open: 'when' }).when)), /aria-expanded="true"[^>]*>Done</);
  assert.doesNotMatch(String(planRowView(byKey({ unsaved: true }).caption)), /data-plan/);
  assert.match(String(planRowView(byKey().cover)), /<img class="pr-cv" src="\/files\/covers\/c2\.jpg" alt=""/);
  assert.doesNotMatch(String(planRowView({ ...byKey().cover, thumb: 'https://example.com/x.jpg' })), /<img/, 'only a file of this app');
  assert.doesNotMatch(out, /style=/);
});

test('the bar: the sentence, the notes, why the button is off, one button; after a lost answer no sentence promises anything', () => {
  const s = base();
  const action = mainAction({ ...s, approvalId: null });
  const out = String(goView({ line: goLine(s), notes: ['A note.'], action, id: 'c1' }));
  assert.ok(out.indexOf('post-line') < out.indexOf('A note.') && out.indexOf('A note.') < out.indexOf('id="post-why"') && out.indexOf('id="post-why"') < out.indexOf('id="post-go"'));
  assert.match(out, /href="#\/review\/c1"/);
  assert.equal((out.match(/<button/g) ?? []).length, 1);
  const held = String(goView({ line: goLine(s), action: mainAction({ ...s, approvalId: 'a' }), held: true }));
  assert.doesNotMatch(held, /Goes to/);
  assert.match(held, /id="post-go" disabled/);
});

test('drawing: a line is written only when it changed, and the fields are hidden, never emptied', () => {
  const writes = [];
  const places = {};
  const $ = (sel) => { places[sel] ??= { hidden: null, set innerHTML(v) { writes.push([sel, v]); } }; return places[sel]; };
  const draw = createPlanDraw($);
  draw(planRows(base()));
  assert.deepEqual(writes.map(([sel]) => sel), PLAN_ROWS.map((k) => `#ph-${k}`));
  draw(planRows(base()));
  assert.equal(writes.length, 4);
  draw(planRows(base({ open: 'when' })));
  assert.deepEqual([writes.length, writes.at(-1)[0], places['#pb-when'].hidden, places['#pb-cover'].hidden], [5, '#ph-when', false, true]);
});

test('the page: every place once, each decision a named section, the loading sentence first, and a way to try again', () => {
  const out = String(postPage());
  for (const id of ['p-top', 'p-head', 'p-states', 'p-after-say', 'p-catch', 'p-catch-say', 'p-decide-say', 'p-preview', 'p-where', 'p-plats', 'p-plats-say', 'p-fbcut', 'p-fb-say', 'p-when-box', 'p-when', 'p-cover-box', 'p-cover', 'p-cover-opts', 'p-edit', 'p-cap', 'p-go', 'p-decide']) {
    assert.equal(out.split(`id="${id}"`).length, 2, id);
  }
  assert.match(out, /is-loading/);
  assert.ok(out.includes(LOADING.post));
  for (const key of PLAN_ROWS) assert.match(out, new RegExp(`aria-labelledby="pr-${key}"`));
  assert.ok(out.indexOf('id="p-plats-say"') > out.indexOf('id="p-fbcut"></div></div>'), 'the answers about Facebook stand outside the folded part: a screen reader hears them');
  assert.ok(out.indexOf('id="p-edit"') < out.indexOf('id="p-go"') && out.indexOf('id="p-go"') < out.indexOf('id="p-decide"'));
  assert.match(String(plainPage('x <y>', { retry: true })), /role="alert"><span>x &lt;y&gt;<\/span><button[^>]* data-reload>Try again</);
  assert.doesNotMatch(String(plainPage('x')), /data-reload/);
});
