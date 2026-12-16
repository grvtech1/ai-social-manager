import test from 'node:test';
import assert from 'node:assert/strict';
import { bestOf } from '../public/v2/features/stats/best-of.js';

const now = Date.parse('2026-11-06T09:00:00Z');
const video = (days, views, ig) => ({
  contentId: 'c' + days, title: 'Video ' + days, publishedAt: new Date(now - days * 86400000).toISOString(),
  platforms: { youtube: { views }, instagram: { views: ig } }, verdict: { text: 'Mixed results.' },
});

test('Stats week keeps the original winner, fields, verdict and tie break', () => {
  const week = [video(1, 300, 9999), video(2, 900), video(6, 500)];
  assert.deepEqual(bestOf(week, now), {
    id: 'c2', title: 'Video 2', lang: '', platform: 'youtube', views: 900, days: 2, verdict: 'Mixed results.',
  });
  assert.equal(bestOf([video(6, 300), week[0]], now).id, 'c1');
});

test('Stats still falls back by platform, including zero, and tags titles', () => {
  assert.equal(bestOf([video(1, null)], now), null);
  const v = { ...video(1, null, 700), title: 'Kya hai?' };
  assert.equal(bestOf([v], now).lang, 'hi-Latn');
  assert.equal(bestOf([v], now).platform, 'instagram');
  assert.equal(bestOf([{ ...v, platforms: { facebook: { views: 0 } } }], now).platform, 'facebook');
});
