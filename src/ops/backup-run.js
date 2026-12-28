// One backup run, the same for the daily job and Back up now: the copy on this laptop and, with a backup folder set
// (Setup → Backup: his Google Drive, G:\My Drive), a snapshot into the store-once vault there (vault.js). With the
// vault on, the laptop copy holds the database only: his uploads are in the vault once each, and on this laptop
// itself. A vault that fails never fails the run, since the database is backed up on this laptop either way; the
// caller reports `vaultError` (Operations, Telegram). Until the vault works again, new recordings are on this laptop
// only.
import { createBackup } from './backup.js';
import { createVaultSnapshot } from './vault.js';

const oneLine = (err) => {
  const text = String(err?.message ?? err).split('\n')[0];
  return (err?.hint ? `${text.replace(/[.\s]+$/, '')}. ${err.hint}` : text).slice(0, 500);
};

/** Why a snapshot that was written still needs his attention, or null. */
function snapshotProblem(snapshot) {
  if (snapshot.check?.ok === false) return `the new snapshot failed its check: ${snapshot.check.problem}`;
  const damaged = snapshot.rehash?.damaged ?? 0;
  if (damaged) return `${damaged} stored upload${damaged === 1 ? ' is' : 's are'} damaged in the backup folder and could not be stored again from this laptop`;
  return null;
}

export async function runBackup(db, { keep, copyToDir = '', signal = null, log = () => {}, vault = createVaultSnapshot } = {}) {
  const vaultOn = Boolean(copyToDir);
  const made = await createBackup(db, { keep, uploads: !vaultOn });
  if (made.note) log(made.note);
  if (!vaultOn) return made;
  try {
    const snapshot = await vault(db, { dir: copyToDir, signal, log });
    const problem = snapshotProblem(snapshot);
    return problem ? { ...made, vault: snapshot, vaultError: problem } : { ...made, vault: snapshot };
  } catch (err) {
    if (signal?.aborted) throw err; // the job ran out of time: the worker reports that
    return { ...made, vaultError: oneLine(err) };
  }
}
