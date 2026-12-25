// Shared fixtures of the picture-plan tests: a video with a storyboard (AI-voice or not, approved or not), and a route caller.
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { planHash } from '../src/content/plan-approval.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { nowIso } from '../src/core/util.js';

const NOTE = (scene) => ({ sceneId: scene.id, kind: 'face', by: 'rules', why: 'Your face.', notes: [] });

/**
 * A scripted video whose storyboard is made. `fullAi`: an AI-voice video (no presenter, the voice made by the app).
 * `approved`: 'none' | 'hash' (approved now) | 'old' (approved before the hash existed). `aiClipsEngine`: for an AI-voice video.
 */
export function planVideo({ name = 'plan', fullAi = false, aiClipsEngine = null, approved = 'none', settingsPatch = {}, voice = { engine: 'kokoro' }, noFacts = false } = {}) {
  const db = freshDb(name);
  const settings = settingsFor(db, settingsPatch);
  const item = createContentItem(db, { title: 'Tokens', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  const storyboard = { madeAt: nowIso(), by: 'rules', approvedAt: null, scenes: pkg.scenes.map(NOTE) };
  const made = {
    ...pkg,
    ...(noFacts ? { scenes: pkg.scenes.map((s) => ({ ...s, claimIds: [], aiPrompt: 'A quiet wooden desk with a small lamp and an open notebook.' })) } : {}),
    ...(fullAi ? { presenter: { mode: 'none', assetId: null }, voice, fullAi: { voiceEngine: voice.engine, aiClipsEngine, startedAt: nowIso() } } : {}),
    storyboard,
  };
  addVersion(db, item.id, made, { createdBy: 'test' });
  if (approved !== 'none') {
    const stored = currentVersion(db, item.id).package; // the version as it was saved: the hash is of that
    addVersion(db, item.id, { ...stored, storyboard: { ...stored.storyboard, approvedAt: nowIso(), ...(approved === 'hash' ? { approvedHash: planHash(stored) } : {}) } }, { createdBy: 'test' });
  }
  return { db, settings, id: item.id, version: () => currentVersion(db, item.id), pkg: () => currentVersion(db, item.id).package };
}

export const renderJobs = (db, contentId) => db.all("SELECT * FROM jobs WHERE type = 'content.render' AND json_extract(payload_json, '$.contentId') = ?", contentId);
export const versionCount = (db, contentId) => db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId).n;

/** Everything a router's handler does, called like the server does: { status, data } or { status, error }. */
export async function callRoute(router, method, pathname, body, { viaPhone = false } = {}) {
  const route = router.match(method, pathname);
  if (!route) return { status: 'no-route' };
  let status;
  let payload;
  const res = { writeHead(code) { status = code; }, end(value) { payload = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.viaPhone = viaPhone;
  try {
    await route.handler(req, res, route.params, new URL('http://127.0.0.1'));
  } catch (error) {
    return { status: error.status ?? 500, error };
  }
  return { status, data: payload.data };
}
