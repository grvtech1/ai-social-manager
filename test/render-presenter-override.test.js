// Editor 2c: renderContent's one new seam, `presenterOverride` (a camera clip given directly, never saved as an
// asset row). With it left out or null the render finds the presenter exactly as before.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { renderContent } from '../src/media/render.js';

function setup() {
  const db = freshDb('presenter-override');
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } }, hardware: { x264Preset: 'ultrafast' } });
  const item = createContentItem(db, { title: 'Override', series: 'ai-in-30', pillar: 'tutorial' });
  // A camera video whose clip row is gone: today's render stops at "Waiting for your camera clip".
  const pkg = applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId: 'ast_gone', layout: 'split', background: 'original' });
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item };
}

const run = (f, extra = {}) => renderContent({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, preview: true, force: true, sceneRange: { from: 0, to: 0 }, ...extra });

test('presenterOverride left out or null: the presenter comes from the package as before', async () => {
  const f = setup();
  await assert.rejects(run(f), /Waiting for your camera clip/);
  await assert.rejects(run(f, { presenterOverride: null }), /Waiting for your camera clip/);
  const rows = f.db.all("SELECT status FROM renders WHERE content_id = ?", f.item.id);
  assert.deepEqual(rows.map((r) => r.status), ['range_preview_failed', 'range_preview_failed']);
});

test('presenterOverride given: the render reads that clip instead of looking the package up', async () => {
  const f = setup();
  const missing = path.join(paths.tmp, 'no-such-window-clip.mp4');
  const override = { id: 'window-preview', kind: 'presenter_video', path: missing, original_name: 'section.mp4', meta_json: '{}' };
  const err = await run(f, { presenterOverride: override }).then(() => null, (e) => e);
  assert.ok(err, 'the missing file stops the render');
  assert.doesNotMatch(err.message, /Waiting for your camera clip/, 'the package lookup was not used');
});
