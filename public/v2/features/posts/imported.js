// What the post page says about an imported design (his own finished pictures). Pure data: no DOM.
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.posts;

/** An imported design (his own finished pictures): what the page says about it, or null for a post the app drew. `on` = the design tools are on (the PNG-only words are theirs). */
export function importedOf(d, { on = false } = {}) {
  if (!d.importStatus) return null;
  const I = T.imported;
  const failed = d.importChecks === 'failed';
  const byStatus = { verified: [I.readOnly, null], legacy_unverified: [I.notVerified, I.notVerifiedNote], saved_unchecked: failed ? [I.failed, I.failedNote] : [I.pending, I.pendingNote] };
  const [label, note] = byStatus[d.importStatus] ?? byStatus.verified;
  const pngOnly = on && !d.spec?.slides?.length; // a picture with no text the app can edit (said only with the design tools on: with them off the page is today's)
  const all = failed && d.importStatus === 'saved_unchecked' && Array.isArray(d.generation?.import?.problems) ? d.generation.import.problems.map(String) : [];
  return Object.freeze({
    status: d.importStatus, label, note, why: pngOnly ? T.design.pngOnly : I.why, pngOnly, checking: Boolean(d.checking), canRunChecks: d.importStatus === 'saved_unchecked' && !d.checking,
    approveBlocked: d.importStatus === 'saved_unchecked' ? I.approveBlocked : null, problems: all.slice(0, 5), moreProblems: Math.max(0, all.length - 5),
  });
}

/** The toast after Copy to template: a copy that an earlier click made (no job drew a new one) is named as that, not as new. */
export const copyNoteOf = (made) => (made?.job ? T.imported.copied : T.imported.copiedBefore);
