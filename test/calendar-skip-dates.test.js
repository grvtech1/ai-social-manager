// The 30-day plan can be told to leave some days alone (the v5 Calendar passes the days that have a script, a video or a post), and it says
// which days it made slots for, so the screen can show the same days it promised.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { seedIdeaTopics } from '../src/research/ideas.js';
import { generateCalendar } from '../src/planning/calendar.js';
import { nowIso } from '../src/core/util.js';

function setup() {
  const db = freshDb();
  const settings = settingsFor(db);
  seedIdeaTopics(db, settings);
  return { db, settings };
}
const dates = (db) => db.all('SELECT date FROM calendar_slots ORDER BY date, slot_index').map((r) => r.date);

test('a day in skipDates gets no slot, and the answer lists the days that did', () => {
  const { db, settings } = setup();
  const r = generateCalendar(db, settings, { startDate: '2026-10-03', days: 5, skipDates: ['2026-10-04', '2026-10-06'] });
  assert.deepEqual(r.dates, ['2026-10-03', '2026-10-05', '2026-10-07']);
  assert.equal(r.created, 3);
  assert.deepEqual(dates(db), r.dates);
});

test('no skipDates changes nothing: every day is planned and listed', () => {
  const { db, settings } = setup();
  const r = generateCalendar(db, settings, { startDate: '2026-10-03', days: 3 });
  assert.deepEqual(r.dates, ['2026-10-03', '2026-10-04', '2026-10-05']);
});

test('Plan again leaves an unstarted slot on a skipped day exactly as it was', () => {
  const { db, settings } = setup();
  generateCalendar(db, settings, { startDate: '2026-10-03', days: 3 });
  const before = db.get("SELECT * FROM calendar_slots WHERE date = '2026-10-04'");
  db.run("UPDATE calendar_slots SET title = 'My own title' WHERE id = ?", before.id);
  const r = generateCalendar(db, settings, { startDate: '2026-10-03', days: 3, overwrite: true, skipDates: ['2026-10-04'] });
  assert.deepEqual(r.dates, ['2026-10-03', '2026-10-05']);
  assert.equal(db.get("SELECT title FROM calendar_slots WHERE date = '2026-10-04'").title, 'My own title');
  assert.equal(db.get("SELECT id FROM calendar_slots WHERE date = '2026-10-04'").id, before.id);
});

test('Plan again still keeps a slot that has a video, with or without skipDates', () => {
  const { db, settings } = setup();
  generateCalendar(db, settings, { startDate: '2026-10-03', days: 2 });
  const slot = db.get("SELECT * FROM calendar_slots WHERE date = '2026-10-03'");
  db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES ('c1', 'A video', 'scripted', ?, ?)", nowIso(), nowIso());
  db.run("UPDATE calendar_slots SET content_id = 'c1', status = 'in_production' WHERE id = ?", slot.id);
  generateCalendar(db, settings, { startDate: '2026-10-03', days: 2, overwrite: true });
  assert.equal(db.get('SELECT content_id FROM calendar_slots WHERE id = ?', slot.id).content_id, 'c1');
});

test('skipDates must be a list of real days', () => {
  const { db, settings } = setup();
  assert.throws(() => generateCalendar(db, settings, { startDate: '2026-10-03', days: 2, skipDates: ['tomorrow'] }), /skip/i);
  assert.throws(() => generateCalendar(db, settings, { startDate: '2026-10-03', days: 2, skipDates: 'x' }), /skip/i);
});
