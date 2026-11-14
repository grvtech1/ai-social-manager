// E1-B: preview — the 9:16 video preview stage with the Approximate/Exact label and SVG overlays.
// The <pp-preview> element wraps a <video> element and an SVG overlay.
// When no render is available, shows the cover image with a "Approximate" label.
// When a render is available, shows the video with an "Exact · version N" label.
// No inline style; no unescaped data. R4-V2 E1.
import { esc } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.editor.timeline;

/**
 * previewHtml({ videoUrl, coverUrl, versionLabel, approximate }) → safe HTML string
 *
 * Returns the inner HTML for the preview stage.
 * This is called by the route on each state change; the element itself manages play/pause.
 */
export function previewHtml({ videoUrl, coverUrl, versionLabel, approximate = true }) {
  const label = approximate
    ? `${esc(T.approximate)} · ${esc(versionLabel ?? '')}`
    : `${esc(T.exact)} · ${esc(versionLabel ?? '')}`;

  if (!videoUrl) {
    return `<div class="pp-preview">
      ${coverUrl ? `<img class="pp-preview__cover" src="${esc(coverUrl)}" alt="" aria-hidden="true">` : ''}
      <div class="pp-preview__label pp-preview__label--approximate" aria-label="${esc(T.previewLabel)}">
        ${label}
      </div>
    </div>`;
  }

  return `<div class="pp-preview">
    <video class="pp-preview__video"
      src="${esc(videoUrl)}"
      playsinline
      preload="metadata"
      aria-label="${esc(T.previewLabel)}">
    </video>
    <div class="pp-preview__overlay" aria-hidden="true">
      <svg class="pp-preview__svg" viewBox="0 0 100 100" preserveAspectRatio="none">
        <!-- Scene boundary overlays are rendered here by the route module -->
      </svg>
    </div>
    <div class="pp-preview__label${approximate ? ' pp-preview__label--approximate' : ''}" aria-label="${esc(T.previewLabel)}">
      ${label}
    </div>
  </div>`;
}

/**
 * <pp-preview> custom element — manages the video + overlay + label.
 * The route mounts this and calls setDraft(draft, selectedBlockId) to update it.
 */
class PpPreview extends HTMLElement {
  constructor() {
    super();
    this._videoUrl = null;
    this._coverUrl = null;
    this._approximate = true;
    this._versionLabel = '';
  }

  connectedCallback() {
    this.setAttribute('role', 'region');
    this.setAttribute('aria-label', T.previewLabel);
    this._render();
  }

  /** Update the preview with a new draft state. */
  setDraft({ videoUrl = null, coverUrl = null, versionLabel = '', approximate = true } = {}) {
    this._videoUrl = videoUrl;
    this._coverUrl = coverUrl;
    this._approximate = approximate;
    this._versionLabel = versionLabel;
    this._render();
  }

  _render() {
    this.innerHTML = previewHtml({
      videoUrl: this._videoUrl,
      coverUrl: this._coverUrl,
      versionLabel: this._versionLabel,
      approximate: this._approximate,
    });
  }
}

customElements.define('pp-preview', PpPreview);
export { PpPreview };
