// B1 / S3: the golden scenarios of the insert switch (test/insert-draw.test.js). A camera-clip video with and without
// editor inserts; `golden()` is what the render's fingerprint is made from. test/fixtures/insert-draw-golden.json holds
// what the code gave BEFORE the switch existed: with the switch off (or nothing to draw) it must still be exactly this.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, defaultSettings } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { renderFingerprints, renderSettings } from '../src/media/render.js';
import { nowIso } from '../src/core/util.js';

const CAMERA_ASSET = 'ast_golden_camera';

/** True once production.editorCards is part of the settings (S3): before it, the scenarios run without the key. */
export const switchKnown = () => Object.hasOwn(defaultSettings().production, 'editorCards');

/** Inserts on take words 0-3 and 8-11 of a take the video has no row for (the fingerprint never reads the take). */
export const INSERTS = Object.freeze([
  { takeId: 'ast_take_a', fromWord: 0, toWord: 3, from: 0.5, to: 2.1, look: 'text', by: 'owner', text: 'Card one' },
  { takeId: 'ast_take_a', fromWord: 8, toWord: 11, from: 4.2, to: 5.9, look: 'text', by: 'owner', text: 'Card two' },
]);

/** { db, settings, item, version, pkg }: a camera-clip video; `editorCards` (when the switch exists) and `inserts` are the variants. */
export function scenario({ inserts = null, editorCards = undefined } = {}) {
  const db = freshDb('insert-draw');
  const switchPatch = switchKnown() && editorCards !== undefined ? { editorCards } : {};
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' }, ...switchPatch }, aiEdit: { engine: 'lines' } });
  const item = createContentItem(db, { title: 'Insert switch', series: 'ai-in-30', pillar: 'news' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, 'golden-camera.mp4');
  fs.writeFileSync(file, 'camera');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'presenter_video', ?, 'camera.mp4', 'sha-golden', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", CAMERA_ASSET, file, item.id, nowIso(), JSON.stringify({ joinedFrom: { engine: 'lines', tight: true } }));
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const withInserts = inserts ? { ...base, editSettings: { inserts: inserts.map((i) => ({ ...i })) } } : base;
  addVersion(db, item.id, applyPresenter(withInserts, { mode: 'camera', assetId: CAMERA_ASSET, layout: 'face', background: 'original', focusY: 0.6 }), { createdBy: 'test' });
  const version = currentVersion(db, item.id);
  return { db, settings, item, version, pkg: version.package };
}

/** What a render's fingerprint is made from, for this scenario: renderSettings (the face not measured / measured) and the fingerprints. */
export function golden(s) {
  const { settings, pkg } = s;
  return {
    renderSettings: { plain: renderSettings(settings, null, pkg, null, null, null, false), measured: renderSettings(settings, null, pkg, null, null, null, true) },
    fingerprints: renderFingerprints(s.db, settings, s.item.id),
  };
}
