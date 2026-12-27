// "Aaj ka plan" (20 Oct, his ask: "app ko super intelligent smart banao"): one morning brief from what the app already
// knows — the last video and why, what to make today (a trend first), the prayog side, approved videos waiting (stale
// news named), when to post (one a day), missing numbers, rules waiting, comments. Kept as a report at 09:00 and sent
// on Telegram while he keeps it on. No AI, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { dailyBrief, dailyBriefJob } from '../src/planning/brief.js';
import { ensureLiveExperiments } from '../src/learning/experiments-live.js';
import { suggestFromExperiment } from '../src/learning/rules.js';
import { alertText } from '../src/notify/messages.js';

const NOW = new Date('2026-10-20T04:00:00Z'); // 09:30 in India
const before = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

/** A video published `ageH` hours before NOW on Instagram, with its numbers a day in (or none). */
async function publishedVideo(db, settings, { title, ageH, numbers = null }) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'news' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', title, item.id);
  const approval = db.get('SELECT id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  const post = newId('post');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', ?, 'https://example.com/r', ?, ?, ?)`, post, item.id, v.id, approval.id, `r${post}`, before(ageH), before(ageH), before(ageH));
  for (const [metric, value] of Object.entries(numbers ?? {})) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'instagram', ?, ?, ?, 24, '24h', 'api')", post, metric, value, before(ageH - 24));
  }
  return { contentId: item.id, post };
}

const topic = (db, { title, score, trend = null, kind = 'time_sensitive' }) => {
  const id = newId('top');
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, score, label, demand_json, evidence_ids_json, origin, expires_at, created_at, updated_at)
    VALUES (?, ?, 'news', 'ai-news', ?, 'candidate', ?, ?, ?, '[]', 'research', ?, ?, ?)`, id, title, kind, score, trend ? 'trending' : 'editorial_recommendation', JSON.stringify(trend ? { trend } : {}), before(-72), before(5), before(5));
  return id;
};

test('the brief: the last video and why, a trend first, the prayog side, stale news, when to post, comments off', async () => {
  const db = freshDb('brief-full');
  try {
    const settings = settingsFor(db, {});
    await publishedVideo(db, settings, { title: 'LTX-2.5: free AI video', ageH: 26, numbers: { views: 129, reels_skip_rate: 78, ig_reels_avg_watch_time: 5468 } });
    topic(db, { title: 'Some high-scoring story', score: 0.9 });
    topic(db, { title: 'iPhone 17 Pro price cut in India', score: 0.6, trend: { source: 'google', query: 'iphone 17 pro', traffic: 20000, trafficLabel: '20K+', seenAt: before(1) } });
    const old = createContentItem(db, { title: 'iPhone 18 Pro: 45 ghante wali battery', series: 'ai-in-30', pillar: 'news' });
    const oldTopic = topic(db, { title: 'iPhone 18 Pro battery', score: 0.5 });
    db.run("UPDATE content_items SET state = 'approved', topic_id = ?, updated_at = ? WHERE id = ?", oldTopic, before(3 * 24), old.id);
    ensureLiveExperiments(db);
    const b = dailyBrief(db, settings, { now: NOW });
    const part = (key) => b.sections.find((s) => s.key === key);
    assert.equal(b.date, '2026-10-20');
    assert.deepEqual(b.sections.map((s) => s.key), ['last', 'make', 'learn', 'waiting', 'when', 'comments']);
    assert.equal(part('last').title, "Yesterday's video");
    // release 11: the brief says the platform's name and the time as the app does (he read "IG 129" and "18:30" as codes)
  assert.equal(part('last').lines[0], '"LTX-2.5: free AI video": Instagram 129');
    assert.match(part('last').lines[1], /Early viewing signal: 78% swiped in the first 3 s on Instagram/);
    assert.equal(part('make').lines[0], 'iPhone 17 Pro price cut in India (Google India: 20K+ searches)', 'a trend comes first');
    assert.equal(part('learn').lines[0], 'Next new script: Hook: your gain (experiment "Hook: aapka fayda vs hairani").');
    assert.match(part('waiting').lines[0], /^iPhone 18 Pro: 45 ghante wali battery \(approved 3 days ago: news is getting old/);
    assert.match(part('when').lines[0], /^Today around 6:30 pm/, 'the last post was a day ago');
    assert.match(part('comments').lines[0], /Comments are off: Setup \(⚙\) → Advanced → turn on "Fetch comments twice a day"/);
  } finally {
    db.close();
  }
});

test('one a day, numbers missing and a rule waiting are said; nothing to say leaves a part out', async () => {
  const db = freshDb('brief-today');
  try {
    const settings = settingsFor(db, { community: { fetchComments: true } });
    await publishedVideo(db, settings, { title: 'ChatGPT Images 2.5', ageH: 5 });
    suggestFromExperiment(db, 'presenter.face_more', { why: 'test' });
    const b = dailyBrief(db, settings, { now: NOW });
    const part = (key) => b.sections.find((s) => s.key === key);
    assert.equal(part('last').title, "Today's video");
    assert.match(part('last').lines[1], /Numbers not in yet/);
    assert.match(part('when').lines[0], /^Last video went out .*: next after .* \(one a day\)\.$/);
    assert.deepEqual(part('numbers').lines, ['1 post has no numbers yet: the app is already asking again; pull now on Home via ⟳.']);
    assert.ok(part('learn').lines.includes('1 rule waiting for your go-ahead: Results → Experiments.'));
    assert.equal(part('comments'), undefined, 'comments on, none waiting: nothing to say');
    assert.equal(part('make'), undefined, 'no topics: nothing to say');
  } finally {
    db.close();
  }
});

test('days by his calendar: a video at 23:45 is yesterday\'s at 09:30, and news approved two evenings ago is stale', async () => {
  const db = freshDb('brief-calendar');
  try {
    const settings = settingsFor(db, {});
    // NOW is 09:30 in India; 23:45 the evening before is 18:15 UTC, under ten hours ago.
    const at = '2026-10-19T18:15:00Z';
    const { contentId } = await publishedVideo(db, settings, { title: 'Late night video', ageH: (NOW.getTime() - Date.parse(at)) / 3_600_000 });
    assert.ok(contentId);
    const news = createContentItem(db, { title: 'Ray-Ban Meta Gen 3', series: 'ai-in-30', pillar: 'news' });
    db.run("UPDATE content_items SET state = 'approved', topic_id = ?, updated_at = ? WHERE id = ?", topic(db, { title: 'Ray-Ban Meta', score: 0.4 }), '2026-10-18T16:30:00Z', news.id); // 22:00 India, two evenings ago
    // A news reel made outside research (no topic): its own pillar says news.
    const reel = createContentItem(db, { title: 'Argon ne sabko hara diya?', series: 'ai-in-30', pillar: 'news' });
    db.run("UPDATE content_items SET state = 'approved', updated_at = ? WHERE id = ?", '2026-10-18T09:00:00Z', reel.id);
    const howTo = createContentItem(db, { title: 'Custom Instructions set karo', series: 'ai-in-30', pillar: 'tutorial' });
    db.run("UPDATE content_items SET state = 'approved', updated_at = ? WHERE id = ?", '2026-10-08T09:00:00Z', howTo.id);
    const b = dailyBrief(db, settings, { now: NOW });
    assert.equal(b.sections.find((s) => s.key === 'last').title, "Yesterday's video");
    const lines = b.sections.find((s) => s.key === 'waiting').lines;
    assert.equal(lines[0], 'Custom Instructions set karo (approved 12 days ago)', 'a how-to does not go stale');
    assert.match(lines.find((l) => l.startsWith('Ray-Ban')), /^Ray-Ban Meta Gen 3 \(approved 2 days ago: news is getting old/);
    assert.match(lines.find((l) => l.startsWith('Argon')), /^Argon ne sabko hara diya\? \(approved 2 days ago: news is getting old/);
  } finally {
    db.close();
  }
});

test('a part that cannot be made is left out and named; the rest of the brief still comes', async () => {
  const db = freshDb('brief-broken-part');
  try {
    const settings = settingsFor(db, {});
    await publishedVideo(db, settings, { title: 'A video', ageH: 26, numbers: { views: 40 } });
    topic(db, { title: 'A topic', score: 0.5 });
    const broken = Object.create(db);
    broken.all = (sql, ...a) => {
      if (/FROM topics/.test(sql)) throw new Error('database is locked');
      return db.all(sql, ...a);
    };
    const b = dailyBrief(broken, settings, { now: NOW });
    assert.ok(b.sections.some((s) => s.key === 'last'), 'the last video still comes');
    assert.equal(b.sections.find((s) => s.key === 'make'), undefined);
    assert.deepEqual(b.problems, [{ part: 'make', error: 'database is locked' }]);
  } finally {
    db.close();
  }
});

// C6: when topics have lane data (demand.fit.lane set by rescoreTopic), makeToday uses pickDaily.
// Three picks with why lines; no off-lane topics; tech cap applied.
test('C6 makeToday: when topics have lane data, brief shows 3 picks with why lines', async () => {
  const db = freshDb('brief-daily');
  try {
    const settings = settingsFor(db, {});
    await publishedVideo(db, settings, { title: 'Gemini trick karo', ageH: 26, numbers: { views: 50 } });
    // Insert topics with demand.fit.lane set (simulating post-rescoreTopic state)
    const laned = (title, lane, score) => {
      const id = newId('top');
      db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, score, label, demand_json, evidence_ids_json, origin, expires_at, created_at, updated_at)
        VALUES (?, ?, 'tutorial', 'ai-in-30', 'time_sensitive', 'candidate', ?, 'editorial_recommendation', ?, '[]', 'research', ?, ?, ?)`,
        id, title, score, JSON.stringify({ fit: { lane, fit: 0.8, why: [] } }), before(-72), before(5), before(5));
      return id;
    };
    laned('Claude Duet India mein available', 'ai_use', 0.78);
    laned('Gemini se aaj kya karein', 'ai_trick', 0.72);
    laned('WhatsApp schedule messages', 'tech_fix', 0.65);
    laned('AI safety news this week', 'ai_safety', 0.61);
    // Off-lane: should not appear
    laned('How to remove shower glass stains', 'off', 0.95);
    const b = dailyBrief(db, settings, { now: NOW });
    const make = b.sections.find((s) => s.key === 'make');
    assert.ok(make, '"make" section present');
    // Up to 3 picks (no tech cap exceeded since there is only 1 tech topic)
    assert.ok(make.lines.length <= 3, `at most 3 lines, got ${make.lines.length}`);
    assert.ok(make.lines.length >= 1, 'at least 1 line');
    // Off-lane topic title must not appear
    assert.ok(make.lines.every((l) => !l.includes('shower glass')), 'off-lane topics must not appear');
    // Each line should include a why separator (the · from whyLine)
    for (const line of make.lines) {
      assert.ok(line.includes(' · '), `line should contain why text separator: "${line}"`);
    }
  } finally {
    db.close();
  }
});

test('09:00: the brief is kept as a report, and the phone message shows each part, escaped', async () => {
  const db = freshDb('brief-job');
  try {
    const settings = settingsFor(db, {});
    await publishedVideo(db, settings, { title: 'AI <b>bold</b> & co', ageH: 26, numbers: { views: 40 } });
    assert.equal(settings.notifications.dailyBrief, true, 'on unless he turns it off');
    assert.ok(dailyBriefJob({ db, settings, now: NOW }).sections >= 2);
    const row = db.get("SELECT data_json FROM reports WHERE kind = 'daily_brief'");
    const brief = JSON.parse(row.data_json);
    const text = alertText([{ kind: 'daily_brief', brief }]);
    assert.match(text, /^☀️ <b>Today's plan<\/b> \(2026-10-20\)/);
    assert.match(text, /📊 <b>Yesterday's video<\/b>\n• "AI &lt;b&gt;bold&lt;\/b&gt; &amp; co": Instagram 40/);
  } finally {
    db.close();
  }
});

test('when to post: after the usual time it is tomorrow', () => {
  const db = freshDb('brief-late');
  try {
    const when = (at) => dailyBrief(db, settingsFor(db, {}), { now: new Date(at) }).sections.find((s) => s.key === 'when').lines[0];
    assert.match(when('2026-10-20T12:59:00.000Z'), /^Today around 6:30 pm/, '6:29 pm in India');
    assert.match(when('2026-10-20T17:00:00.000Z'), /^Tomorrow around 6:30 pm/, '10:30 pm in India');
  } finally {
    db.close();
  }
});
