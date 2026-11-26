// Route-aware in-app links shared by editor/studio views rendered in either v1 (/) or v2 (/v2).
// In standalone v1 tests (no <html data-route="...">), hashes stay v1 (#/studio/..., #/editor/..., #/setup)
// so existing v1 contracts hold; when running inside the v2 shell, native v2 routes avoid extra redirects.

const SETTINGS_V2 = Object.freeze({
  ai: '#/settings/ai',
  secrets: '#/settings/ai?tab=secrets',
  production: '#/settings/voice',
  voice: '#/settings/voice',
  captions: '#/settings/voice?tab=captions',
  video: '#/settings/voice?tab=video',
  sound: '#/settings/voice?tab=sound',
  recordings: '#/settings/voice?tab=recordings',
  reel: '#/settings/voice?tab=reel',
  connections: '#/settings/accounts',
  publishing: '#/settings/rules',
  operations: '#/settings/system',
  advanced: '#/settings/system?tab=advanced',
});

/** True when the page is hosted by the v2 router shell (`public/v2/app.js` sets `data-route` on `<html>`). */
export function isV2Shell(doc = globalThis.document) {
  return Boolean(doc?.documentElement?.dataset?.route);
}

/** Link to a video detail page (`#/videos/<id>` in v2, `#/studio/<id>` in v1). */
export function videoHref(id, { doc } = {}) {
  const enc = encodeURIComponent(id);
  return isV2Shell(doc) ? `#/videos/${enc}` : `#/studio/${enc}`;
}

/** Link to the Videos list (`#/videos` in v2, `#/studio` in v1). */
export function videosListHref({ doc } = {}) {
  return isV2Shell(doc) ? '#/videos' : '#/studio';
}

/** Link to the 7-step video editor (`#/videos/<id>/edit` in v2, `#/editor/<id>` in v1). */
export function editorHref(id, query = '', { doc } = {}) {
  const enc = encodeURIComponent(id);
  const q = query ? (query.startsWith('?') ? query : `?${query}`) : '';
  return isV2Shell(doc) ? `#/videos/${enc}/edit${q}` : `#/editor/${enc}${q}`;
}

/** Link to a settings area (`#/settings/...` in v2, `#/setup...` or `v1Hash` in v1). */
export function settingsHref(tab = '', { doc, v1 = tab, v1Hash } = {}) {
  if (isV2Shell(doc)) return SETTINGS_V2[tab] ?? '#/settings';
  if (v1Hash) return v1Hash;
  return v1 ? `#/setup?tab=${encodeURIComponent(v1)}` : '#/setup';
}

/** Link to system jobs / operations (`#/settings/system` in v2, `#/operations` in v1). */
export function opsHref({ doc } = {}) {
  return isV2Shell(doc) ? '#/settings/system' : '#/operations';
}

/** Link to comments / DM inbox (`#/inbox` in v2, `#/community` in v1). */
export function inboxHref({ doc } = {}) {
  return isV2Shell(doc) ? '#/inbox' : '#/community';
}

/** Link to analytics / stats (`#/stats` in v2, `#/analytics` in v1). */
export function analyticsHref({ doc } = {}) {
  return isV2Shell(doc) ? '#/stats' : '#/analytics';
}
