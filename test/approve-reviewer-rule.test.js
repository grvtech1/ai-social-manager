// S0 (W3.2): approve() refuses the creator-only checks (src/qc/check-classes.js) in `acknowledged` unless the reviewer
// is the owner himself. Telegram ('owner (Telegram)') and the auto-publish rules ('auto-rules') never tick them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { CREATOR_ONLY_CHECK_IDS } from '../src/qc/check-classes.js';

const manual = (id) => ({ id, status: 'manual', label: id, group: 'g', detail: 'look at it' });

async function reviewItem(db, checks) {
  const item = createContentItem(db, { title: getIdea('token-basics').title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settingsFor(db)), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id, { checks });
  return { item, version: v };
}

for (const reviewer of ['owner (Telegram)', 'auto-rules']) {
  test(`approve(): ${reviewer} cannot acknowledge any creator-only check`, async () => {
    for (const id of CREATOR_ONLY_CHECK_IDS) {
      const db = freshDb();
      try {
        const { item, version } = await reviewItem(db, [manual(id)]);
        await assert.rejects(
          approve(db, item.id, { versionId: version.id, acknowledged: [id], reviewer }),
          (e) => e.code === 'validation_failed' && e.status === 422 && /Only you/.test(e.message),
          `${id} must be refused for ${reviewer}`,
        );
        assert.equal(getItem(db, item.id).state, 'review_required');
        assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', item.id).n, 0);
      } finally { db.close(); }
    }
  });
}

test('approve(): the owner can acknowledge creator-only checks; phone-safe checks still work for Telegram', async () => {
  const db = freshDb();
  try {
    const { item, version } = await reviewItem(db, [manual('creator.visuals'), manual('creator.delivery')]);
    const a = await approve(db, item.id, { versionId: version.id, acknowledged: ['creator.visuals', 'creator.delivery'], reviewer: 'owner' });
    assert.equal(a.decision, 'approved');
  } finally { db.close(); }
  const db2 = freshDb();
  try {
    const { item, version } = await reviewItem(db2, [manual('disclosure.ai')]);
    const a = await approve(db2, item.id, { versionId: version.id, acknowledged: ['disclosure.ai'], reviewer: 'owner (Telegram)' });
    assert.equal(a.decision, 'approved', 'a phone-safe check is unchanged');
  } finally { db2.close(); }
});
