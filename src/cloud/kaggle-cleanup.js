// Cleanup receipts for the creator's private Kaggle jobs (dataset with his media + the notebook,
// whose outputs can hold transcripts, frames or answers about private screens). Each resource is
// deleted, then looked up again: "verified" only when Kaggle no longer finds it. Kaggle answers 403
// both for an item that no longer exists and for a token it refuses, and also for a dataset it is
// still creating — so, as for cloud render batches (src/cloud/batches.js): "gone" is trusted only
// after the token itself was accepted for the same account (whoami), and never for an item Kaggle
// may not have finished making (`young`: it is deleted anyway and checked again later). A failed or
// unverifiable delete is reported as pending with the exact thing to delete by hand. The receipt is
// separate from the job's result.
import fs from 'node:fs';
import path from 'node:path';

/** true when Kaggle no longer finds the item (deleted first when it is still there); a dropped connection throws. */
async function gone(lookup, remove) {
  const missing = async () => {
    try {
      await lookup();
      return false;
    } catch (err) {
      if (err?.retryable) throw err;
      return true;
    }
  };
  if (await missing()) return true;
  await remove();
  return missing();
}

async function removeOne({ kind, slug, owner, created, remove, lookup, young }) {
  const entry = { kind, slug: `${owner}/${slug}`, created: Boolean(created), deleteRequested: true, verified: false, error: null };
  if (!created) return { ...entry, deleteRequested: false, verified: true, note: 'never created' };
  try {
    if (young) {
      // Not visible yet reads like "gone": delete it anyway, confirm it later.
      await remove().catch((err) => { if (err?.retryable) throw err; });
      return { ...entry, error: 'only just created: checked again later' };
    }
    return (await gone(lookup, remove)) ? { ...entry, verified: true } : { ...entry, error: 'still listed after the delete' };
  } catch (err) {
    return { ...entry, error: `could not check: ${String(err?.message ?? err).slice(0, 200)}` };
  }
}

/**
 * Delete this job's dataset and (unless `keepNotebook`) its notebook; write the receipt as `file`
 * into `dir` when given. `young`: { dataset, notebook } true for an item that never showed up as made
 * (a create that timed out): it is deleted but not confirmed.
 * Returns { resources, pending: [manual steps], allVerified }.
 */
export async function cleanupKaggle({ kaggle, owner, dataset, notebook, keepNotebook = false, dir = null, file = 'cleanup.json', young = {} }) {
  let who = null;
  try {
    who = await kaggle.whoami();
  } catch {
    who = null;
  }
  const resources = [];
  const trusted = who === owner;
  const refuse = (kind, item) => ({ kind, slug: `${owner}/${item.slug}`, created: Boolean(item.created), deleteRequested: false, verified: !item.created, error: item.created ? (who ? `the Kaggle token is now ${who}'s, not ${owner}'s` : 'Kaggle did not accept the token') : null });
  if (dataset) {
    resources.push(trusted ? await removeOne({ kind: 'dataset', owner, ...dataset, young: Boolean(young.dataset), remove: () => kaggle.deleteDataset({ owner, slug: dataset.slug }), lookup: () => kaggle.datasetStatus({ owner, slug: dataset.slug }) }) : refuse('dataset', dataset));
  }
  if (notebook) {
    if (keepNotebook && notebook.created) {
      resources.push({ kind: 'notebook', slug: `${owner}/${notebook.slug}`, created: true, deleteRequested: false, verified: false, error: 'kept on request' });
    } else {
      resources.push(trusted ? await removeOne({ kind: 'notebook', owner, ...notebook, young: Boolean(young.notebook), remove: () => kaggle.deleteKernel({ owner, slug: notebook.slug }), lookup: () => kaggle.kernelStatus({ owner, slug: notebook.slug }) }) : refuse('notebook', notebook));
    }
  }
  const pending = resources.filter((r) => !r.verified).map((r) => `Kaggle ${r.kind} ${r.slug}: ${r.error ?? 'not verified'} — delete it in Kaggle → Your Work`);
  const receipt = { at: new Date().toISOString(), resources, pending, allVerified: pending.length === 0 };
  if (dir) fs.writeFileSync(path.join(dir, file), `${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
}
