// Pure helpers for screen-tutorial panel and setup — no browser globals.
// Importable in Node.js tests. No console.log anywhere in this file.

/** Friendly singular name for a private-detail kind. */
export function kindName(kind) {
  const NAMES = {
    email: 'email',
    upi: 'UPI ID',
    phone: 'phone',
    otp: 'OTP',
    card: 'card number',
    aadhaar: 'Aadhaar',
    pan: 'PAN',
    bank: 'bank number',
    secret: 'secret',
    link: 'link',
    phrase: 'phrase',
    chat_list: 'chat list',
  };
  return NAMES[kind] ?? kind;
}

/** Format a time span as "m:ss–m:ss" (seconds floored). */
export function formatSpan(t0, t1) {
  const fmt = (s) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  };
  return `${fmt(t0)}–${fmt(t1)}`;
}

/**
 * One-line summary for the screen panel status bar.
 * @param {object|null} screen  The screen object from GET /api/assets/:id/screen
 * @param {string} state        'none'|'queued'|'running'|'done'|'failed'
 * @returns {string}
 */
export function screenSummary(screen, state) {
  if (state === 'queued' || state === 'running') return 'Scanning…';
  if (state === 'failed') return 'Could not scan: check it by eye';
  if (state === 'none' || !screen) return 'Not scanned yet';

  // state === 'done'
  const status = screen.privacy?.status;
  if (status === 'no_ocr') return 'Could not scan (Windows OCR missing): check it by eye';
  if (status === 'failed') return 'Could not scan: check it by eye';

  const parts = [];

  if (status === 'off') {
    const n = screen.privacy?.items?.length ?? 0;
    parts.push(n > 0 ? `Blur is off — ${n} item${n === 1 ? '' : 's'} found, check by eye` : 'Blur is off');
  } else {
    // ok or partial
    const blurred = (screen.privacy?.items ?? []).filter((i) => !i.keep);
    if (blurred.length === 0) {
      parts.push(status === 'partial' ? 'Nothing private found (first 15 min only)' : 'Nothing private found');
    } else {
      const counts = {};
      for (const item of blurred) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
      const kindParts = Object.entries(counts).map(([k, n]) => `${n} ${kindName(k)}${n !== 1 ? 's' : ''}`);
      let line = `${blurred.length} private detail${blurred.length === 1 ? '' : 's'} blurred (${kindParts.join(', ')})`;
      if (status === 'partial') line += ' (first 15 min only)';
      parts.push(line);
    }
  }

  const idle = screen.idle?.seconds ?? 0;
  if (idle > 0) parts.push(`loading ${idle.toFixed(1)} s sped through`);

  if (screen.camera?.stabilized) parts.push('steadied');

  const clicks = screen.cursor?.clicks ?? 0;
  if (clicks > 0) parts.push(`${clicks} click${clicks === 1 ? '' : 's'} for zoom`);

  return parts.join(' · ');
}

/**
 * Parse the "always blur" textarea value.
 * Returns { entries: string[], error: string|null }.
 * - entries: trimmed, deduped, 2–60 chars each, at most 20.
 * - error: non-null when one or more entries were excluded for being too short or too long.
 * Words are never logged anywhere in this module.
 */
export function parseAlwaysBlur(text) {
  const trimmed = (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const seen = new Set();
  const deduped = trimmed.filter((l) => !seen.has(l) && seen.add(l));
  let hadInvalid = false;
  const valid = deduped.filter((l) => {
    if (l.length >= 2 && l.length <= 60) return true;
    hadInvalid = true;
    return false;
  });
  const entries = valid.slice(0, 20);
  const error = hadInvalid
    ? 'Some entries were removed: each word or phrase must be 2–60 characters.'
    : null;
  return { entries, error };
}
