// One video a day (20 Oct: four videos on 18 Oct within ten hours). The publish pop-up names the other videos posted or
// going out within 20 hours of the chosen time. Pure; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nearbyVideos, SPACING_HOURS, zonedMs } from '../public/js/publish-spacing.js';

const at = Date.parse('2026-10-18T15:00:00Z');
const row = (content_id, platform, state, when, title = content_id) => ({ content_id, platform, state, title, published_at: state === 'published' ? when : null, scheduled_at: state === 'published' ? null : when });

test('videos posted or going out within 20 hours of the chosen time, nearest first, each once', () => {
  const posts = [
    row('argon', 'youtube', 'published', '2026-10-18T13:42:00Z', 'Gemini 4 Argon'),
    row('argon', 'instagram', 'published', '2026-10-18T13:44:00Z', 'Gemini 4 Argon'),
    row('ltx', 'youtube', 'scheduled', '2026-10-19T08:00:00Z', 'LTX-2.5'),
    row('old', 'youtube', 'published', '2026-10-17T08:41:00Z', 'Murder tip'),
    row('gone', 'youtube', 'failed', '2026-10-18T14:00:00Z'),
    row('mine', 'youtube', 'published', '2026-10-18T14:30:00Z'),
  ];
  assert.deepEqual(nearbyVideos(posts, { contentId: 'mine', at }), [
    { title: 'Gemini 4 Argon', at: '2026-10-18T13:42:00.000Z', published: true },
    { title: 'LTX-2.5', at: '2026-10-19T08:00:00.000Z', published: false },
  ]);
  assert.deepEqual(nearbyVideos([], { contentId: 'mine', at }), []);
  assert.equal(SPACING_HOURS, 20);
});

test('the pop-up\'s date and time are read in his time zone', () => {
  assert.equal(zonedMs('2026-10-18', '20:30', 'Asia/Kolkata'), Date.parse('2026-10-18T15:00:00Z'));
  assert.equal(zonedMs('2026-07-01', '09:00', 'Europe/London'), Date.parse('2026-07-01T08:00:00Z'), 'summer time');
  assert.ok(Number.isNaN(zonedMs('', '20:30', 'Asia/Kolkata')));
});
