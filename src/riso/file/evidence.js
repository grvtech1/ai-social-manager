// Thin wrapper over src/research/evidence.js addEvidenceFromUrl.
// Mirrors tools/app/capture-evidence.mjs but takes db + injected functions as params
// so callers (the riso.file job) do not need to open a second database connection.
// Only https URLs are accepted; a source already in Evidence is reused.

/**
 * Capture evidence rows for a list of sources.
 * @param {object} db - App database (from openDatabase)
 * @param {Array}  sources - [{id, url, publisher, title?, publishedAt?, trust?}]
 * @param {object} appMods - { addEvidenceFromUrl }
 * @returns {Promise<object>} { [sourceId]: evidenceId }
 */
export async function captureEvidence(db, sources, { addEvidenceFromUrl }) {
  const out = {};
  for (const s of sources) {
    if (!/^https:\/\//.test(s.url)) {
      throw new Error(`source ${s.id}: only https URLs are accepted (got ${s.url})`);
    }
    const have = db.get('SELECT id, status FROM evidence WHERE url = ?', s.url);
    const input = {
      url: s.url,
      publisher: s.publisher,
      trust_tier: s.trust === 'community' ? 'community' : 'reputable',
      is_vendor: true,
      title: s.title,
      ...(s.publishedAt ? { published_at: s.publishedAt } : {}),
    };
    const ev = have ?? await addEvidenceFromUrl(db, input);
    out[s.id] = ev.id;
  }
  return out;
}
