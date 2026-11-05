// R4-W1 Q3: the rules behind the Publish dialog, as plain functions. No server, no DB, no browser (the dialog itself is
// checked in test/publish-dialog-defaults-browser.test.js).
// Before: the dialog had a "Publish now" tick and a date that was EMPTY for a video with no planned time. With the
// tick off and the date empty, the button said "Schedule" and POST /api/content/:id/publish received no date, which
// src/web/api-growth.js reads as "now": the video went out at once. Now a time is always filled or the button refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextFreeSlot, slotText, publishButtonLabel, facebookBlock, FB_REEL_MAX_SECONDS } from '../public/js/publish-spacing.js';

const TZ = 'Asia/Kolkata';
// Thu 5 Nov 2026, 18:05 in India = 12:35 UTC.
const NOW = Date.UTC(2026, 10, 5, 12, 35);
const post = (over) => ({ content_id: 'other', state: 'published', published_at: '2026-11-04T10:00:00Z', title: 'Other video', ...over });

test('next free slot: the usual time today when it is still ahead, otherwise tomorrow, and never empty', () => {
  const ahead = nextFreeSlot([], { contentId: 'c1', now: Date.UTC(2026, 10, 5, 6, 0), time: '18:30', tz: TZ });
  assert.deepEqual([ahead.date, ahead.time, ahead.planned], ['2026-11-05', '18:30', false]);
  const passed = nextFreeSlot([], { contentId: 'c1', now: Date.UTC(2026, 10, 5, 13, 30), time: '18:30', tz: TZ });
  assert.equal(passed.date, '2026-11-06', '19:00 in India: today 18:30 has passed');
  assert.equal(passed.time, '18:30');
  assert.ok(Number.isFinite(passed.ms) && passed.ms > Date.UTC(2026, 10, 5, 13, 30));
});

test('next free slot: a slot closer than 5 minutes is too close and the next day is offered', () => {
  const s = nextFreeSlot([], { contentId: 'c1', now: Date.UTC(2026, 10, 5, 12, 58), time: '18:30', tz: TZ });
  assert.equal(s.date, '2026-11-06');
});

test('next free slot: skips a day that already has a video within 20 hours', () => {
  const posts = [post({ state: 'scheduled', scheduled_at: '2026-11-05T13:00:00Z', published_at: null })]; // today 18:30 India
  const s = nextFreeSlot(posts, { contentId: 'c1', now: Date.UTC(2026, 10, 5, 6, 0), time: '18:30', tz: TZ });
  assert.equal(s.date, '2026-11-06', 'today is taken, so tomorrow');
  const two = [...posts, post({ content_id: 'third', state: 'scheduled', scheduled_at: '2026-11-06T13:00:00Z', published_at: null })];
  assert.equal(nextFreeSlot(two, { contentId: 'c1', now: Date.UTC(2026, 10, 5, 6, 0), time: '18:30', tz: TZ }).date, '2026-11-07');
});

test('next free slot: the video\'s own posts never block it', () => {
  const own = [post({ content_id: 'c1', state: 'scheduled', scheduled_at: '2026-11-05T13:00:00Z', published_at: null })];
  assert.equal(nextFreeSlot(own, { contentId: 'c1', now: Date.UTC(2026, 10, 5, 6, 0), time: '18:30', tz: TZ }).date, '2026-11-05');
});

test('next free slot: a planned time still ahead is kept and marked as planned; a planned time in the past is ignored', () => {
  const planned = nextFreeSlot([], { contentId: 'c1', now: NOW, time: '18:30', tz: TZ, plannedAt: '2026-11-07T11:30:00Z' });
  assert.deepEqual([planned.date, planned.time, planned.planned], ['2026-11-07', '17:00', true]);
  const old = nextFreeSlot([], { contentId: 'c1', now: NOW, time: '18:30', tz: TZ, plannedAt: '2026-11-01T11:30:00Z' });
  assert.equal(old.planned, false);
  assert.equal(old.date, '2026-11-05', '18:05 in India: today 18:30 is still ahead');
});

test('next free slot: when every day is taken it still returns a time in the future (never empty)', () => {
  const busy = Array.from({ length: 70 }, (_, i) => post({ content_id: `v${i}`, state: 'scheduled', scheduled_at: new Date(Date.UTC(2026, 10, 5 + i, 13, 0)).toISOString(), published_at: null }));
  const s = nextFreeSlot(busy, { contentId: 'c1', now: Date.UTC(2026, 10, 5, 6, 0), time: '18:30', tz: TZ });
  assert.match(s.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(s.ms > Date.UTC(2026, 10, 5, 6, 0));
});

test('slot text: today, tomorrow, then the weekday and date; 12-hour clock', () => {
  assert.equal(slotText({ date: '2026-11-05', time: '18:30' }, { now: NOW, tz: TZ }), 'today, 6:30 PM');
  assert.equal(slotText({ date: '2026-11-06', time: '09:05' }, { now: NOW, tz: TZ }), 'tomorrow, 9:05 AM');
  assert.equal(slotText({ date: '2026-11-09', time: '00:00' }, { now: NOW, tz: TZ }), 'Mon 9 Nov, 12:00 AM');
  assert.equal(slotText({ date: '2026-11-10', time: '12:15' }, { now: NOW, tz: TZ }), 'Tue 10 Nov, 12:15 PM');
  assert.equal(slotText({ date: '', time: '18:30' }, { now: NOW, tz: TZ }), '');
});

test('button label states the result: Now names the platforms, Schedule names the time, never a bare "Schedule" with a time', () => {
  assert.equal(publishButtonLabel({ choice: 'now', platformCount: 2 }), 'Publish now to 2 platforms');
  assert.equal(publishButtonLabel({ choice: 'now', platformCount: 1 }), 'Publish now to 1 platform');
  assert.equal(publishButtonLabel({ choice: 'now', platformCount: 0 }), 'Publish now');
  assert.equal(publishButtonLabel({ choice: 'slot', platformCount: 3, whenText: 'today, 6:30 PM' }), 'Schedule for today, 6:30 PM');
  assert.equal(publishButtonLabel({ choice: 'pick', platformCount: 3, whenText: 'Fri 6 Nov, 7:00 PM' }), 'Schedule for Fri 6 Nov, 7:00 PM');
  assert.equal(publishButtonLabel({ choice: 'pick', platformCount: 3, whenText: '' }), 'Schedule', 'no time picked yet');
});

test('Facebook: a video over 90 s is blocked unless its reviewed Facebook version exists, and the reason says what to do', () => {
  assert.equal(FB_REEL_MAX_SECONDS, 90);
  assert.deepEqual(facebookBlock({ durationS: 58, fbReady: false, fbNeedsReview: false }), { blocked: false, reason: '', fix: null });
  assert.deepEqual(facebookBlock({ durationS: 90, fbReady: false, fbNeedsReview: false }), { blocked: false, reason: '', fix: null }, '90 s is allowed');
  assert.deepEqual(facebookBlock({ durationS: null, fbReady: false, fbNeedsReview: false }), { blocked: false, reason: '', fix: null }, 'unknown length: the server decides');
  const long = facebookBlock({ durationS: 94.4, fbReady: false, fbNeedsReview: false });
  assert.equal(long.blocked, true);
  assert.equal(long.fix, 'make');
  assert.match(long.reason, /94 s/);
  assert.match(long.reason, /90 s/);
  const review = facebookBlock({ durationS: 120, fbReady: true, fbNeedsReview: true });
  assert.deepEqual([review.blocked, review.fix], [true, 'review']);
  assert.deepEqual(facebookBlock({ durationS: 120, fbReady: true, fbNeedsReview: false }), { blocked: false, reason: '', fix: null }, 'the checked Facebook version goes out');
});

test('the old helpers keep their meaning (test/publish-button-label.test.js)', async () => {
  const { publishButtonText, publishDoneText } = await import('../public/js/publish-spacing.js');
  assert.equal(publishButtonText(true), 'Publish now');
  assert.equal(publishDoneText(false), 'Publishing scheduled');
});

test('canPublish keeps its meaning: it is used only for the menu item', () => {
  const canDo = readFileSync(new URL('../public/js/can-do.js', import.meta.url), 'utf8');
  assert.match(canDo, /export function canPublish/);
  const studio = readFileSync(new URL('../public/js/views/studio.js', import.meta.url), 'utf8');
  assert.equal(studio.match(/canPublish\(/g).length, 1, 'one call: the Publish… menu item');
});
