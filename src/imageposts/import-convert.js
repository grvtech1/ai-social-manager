// "Copy to template": an imported design is frozen, so a version he can edit is a NEW post made from its text. The
// import itself is not touched; the copy is drawn by the app's own renderer like any post (the usual make job).
import { conflict, invalid } from '../core/errors.js';
import { canonicalJson, nowIso, sha256 } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { validateImagePost } from './spec.js';
import { createImagePost, getImagePost, specForWrite } from './store.js';

/** Returns { post, job }: a new post in "generating" with the import's slide text, and the queued draw. */
export function copyToTemplate(db, postId, { template = null } = {}) {
  const source = getImagePost(db, postId);
  if (!source.importStatus) throw conflict('This post is not an imported design, so there is nothing to copy', 'Edit it directly.');
  if (!source.spec?.slides?.length) throw conflict('This picture has no text the app can edit', 'You can still change the caption.');
  const target = template ?? source.template;
  // The copy is its own post: it has slide ids of its own (while the design tools are on), never the keys of the import.
  const checked = validateImagePost(specForWrite(db, { ...source.spec, kind: source.kind, template: target }, null));
  if (!checked.ok) throw invalid(`The ${target} look cannot draw this post: ${checked.issues.join('; ')}`);
  // Copying the same import again (same look) gives back the copy made before, unless he set it aside.
  const importDigest = source.generation?.import?.payloadDigest ?? null;
  const earlier = db.get(
    `SELECT id FROM image_posts WHERE template = ? AND state NOT IN ('rejected', 'failed') AND json_extract(generation_json, '$.forkOf.postId') = ?
       AND json_extract(generation_json, '$.forkOf.importDigest') IS ? ORDER BY created_at LIMIT 1`, target, postId, importDigest);
  if (earlier) return { post: getImagePost(db, earlier.id), job: null };
  return db.tx(() => {
    const draft = createImagePost(db, { kind: source.kind, title: source.title, origin: 'manual', template: target, evidenceIds: source.evidenceIds });
    const spec = checked.value;
    const refOf = (slide, i) => slide.id ?? `legacy-${i + 1}`;
    const forkOf = { postId, importStatus: source.importStatus, importDigest, slideMap: Object.fromEntries(source.spec.slides.map((s, i) => [refOf(s, i), refOf(spec.slides[i], i)])) };
    db.run('UPDATE image_posts SET spec_json = ?, spec_hash = ?, title = ?, generation_json = ? WHERE id = ?',
      JSON.stringify(spec), sha256(canonicalJson(spec)), spec.title, JSON.stringify({ method: 'copy', copiedFrom: postId, at: nowIso(), forkOf }), draft.id);
    db.audit('owner', 'imagepost.copy_import', draft.id, { from: postId, template: target });
    const job = enqueue(db, { type: 'imagepost.make', payload: { postId: draft.id, rewrite: false }, idempotencyKey: `imagepost-make:${draft.id}`, allowRepeat: true, maxAttempts: 1 });
    return { post: getImagePost(db, draft.id), job };
  });
}
