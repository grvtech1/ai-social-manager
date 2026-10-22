// QC review player: turns time references in critic/QC detail strings into clickable chips
// that jump the video to that moment.  The chip pauses ~2 s after the seek so the creator
// sees the frame in context without needing to find the spot by hand.
//
// qcPlayerHtml  — renders the non-pass checks with seek chips plus a "Cuts" chip row
// wireQcPlayer  — attaches the chip → video wiring after the HTML is in the DOM

import { html } from '../lib.js';

const BEFORE_S = 0.5;  // seek to this many seconds before the time so the cut/issue is seen
const PLAY_FOR_S = 2;  // play for this many seconds, then pause

// Same pattern as src/critic/timestamps.js: all times are written by sec() as "22.70 s".
const TIME_RE = /(\d+\.\d+) s/g;
function localExtractTimestamps(text) {
  if (!text) return [];
  const seen = new Map();
  for (const m of String(text).matchAll(TIME_RE)) {
    const t = parseFloat(m[1]);
    if (!seen.has(t)) seen.set(t, { t, label: `${m[1]} s` });
  }
  return [...seen.values()].sort((a, b) => a.t - b.t);
}

/**
 * Render a single QC check as a row with its time chips.
 * Matches the existing qcRow shape in studio.js (dot · label · group · detail · fix).
 */
function checkRow(c) {
  const stamps = localExtractTimestamps(c.detail ?? '');
  const chips = stamps.length
    ? html`<div class="seek-chips" aria-label="Seek to moment">${stamps.map((s) => html`<button class="chip seek-chip" type="button" data-seek="${s.t}" title="Jump to ${s.label}">${s.label}</button>`)}</div>`
    : '';
  return html`<div class="qc-item">
    <span class="dot ${c.status}" title="${c.status}"></span>
    <div>
      <strong>${c.label}</strong> <span class="muted small">${c.group}</span>
      <div class="small">${c.detail}</div>
      ${c.fix && c.status !== 'pass' ? html`<div class="help">Fix: ${c.fix}</div>` : ''}
      ${chips}
    </div>
  </div>`;
}

/**
 * Build the QC player HTML for the render panel next to the video.
 * @param {object[]} checks  — the full qc.checks array
 * @param {{ cutTimes?: number[] }} opts — render timings; cutTimes is an array of seconds
 * @returns {string} HTML string (uses the `html` tagged template, safe to inject)
 */
export function qcPlayerHtml(checks, { cutTimes = [] } = {}) {
  const nonPass = (checks ?? []).filter((c) => c.status !== 'pass');
  const cuts = Array.isArray(cutTimes) ? cutTimes.filter((t) => typeof t === 'number' && Number.isFinite(t)).sort((a, b) => a - b) : [];

  const cutsRow = cuts.length
    ? html`<div class="qc-item seek-cuts">
        <span class="dot pass" title="cut"></span>
        <div>
          <strong>Cuts</strong> <span class="muted small">from render timings</span>
          <div class="seek-chips" aria-label="Seek to cut">${cuts.map((t) => {
            const label = `${t.toFixed(2)} s`;
            return html`<button class="chip seek-chip" type="button" data-seek="${t}" title="Jump to cut at ${label}">${label}</button>`;
          })}</div>
        </div>
      </div>`
    : '';

  if (!nonPass.length && !cuts.length) {
    return html`<div class="alert good small"><span>Every check passed — nothing to seek to.</span></div>`.toString();
  }

  return html`
    <div class="qc-player" aria-label="QC checks with seek chips">
      ${cutsRow}
      ${nonPass.map(checkRow)}
    </div>`.toString();
}

/**
 * Wire all `.seek-chip[data-seek]` buttons inside `container` to `videoEl`.
 * On click: seek to (t − BEFORE_S), play, pause after PLAY_FOR_S seconds.
 * Safe to call again on the same container: the handler replaces the previous one (the
 * Quality checks tab reuses its player box next to the video on every visit).
 */
export function wireQcPlayer(container, videoEl) {
  if (!container || !videoEl) return;
  container.onclick = (e) => {
    const btn = e.target.closest('.seek-chip[data-seek]');
    if (!btn) return;
    const t = parseFloat(btn.dataset.seek);
    if (!Number.isFinite(t)) return;
    const seekTo = Math.max(0, t - BEFORE_S);
    videoEl.currentTime = seekTo;
    videoEl.play().catch(() => {});   // browsers may block autoplay; ignore the rejection
    clearTimeout(videoEl._seekTimer);
    videoEl._seekTimer = setTimeout(() => videoEl.pause(), PLAY_FOR_S * 1000);
  };
}
