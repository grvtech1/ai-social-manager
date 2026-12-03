// Phase 2B: "File as draft" panel for the Episode detail page.
// Pure functions; no DOM side-effects. All labels in simple English (no Hinglish).
//
// States:
//   idle      — initial; "Check first" enabled, "Save as draft" absent/disabled
//   checking  — dry run in progress
//   passed    — dry run passed; "Save as draft" enabled
//   failed    — dry run found guard failures; "Save as draft" absent/disabled
//   saving    — save in progress
//   saved     — video filed; shows content link
//
// filePanelHtml({ state, guards?, fingerprint?, contentId?, title? }) → HTML string

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const GUARD_LABELS = {
  faststart: 'Fast start (moov atom)',
  stream_durations: 'Audio/video stream lengths match',
  scene_narrations: 'Scene narrations match captions',
  ig_hashtags: 'Instagram hashtag count',
  yt_chapters: 'YouTube chapter timestamps',
};

/** Loading state HTML. */
export function loadingHtml() {
  return `<div class="sf-panel" aria-busy="true"><p class="sf-panel__loading">Loading&hellip;</p></div>`;
}

/** Load-failed state HTML. */
export function loadFailedHtml(why) {
  return `<div class="sf-panel sf-panel--error">
  <p class="sf-panel__error">${esc(why ?? 'Could not load the file panel.')}</p>
  <button class="pp-btn pp-btn--ghost" data-action="retry">Try again</button>
</div>`;
}

/** Guard item HTML for one check result. */
function guardItemHtml(g) {
  const icon = g.ok === true ? '✓' : (g.ok === 'warn' ? '⚠' : '✗');
  const cls = g.ok === true ? 'pass' : (g.ok === 'warn' ? 'warn' : 'fail');
  const label = GUARD_LABELS[g.name] ?? esc(g.name);
  return `<li class="sf-guard sf-guard--${esc(cls)}">
  <span class="sf-guard__icon" aria-hidden="true">${icon}</span>
  <span class="sf-guard__label">${label}</span>
  <span class="sf-guard__detail">${esc(g.detail ?? '')}</span>
</li>`;
}

/** Guards list HTML. */
function guardsHtml(guards) {
  if (!guards?.length) return '';
  return `<ul class="sf-guards" aria-label="Check results">
${guards.map(guardItemHtml).join('\n')}
</ul>`;
}

/**
 * File panel HTML.
 * @param {{ state: string, guards?: Array, fingerprint?: string, contentId?: string, title?: string }} opts
 */
export function filePanelHtml({ state, guards = [], fingerprint = null, contentId = null, title = null } = {}) {
  if (state === 'checking') {
    return `<section class="sf-panel" aria-label="File as draft" aria-busy="true">
  <h2 class="sf-panel__heading">File as draft</h2>
  <p class="sf-panel__status">Checking&hellip;</p>
</section>`;
  }

  if (state === 'saving') {
    return `<section class="sf-panel" aria-label="File as draft" aria-busy="true">
  <h2 class="sf-panel__heading">File as draft</h2>
  <p class="sf-panel__status">Saving&hellip;</p>
</section>`;
  }

  if (state === 'still-saving') {
    return `<section class="sf-panel" aria-label="File as draft" aria-busy="true">
  <h2 class="sf-panel__heading">File as draft</h2>
  <p class="sf-panel__status">Still saving&hellip; This can take a few minutes.</p>
</section>`;
  }

  if (state === 'saved' && contentId) {
    return `<section class="sf-panel sf-panel--saved" aria-label="File as draft">
  <h2 class="sf-panel__heading">File as draft</h2>
  <p class="sf-panel__success">Filed successfully.</p>
  <a class="pp-btn pp-btn--primary" href="/content/${esc(contentId)}">${esc(title ?? contentId)}</a>
</section>`;
  }

  if (state === 'passed' && fingerprint) {
    const passCount = guards.filter((g) => g.ok === true).length;
    const summary = passCount === guards.length
      ? `All ${passCount} checks passed.`
      : `${passCount} of ${guards.length} checks passed.`;
    return `<section class="sf-panel sf-panel--passed" aria-label="File as draft">
  <h2 class="sf-panel__heading">File as draft</h2>
  <p class="sf-panel__summary">${esc(summary)}</p>
  ${guardsHtml(guards)}
  <div class="sf-panel__actions">
    <button class="pp-btn pp-btn--ghost" data-action="check">Check again</button>
    <button class="pp-btn pp-btn--primary" data-action="save" data-fingerprint="${esc(fingerprint)}">Save as draft</button>
  </div>
</section>`;
  }

  if (state === 'failed') {
    const failCount = guards.filter((g) => g.ok === false).length;
    const summary = `${failCount} check${failCount !== 1 ? 's' : ''} failed. Fix the issues and check again.`;
    return `<section class="sf-panel sf-panel--failed" aria-label="File as draft">
  <h2 class="sf-panel__heading">File as draft</h2>
  <p class="sf-panel__summary">${esc(summary)}</p>
  ${guardsHtml(guards)}
  <div class="sf-panel__actions">
    <button class="pp-btn pp-btn--ghost" data-action="check">Check again</button>
  </div>
</section>`;
  }

  // Default: idle state
  return `<section class="sf-panel sf-panel--idle" aria-label="File as draft">
  <h2 class="sf-panel__heading">File as draft</h2>
  <p class="sf-panel__hint">Run a check before saving. The video must be at <code>app/final.mp4</code> inside the reel folder.</p>
  <div class="sf-panel__actions">
    <button class="pp-btn pp-btn--primary" data-action="check">Check first</button>
  </div>
</section>`;
}
