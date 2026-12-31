// "Set aside" on My videos, page side: the row button, what a row says before it is set aside, the list to look at first,
// the one place for what is set aside, and the app's shared data leaving those out of every list and number. No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { createAppData } from '../public/v2/core/store.js';
import fs from 'node:fs';
import { videosPage, shownPlans, focusAfter } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { QUESTIONS } from '../public/v5/core/press-guard.js';
import { buildWeek } from '../public/v5/features/calendar/calendar.model.js';

const aside = (over = {}) => ({ at: null, canSetAside: true, old: false, planned: null, ready: false, recording: false, ...over });
const item = (id, over = {}) => ({ id, title: `Made-up ${id}`, state: 'scripted', current_version_id: 'v1', updated_at: '2026-10-01T10:00:00.000Z', aside: aside(), ...over });
const ITEMS = [
  item('old', { aside: aside({ old: true }) }),
  item('noted', { aside: aside({ old: true, planned: '2026-11-03', recording: true }) }),
  item('busy', { aside: aside({ canSetAside: false }) }),
  item('out', { state: 'published', aside: null }),
];
const AWAY = [item('gone', { aside: aside({ at: '2026-12-30T10:00:00.000Z' }) })];
const page = (opts = {}) => videosPage(buildVideos({ items: ITEMS }), { tab: 'drafts', aside: buildVideos({ items: AWAY }), ...opts });
const rowsOf = (m) => Object.fromEntries(m.groups.flatMap((g) => g.rows).map((r) => [r.id, r]));

test('a row can be set aside unless the app works on it or it is out; the row knows what stands on the piece', () => {
  const rows = rowsOf(page());
  assert.deepEqual(rows.old.aside, []);
  assert.deepEqual(rows.noted.aside, ['a plan date (3 Nov)', 'your recording']);
  assert.equal(rows.busy.aside, null);
  assert.equal(rowsOf(page({ tab: 'posted' })).out.aside, null);
});

test('the old ones are one button, then a list to look at with what stands on each', () => {
  const m = page();
  assert.deepEqual(m.old.map((r) => r.id).sort(), ['noted', 'old']);
  const closed = String(pageView(m));
  assert.match(closed, /data-old data-focus="old">Set aside 2 not touched for 30 days</);
  assert.doesNotMatch(closed, /data-old-yes/);
  assert.equal(closed.match(/class="(?:vl btn y|btn k)/g)?.length, 1, 'the first row stands out');
  const open = String(pageView(m, { listing: true }));
  assert.match(open, /<h2 id="vold-h">2 not touched for 30 days<\/h2>/, 'how many: the list may be longer than its window');
  assert.equal(open.match(/class="(?:vl btn y|btn k)/g).length, 1, 'one black button: the rows step back while he is asked');
  assert.match(open, /Has a plan date \(3 Nov\) and your recording\./);
  assert.match(open, />Set aside these 2</);
  assert.equal(page({ search: 'noted' }).old.length, 0, 'not offered while he searches');
});

test('a row with something standing on it says so and asks, on the row', () => {
  const out = String(pageView(page(), { asking: 'noted' }));
  assert.match(out, /This one has a plan date \(3 Nov\) and your recording\. Set it aside\?/);
  assert.match(out, /data-aside-yes="noted"/);
  assert.match(out, /data-aside="old"/);
});

test('both questions are guarded against a double press, and each has one safe "keep" button', () => {
  const guarded = QUESTIONS.split(',').map((part) => part.trim());
  assert.ok(guarded.includes('.vask') && guarded.includes('.vold-list'));
  assert.match(String(pageView(page(), { asking: 'noted' })), /data-aside-no="no"/);
  assert.match(String(pageView(page(), { listing: true })), /data-old-no="no"/);
});

test('one old one says what it is, not "old one"', () => {
  const one = videosPage(buildVideos({ items: [ITEMS[0]] }), { tab: 'drafts' });
  assert.match(String(pageView(one)), />Set aside 1 not touched for 30 days</);
});

test('"Set aside" sends the plan dates the page showed', () => {
  assert.deepEqual(shownPlans(page(), ['old', 'noted', 'busy']), { noted: '2026-11-03' });
});

test('after a row leaves the keyboard goes to the next one, else to the closed place; a row brought back gets it', () => {
  const m = page();
  const ids = m.groups.flatMap((g) => g.rows).map((r) => r.id);
  assert.deepEqual(focusAfter(m, ids[0]).slice(0, 2), [`aside-${ids[1]}`, `aside-${ids[2]}`]);
  assert.equal(focusAfter(m, ids[0]).at(-1), 'away');
  assert.deepEqual(focusAfter(m, null), ['away']);
  assert.deepEqual(focusAfter(m, 'gone', true), ['aside-gone', 'away']);
  assert.match(String(pageView(m)), /<summary data-focus="away">/);
});

test('the question is tied to its two buttons', () => {
  const out = String(pageView(page(), { asking: 'noted' }));
  assert.match(out, /<span id="vask-noted">This one has/);
  assert.equal(out.match(/aria-describedby="vask-noted"/g)?.length, 2);
});

test('the status line is read out once: the page keeps its own place for that', () => {
  assert.doesNotMatch(String(pageView(page(), { said: 'Set aside.' })), /class="vsaid" role="status"/);
});

test('"Try again" and "Set aside" stand side by side under the main button', () => {
  const failed = item('failed', { state: 'researched', current_version_id: null, state_reason: 'Script not written: the free AI limit was used up. Press Try again.' });
  const out = String(pageView(videosPage(buildVideos({ items: [failed] }), { tab: 'drafts' })));
  assert.match(out, /<div class="vunder"><button[^>]*data-again="failed"[^>]*>Try again<span[^<]*<\/span><\/button><button[^>]*data-aside="failed"/);
});

const CSS_TEXT = fs.readFileSync(new URL('../public/v5/css/videos.css', import.meta.url), 'utf8');

test('the list of old ones is as low as the window needs, and no "Set aside" button is lower than a finger', () => {
  assert.match(/\.vold-list ul \{[^}]*\}/.exec(CSS_TEXT)[0], /max-height: clamp\([^;]*100vh/);
  for (const rule of CSS_TEXT.match(/[^{}]*\.vaside-btn[^{}]*\{[^}]*\}/g)) assert.doesNotMatch(rule, /min-height: (?!var\(--ctl\)|44px)/, rule);
});

test('what is set aside has one closed place, with a way back', () => {
  const m = page();
  assert.equal(m.total, 4, 'not counted with the rest');
  const out = String(pageView(m));
  assert.match(out, /<details class="vaside"><summary data-focus="away">Set aside \(1\)<\/summary>/);
  assert.match(out, /data-bring="gone"/);
  const all = String(pageView(videosPage([], { aside: buildVideos({ items: AWAY }) })));
  assert.match(all, /Every video is set aside\./);
  assert.match(all, /data-bring="gone"/);
});

test('the app\'s shared data keeps what is set aside out of the videos, and keeps it for that one place', async () => {
  const answers = { '/api/overview': {}, '/api/content': [...ITEMS, ...AWAY], '/api/posts?covers=0': [] };
  const data = createAppData({ api: async (method, url) => answers[url] ?? [], fetchJobs: async () => [], badges: {}, win: null });
  await data.load();
  const { snapshot } = data.store.get();
  assert.deepEqual(snapshot.videos.map((v) => v.id), ['old', 'noted', 'busy', 'out']);
  assert.deepEqual(snapshot.aside.map((v) => v.id), ['gone']);
});

test('a planned day whose video is set aside opens the video, and does not say it is being made', () => {
  const plans = [{ id: 's1', date: '2026-12-03', slot_index: 1, title: 'Made up', status: 'in_production', content_id: 'gone' }];
  const week = buildWeek({ videos: [], aside: buildVideos({ items: AWAY }), plans, now: Date.parse('2026-12-01T05:00:00Z'), tz: 'Asia/Kolkata', time: '19:00', start: '2026-12-01' });
  assert.equal(week.days.find((d) => d.date === '2026-12-03').plans[0].next.kind, 'open');
});

test('a script that was not written says why on its row, with "Try again"; not while it is being written again', () => {
  const reason = 'Script not written: the free AI limit was used up. Press Try again.';
  const failed = item('failed', { state: 'researched', current_version_id: null, state_reason: reason });
  const m = videosPage(buildVideos({ items: [failed] }), { tab: 'drafts' });
  assert.deepEqual([rowsOf(m).failed.note, rowsOf(m).failed.tone, rowsOf(m).failed.again], ['Script not written: the free AI limit was used up.', 'bad', true]);
  assert.match(String(pageView(m)), /data-again="failed"[^>]*>Try again</);
  const writing = videosPage(buildVideos({ items: [failed], jobs: [{ id: 'j1', type: 'content.script', status: 'running', payload_json: '{"contentId":"failed"}' }] }), { tab: 'making' });
  assert.ok(writing.groups.flatMap((g) => g.rows).every((r) => !r.again));
});
