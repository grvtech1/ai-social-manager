// B1 / OR1: run by test/insert-geometry.test.js INSIDE a copy of the build before B1 (`git archive` of its commit, in the
// scratch folder): the OLD readers read a joined clip and a section clip that carry the new cut geometry
// (joinedFrom.segments f0 / f1 / wordsIn / wordsOut, joinedFrom.shifts), an insert-only draft, and a settings file that
// holds production.editorCards. Nothing may throw, and the render fingerprint must not move because of the new meta.
// Input: the JSON file named by OLD_READER_INPUT. Output: one JSON line { checks: [{ name, ok, error? }] }.
import './helpers.js';
import fs from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { renderFingerprints, withJoinCuts } from '../src/media/render.js';
import { metaForCloud } from '../src/cloud/bundle.js';
import { joinedCuts } from '../src/media/assemble.js';
import { nowIso, parseJson } from '../src/core/util.js';

const input = JSON.parse(fs.readFileSync(process.env.OLD_READER_INPUT, 'utf8'));
const checks = [];
const check = (name, fn) => {
  try {
    const detail = fn();
    checks.push({ name, ok: detail !== false });
  } catch (err) {
    checks.push({ name, ok: false, error: String(err?.message ?? err).slice(0, 300) });
  }
};
const strip = (meta) => ({ ...meta, joinedFrom: { ...meta.joinedFrom, shifts: undefined, segments: meta.joinedFrom.segments.map(({ f0: _a, f1: _b, wordsIn: _c, wordsOut: _d, ...rest }) => rest) } });

for (const [label, meta] of [['joined clip', input.clipMeta], ['section clip', input.windowMeta]]) {
  check(`${label}: metaForCloud reads it`, () => parseJson(metaForCloud(JSON.stringify(meta)), {}).joinedFrom.segments.length === meta.joinedFrom.segments.length);
  check(`${label}: the join cuts are read from its parts`, () => Array.isArray(joinedCuts(meta.joinedFrom.segments)) && Array.isArray(withJoinCuts([], meta.joinedFrom.segments, null, null)));
  check(`${label}: the cuts it names are read`, () => Array.isArray(withJoinCuts([], meta.joinedFrom.segments, null, meta.joinedFrom.cuts)));
}

const db = freshDb('old-reader');
const settings = settingsFor(db, { production: { voice: { provider: 'upload' }, editorCards: true }, aiEdit: { engine: 'lines' } });
check('a settings file that holds production.editorCards loads (the key is ignored)', () => settings.production.editorCards === undefined);
const item = createContentItem(db, { title: 'Old reader', series: 'ai-in-30', pillar: 'news' });
const addClip = (meta) => {
  db.run('DELETE FROM assets WHERE id = ?', input.pkg.presenter.assetId);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'presenter_video', ?, 'camera.mp4', 'sha-old', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", input.pkg.presenter.assetId, input.stand, item.id, nowIso(), JSON.stringify(meta));
};
addVersion(db, item.id, input.pkg, { createdBy: 'test' });
check('an insert-only draft opens', () => getEditorDraft(db, item.id).project.package.editSettings.inserts.length === input.pkg.editSettings.inserts.length);
let withNew;
let withOld;
check('the fingerprint of a video whose clip carries the new geometry', () => { addClip(input.clipMeta); withNew = renderFingerprints(db, settings, item.id); return typeof withNew.plain === 'string'; });
check('the fingerprint of the same clip without it', () => { addClip(strip(input.clipMeta)); withOld = renderFingerprints(db, settings, item.id); return typeof withOld.plain === 'string'; });
check('the new clip meta does not move the fingerprint', () => JSON.stringify(withNew) === JSON.stringify(withOld));

console.log(JSON.stringify({ checks }));
