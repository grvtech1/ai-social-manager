// "Copy to template": an imported design is frozen, so a version he can edit is a NEW post made from its text. The
// import itself is not touched; the copy is drawn by the app's own renderer like any post (the usual make job).
import { conflict, invalid } from '../core/errors.js';
import { canonicalJson, nowIso, sha256 } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { validateImagePost } from './spec.js';
import { createImagePost, getImagePost } from './store.js';

/** Returns { post, job }: a new post in "generating" with the import's slide text, and the queued draw. */
export function copyToTemplate(db, postId, { template = null } = {}) {
  const source = getImagePost(db, postId);
  if (!source.importStatus) throw conflict('This post is not an imported design, so there is nothing to copy', 'Edit it directly.');
  const target = template ?? source.template;
  const checked = validateImagePost({ ...source.spec, kind: source.kind, template: target });
  if (!checked.ok) throw invalid(`The ${target} look cannot draw this post: ${checked.issues.join('; ')}`);
  return db.tx(() => {
    const draft = createImagePost(db, { kind: source.kind, title: source.title, origin: 'manual', template: target, evidenceIds: source.evidenceIds });
    const spec = checked.value;
    db.run('UPDATE image_posts SET spec_json = ?, spec_hash = ?, title = ?, generation_json = ? WHERE id = ?',
      JSON.stringify(spec), sha256(canonicalJson(spec)), spec.title, JSON.stringify({ method: 'copy', copiedFrom: postId, at: nowIso() }), draft.id);
    db.audit('owner', 'imagepost.copy_import', draft.id, { from: postId, template: target });
    const job = enqueue(db, { type: 'imagepost.make', payload: { postId: draft.id, rewrite: false }, idempotencyKey: `imagepost-make:${draft.id}`, allowRepeat: true, maxAttempts: 1 });
    return { post: getImagePost(db, draft.id), job };
  });
}
