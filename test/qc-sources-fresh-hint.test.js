// A source the re-check flagged ("changed") is cleared by him on the video itself. The QC row must say WHERE (More → Sources,
// "Page still says this"); on 13 Nov the row only said "Capture accessible primary sources", and he could not find the button.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { contentChecks } from '../src/qc/checks.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

const NOTE = 'Page changed since it was captured: 314 pts no longer on the page — review the claims';

function setup({ uncaptured = false } = {}) {
  const db = freshDb();
  const settings = settingsFor(db);
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const sources = base.sources.map((s, i) => (i === 0 || !uncaptured ? { ...s, evidenceId: `ev_${i}` } : { ...s, evidenceId: undefined }));
  const evidence = sources.filter((s) => s.evidenceId).map((s, i) => ({
    id: s.evidenceId, status: i === 0 ? 'changed' : 'active', check_note: i === 0 ? NOTE : null, last_checked_at: new Date().toISOString(),
  }));
  return { pkg: { ...base, timeSensitive: true, sources }, settings, evidence, db };
}

const freshCheck = (r) => r.find((c) => c.id === 'sources.fresh');

test('a flagged source: the fix names the source and says to press "Page still says this" under More → Sources', () => {
  const { pkg, settings, evidence, db } = setup();
  const c = freshCheck(contentChecks(pkg, { settings, evidence }));
  assert.equal(c.status, 'fail');
  assert.match(c.fix, /More → Sources/);
  assert.ok(c.fix.includes(pkg.sources[0].id), 'it names the flagged source');
  assert.match(c.fix, /Page still says this/);
  db.close();
});

test('a source that was never captured still gets the capture advice, and no hint points at a button that is not there', () => {
  const { pkg, settings, evidence, db } = setup({ uncaptured: true });
  const c = freshCheck(contentChecks(pkg, { settings, evidence }));
  assert.equal(c.status, 'fail');
  assert.match(c.fix, /Capture accessible primary sources/);
  db.close();
});
