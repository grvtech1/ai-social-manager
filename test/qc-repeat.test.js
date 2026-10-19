// The same story twice splits its views (17-18 Oct: the murder tip, twice in two days under one title). QC warns when a
// video tells a story posted in the last 21 days; a deliberate repeat is acknowledged like any warning. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { keywords, newId } from '../src/core/util.js';
import { repeatStoryCheck, REPEAT } from '../src/qc/repeat.js';

const NOW = new Date('2026-10-20T10:00:00Z');
const daysAgo = (d) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const story = (title, question = '') => ({ topic: { title, question } });

/** A published video's story, as publishing writes it to topic_history. */
function posted(db, contentId, title, question, at) {
  db.run('INSERT INTO topic_history (id, topic_id, content_id, title, keywords_json, angle, covered_at) VALUES (?, NULL, ?, ?, ?, ?, ?)', newId('th'), contentId, title, JSON.stringify(keywords(`${title} ${question}`)), 'curiosity', at);
}

test('a story posted in the last 21 days is a warning with its title and date; another story, or an old one, passes', () => {
  const db = freshDb('qc-repeat');
  try {
    posted(db, 'cnt_murder1', 'AI ne police ko jhoothi murder tip bheji', 'AI agent kitna safe hai?', daysAgo(1));
    posted(db, 'cnt_lambi', 'Lambi chat: ChatGPT bhool jaata hai', 'Lambi chat mein kya karein?', daysAgo(30));
    const again = repeatStoryCheck(db, 'cnt_murder2', story('AI ne police ko jhoothi murder tip bheji (poori kahani)', 'AI agent kitna safe hai?'), { now: NOW });
    assert.equal(again.status, 'warn');
    assert.equal(again.id, 'content.repeat_story');
    assert.match(again.detail, /"AI ne police ko jhoothi murder tip bheji" was posted on 2026-10-19/);
    assert.match(again.fix, /new angle/);
    assert.equal(repeatStoryCheck(db, 'cnt_ltx', story('LTX-2.5: free AI video jo aap download kar sakte ho'), { now: NOW }).status, 'pass');
    assert.equal(repeatStoryCheck(db, 'cnt_lambi2', story('Lambi chat: ChatGPT bhool jaata hai', 'Lambi chat mein kya karein?'), { now: NOW }).status, 'pass', 'posted 30 days ago');
    assert.equal(repeatStoryCheck(db, 'cnt_murder1', story('AI ne police ko jhoothi murder tip bheji', 'AI agent kitna safe hai?'), { now: NOW }).status, 'pass', 'its own history is not a repeat');
    assert.equal(REPEAT.days, 21);
  } finally {
    db.close();
  }
});
