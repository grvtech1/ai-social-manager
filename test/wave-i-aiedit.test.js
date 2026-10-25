// Wave I item 5: AI Edit stall Telegram — deduped per item+version, with deep link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { insertAiEditWaitingReport, clearAiEditWaitingReport } from '../src/content/recording-route.js';
import { settingsFor } from './helpers.js';

test('insertAiEditWaitingReport: idempotent per item+version (INSERT OR IGNORE)', () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = createContentItem(db, { title: 'Test AI Edit dedup', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });

  insertAiEditWaitingReport(db, item.id, 3);
  insertAiEditWaitingReport(db, item.id, 5);  // second call same version

  const rows = db.all("SELECT id, data_json FROM reports WHERE kind = 'aiedit_waiting' AND id LIKE ?", `aiedit_waiting:${item.id}:%`);
  assert.equal(rows.length, 1, 'only one report row should exist for the same version');
  const data = JSON.parse(rows[0].data_json);
  assert.equal(data.missing, 3, 'first insert value should be kept');
});

test('insertAiEditWaitingReport: new version gets a fresh report', () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = createContentItem(db, { title: 'Test AI Edit new version', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });

  insertAiEditWaitingReport(db, item.id, 2);

  // Add a new version (simulates a re-script)
  clearAiEditWaitingReport(db, item.id);
  addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  insertAiEditWaitingReport(db, item.id, 1);

  const rows = db.all("SELECT id FROM reports WHERE kind = 'aiedit_waiting' AND id LIKE ?", `aiedit_waiting:${item.id}:%`);
  assert.equal(rows.length, 1, 'after clear+new version, exactly one fresh report');
});

test('insertAiEditWaitingReport: report data_json contains contentId', () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = createContentItem(db, { title: 'Deep link test', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });

  insertAiEditWaitingReport(db, item.id, 1);

  const row = db.get("SELECT data_json FROM reports WHERE kind = 'aiedit_waiting'");
  const data = JSON.parse(row.data_json);
  assert.equal(data.contentId, item.id, 'data_json must have contentId for the deep link');
  assert.ok(data.versionId, 'data_json must have versionId for dedup info');
});
