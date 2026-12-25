// PUT /api/calendar/:id (updateSlot): the server checks type, length and date itself, with a plain sentence, whatever the screen sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { seedIdeaTopics } from '../src/research/ideas.js';
import { generateCalendar, updateSlot } from '../src/planning/calendar.js';

function slot() {
  const db = freshDb();
  const settings = settingsFor(db);
  seedIdeaTopics(db, settings);
  generateCalendar(db, settings, { startDate: '2026-10-03', days: 1 });
  return { db, id: db.get('SELECT id FROM calendar_slots').id };
}

test('a good edit is saved', () => {
  const { db, id } = slot();
  const r = updateSlot(db, id, { title: 'New title', hook: 'A hook', notes: 'n', date: '2026-10-09', status: 'skipped' });
  assert.deepEqual([r.title, r.hook, r.notes, r.date, r.status], ['New title', 'A hook', 'n', '2026-10-09', 'skipped']);
  assert.equal(updateSlot(db, id, { hook: null }).hook, null, 'a hook can be cleared');
});

test('wrong types, empty or too long words and days that do not exist are refused in a sentence, and nothing is saved', () => {
  const { db, id } = slot();
  const before = db.get('SELECT * FROM calendar_slots WHERE id = ?', id);
  const cases = [
    [{ title: 5 }, /title/i], [{ title: '   ' }, /title/i], [{ title: 'x'.repeat(201) }, /title/i], [{ hook: 'x'.repeat(301) }, /hook/i], [{ hook: 7 }, /hook/i],
    [{ notes: 'x'.repeat(601) }, /notes/i], [{ notes: {} }, /notes/i], [{ date: '2026-02-31' }, /day|date/i], [{ date: 20261009 }, /day|date/i], [{ status: 3 }, /status/i],
  ];
  for (const [patch, words] of cases) assert.throws(() => updateSlot(db, id, patch), (err) => err.status === 422 && words.test(err.message), JSON.stringify(patch).slice(0, 40));
  assert.deepEqual(db.get('SELECT * FROM calendar_slots WHERE id = ?', id), before);
});

test('topic_id, viewer_action and assets_needed are checked too: an object or number is a 422 sentence, not a 500', () => {
  const { db, id } = slot();
  const before = db.get('SELECT * FROM calendar_slots WHERE id = ?', id);
  const cases = [
    [{ topic_id: {} }, /topic/i], [{ topic_id: 5 }, /topic/i], [{ topic_id: ['a'] }, /topic/i], [{ topic_id: 'x'.repeat(101) }, /topic/i],
    [{ viewer_action: {} }, /viewer_action|viewer action/i], [{ viewer_action: 'x'.repeat(61) }, /viewer_action|viewer action/i],
    [{ assets_needed: {} }, /assets/i], [{ assets_needed: 4 }, /assets/i], [{ assets_needed: 'x'.repeat(1001) }, /assets/i],
  ];
  for (const [patch, words] of cases) assert.throws(() => updateSlot(db, id, patch), (err) => err.status === 422 && words.test(err.message), JSON.stringify(patch).slice(0, 40));
  assert.deepEqual(db.get('SELECT * FROM calendar_slots WHERE id = ?', id), before);
  assert.equal(updateSlot(db, id, { viewer_action: 'save', assets_needed: 'Diagrams' }).viewer_action, 'save');
  assert.equal(updateSlot(db, id, { topic_id: null }).topic_id, null, 'a plan can still be left without a topic');
});
