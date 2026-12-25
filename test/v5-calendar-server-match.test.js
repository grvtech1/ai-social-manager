// App v5 Calendar: the days the preview promises are the days the real planner changes (same database, same rules), in both modes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { seedIdeaTopics } from '../src/research/ideas.js';
import { generateCalendar, listCalendar } from '../src/planning/calendar.js';
import { nowIso } from '../src/core/util.js';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { PLAN_DAYS, previewChange } from '../public/v5/features/calendar/plan.model.js';

const TZ = 'Asia/Kolkata';
const now = Date.parse('2026-12-23T10:00:00Z');
const START = '2026-12-24';
const END = '2027-01-22';
const videos = buildVideos({
  items: [{ id: 'v', title: 'Clip', state: 'scheduled', updated_at: '2026-12-20', current_version_id: 'ver_v', coverUrl: '/x.png' }],
  posts: [{ id: 'p', content_id: 'v', platform: 'youtube', state: 'scheduled', version_id: 'ver_v', scheduled_at: '2026-12-30T13:00:00Z' }],
});

function world() {
  const db = freshDb();
  const settings = settingsFor(db);
  seedIdeaTopics(db, settings);
  generateCalendar(db, settings, { startDate: '2026-12-25', days: 6 }); // 25..30 December are planned
  const at = (date) => db.get('SELECT * FROM calendar_slots WHERE date = ?', date);
  db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES ('c1', 'Has a script', 'scripted', ?, ?)", nowIso(), nowIso());
  db.run("UPDATE calendar_slots SET content_id = 'c1', status = 'in_production' WHERE id = ?", at('2026-12-26').id);
  db.run("UPDATE calendar_slots SET title = 'Edited by hand' WHERE id = ?", at('2026-12-27').id);
  db.run("UPDATE calendar_slots SET status = 'skipped' WHERE id = ?", at('2026-12-28').id);
  return { db, settings };
}
const preview = (db, mode) => previewChange({ mode, start: START, days: PLAN_DAYS, slots: listCalendar(db, { from: START, to: END }), videos, now, tz: TZ, time: '18:30', perDay: 1 });
const snapshot = (db) => db.all('SELECT id, date, title, status, content_id FROM calendar_slots ORDER BY date, slot_index');

for (const mode of ['fill', 'again']) {
  test(`${mode}: the days that change are the days the preview showed, and every other day is exactly as it was`, () => {
    const { db, settings } = world();
    const p = preview(db, mode);
    const before = snapshot(db);
    const result = generateCalendar(db, settings, { startDate: p.start, days: PLAN_DAYS, overwrite: mode === 'again', skipDates: [...p.skipDates] });
    assert.deepEqual(result.dates, p.days.map((d) => d.date));
    const after = snapshot(db);
    const changed = new Set(p.days.map((d) => d.date));
    for (const row of before.filter((r) => !changed.has(r.date))) assert.deepEqual(after.find((r) => r.id === row.id), row, `${row.date} is untouched`);
    for (const date of ['2026-12-26', '2026-12-28', '2026-12-30']) assert.ok(!changed.has(date), `${date}: a script, a skipped plan or a post`);
    assert.equal(changed.has('2026-12-27'), mode === 'again', 'a plan he edited by hand is replaced only by Plan again, and the preview said so');
    if (mode === 'fill') assert.equal(preview(db, 'fill').count, 0, 'a second Fill has nothing left to do');
  });
}
