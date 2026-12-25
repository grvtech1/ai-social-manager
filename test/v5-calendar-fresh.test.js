// App v5 Calendar: a failed refresh of the videos is not mistaken for a fresh list.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshVideosOf } from '../public/v5/features/calendar/fresh.js';
import { confirmChange, openChange } from '../public/v5/features/calendar/change.actions.js';

const store = (state) => ({ load: async () => {}, store: { get: () => state } });

test('a refresh that worked gives the videos', async () => {
  assert.deepEqual(await freshVideosOf(store({ status: 'ready', snapshot: { videos: [{ id: 'v' }] } })), [{ id: 'v' }]);
});

test('a refresh that failed throws, with the reason, even though load() itself never rejects', async () => {
  await assert.rejects(freshVideosOf(store({ status: 'error', error: 'offline', snapshot: { videos: [{ id: 'old' }] } })), /offline/);
  await assert.rejects(freshVideosOf(store({ status: 'error', error: '', snapshot: null })), /videos could not be read/);
});

test('the plan is not sent when the last check of the videos failed: the panel says so and keeps the list', async () => {
  const posts = [];
  const api = async (method, path, body) => { if (method === 'POST') { posts.push(body); return { dates: [] }; } return []; };
  let ui = Object.freeze({ change: null });
  const ctx = {
    api, ui: () => ui, set: (p) => { ui = Object.freeze({ ...ui, ...p }); }, say() {}, reload: async () => true, videos: () => [],
    freshVideos: () => freshVideosOf(store({ status: 'error', error: 'offline' })), facts: () => ({ now: Date.parse('2026-12-23T10:00:00Z'), tz: 'Asia/Kolkata', time: '18:30', perDay: 1 }),
  };
  await openChange(ctx, 'fill');
  await confirmChange(ctx);
  assert.equal(posts.length, 0);
  assert.equal(ctx.ui().change.phase, 'ready');
  assert.match(ctx.ui().change.say, /Could not check your days: offline/);
});

test('the route uses freshVideosOf', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/calendar/calendar.route.js', import.meta.url), 'utf8');
  assert.match(src, /freshVideos: \(\) => freshVideosOf\(appData\)/);
});
