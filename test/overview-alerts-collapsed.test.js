// R4-W1 (Q2b): six stacked full-width alerts become ONE "Needs attention" card with a count and a list of rows;
// the "big story" (news) alerts fold into a disclosure. Dependency-free: stubbed document and fetch.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} } };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const overview = await import('../public/js/views/overview.js');

const SIX = [
  { level: 'warn', text: 'publishing is paused.', action: 'operations' },
  { level: 'danger', text: 'youtube connection expired: token expired', action: 'publishing' },
  { level: 'warn', text: 'Big story not found in Ideas: "A new model"', action: 'research' },
  { level: 'danger', text: '2 post(s) failed.', action: 'publishing' },
  { level: 'warn', text: '3 job(s) failed in the last 24 h.', action: 'operations' },
  { level: 'warn', text: 'Big story not found in Ideas: "Another launch"', action: 'research' },
];
const count = (s, re) => (s.match(re) ?? []).length;

test('splitAlerts: 6 alerts become 4 problems (danger first) and 2 news', () => {
  const { problems, news } = overview.splitAlerts({ alerts: SIX, worker: { running: true } });
  assert.deepEqual(problems.map((p) => p.text), [
    'youtube connection expired: token expired',
    '2 post(s) failed.',
    'publishing is paused.',
    '3 job(s) failed in the last 24 h.',
  ]);
  assert.equal(news.length, 2);
});

test('attentionCard: one card, a heading with the count, a list of rows, the news folded in a disclosure', () => {
  const out = String(overview.attentionCard({ alerts: SIX, worker: { running: true } }));
  assert.equal(count(out, /class="card needs-attention"/g), 1, 'one card');
  assert.match(out, /<h2 id="needs-attention-h">Needs attention <span class="badge bad">4<\/span><\/h2>/);
  assert.match(out, /<section[^>]*aria-labelledby="needs-attention-h"/);
  assert.equal(count(out, /<ul /g), 2, 'one list for the problems, one inside the disclosure');
  assert.equal(count(out, /<li /g), 6, 'every alert is a row');
  const details = out.match(/<details[\s\S]*?<\/details>/g) ?? [];
  assert.equal(details.length, 1, 'one disclosure');
  assert.doesNotMatch(details[0], /open/, 'closed until he opens it');
  assert.match(details[0], /<summary>[^<]*2[^<]*<\/summary>/, 'the summary counts the news');
  assert.match(details[0], /A new model/);
  assert.match(details[0], /Another launch/);
  assert.doesNotMatch(out.replace(details[0], ''), /A new model|Another launch/, 'news is not outside the disclosure');
  assert.equal(count(out, /class="alert/g), 0, 'no stacked full-width banners');
});

test('attentionCard: each row has a real link with a name that says what it opens, and text is escaped', () => {
  const out = String(overview.attentionCard({ alerts: [{ level: 'danger', text: '<img src=x> failed', action: 'publishing' }], worker: { running: true } }));
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /<a class="btn sm" href="#\/publishing" aria-label="Open: &lt;img src=x&gt; failed">Open<\/a>/);
});

test('attentionCard: a paused worker is a row; nothing at all gives no card', () => {
  const paused = String(overview.attentionCard({ alerts: [], worker: { running: false } }));
  assert.match(paused, /Background work is paused\./);
  assert.equal(String(overview.attentionCard({ alerts: [], worker: { running: true } })), '');
});

test('attentionCard: only news says there are no problems and keeps the news folded', () => {
  const out = String(overview.attentionCard({ alerts: [SIX[2]], worker: { running: true } }));
  assert.match(out, /No problems found/);
  assert.doesNotMatch(out, /Needs attention/);
  assert.equal(count(out, /<details/g), 1);
});

// --- the whole view ---------------------------------------------------------------------------
const OVERVIEW = {
  brand: 'Test', mode: 'export_only', ai: { provider: 'template', model: 'x' }, voice: 'local', onboardingCompleted: true, assumptions: [],
  counts: {}, reviewQueue: [], inProgress: [], todaySlots: [], upcomingPosts: [], recentPosts: [], lastResearch: null, today: '2026-11-05',
  spend: { today: 0, thisMonth: 0 }, budget: { dailyUsd: 1, monthlyUsd: 10 }, worker: { running: true, current: null }, alerts: SIX,
};

test('Overview page: six alerts render as one card, with no per-alert banner', async () => {
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ ok: true, data: OVERVIEW }) });
  const el = { innerHTML: '', querySelectorAll: () => [], querySelector: () => ({}) };
  const view = await overview.render(el);
  view.destroy();
  assert.equal(count(el.innerHTML, /class="card needs-attention"/g), 1);
  assert.equal(count(el.innerHTML, /class="alert/g), 0);
  assert.match(el.innerHTML, /Needs attention <span class="badge bad">4<\/span>/);
});
