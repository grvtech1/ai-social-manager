// E1-B: <pp-timeline> — the read-only multi-track SVG timeline with selection, zoom and warnings.
// A custom element so the route can mount it with one tag and get a clean destroy() contract.
// No inline style attributes (CSP); no innerHTML with unescaped data (all ids/labels escaped).
// The timeline is read-only: it shows the current project and lets the user select a block.
// Mutations happen through the inspector → store → server round-trip (not inside this element).
// R4-V2 E1.
import { esc } from '../../core/dom.js';
import { buildTimeline, blockAtX, firstWarningBlock, zoomLevels } from './timeline-model.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.editor.timeline;

// ── Constants ────────────────────────────────────────────────────────────────────────────────
const TRACK_HEIGHT_PX = 32;
const TRACK_GAP_PX = 4;
const RULER_HEIGHT_PX = 20;
const PHONE_BREAKPOINT = 480; // px: below this, phone mode

// ── Template helpers (safe; no raw user data) ─────────────────────────────────────────────────
function svgBlock(block, selected) {
  const sel = selected === block.id ? ' tl-block--selected' : '';
  const warn = block.warnings.length > 0 ? ' tl-block--warn' : '';
  const title = `${esc(T.tracks[block.role] ?? block.role)} (${block.start.toFixed(1)} s–${block.end.toFixed(1)} s)`;
  return `<rect class="tl-block${sel}${warn}"
    data-id="${esc(block.id)}"
    x="${block.left}" y="${block.row * (TRACK_HEIGHT_PX + TRACK_GAP_PX) + RULER_HEIGHT_PX}"
    width="${Math.max(block.width - 2, 1)}" height="${TRACK_HEIGHT_PX}"
    rx="3" role="option" aria-selected="${selected === block.id}"
    aria-label="${title}" tabindex="${selected === block.id ? '0' : '-1'}">
    <title>${title}</title>
  </rect>`;
}

function rulerTick(s, pxPerS) {
  const x = Math.round(s * pxPerS);
  return `<line class="tl-tick" x1="${x}" y1="0" x2="${x}" y2="${RULER_HEIGHT_PX}"/>
    <text class="tl-tick-label" x="${x + 3}" y="${RULER_HEIGHT_PX - 4}">${s}s</text>`;
}

function buildSvg(tl, selectedId) {
  const { rows, totalWidthPx, durationS, pxPerS } = tl;
  const trackCount = rows.length;
  const h = RULER_HEIGHT_PX + trackCount * (TRACK_HEIGHT_PX + TRACK_GAP_PX);

  // Ruler ticks every 5 s (or 1 s when zoomed in enough).
  const tickStep = pxPerS >= 50 ? 1 : pxPerS >= 20 ? 5 : 10;
  const ticks = [];
  for (let s = tickStep; s < durationS; s += tickStep) ticks.push(rulerTick(s, pxPerS));

  // Track labels (left of the SVG — rendered as a separate element outside SVG for text clarity).
  const blocks = rows.flatMap((row) => row.blocks.map((b) => svgBlock(b, selectedId))).join('');

  return `<svg class="tl-svg" width="${totalWidthPx || 400}" height="${h}"
    viewBox="0 0 ${totalWidthPx || 400} ${h}"
    role="listbox" aria-label="${esc(T.previewLabel)}" aria-orientation="horizontal">
    <g class="tl-ruler">${ticks.join('')}</g>
    <g class="tl-blocks">${blocks}</g>
  </svg>`;
}

function buildTrackLabels(rows) {
  return rows.map((row) => {
    const label = T.tracks[row.key] ?? row.key;
    // No inline style: the CSS flexbox column layout sets the height; padding-block-start
    // on .tl-labels aligns with the SVG ruler (see editor.css .tl-labels).
    return `<div class="tl-label">${esc(label)}</div>`;
  }).join('');
}

// ── <pp-timeline> custom element ──────────────────────────────────────────────────────────────
class PpTimeline extends HTMLElement {
  constructor() {
    super();
    this._tl = null;
    this._selected = null;
    this._zoom = 100; // px per second; 'fit' computes from container width
    this._onSelect = null; // callback(blockId | null)
    this._phone = false;
  }

  connectedCallback() {
    this.setAttribute('role', 'region');
    this.setAttribute('aria-label', T.previewLabel);
    this._render();
    this._bindKeys();
  }

  disconnectedCallback() {
    this._unbindKeys();
  }

  /** Set the project and re-render the timeline.
   * @param {object} project - the editor project (package.story.points)
   * @param {{ warnings?: Array, containerWidthPx?: number }} opts
   */
  setProject(project, { warnings = [], containerWidthPx = 0 } = {}) {
    const phone = this.offsetWidth > 0 ? this.offsetWidth < PHONE_BREAKPOINT : this._phone;
    const pxPerS = this._zoom === 'fit'
      ? (containerWidthPx > 0 && project?.package?.story?.points?.length > 0 ? containerWidthPx / 10 : 100)
      : this._zoom;
    this._tl = buildTimeline(project, { px: pxPerS, phone, warnings, containerWidthPx });
    this._phone = phone;
    this._render();
  }

  /** Set the selected block by id (or null to deselect). */
  setSelected(id) {
    this._selected = id ?? null;
    this._renderSvg();
  }

  /** Set the zoom level (number px/s, or 'fit'). */
  setZoom(level) {
    this._zoom = level;
    if (this._tl) {
      const phone = this._phone;
      const pxPerS = level === 'fit' ? (this.offsetWidth || 800) / Math.max(this._tl.durationS, 1) : level;
      const rows = this._tl.rows;
      this._tl = buildTimeline({ package: { story: { points: [] } } }, { px: pxPerS, phone });
      // Re-render with existing data: a full re-render is triggered by the route on zoom change.
    }
    this._render();
  }

  /** Jump to the first block that has warnings (selects it and scrolls it into view). */
  jumpToWarning() {
    if (!this._tl) return;
    const block = firstWarningBlock(this._tl.rows);
    if (block) {
      this._selected = block.id;
      this._renderSvg();
      this._scrollBlockIntoView(block);
      this._onSelect?.(block.id);
    }
  }

  /** Register the selection callback. fn(blockId | null) */
  onSelect(fn) { this._onSelect = fn; }

  // ── Private ──────────────────────────────────────────────────────────────────────────────────
  _render() {
    if (!this._tl) {
      this.innerHTML = `<div class="tl-empty"><span>${esc(T.previewLabel)}</span></div>`;
      return;
    }
    this.innerHTML = `
      <div class="tl-toolbar">
        <div class="tl-zoom-group" role="group" aria-label="${esc(T.zoomLabel)}">
          ${zoomLevels().map((z) => `<button class="tl-zoom-btn${this._zoom === z ? ' tl-zoom-btn--active' : ''}" data-zoom="${z}" aria-pressed="${this._zoom === z}">${z === 'fit' ? esc(T.fitLabel) : z}</button>`).join('')}
        </div>
        <button class="tl-warn-btn" aria-label="${esc(T.warningJump)}">${esc(T.warningJump)}</button>
      </div>
      <div class="tl-scroll-wrap">
        <div class="tl-labels">${buildTrackLabels(this._tl.rows)}</div>
        <div class="tl-scroll" role="presentation">
          <div class="tl-svg-wrap" id="${esc(this.id || 'tl')}-svgwrap">
            ${buildSvg(this._tl, this._selected)}
          </div>
        </div>
      </div>`;
    this._bindClicks();
  }

  _renderSvg() {
    const wrap = this.querySelector('.tl-svg-wrap');
    if (!wrap || !this._tl) return;
    wrap.innerHTML = buildSvg(this._tl, this._selected);
  }

  _bindClicks() {
    this.querySelectorAll('[data-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const z = btn.dataset.zoom === 'fit' ? 'fit' : Number(btn.dataset.zoom);
        this._zoom = z;
        this.dispatchEvent(new CustomEvent('pp-timeline:zoom', { detail: { zoom: z }, bubbles: true }));
        this._render();
      });
    });
    const warnBtn = this.querySelector('.tl-warn-btn');
    if (warnBtn) warnBtn.addEventListener('click', () => this.jumpToWarning());

    const svg = this.querySelector('.tl-svg');
    if (svg) {
      svg.addEventListener('click', (e) => {
        const rect = e.target.closest('[data-id]');
        if (rect) {
          const id = rect.dataset.id;
          this._selected = this._selected === id ? null : id;
          this._renderSvg();
          this._onSelect?.(this._selected);
        }
      });
    }
  }

  _bindKeys() {
    this._onKeydown = (e) => {
      const svg = this.querySelector('.tl-svg');
      if (!svg?.contains(document.activeElement)) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); this._moveSelection(1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); this._moveSelection(-1); }
      if (e.key === 'ArrowDown') { e.preventDefault(); this._moveSelectionRow(1); }
      if (e.key === 'ArrowUp') { e.preventDefault(); this._moveSelectionRow(-1); }
      if (e.key === 'Enter' && this._selected) {
        e.preventDefault();
        this._onSelect?.(this._selected);
        this.dispatchEvent(new CustomEvent('pp-timeline:enter', { detail: { id: this._selected }, bubbles: true }));
      }
    };
    this.addEventListener('keydown', this._onKeydown);
  }

  _unbindKeys() {
    if (this._onKeydown) this.removeEventListener('keydown', this._onKeydown);
  }

  _allBlocks() {
    if (!this._tl) return [];
    return this._tl.rows.flatMap((r) => r.blocks);
  }

  _moveSelection(dir) {
    const blocks = this._allBlocks().sort((a, b) => a.left - b.left || a.row - b.row);
    if (!blocks.length) return;
    const idx = this._selected ? blocks.findIndex((b) => b.id === this._selected) : -1;
    const next = idx < 0 ? 0 : Math.max(0, Math.min(blocks.length - 1, idx + dir));
    this._selected = blocks[next].id;
    this._renderSvg();
    this._focusSelected();
    this._onSelect?.(this._selected);
  }

  _moveSelectionRow(dir) {
    if (!this._selected || !this._tl) return;
    const current = this._allBlocks().find((b) => b.id === this._selected);
    if (!current) return;
    const targetRow = current.row + dir;
    const rowBlocks = this._allBlocks().filter((b) => b.row === targetRow);
    if (!rowBlocks.length) return;
    // Pick the block closest in time to the current one.
    const nearest = rowBlocks.reduce((best, b) =>
      Math.abs(b.start - current.start) < Math.abs(best.start - current.start) ? b : best
    );
    this._selected = nearest.id;
    this._renderSvg();
    this._focusSelected();
    this._onSelect?.(this._selected);
  }

  _focusSelected() {
    const el = this.querySelector(`[data-id="${CSS.escape(this._selected ?? '')}"]`);
    el?.focus({ preventScroll: false });
  }

  _scrollBlockIntoView(block) {
    const wrap = this.querySelector('.tl-scroll');
    if (!wrap) return;
    const scrollLeft = block.left - 40;
    wrap.scrollTo({ left: Math.max(0, scrollLeft), behavior: 'smooth' });
  }
}

customElements.define('pp-timeline', PpTimeline);
export { PpTimeline };
