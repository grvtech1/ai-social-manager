// Editor plan Phase 4.2: where viewers left, and maybe why. Drops beyond the curve's own decay, placed next to what
// was on screen (a new point, B-roll, a cut, the words), written as guesses; few views say "too few"; an imported
// video gets times only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { eventsOf, findDrops, readCurve, retentionReport, srtCues } from '../src/learning/retention-report.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';

const DURATION = 60;
/** 100 points over 60 s: 30% gone by 3 s (the hook), a gentle decay to the end, 8% gone between 20 and 22 s, and 3% back at 40 s. */
function curve({ blip = false } = {}) {
  return Array.from({ length: 100 }, (_, i) => {
    const ratio = (i + 1) / 100;
    const t = ratio * DURATION;
    let r = t <= 3 ? 1 - 0.1 * t : 0.7 - 0.004 * (t - 3);
    if (t > 20) r -= Math.min(0.08, ((t - 20) / 2) * 0.08);
    if (t >= 40) r += 0.03;
    if (blip && i === 70) r -= 0.2;
    return { ratio, audienceWatchRatio: Math.round(r * 10000) / 10000 };
  });
}

test('the curve: a single noisy point is smoothed away; the hook, one real drop and a rewatch are found', () => {
  const c = readCurve(curve({ blip: true }), DURATION);
  assert.equal(c.length, 100);
  assert.ok(Math.abs(c[70].r - c[69].r) < 0.01, 'one point off by 20% is noise, not a drop');
  const found = findDrops(c, DURATION);
  assert.ok(Math.abs(found.hook.kept - 0.7) < 0.01, `hook kept ${found.hook.kept}`);
  assert.equal(found.drops.length, 1, JSON.stringify(found.drops));
  const [drop] = found.drops;
  assert.ok(drop.from >= 19.5 && drop.from <= 20.5 && drop.to >= 21.5 && drop.to <= 22.5, JSON.stringify(drop));
  assert.ok(drop.lost >= 0.07 && drop.lost <= 0.095, `lost ${drop.lost}`);
  assert.ok(drop.times >= 5, `about ${drop.times}x the usual pace`);
  assert.equal(found.rewatches.length, 1);
  assert.ok(Math.abs(found.rewatches[0].at - 40) <= 1, JSON.stringify(found.rewatches));
  assert.deepEqual(findDrops(readCurve(curve().slice(0, 5), DURATION), DURATION).drops, [], 'too few points to read');
});

test('replays push YouTube past 100% early: shown as all, and said; a drop with a brief pause inside a 15 s Short is one drop', () => {
  const high = Array.from({ length: 100 }, (_, i) => ({ ratio: (i + 1) / 100, audienceWatchRatio: 1.12 - 0.004 * i }));
  const hook = findDrops(readCurve(high, 60), 60).hook;
  assert.deepEqual([hook.kept, hook.replays], [1, true]);
  // 15 s: 0.15 s steps. Viewers leave fast from 6.0 to 6.6 s, a 0.3 s lull, then fast again to 7.2 s.
  const short = Array.from({ length: 100 }, (_, i) => {
    const t = ((i + 1) / 100) * 15;
    const fast = (from, to) => Math.max(0, Math.min(t, to) - from) * 0.1;
    return { ratio: (i + 1) / 100, audienceWatchRatio: Math.round((0.8 - 0.004 * t - fast(6, 6.6) - fast(6.9, 7.5)) * 10000) / 10000 };
  });
  const drops = findDrops(readCurve(short, 15), 15).drops;
  assert.equal(drops.length, 1, JSON.stringify(drops));
  assert.ok(drops[0].lost >= 0.1, JSON.stringify(drops[0]));
});

test('what was on screen: point starts with their first words, B-roll, cuts, the hook end and what he was saying', () => {
  const cues = srtCues('1\r\n00:00:19,500 --> 00:00:23,000\r\nAb sabse bada sawaal: kaun dekhta hai?\r\n\r\n2\r\n00:00:23,000 --> 00:00:25,000\r\nNext line\r\n\r\n3\r\n00:00:25,000 --> 00:00:26,000\r\n');
  assert.deepEqual(cues[0], { start: 19.5, end: 23, text: 'Ab sabse bada sawaal: kaun dekhta hai?' });
  assert.equal(cues.length, 2, 'a cue with no words is left out');
  const pkg = { scenes: [{ id: 'hook', narration: 'Hook line' }, { id: 'two', narration: 'Second point' }, { id: 'three', narration: 'Third point about who reads your chats', broll: { kind: 'page' } }] };
  const events = eventsOf({ timings: { scenes: [{ sceneId: 'hook', start: 0, end: 6 }, { sceneId: 'two', start: 6, end: 20 }, { sceneId: 'three', start: 20, end: 60 }], cutTimes: [21] }, pkg, cues });
  const kinds = events.map((e) => `${e.at}:${e.kind}`);
  assert.deepEqual(kinds.slice(0, 5), ['6:hook_end', '6:point', '19.5:words', '20:point', '20:broll']);
  assert.ok(events.some((e) => e.kind === 'cut' && e.at === 21));
  assert.match(events.find((e) => e.at === 20 && e.kind === 'point').label, /^point 3 starts: "Third point about who reads your chats…"$/);
  assert.equal(events.find((e) => e.kind === 'broll').label, 'a web page comes on');
});

/** A published YouTube post with its approved render, a retention curve and a views count. */
function published(db, { views, timings, srt = null, withCurve = true, platform = 'youtube' }) {
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Retention', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = base.scenes.slice(0, 3).map((s, i) => {
    const { broll: _b, ...rest } = s;
    return { ...rest, id: ['hook', 'two', 'three'][i], ...(i === 2 ? { broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } } : {}) };
  });
  const v = addVersion(db, item.id, { ...base, scenes }, { createdBy: 'test' });
  const renderId = newId('rnd');
  let srtPath = null;
  if (srt) {
    ensureDataDirs();
    srtPath = path.join(paths.data, `${renderId}.srt`);
    fs.writeFileSync(srtPath, srt);
  }
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, srt_path, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?)", renderId, item.id, v.id, DURATION, JSON.stringify(timings), srtPath, nowIso());
  const approval = newId('apr');
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', '[]', ?)", approval, item.id, v.id, renderId, nowIso());
  const post = newId('pst');
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'published', 'api', ?, ?, ?)", post, item.id, platform, v.id, approval, nowIso(), nowIso(), nowIso());
  if (withCurve) db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source, raw_json) VALUES (?, 'youtube', 'retention_curve', 100, ?, 168, 'api', ?)", post, nowIso(), JSON.stringify(curve()));
  if (Number.isFinite(views)) db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source) VALUES (?, 'youtube', 'views', ?, ?, 168, 'api')", post, views, nowIso());
  return post;
}

test('the report: the drop next to the point that starts there, with a guess to test; few views say so; an imported video gets times', () => {
  const db = freshDb();
  try {
    const timings = { scenes: [{ sceneId: 'hook', start: 0, end: 6 }, { sceneId: 'two', start: 6, end: 20 }, { sceneId: 'three', start: 20, end: 60 }], cutTimes: [21] };
    const report = retentionReport(db, published(db, { views: 800, timings, srt: '1\n00:00:19,500 --> 00:00:23,000\nKaun dekhta hai?\n' }));
    assert.equal(report.views, 800);
    assert.equal(report.drops.length, 1);
    const [drop] = report.drops;
    assert.deepEqual(drop.near.map((e) => e.kind), ['words', 'point', 'broll', 'cut']);
    assert.match(drop.guess, /^\d+% of viewers left between .* s and .* s \(about .*x the video's usual pace\), as a new point starts: its set-up may be slow\. A guess to test: open the point with its result\.$/);
    assert.equal(report.rewatches.length, 1);
    assert.ok(report.notes.some((n) => /3 videos or more would be a pattern/.test(n)));
    // Few views: the hook's number, no drops named.
    const few = retentionReport(db, published(db, { views: 40, timings }));
    assert.deepEqual([few.drops, few.rewatches], [[], []]);
    assert.ok(Math.abs(few.hook.kept - 0.7) < 0.01);
    assert.match(few.notes[0], /From 40 views: too few to tell a drop from chance/);
    // A video finished outside the app: the drop by its time, nothing invented about what was on screen.
    const imported = retentionReport(db, published(db, { views: 800, timings: { imported: true, scenes: [] } }));
    assert.equal(imported.drops.length, 1);
    assert.deepEqual(imported.drops[0].near, []);
    assert.match(imported.drops[0].guess, /Nothing in the edit lines up with it/);
    assert.ok(imported.notes.some((n) => /finished outside the app/.test(n)));
    // No curve, or not a YouTube post: no report.
    assert.equal(retentionReport(db, published(db, { views: 800, timings, withCurve: false })), null);
    assert.equal(retentionReport(db, published(db, { views: 800, timings, platform: 'instagram' })), null);
    // The 7-day curve is read over a later first-day one; a first-day curve alone is read, and called rough.
    const both = published(db, { views: 800, timings });
    const flat = Array.from({ length: 100 }, (_, i) => ({ ratio: (i + 1) / 100, audienceWatchRatio: 0.9 - 0.002 * i }));
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source, raw_json) VALUES (?, 'youtube', 'retention_curve', 100, '2099-01-01T00:00:00.000Z', 20, 'api', ?)", both, JSON.stringify(flat));
    assert.equal(retentionReport(db, both).drops.length, 1, 'the week-old curve, with its drop');
    const early = published(db, { views: 800, timings, withCurve: false });
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source, raw_json) VALUES (?, 'youtube', 'retention_curve', 100, ?, 20, 'api', ?)", early, nowIso(), JSON.stringify(curve()));
    assert.match(retentionReport(db, early).notes[0], /from 20 h after posting: too early to be steady/);
  } finally {
    db.close();
  }
});
