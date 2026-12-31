// In a real browser, on a throw-away app: the quiet Check screen (small notes folded), "Set aside" and back on My videos,
// and a script that was not written saying why with "Try again". Made-up titles; nothing is posted or approved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, answer, textOf, count } from './v5-ui3-browser-kit.mjs';
import { createContentItem } from '../src/content/store.js';

const WIDTHS = [1280, 390];
const WARNINGS = ['writing.human', 'title.keyword', 'hook.rehook'].map((id) => ({ id, group: 'Craft', label: '', status: 'warn', detail: 'Made up.', fix: null }));
const LONG_AGO = '2026-01-05T10:00:00.000Z';

async function prepare(db, seed) {
  const warned = seed.review.avatar.open;
  db.run('UPDATE qc_reports SET checks_json = ? WHERE content_id = ?', JSON.stringify(WARNINGS), warned);
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES ('apr_quiet', 'cnt_earlier', 'v', 'h', 'approved', 'owner', ?, ?)",
    JSON.stringify(['writing.human', 'title.keyword']), LONG_AGO);
  const piece = (title, state, reason = null) => {
    const id = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', state }).id;
    db.run('UPDATE content_items SET state = ?, state_reason = ?, created_at = ?, updated_at = ? WHERE id = ?', state, reason, LONG_AGO, LONG_AGO, id);
    return id;
  };
  const old = piece('An old idea nobody touched', 'idea');
  const failed = piece('A script that did not get written', 'researched', 'Script not written: the free AI limit was used up. Press Try again.');
  return { ids: { warned, old, failed } };
}

test('quiet Check, set aside and back, and the reason of a script that was not written', { skip, timeout: 600_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t, { prepare });
  const { ids } = seed;

  for (const width of WIDTHS) {
    await page.size(width);
    await page.go(`#/review/${ids.warned}`, 'document.querySelector(".rv-small") !== null');
    assert.equal(await count(page, '.rv-problems li[data-check]'), 1, 'only what is new stands open');
    assert.equal(await textOf(page, '.rv-small summary'), '2 small notes, same as your last videos');
    assert.equal(await page.evalJs('document.querySelector(".rv-small").open'), false);
    await page.guards(width);
    await shot(`quiet-check-${width}`);
  }

  for (const width of WIDTHS) {
    await page.size(width);
    await page.go('#/videos?tab=drafts', `document.querySelector('[data-again="${ids.failed}"]') !== null`);
    await page.guards(width);
    await shot(`quiet-videos-${width}`);
    await click(page, '[data-old]');
    await page.wait('document.querySelector(".vold-list") !== null');
    await page.guards(width);
    await shot(`quiet-old-list-${width}`);
    await answer(page, '[data-old-no]');
    await click(page, `[data-aside="${ids.old}"]`);
    await page.wait(`document.querySelector('[data-aside="${ids.old}"]') === null && document.querySelector('.vaside') !== null`);
    assert.equal(await textOf(page, '.vaside summary'), 'Set aside (1)');
    await click(page, '.vaside summary');
    await page.guards(width);
    await shot(`quiet-set-aside-${width}`);
    await click(page, `[data-bring="${ids.old}"]`);
    await page.wait(`document.querySelector('[data-aside="${ids.old}"]') !== null && document.querySelector('.vaside') === null`);
  }
});
