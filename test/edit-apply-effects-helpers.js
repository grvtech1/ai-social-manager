// Shared fixtures for the P6 tests: a video whose points say "Point N begins here. The second line is complete."
// (9 words a point, so point 3 starts at word 18), an effects timeline row, and a saved render with its spoken words.
import './helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';

export const WORDS_PER_POINT = 9;
export const narrationOf = (n) => `Point ${n} begins here. The second line is complete.`;

/** A video with five points (p1..p5) and one version made by `createdBy`. */
export function fixture({ createdBy = 'test', narration = narrationOf } = {}) {
  const db = freshDb('p6');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Effects fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({ ...source.scenes[0], id: `p${i + 1}`, role, narration: narration(i + 1), claimIds: [], beats: [], delivery: undefined }));
  const pkg = { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };
  const version = addVersion(db, item.id, pkg, { createdBy });
  return { db, settings, item, version, pkg };
}

/** A word-anchored effect on the phrase that starts at `wordIdx`. */
export const moveAt = (uid, phrase, wordIdx, extra = {}) => ({ uid, move: 'info-card', moveVersion: 1, status: 'keep', params: { title: 'T', body: 'B' }, anchor: { phrase, wordIdx }, duration: 2.5, ...extra });

/** The row the Effects route would have written for this version. */
export function putTimeline(db, contentId, versionId, { status = 'approved', moves, director = 'baseline' }) {
  const now = nowIso();
  db.run('INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', newId('mvt'), contentId, versionId, status, director, JSON.stringify(moves), '[]', now, now);
}

export const timelineOf = (db, versionId) => {
  const row = db.get('SELECT * FROM move_timelines WHERE version_id = ?', versionId);
  return row ? { ...row, moves: JSON.parse(row.moves_json), checks: JSON.parse(row.checks_json) } : null;
};

/** A saved render of the version with the spoken words the effects were anchored against (what a real render stores). */
export function putRender(db, contentId, versionId, words) {
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', 30, ?, ?)", newId('rnd'), contentId, versionId, JSON.stringify({ moveWords: words.map((text, idx) => ({ idx, text, start: idx * 0.5, end: idx * 0.5 + 0.4 })) }), nowIso());
}

/** The words of five points, joined in the given order of point numbers. */
export const spokenWords = (order = [1, 2, 3, 4, 5]) => order.flatMap((n) => narrationOf(n).split(/\s+/));

export const countRows = (db, table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
