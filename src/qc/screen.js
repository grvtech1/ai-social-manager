// QC check for screen tutorial: scans, blur status, render freshness.
//
// Guardrails:
//   - Never returns 'fail' (a missing scan is a warning that asks for his eyes, not a blocker).
//   - Never changes or reads privacy.media — that is only his own tick, handled elsewhere.
//   - Raw OCR text and always-blur words never appear here.
import { parseJson } from '../core/util.js';

const CHECK_ID = 'privacy.screen_scan';
const GROUP = 'Privacy';
const LABEL = 'Screen tutorial scan';

const check = (status, detail, fix = null) => ({ id: CHECK_ID, group: GROUP, label: LABEL, status, detail, fix });

// Statuses from the timing entry that need a visual inspection.
const NEEDS_REVIEW = new Set(['not_scanned', 'failed', 'no_ocr', 'partial', 'off']);

/**
 * Read `timings.screen` entries (written by render.js) and the current asset meta to produce
 * a single QC check result. The check is 'pass' or 'warn', never 'fail'.
 *
 * `timings.screen` entries: { assetId, name, status, items, blurred, kept, kinds, cleanSha,
 *                              stabilized, idleSaved, cursor }
 * `assets` is the array from assets_json on the render (same shape as checks.js reads it).
 */
export function screenScanCheck({ timings, assets }) {
  const screenAssets = (assets ?? []).filter((a) => a.kind === 'screen_recording');
  const entries = timings?.screen ?? [];

  // No screen recordings used in this render.
  if (screenAssets.length === 0 && entries.length === 0) {
    return check('pass', 'No screen recordings.');
  }

  // Build an id→asset map for quick lookup of current clean sha.
  const assetById = Object.fromEntries(
    screenAssets.map((a) => [a.id ?? a.assetId, a])
  );

  // No timing entries but there are screen recordings → not yet scanned for this render.
  if (entries.length === 0) {
    return check('warn', `${screenAssets.length} screen recording(s) in this render have not been scanned yet. Play them through and look for emails, phone numbers, tokens and private tabs.`, 'Use "Scan again" or render again to trigger the scan.');
  }

  const warnings = [];

  for (const e of entries) {
    const { assetId, name, status, blurred = 0, kept = 0, kinds = {}, cleanSha } = e;

    if (status === 'not_scanned' || status === 'failed') {
      warnings.push(`"${name ?? assetId}": scan ${status === 'failed' ? 'failed' : 'not completed'} — look for private details by eye.`);
      continue;
    }

    if (status === 'no_ocr') {
      warnings.push(`"${name ?? assetId}": Windows OCR not available on this PC — look for private details by eye.`);
      continue;
    }

    if (status === 'partial') {
      warnings.push(`"${name ?? assetId}": recording is over 15 minutes — only the first 15 minutes were scanned. Check the rest by eye.`);
    }

    // Reading nothing is never "nothing found" (a file with no duration, a scan that read no frame).
    if (e.frames === 0) {
      warnings.push(`"${name ?? assetId}": the scan could not read any frame — look for private details by eye.`);
      continue;
    }

    // Made with other settings (a word added to "Always blur", blur or steadying switched): this render plays the last
    // clean copy, which knows nothing of the change.
    if (e.stale) {
      warnings.push(`"${name ?? assetId}": its scan is out of date (Setup → Screen tutorial changed) — Studio → Scan again.`);
    }

    if (status === 'off' && (e.items ?? 0) > 0) {
      // Blur is switched off but items were found. Counted by kind, never their labels (warnings reach Telegram).
      const byKind = Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ');
      warnings.push(`"${name ?? assetId}": privacy blur is off but ${e.items} private detail(s) found${byKind ? ` (${byKind})` : ''}. Turn on blur or mark each as "Not private" in Studio.`);
      continue;
    }

    // Check if the file used in this render is still current (cleanSha null: the untouched original played).
    const currentCleanSha = assetById[assetId]?.screenCleanSha;
    if (cleanSha !== undefined && currentCleanSha !== undefined && currentCleanSha !== cleanSha) {
      warnings.push(`"${name ?? assetId}": the scan changed after this render — render again to apply the latest blur.`);
    }
  }

  if (warnings.length > 0) {
    return check('warn', warnings.join(' '), null);
  }

  // Build a pass summary.
  const totalBlurred = entries.reduce((s, e) => s + (e.blurred ?? 0), 0);
  const totalKept = entries.reduce((s, e) => s + (e.kept ?? 0), 0);
  const kindCounts = {};
  for (const e of entries) {
    for (const [kind, n] of Object.entries(e.kinds ?? {})) {
      kindCounts[kind] = (kindCounts[kind] ?? 0) + n;
    }
  }
  const kindSummary = Object.entries(kindCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${n} ${k}${n !== 1 ? 's' : ''}`)
    .join(', ');

  const detail = totalBlurred > 0
    ? `${totalBlurred} private detail${totalBlurred !== 1 ? 's' : ''} blurred${kindSummary ? ` (${kindSummary})` : ''}${totalKept > 0 ? `; ${totalKept} you marked not private` : ''}. Still look for names, chats and notifications.`
    : 'No private details found. Still look for names, chats and notifications.';

  return check('pass', detail);
}
