// Cleanup receipts for the creator's private Kaggle jobs (dataset with his media + the notebook,
// whose outputs can hold transcripts, frames or answers about private screens). Each resource is
// deleted, then looked up again: "verified" only when Kaggle no longer finds it. A failed or
// unverifiable delete is reported as pending with the exact thing to delete by hand. The receipt
// is separate from the job's technical result and from any quality approval.
import fs from 'node:fs';
import path from 'node:path';

async function removeOne({ kind, slug, owner, created, remove, lookup }) {
  const entry = { kind, slug: `${owner}/${slug}`, created: Boolean(created), deleteRequested: false, verified: false, error: null };
  if (!created) return { ...entry, verified: true, note: 'never created' };
  try {
    await remove();
    entry.deleteRequested = true;
  } catch (err) {
    return { ...entry, error: String(err?.message ?? err).slice(0, 300) };
  }
  try {
    await lookup();
    return { ...entry, error: 'still listed after the delete' };
  } catch (err) {
    // A lookup Kaggle refuses or cannot find means it is gone; a dropped connection proves nothing.
    return err?.retryable ? { ...entry, error: `could not check: ${String(err.message).slice(0, 200)}` } : { ...entry, verified: true };
  }
}

/**
 * Delete this job's dataset and (unless `keepNotebook`) its notebook; write the receipt as `file`
 * into `dir` when given. Returns { resources, pending: [manual steps], allVerified }.
 */
export async function cleanupKaggle({ kaggle, owner, dataset, notebook, keepNotebook = false, dir = null, file = 'cleanup.json' }) {
  const resources = [];
  if (dataset) {
    resources.push(await removeOne({ kind: 'dataset', owner, ...dataset, remove: () => kaggle.deleteDataset({ owner, slug: dataset.slug }), lookup: () => kaggle.datasetStatus({ owner, slug: dataset.slug }) }));
  }
  if (notebook) {
    if (keepNotebook && notebook.created) {
      resources.push({ kind: 'notebook', slug: `${owner}/${notebook.slug}`, created: true, deleteRequested: false, verified: false, error: 'kept on request' });
    } else {
      resources.push(await removeOne({ kind: 'notebook', owner, ...notebook, remove: () => kaggle.deleteKernel({ owner, slug: notebook.slug }), lookup: () => kaggle.kernelStatus({ owner, slug: notebook.slug }) }));
    }
  }
  const pending = resources.filter((r) => !r.verified).map((r) => `Kaggle ${r.kind} ${r.slug}: ${r.error ?? 'not verified'} — delete it in Kaggle → Your Work`);
  const receipt = { at: new Date().toISOString(), resources, pending, allVerified: pending.length === 0 };
  if (dir) fs.writeFileSync(path.join(dir, file), `${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
}
