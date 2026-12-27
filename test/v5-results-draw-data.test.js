// UI3 Results as a drawing: the two answers the screen needs from the app, and the minutes of the Approve box.
// A video approved twice is one video; a question already made into an idea says so.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { getSettings } from '../src/core/settings.js';
import { dashboardSummary } from '../src/analytics/learning.js';
import { efficiency } from '../src/analytics/learning-loop.js';
import { topicFromComment } from '../src/community/comments.js';
import { newId, nowIso } from '../src/core/util.js';
import { minutesOf, approveModel, EMPTY_TICKS } from '../public/v5/features/approve/approve.model.js';
import { approveView } from '../public/v5/features/approve/approve.view.js';
import { MINUTES } from '../public/v5/strings/en.results-draw.js';

const db = freshDb('results-draw');

const approval = (contentId, minutes, createdAt) => {
  db.run('PRAGMA foreign_keys = OFF'); // only the approval row matters here
  db.run('INSERT INTO approvals (id,content_id,version_id,render_id,content_hash,video_sha256,decision,reviewer,minutes_spent,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    newId('apr'), contentId, 'v', 'r', 'h', 's', 'approved', 'owner', minutes, createdAt);
  db.run('PRAGMA foreign_keys = ON');
};

test('time and money count each video once, with the minutes he wrote last', () => {
  const now = Date.now();
  const at = minutesAgo => new Date(now - minutesAgo * 60_000).toISOString();
  approval('one', 50, at(30));
  approval('one', 70, at(20));
  approval('one', null, at(10)); // approved again with the box left empty
  approval('two', 30, at(5));
  approval('three', null, at(4));
  const out = efficiency(db);
  assert.equal(out.approvedVideos, 3);
  assert.equal(out.timedVideos, 2);
  assert.equal(out.totalMinutes, 100);
  assert.equal(out.avgMinutesPerVideo, 50);
});

test('a question that was made into a video idea says so, the others do not', () => {
  const add = (id, text) => db.run("INSERT INTO comments (id, platform, author, text, category, status, published_at, fetched_at, source) VALUES (?, 'youtube', 'viewer', ?, 'question', 'new', ?, ?, 'manual')",
    id, text, nowIso(), nowIso());
  add('cm_made', 'How does this work?');
  add('cm_open', 'What about that?');
  topicFromComment(db, getSettings(db), 'cm_made');
  const list = dashboardSummary(db, getSettings(db)).audienceQuestions;
  assert.deepEqual(Object.fromEntries(list.map(q => [q.id, q.idea])), { cm_made: 1, cm_open: 0 });
});

test('the minutes box: empty sends nothing, 1 to 600 is taken, anything else is refused', () => {
  for (const [typed, minutes] of [['', null], ['  ', null], ['1', 1], [' 45 ', 45], ['600', 600]]) {
    assert.deepEqual(minutesOf(typed), { ok: true, minutes }, typed);
  }
  for (const typed of ['0', '601', '-5', '1.5', '12 min', '1e2', 'abc']) assert.equal(minutesOf(typed).ok, false, typed);
});

test('the Approve box has the one field, keeps what he wrote, and is read-only while approving', () => {
  const detail = { item: { id: 'c', state: 'review_required' }, version: { id: 'v', version_no: 1 }, render: { id: 'r' },
    qc: { id: 'q', render_id: 'r', result: 'pass', checks: [] }, approvals: [], posts: [] };
  const model = approveModel(detail, EMPTY_TICKS);
  const out = String(approveView(model, { minutes: '45' }));
  assert.ok(out.includes(MINUTES.label));
  assert.match(out, /data-minutes value="45"/);
  assert.match(String(approveView(model)), /data-minutes value=""/);
  assert.match(String(approveView(model, { busy: true })), /data-minutes [^>]*readonly/);
  assert.equal(out.split('class="btn k').length - 1, 1, 'still one main button');
});
