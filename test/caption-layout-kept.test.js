// The captions break in another way since layout 4, so a video that may still change is made fresh once. A video that is approved, or waits for its post, keeps its file and its
// approval: the app makes nothing of it again, and the check just before a post finds exactly what he approved.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { baseProject } from './edit-diff-helpers.js';
import { paths } from '../src/config.js';
import { renderFingerprintInput } from '../src/content/package-schema.js';
import { activeApproval, addVersion, createContentItem, currentVersion, verifyIntegrity } from '../src/content/store.js';
import { canonicalJson, newId, nowIso, sha256 } from '../src/core/util.js';
import { withCardStyle } from '../src/media/card-style.js';
import { canReuseRender, LOCKED_STATES, renderContent, renderFingerprints, renderSettings } from '../src/media/render.js';

const BEFORE = 3; // the captions as they were filled from the left

/** A made-up video with an AI voice, and its finished file filed under the key the app gave it with captions of this layout (null: as today). */
function made({ layout = null, state = 'rendered' } = {}) {
  const db = freshDb('caption-layout-kept');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Made-up video', series: 'ai-in-30', pillar: 'tutorial' });
  const { presenter: _p, takePlan: _t, editSettings: _e, ...script } = baseProject().package;
  const pkg = { ...script, scenes: script.scenes.map(({ broll: _b, shot: _s, layout: _l, ...s }) => s), presenter: { mode: 'none' } };
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  const version = currentVersion(db, item.id);
  const today = renderSettings(withCardStyle(settings, version.package), null, version.package);
  const keyOf = (captionLayout) => sha256(canonicalJson(renderFingerprintInput(version.package, { ...today, captionLayout })));
  assert.equal(keyOf(today.captionLayout), renderFingerprints(db, settings, item.id).plain, 'the key below is the app\'s own');

  const file = path.join(paths.media, item.id, 'final.mp4');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'a made-up video');
  const render = newId('rnd');
  db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, video_path, video_sha256, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, '{}', ?)",
    render, item.id, version.id, keyOf(layout ?? today.captionLayout), path.dirname(file), file, sha256('a made-up video'), nowIso());
  if (LOCKED_STATES.has(state)) {
    db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, ?, ?, ?, 'approved', 'owner', ?)",
      item.id, version.id, render, version.content_hash, sha256('a made-up video'), nowIso());
    db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('pst_1', ?, 'youtube', ?, 'apr_1', 'pending', 'publish', ?, ?)", item.id, version.id, nowIso(), nowIso());
  }
  db.run('UPDATE content_items SET state = ?, approved_version_id = ? WHERE id = ?', state, LOCKED_STATES.has(state) ? version.id : null, item.id);
  return { db, settings, id: item.id, version, file, render };
}

test('a video that may still change is made fresh once, and then used again', () => {
  const old = made({ layout: BEFORE });
  assert.equal(canReuseRender(old.db, old.settings, old.id), false, 'the captions in it break the old way');
  const fresh = made();
  assert.equal(canReuseRender(fresh.db, fresh.settings, fresh.id), true);
});

for (const state of LOCKED_STATES) {
  test(`${state}: a video made with the captions as they were keeps its file and its approval`, async () => {
    const { db, settings, id, version, file, render } = made({ layout: BEFORE, state });
    const all = () => ['content_items', 'content_versions', 'renders', 'approvals', 'posts'].map((table) => db.all(`SELECT * FROM ${table} ORDER BY id`));
    const before = all();
    for (const force of [false, true]) {
      await assert.rejects(renderContent({ db, secrets: {}, settings, contentId: id, force }), new RegExp(`locked while content is "${state}"`));
    }
    assert.deepEqual(all(), before, 'nothing about it changed');
    assert.equal(fs.readFileSync(file, 'utf8'), 'a made-up video');
    const approval = activeApproval(db, id);
    assert.equal(approval.render_id, render);
    const checked = await verifyIntegrity(db, version.id, db.get('SELECT * FROM renders WHERE id = ?', approval.render_id)); // as just before a post
    assert.equal(checked.content_hash, approval.content_hash);
  });
}
