// The routes of scripts/smoke/screens.mjs and the two small queries that pick which video / post each one shows. No server, no browser, no file
// access: the tool (and its test) pass in what the throw-away database answers. A route that needs data the copy does not have is left out.
import { editableVersions } from '../../src/web/content-list.js';
import { savedTranscript } from '../../src/media/transcript.js';
import { mainTakeId } from '../../public/v5/features/edit/doc.model.js';

const POST_STATES = ['review', 'approved', 'published', 'failed'];
// public/js/views/studio.js LOCKED_UI: a video in one of these states has no teleprompter or record button on its Studio page (a test keeps the two lists equal)
const LOCKED_STATES = ['approved', 'scheduled', 'uploading', 'published'];
const TAKE_FIRST = 60; // newest videos looked at when picking one with and one without a script

const hasLines = (packageJson) => {
  try {
    const scenes = JSON.parse(packageJson ?? 'null')?.scenes;
    return Array.isArray(scenes) && scenes.some((s) => typeof s?.narration === 'string' && s.narration.trim() !== '');
  } catch {
    return false; // a version that does not parse is a video with no readable script
  }
};

/** { recordId, recordEmptyId }: the newest video whose current version has narration, and the newest one without (null when there is none). `all(sql)` returns rows. */
export function pickRecordIds(all) {
  const rows = all(`SELECT c.id AS id, v.package_json AS package_json FROM content_items c LEFT JOIN content_versions v ON v.id = c.current_version_id
    WHERE c.state NOT IN ('cancelled') ORDER BY c.updated_at DESC LIMIT ${TAKE_FIRST}`);
  return { recordId: rows.find((r) => hasLines(r.package_json))?.id ?? null, recordEmptyId: rows.find((r) => !hasLines(r.package_json))?.id ?? null };
}

/** The newest video that has a script AND an open Studio page (the teleprompter button exists only then); null when there is none. `all(sql)` returns rows. */
export function pickPrompterId(all) {
  const locked = LOCKED_STATES.map((st) => `'${st}'`).join(', ');
  const rows = all(`SELECT c.id AS id, v.package_json AS package_json FROM content_items c LEFT JOIN content_versions v ON v.id = c.current_version_id
    WHERE c.state NOT IN ('cancelled', ${locked}) ORDER BY c.updated_at DESC LIMIT ${TAKE_FIRST}`);
  return rows.find((r) => hasLines(r.package_json))?.id ?? null;
}

/** { review, approved, published, failed }: the newest image post with slides in each state (a state with none is left out). */
export function pickPostIds(all) {
  const rows = all(`SELECT id, state FROM image_posts WHERE slides_json != '[]' ORDER BY created_at DESC`);
  return Object.fromEntries(POST_STATES.flatMap((state) => { const id = rows.find((r) => r.state === state)?.id; return id ? [[state, id]] : []; }));
}

/** The v5 Post shot's video: the newest approved video with a finished render, else the newest scheduled one; null when there is none. */
export function pickReadyId(all) {
  for (const state of ['approved', 'scheduled']) {
    const row = all(`SELECT c.id AS id FROM content_items c JOIN renders r ON r.version_id = c.current_version_id
      WHERE c.state = '${state}' ORDER BY c.updated_at DESC LIMIT 1`)[0];
    if (row?.id) return row.id;
  }
  return null;
}

/**
 * The v5 Edit shot's video: the newest video the list calls editable (src/web/content-list.js editableVersions, the same rule) whose Edit screen
 * would be ready (public/v5/features/edit/edit.data.js modeOf): lines in the plan, and the main take (most kept lines) has its words.
 * Null when there is none. `all(sql, ...params)` returns rows.
 */
export function pickEditId(all) {
  const rows = all(`SELECT c.id AS id, c.current_version_id AS versionId, v.package_json AS package_json FROM content_items c JOIN content_versions v ON v.id = c.current_version_id
    WHERE c.state NOT IN ('cancelled') ORDER BY c.updated_at DESC LIMIT ${TAKE_FIRST}`);
  const editable = editableVersions({ all }, rows.map((r) => r.versionId));
  const hasWords = (meta) => { try { return savedTranscript({ meta_json: meta })?.words.length > 0; } catch { return false; } };
  const ready = (row) => {
    let plan;
    try { plan = JSON.parse(row.package_json)?.takePlan; } catch { return false; }
    if (plan?.engine !== 'lines' || !(plan.lines ?? []).some((l) => l.takeId && (l.status === 'kept' || l.status === 'dropped'))) return false;
    const takes = all("SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = 'take_video' ORDER BY created_at, id LIMIT 30", row.id);
    const main = takes.find((t) => t.id === mainTakeId({ takePlan: plan }, takes));
    return Boolean(main) && hasWords(main.meta_json);
  };
  return rows.find((r) => editable.has(r.versionId) && ready(r))?.id ?? null;
}

/**
 * [name, route, tab to open first (a [role=tablist] button) or 'click:<selector>' to press first, selector to wait for] for every screen.
 * ui = '2' for the v2 shell, null for v1: the Record page and the post's open Look section exist only in v2, the old teleprompter only in v1.
 */
export function screenRoutes({ ui = null, readyId = null, editId = null, scriptId = null, contentId = null, reviewId = null, postId = null, recordId = null, recordEmptyId = null, prompterId = null, postIds = {} }) {
  // the v5 shell: Home, Videos, Script and Make for a video with a script, Post for a video that is ready (approved or scheduled), and Edit for an editable video with its words
  if (ui === '3') return [['home', '#/home', null, '.week'], ['videos', '#/videos', null, '.board'], ...(scriptId ? [['script', `#/script/${scriptId}`, null, '.script-page'], ['make', `#/make/${scriptId}`, null, '.mk-head']] : []), ...(readyId ? [['post', `#/post/${readyId}`, null, '.pl']] : []), ...(editId ? [['edit', `#/edit/${editId}`, null, '.w']] : [])];
  const v2 = ui === '2';
  return [
    ['home', '#/home'], ['overview', '#/overview'], ['studio', '#/studio'], ...(contentId ? [['studio-item', `#/studio/${contentId}`], ['studio-aiedit', v2 ? `#/videos/${contentId}/tools` : `#/studio/${contentId}`, 'aiedit']] : []),
    ...(!v2 && prompterId ? [['teleprompter', `#/studio/${prompterId}`, 'click:[data-act="prompter"]', '.prompter']] : []),
    ...(reviewId ? [v2 ? ['studio-review', `#/videos/${reviewId}`, 'checks'] : ['studio-review', `#/studio/${reviewId}`, 'qc']] : []),
    // the full-screen editor (28 Oct): every step, opened the way the video page's step chips open it (?step=)
    ...(contentId ? ['cut', 'captions', 'hook', 'sounds', 'cover', 'export', 'effects'].map((s) => [s === 'cut' ? 'editor' : `editor-${s}`, `#/editor/${contentId}?step=${s}`]) : []),
    ['posts', '#/posts'], ...(postId ? [['post-item', `#/posts/${postId}`]] : []),
    ...POST_STATES.filter((state) => postIds[state]).map((state) => [`post-${state}`, `#/posts/${postIds[state]}`]),
    ...(v2 && postId ? [['post-item-look', `#/posts/${postId}`, 'click:#pp-sec-look > summary', '.pp-psec']] : []),
    ['calendar', '#/calendar'], ['research', '#/research'], ['publishing', '#/publishing'], ['analytics', '#/analytics'],
    ['community', '#/community'], ['learning', '#/learning'], ['operations', '#/operations'], ['setup', '#/setup'],
    ...(v2 ? [['setup-production', '#/settings/voice', null, '#pps-sample-btn'], ['setup-ai', '#/settings/ai', null, '.pp-set-legs']]
      : [['setup-production', '#/setup', 'production'], ['setup-ai', '#/setup?tab=ai', null, '.ai-leg']]),
    ['more-menu', '#/home', v2 ? 'click:[data-shell="more"]' : 'click:[data-view="more"]'], // R4-V2 F2: the v2 shell's More button
    // Record (v2 only: #/record/<id> has no v1 page): a line, the line after "Next line", a video with no script, an address with no id
    ...(v2 && recordId ? [['record', `#/record/${recordId}`, null, '.pp-rec__line'], ['record-next', `#/record/${recordId}`, 'click:[data-action="next"]', '.pp-rec__line']] : []),
    ...(v2 && recordEmptyId ? [['record-empty', `#/record/${recordEmptyId}`, null, '.pp-rec__sub']] : []),
    ...(v2 ? [['record-bad', '#/record/', null, '.pp-rec']] : []),
    // Series (v2 only, 1 Dec): with risoReels off (the default) the page shows its plain "turned off" panel
    ...(v2 ? [['series', '#/series', null, '.sr-disabled, .sr-page, .sr-empty']] : []),
    // 4 Dec (v2 only): the New video sheet, and the 3D reel page it opens. The 3D page waits for the engine card itself to draw
    // inside its slot: a wrong import path left that slot empty, and no unit test opened the page in a browser.
    ...(v2 ? [['new-video', '#/home', 'click:[data-action="newvideo"]', 'dialog[open] [data-chooser-target]'], ['make-3d', '#/make/3d', null, '.make-3d-slot > *']] : []),
    // 12 Dec (v2 only): Stats > Compare posts, waiting for its post pickers
    ...(v2 ? [['analytics-compare', '#/analytics', 'compare', '.st-compare-pickers']] : []),
    // 14 Dec (v2 only): Settings > Accounts, waiting for the Facebook switch card to load
    ...(v2 ? [['setup-accounts', '#/settings/accounts', null, '#fbsw-result']] : []),
  ];
}
