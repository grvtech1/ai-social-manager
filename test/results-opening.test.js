// Quality plan part 5, R9: a changed first sentence loses its old hook label (question, outcome, ...), so no result is
// learned under it. Undo gives it back, and what was already published is never rewritten. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { publishedPosts } from '../src/analytics/learning.js';
import { applyEditorDraft, redoEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { opensWithHook } from '../src/content/spoken-opening.js';
import { currentVersion } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { openingTypeOf } from '../src/learning/opening-type.js';
import { hookLines } from '../src/publishing/export.js';
import { registerHooks } from '../src/web/api-hooks.js';
import { createRouter } from '../src/web/http.js';
import { scriptShop } from './opening-helpers.js';
import { call } from './results-helpers.js';

const withPick = (pkg) => ({
  ...pkg, experiment: { id: 'x1', variable: 'hook_style', variant: 'fayda' },
  hooks: pkg.hooks.map((h, i) => (i ? h : { ...h, angle: 'question' })),
});

/** A published YouTube post of the version the video has now. */
function publish(db, contentId) {
  const [post, at] = [newId('post'), nowIso()];
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at)
    VALUES (?, ?, 'youtube', ?, 'apr', 'published', 'publish', ?, ?, ?)`, post, contentId, currentVersion(db, contentId).id, at, at, at);
  return post;
}
const read = (db, post) => publishedPosts(db, 72).find((p) => p.id === post);
const labels = (db, post) => {
  const { hookAngle, experiment } = read(db, post);
  return [hookAngle, experiment?.variable ?? null];
};

test('R9: another sentence in front drops the label; Undo gives it back, Redo drops it, and the published video keeps its own', async () => {
  const v = scriptShop(withPick);
  const first = publish(v.db, v.id);
  assert.deepEqual(labels(v.db, first), ['question', 'hook_style']);

  v.use('This small', 'result');
  assert.equal(opensWithHook(v.pkg()), false);
  assert.equal(v.pkg().hooks[0].angleDropped, true);
  undoEditorDraft(v.db, v.id, v.draft().rev);
  assert.deepEqual([v.pkg().hooks[0].angleDropped, v.pkg().hooks[0].angle, opensWithHook(v.pkg())], [undefined, 'question', true]);
  redoEditorDraft(v.db, v.id, v.draft().rev);
  assert.equal(v.pkg().hooks[0].angleDropped, true);

  applyEditorDraft(v.db, v.settings, v.id, v.draft().rev);
  assert.equal(v.pkg().hooks[0].angleDropped, true, 'the mark is saved and loaded with the version');
  const second = publish(v.db, v.id);
  assert.deepEqual(labels(v.db, second), [null, null], 'the old label never enters what is learned from the new opening');
  assert.deepEqual(labels(v.db, first), ['question', 'hook_style'], 'history is not rewritten');
  const router = createRouter();
  registerHooks(router, { db: v.db, getSettings: () => v.settings, secrets: { has: () => false } });
  const hooks = (await call(router, 'GET', `/api/content/${v.id}/hooks`)).body.data;
  assert.equal(hooks[0].angle, null, 'the Script screen is not sent the old label');
  assert.doesNotMatch(hookLines(v.pkg()).join('\n'), /\(question\)/, 'the exported script does not carry it either');
});

test('R9: the label stays only while the video still opens with its hook', () => {
  const v = scriptShop(withPick);
  const post = publish(v.db, v.id);
  const stored = () => JSON.parse(v.db.get('SELECT package_json FROM content_versions WHERE id = ?', currentVersion(v.db, v.id).id).package_json);
  const original = stored();
  const as = (change) => {
    v.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(change(structuredClone(original))), currentVersion(v.db, v.id).id);
    return read(v.db, post).hookAngle;
  };
  const firstLine = original.takePlan.lines.find((l) => l.status === 'kept');
  const lines = (pkg, change) => ({ ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map(change) } });
  const cutAt = (line, key) => (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, [key]: [{ takeId: line.takeId, ranges: [{ firstWord: 1, lastWord: 1, from: line.start + 0.2, to: line.start + 0.4 }] }] } });

  assert.equal(as((pkg) => pkg), 'question', 'the unchanged question');
  assert.equal(as((pkg) => ({ ...pkg, coldOpen: { sceneId: 'fix' } })), 'question', 'a clip over the first words changes none of them');
  assert.equal(as((pkg) => lines(pkg, (l) => (l.id === firstLine.id ? { ...l, text: l.text.toUpperCase().replace(/ /g, ',  ') } : l))), 'question', 'punctuation and capitals are not another sentence');
  assert.equal(as((pkg) => lines(pkg, (l, i) => (i === 1 ? { ...l, text: firstLine.text } : l))), 'question', 'the line said twice still opens the video');
  assert.equal(as((pkg) => lines(pkg, (l) => (l.id === firstLine.id ? { ...l, text: 'My own first words for this one.' } : l))), null, 'words of his own');
  assert.equal(as((pkg) => lines(pkg, (l) => ({ ...l, status: 'missing' }))), null, 'none of the words were said');
  const picked = (pkg) => ({ ...pkg, hookChoice: { offerId: 'offer-1' } });
  as(picked);
  assert.deepEqual([read(v.db, post).experiment?.variable, read(v.db, post).hookChoice?.offerId], ['hook_style', 'offer-1']);
  as((pkg) => picked(lines(pkg, (l) => (l.id === firstLine.id ? { ...l, text: 'My own first words for this one.' } : l))));
  assert.deepEqual([read(v.db, post).experiment, read(v.db, post).hookChoice], [null, null], 'nor the hook test or the pick made for the old sentence');
  assert.equal(as(cutAt(firstLine, 'wordCuts')), null, 'a word cut out of the first sentence can turn it round');
  assert.equal(as(cutAt(original.takePlan.lines.at(-1), 'wordCuts')), 'question', 'a word cut later does not');
  assert.equal(as((pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, takeExcludes: [{ takeId: firstLine.takeId, ranges: [{ from: firstLine.start, to: firstLine.start + 0.5 }] }] } })), null, 'a stretch left out of it');
});

test('R9: without takes the script itself is the opening, and an opening read from the words follows the first kept line', () => {
  const hooks = [{ text: 'Is your phone slow?', angle: 'question' }];
  const pkg = (narration, extra = {}) => ({ recommendedHook: 0, hooks, scenes: [{ narration }], ...extra });
  assert.equal(opensWithHook(pkg('Is your phone slow? Here is why.')), true);
  assert.equal(opensWithHook(pkg('Your phone is not slow. Is your phone slow?')), false);
  assert.equal(opensWithHook({ recommendedHook: 0, hooks: [{ angle: 'question' }] }), true, 'nothing shows that it changed');
  assert.equal(openingTypeOf(pkg('A plain story.', { takePlan: { lines: [{ status: 'dropped', text: 'ChatGPT now' }, { status: 'kept', text: 'AI did this' }] } })), 'ai_first');
});
