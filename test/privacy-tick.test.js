// Ticking a screenshot as privacy-checked clears the block without a new render: QC reads
// today's tick (the render saved the file list before you ticked it) and runs again by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { qcAfterPrivacyTick, withCurrentPrivacy } from '../src/qc/run.js';
import { nowIso } from '../src/core/util.js';

test('QC reads the privacy tick as it is now, not as it was at render time', () => {
  const db = freshDb();
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, original_name, privacy_checked, created_at) VALUES ('ast_shot1', 'screenshot', 'x.png', 'user_upload', 'owned', 'crop-source.png', 1, ?)", nowIso());
  const render = { id: 'rnd_1', assets_json: JSON.stringify([{ kind: 'screenshot', name: 'crop-source.png', assetId: 'ast_shot1', privacy_checked: false }, { kind: 'presenter_video', name: 'cam.mp4', assetId: 'ast_gone' }]) };
  const fresh = JSON.parse(withCurrentPrivacy(db, render).assets_json);
  assert.equal(fresh[0].privacy_checked, true);
  assert.equal(fresh[1].privacy_checked, undefined, 'a file no longer in the database keeps what was saved');
  assert.equal(JSON.parse(render.assets_json)[0].privacy_checked, false, 'the render row itself is not changed');
});

test('a tick re-runs QC for videos in review that show that file', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id, { qcResult: 'fail' });
  db.run('UPDATE renders SET assets_json = ? WHERE id = ?', JSON.stringify([{ kind: 'screenshot', name: 'crop-source.png', assetId: 'ast_shot1', privacy_checked: false }]), renderId);
  assert.equal(qcAfterPrivacyTick(db, 'ast_other'), 0, 'a file the video does not use');
  assert.equal(qcAfterPrivacyTick(db, 'ast_shot1'), 1);
  const jobs = db.all("SELECT payload_json FROM jobs WHERE type = 'content.qc'").map((j) => JSON.parse(j.payload_json).contentId);
  assert.deepEqual(jobs, [item.id]);
});
