// Research source registry (configurable, seeded from config/sources.default.json).
import { z } from 'zod';
import { readJsonConfig } from '../config.js';
import { invalid, notFound } from '../core/errors.js';
import { isHttpUrl, newId, nowIso, parseJson } from '../core/util.js';

export const sourceInput = z.object({
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['rss', 'atom']),
  url: z.string().trim().max(500).refine(isHttpUrl, 'Must be an http(s) URL'),
  publisher: z.string().trim().min(2).max(80),
  trust_tier: z.enum(['primary', 'reputable', 'community']),
  is_vendor: z.boolean(),
  topics: z.array(z.string().max(30)).max(10).default([]),
  enabled: z.boolean().default(true),
});

const OFFERED_KEY = 'default_sources_offered';

/**
 * Fresh install: add every default source. Existing install: add only defaults marked with an
 * "added" date that were never offered before — a default you deleted is never re-added.
 */
export function seedSources(db, log = () => {}) {
  const { sources } = readJsonConfig('sources.default.json');
  const offered = new Set(parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', OFFERED_KEY)?.value_json, []));
  const fresh = db.get('SELECT COUNT(*) AS n FROM sources').n === 0;
  let added = 0;
  for (const s of sources) {
    if (offered.has(s.url) || (!fresh && !s.added)) continue;
    if (db.get('SELECT id FROM sources WHERE url = ?', s.url)) continue;
    // A bad entry in the defaults file must never stop the app from starting.
    try {
      createSource(db, s);
      added += 1;
    } catch (err) {
      log(`default source "${String(s.name).slice(0, 60)}" skipped: ${err.message}`);
    }
  }
  const all = [...new Set([...offered, ...sources.map((s) => s.url)])];
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', OFFERED_KEY, JSON.stringify(all), nowIso());
  return added;
}

export function createSource(db, input) {
  const parsed = sourceInput.safeParse(input);
  if (!parsed.success) throw invalid('Source is invalid', parsed.error.issues);
  const s = parsed.data;
  if (db.get('SELECT id FROM sources WHERE url = ?', s.url)) throw invalid('A source with this URL already exists');
  const id = newId('src');
  db.run(
    'INSERT INTO sources (id, name, kind, url, publisher, trust_tier, is_vendor, topics_json, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, s.name, s.kind, s.url, s.publisher, s.trust_tier, s.is_vendor, JSON.stringify(s.topics), s.enabled, nowIso()
  );
  return getSource(db, id);
}

export function updateSource(db, id, patch) {
  const current = getSource(db, id);
  const merged = { ...current, ...patch, topics: patch.topics ?? current.topics };
  const parsed = sourceInput.safeParse(merged);
  if (!parsed.success) throw invalid('Source is invalid', parsed.error.issues);
  const s = parsed.data;
  db.run(
    'UPDATE sources SET name = ?, kind = ?, url = ?, publisher = ?, trust_tier = ?, is_vendor = ?, topics_json = ?, enabled = ? WHERE id = ?',
    s.name, s.kind, s.url, s.publisher, s.trust_tier, s.is_vendor, JSON.stringify(s.topics), s.enabled, id
  );
  return getSource(db, id);
}

export function deleteSource(db, id) {
  getSource(db, id);
  db.run('DELETE FROM sources WHERE id = ?', id);
}

export function getSource(db, id) {
  const row = db.get('SELECT * FROM sources WHERE id = ?', id);
  if (!row) throw notFound('Source');
  return decode(row);
}

export function listSources(db) {
  return db.all('SELECT * FROM sources ORDER BY enabled DESC, trust_tier, name').map(decode);
}

function decode(row) {
  return { ...row, is_vendor: Boolean(row.is_vendor), enabled: Boolean(row.enabled), topics: parseJson(row.topics_json, []) };
}
