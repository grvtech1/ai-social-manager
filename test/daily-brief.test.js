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
  await approve(db, item.id, { versionId: v.id, acknowledged: ['disclosure.ai'] });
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
    assert.equal(part('last').title, 'Kal ka video');
    assert.equal(part('last').lines[0], '"LTX-2.5: free AI video": IG 129');
    assert.match(part('last').lines[1], /Opening ne log kho diye: 78% ne pehle 3 second mein swipe/);
    assert.equal(part('make').lines[0], 'iPhone 17 Pro price cut in India (Google India: 20K+ searches)', 'a trend comes first');
    assert.equal(part('learn').lines[0], 'Agla naya script: Hook: aapka fayda (prayog "Hook: aapka fayda vs hairani").');
    assert.match(part('waiting').lines[0], /^iPhone 18 Pro: 45 ghante wali battery \(3 din se approved: news purani ho rahi, aaj post karo ya chhod do\)$/);
    assert.match(part('when').lines[0], /^Aaj 18:30 ke aas-paas/, 'the last post was a day ago');
    assert.match(part('comments').lines[0], /Comments band hain: Setup → Community/);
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
    assert.equal(part('last').title, 'Aaj ka video');
    assert.match(part('last').lines[1], /Abhi numbers nahi aaye/);
    assert.match(part('when').lines[0], /^Pichhla video .* gaya: agla .* ke baad \(ek din mein ek\)\.$/);
    assert.deepEqual(part('numbers').lines, ['1 post ke numbers nahi aaye: app khud dobara maang raha hai; Home par ⟳ se abhi maango.']);
    assert.ok(part('learn').lines.includes('1 rule aapki haan ka wait kar raha hai: Results → Experiments.'));
    assert.equal(part('comments'), undefined, 'comments on, none waiting: nothing to say');
    assert.equal(part('make'), undefined, 'no topics: nothing to say');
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
    assert.match(text, /^☀️ <b>Aaj ka plan<\/b> \(2026-10-20\)/);
    assert.match(text, /📊 <b>Kal ka video<\/b>\n• "AI &lt;b&gt;bold&lt;\/b&gt; &amp; co": IG 40/);
  } finally {
    db.close();
  }
});
