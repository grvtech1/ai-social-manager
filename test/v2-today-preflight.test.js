// Step 0 (v3 plan): the preflight's warn / block items join Today's problems band with their fix text. Dependency-free: node built-ins only.
// The view's markup is checked as a string through a tiny document stub (as test/v2-today-truth.test.js does).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/v2/shared/status-model.js';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { buildToday, loadToday, TODAY_QUERIES } = await import('../public/v2/features/today/today.api.js');
const { todayHtml } = await import('../public/v2/features/today/today.view.js');

const NOW = Date.parse('2026-12-09T09:00:00.000Z');
const CHECKS = [
  { id: 'disk', ok: false, level: 'block', message: 'The disk is nearly full (2.3 GB free)', fix: 'Free some space. Renders are blocked until then.' },
  { id: 'drive-d', ok: false, level: 'warn', message: 'D: is not connected', fix: 'Plug in the D: drive.' },
  { id: 'ffmpeg', ok: true, level: 'ok', message: 'FFmpeg is ready', fix: '' },
  { id: 'token-instagram', ok: false, level: 'block', message: 'Instagram sign-in has ended', fix: 'Reconnect now; it takes about 1 minute.' },
];
const ENDED_ALERT = { level: 'danger', text: 'Instagram sign-in has ended. Reconnect now; it takes about 1 minute.', action: 'publishing' };

function inputs({ alerts = [], preflight = { checks: CHECKS } } = {}) {
  const overview = { alerts, worker: { running: true }, counts: {} };
  const videos = M.buildVideos({ items: [], posts: [], jobs: [] });
  return { snapshot: M.snapshot({ videos, overview }), overview, accounts: null, settings: null, pulse: null, running: [], brief: null, mine: null, detail: null, preflight };
}
const build = (x) => buildToday(x, { now: NOW, tz: 'Asia/Kolkata' });

test('warn and block checks become problem rows with the fix as the detail; ok checks are not shown', () => {
  const rows = build(inputs()).problems;
  const disk = rows.find((r) => r.id === 'preflight-disk');
  assert.deepEqual({ severity: disk.severity, short: disk.short, detail: disk.detail }, { severity: 'danger', short: 'The disk is nearly full (2.3 GB free)', detail: 'Free some space. Renders are blocked until then.' });
  assert.equal(rows.find((r) => r.id === 'preflight-drive-d').severity, 'warning');
  assert.ok(!rows.some((r) => r.id === 'preflight-ffmpeg'));
  assert.ok(rows.every((r) => r.button && (r.button.action || r.button.href)), 'every problem has one way to act');
  const firstWarning = rows.findIndex((r) => r.severity === 'warning');
  assert.ok(rows.slice(firstWarning).every((r) => r.severity === 'warning'), 'danger first');
});

test('preflight rows count as problems: the day line never says "All clear" beside a preflight block', () => {
  const t = build(inputs({ preflight: { checks: [CHECKS[0]] } }));
  assert.equal(t.empty, false);
  assert.match(t.summary, /^1 problem to fix first/);
  assert.equal(t.badge.problems, 1);
  assert.equal(build(inputs({ preflight: null })).empty, true);
});

test('a check the overview already reports is not shown twice', () => {
  const rows = build(inputs({ alerts: [ENDED_ALERT] })).problems;
  assert.equal(rows.filter((r) => /Instagram sign-in has ended/.test(r.short)).length, 1);
});

test('no preflight (it failed or is still loading) leaves the band as it was', () => {
  assert.deepEqual(build(inputs({ preflight: null })).problems, build(inputs({ preflight: { checks: [] } })).problems);
});

test('the band shows the preflight message and its fix', () => {
  const html = String(todayHtml(build(inputs())));
  assert.match(html, /D: is not connected/);
  assert.match(html, /Plug in the D: drive\./);
});

test('loader: asks /api/preflight as a soft extra under a listed key', async () => {
  const asked = [];
  const api = async (_m, p) => {
    if (p === '/api/preflight') throw new Error('boom');
    return p === '/api/overview' ? { alerts: [], worker: { running: true }, counts: {} } : null;
  };
  const ask = (key, fetcher, opts) => { asked.push(key); return fetcher({ signal: opts?.signal ?? null }); };
  const snap = M.snapshot({ videos: M.buildVideos({ items: [] }), overview: { alerts: [] } });
  const appData = { load: async () => {}, store: { get: () => ({ status: 'ready', snapshot: snap }) } };
  const got = await loadToday({ api, ask, appData, settings: null, aiPause: null });
  assert.ok(asked.includes('today:preflight'));
  assert.ok(TODAY_QUERIES.includes('today:preflight'));
  assert.equal(got.preflight, null, 'a failing preflight does not stop Today');
});
