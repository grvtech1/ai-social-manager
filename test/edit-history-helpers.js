// Shared builders for the edit-history tests: a video with a draft, optionally padded with caption cues to a chosen size.
import './helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { nowIso } from '../src/core/util.js';

/** `n` caption cues of `chars` characters each (the schema allows 2,000 cues of 400 characters). */
export const cueList = (n, chars = 40) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, start: i * 0.1, end: i * 0.1 + 0.09, text: `${i} `.padEnd(chars, 'x') }));

/** A video with five points, a take plan (so pace commands work) and a current version; `cues` pads the saved project. */
export function fixture({ cues = 0, cueChars = 40 } = {}) {
  const db = freshDb('edit-history');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'History fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({ ...source.scenes[0], id: `p${i + 1}`, role, narration: `Point ${i + 1} begins here. The second line is complete.`, claimIds: [], beats: [], delivery: undefined }));
  const takePlan = {
    engine: 'lines', madeAt: nowIso(), by: 'fixture',
    points: scenes.map((s) => ({ sceneId: s.id, takeId: 'ast_take', start: 0, end: 4, score: 1, why: 'fixture', added: [], drop: [], alternatives: [] })),
    lines: scenes.flatMap((s) => [1, 2].map((i) => ({ id: `${s.id}:${i}`, sceneId: s.id, text: i === 1 ? `Point ${Number(s.id.slice(1))} begins here.` : 'The second line is complete.', status: 'kept', takeId: 'ast_take', start: i - 1, end: i, coverage: 1, why: 'fixture' }))),
    pieces: [],
  };
  const pkg = { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 }, takePlan };
  const padded = cues ? { ...pkg, editSettings: { ...(pkg.editSettings ?? {}), captions: { ...(pkg.editSettings?.captions ?? {}), cues: cueList(cues, cueChars) } } } : pkg;
  const version = addVersion(db, item.id, padded, { createdBy: 'test' });
  return { db, settings, item, version };
}

/** The n-th distinct, always-valid command (each changes the project): level, style, size, pace and pause moves. */
export function nthCommand(n) {
  const kinds = [
    () => ({ type: 'music.set', volumeDb: -10 - (n % 25) }),
    () => ({ type: 'style.set', cardStyle: ['blue', 'pink', 'neo', 'auto'][n % 4] }),
    () => ({ type: 'captions.set', fontSize: 40 + (n % 40) }),
    () => ({ type: 'sfx.set', volumeDb: -30 + (n % 20) }),
    () => ({ type: 'pace.set', speed: 1 + ((n % 5) + 1) / 100 }),
    () => ({ type: 'pauses.set', face: 0.7 + (Math.floor(n / 6) % 6) / 10 }),
  ];
  return kinds[n % kinds.length]();
}

/** A batch of `size` commands that all change the project, starting at command number `from`. */
export const batchOf = (size, from = 0) => Array.from({ length: size }, (_, i) => nthCommand(from + i));

export const countRows = (db, table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
export const rawRow = (db, id) => db.get('SELECT * FROM edit_drafts WHERE content_id = ?', id);
