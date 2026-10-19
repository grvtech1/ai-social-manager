// Editor plan Phase 4.1: Facebook's average watch share from its own field, Facebook in the rankings and experiments,
// and the retention of a published video read on the render that was published (not a later one).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { calculated } from '../src/analytics/metrics.js';
import { dashboardSummary } from '../src/analytics/learning.js';
import { kindSignals } from '../src/analytics/edit-learning.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';

test("Facebook's average watch share comes from its own field (it read Instagram's, so it never had one)", () => {
  const fb = calculated('facebook', { fb_reels_avg_watch_time: 12000, reach: 1000, shares: 5, follows: 2 }, 30);
  assert.equal(fb.avg_view_pct, 40);
  assert.equal(fb.shares_per_1k_reach, 5);
  assert.equal(fb.follows_per_1k_reach, 2);
  assert.equal(calculated('facebook', { fb_reels_avg_watch_time: 40000 }, 30).avg_view_pct, 100, 'replays included: capped');
  assert.equal(calculated('facebook', { ig_reels_avg_watch_time: 12000 }, 30).avg_view_pct, undefined, "never Instagram's number");
  assert.equal(calculated('instagram', { ig_reels_avg_watch_time: 15000 }, 30).avg_view_pct, 50, 'Instagram as before');
});

test('the dashboard ranks Facebook too, each platform on its own', () => {
  const db = freshDb();
  try {
    const summary = dashboardSummary(db, settingsFor(db));
    assert.deepEqual(Object.keys(summary.ranks).sort(), ['facebook', 'instagram', 'youtube']);
    assert.match(summary.ranks.facebook.note, /Need at least 4 facebook posts/);
    assert.match(summary.note, /YouTube, Instagram and Facebook define "views" differently/);
  } finally {
    db.close();
  }
});

test('retention by point kind is read on the render that was published, not on a later render of the version', () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    const item = createContentItem(db, { title: 'Published', series: 'ai-in-30', pillar: 'news' });
    const base = packageFromIdea(getIdea('token-basics'), settings);
    const scenes = base.scenes.slice(0, 3).map((s, i) => {
      const { broll: _b, ...rest } = s;
      return { ...rest, id: ['hook', 'card', 'face'][i], ...(i === 1 ? { broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } } : {}) };
    });
    const v = addVersion(db, item.id, { ...base, scenes }, { createdBy: 'test' });
    const render = (timings, at) => {
      const id = newId('rnd');
      db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', 30, ?, ?)", id, item.id, v.id, JSON.stringify(timings), at);
      return id;
    };
    const published = render({ scenes: [{ sceneId: 'hook', start: 0, end: 10 }, { sceneId: 'card', start: 10, end: 20 }, { sceneId: 'face', start: 20, end: 30 }] }, '2026-10-01T09:00:00.000Z');
    // Rendered again after it went out (a cover change, say): no point times a curve could be read on.
    render({ scenes: [] }, '2026-10-05T09:00:00.000Z');
    const approval = newId('apr');
    db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', '[]', ?)", approval, item.id, v.id, published, nowIso());
    const post = newId('pst');
    db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', ?, ?, 'published', 'api', ?, ?, ?)", post, item.id, v.id, approval, nowIso(), nowIso(), nowIso());
    const curve = Array.from({ length: 11 }, (_, i) => ({ ratio: i / 10, audienceWatchRatio: 1 - (i / 10) * 0.6 }));
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source, raw_json) VALUES (?, 'youtube', 'retention_curve', 11, ?, 168, 'api', ?)", post, nowIso(), JSON.stringify(curve));
    const signals = kindSignals(db);
    assert.equal(signals.videos, 1, 'the published render has the point times (the newest one has none)');
    assert.ok(signals.byKind.big?.points === 1, JSON.stringify(signals.byKind));
  } finally {
    db.close();
  }
});
