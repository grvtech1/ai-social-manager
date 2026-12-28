// "Make the video again" that stops: the job names the real reason, and a video that waits for his review keeps its place there, with the finished video it has.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { renderContent } from '../src/media/render.js';

const WHY = /Waiting for your camera clip/;

/** A camera video whose clip is gone, in this state; its render stops. */
async function stopped(state) {
  const db = freshDb(`render-again-${state}`);
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } } });
  const item = createContentItem(db, { title: 'Made again', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId: 'ast_gone', layout: 'split', background: 'original' }), { createdBy: 'test' });
  db.run('UPDATE content_items SET state = ? WHERE id = ?', state, item.id);
  const err = await renderContent({ db, secrets: null, settings, contentId: item.id, force: true }).then(() => null, (e) => e);
  const render = db.get('SELECT status, error FROM renders WHERE content_id = ?', item.id);
  return { err, render, item: getItem(db, item.id) };
}

test('a video in review whose new render stops keeps its place, and the reason is the real one', async () => {
  const { err, render, item } = await stopped('review_required');
  assert.match(err.message, WHY);
  assert.equal(render.status, 'failed');
  assert.match(render.error, WHY);
  assert.equal(item.state, 'review_required');
});

test('a video without a finished one is marked as failed, with the reason', async () => {
  const { err, item } = await stopped('scripted');
  assert.match(err.message, WHY);
  assert.equal(item.state, 'failed');
  assert.match(item.state_reason, WHY);
});
