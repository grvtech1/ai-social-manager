// A hand-posted link and an export are tied to the approval the page showed: a stale page cannot record or export another version.
// Real publisher and export code on a throw-away database; nothing is contacted. The field is optional: older callers are unchanged.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve, activeApproval } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { recordManualPost } from '../src/publishing/publisher.js';
import { exportPackage } from '../src/publishing/export.js';
import { saveAccount } from '../src/publishing/oauth.js';

async function approved(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected', details: { uploadsPlaylist: 'UU1' } });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { db, settings, item, approvalId: activeApproval(db, item.id).id };
}
const LINK = 'https://www.youtube.com/watch?v=abcdefghijk';
const rows = (db, id) => db.all('SELECT id FROM posts WHERE content_id = ?', id);

test('a link for another approval than the page showed is refused and records nothing', async () => {
  const { db, item, approvalId } = await approved('guard-manual-wrong');
  assert.throws(() => recordManualPost(db, item.id, { platform: 'youtube', url: LINK, expectedApprovalId: 'apr_other' }), (e) => e.status === 409);
  assert.throws(() => recordManualPost(db, item.id, { platform: 'youtube', url: LINK, expectedApprovalId: null }), (e) => e.status === 409);
  assert.equal(rows(db, item.id).length, 0);
  recordManualPost(db, item.id, { platform: 'youtube', url: LINK, expectedApprovalId: approvalId });
  assert.equal(rows(db, item.id).length, 1);
  db.close();
});

test('without the field the link is recorded as before', async () => {
  const { db, item } = await approved('guard-manual-old');
  recordManualPost(db, item.id, { platform: 'youtube', url: LINK });
  assert.equal(rows(db, item.id).length, 1);
  db.close();
});

test('an export for another approval than the page showed is refused before anything is written', async () => {
  const { db, settings, item } = await approved('guard-export-wrong');
  await assert.rejects(() => exportPackage({ db, settings, contentId: item.id, expectedApprovalId: 'apr_other' }), (e) => e.status === 409 && /approval changed/.test(e.message));
  db.close();
});
