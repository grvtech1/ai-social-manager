// E1-B: player-bar — the playback control bar below the preview.
// Play/pause, current time display, timeline scrub indicator.
// No inline style; no unescaped data. R4-V2 E1.
import { esc } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.editor.timeline;

/**
 * playerBarHtml({ currentS, durationS, playing }) → safe HTML string
 */
export function playerBarHtml({ currentS = 0, durationS = 0, playing = false }) {
  const pct = durationS > 0 ? Math.min(100, (currentS / durationS) * 100) : 0;
  const fmt = (s) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  };

  // The fill width is conveyed via a <meter> element (no inline style needed).
  return `<div class="pp-player-bar" role="group" aria-label="Playback controls">
    <button class="pp-player-bar__play" aria-label="${playing ? 'Pause' : 'Play'}" data-playing="${playing}">
      <svg class="i" aria-hidden="true" focusable="false">
        <use href="${playing ? '#i-pause' : '#i-play'}"/>
      </svg>
    </button>
    <meter class="pp-player-bar__track"
      min="0" max="${Math.round(durationS || 1)}"
      value="${Math.round(currentS)}"
      aria-label="Playback position: ${esc(fmt(currentS))} of ${esc(fmt(durationS))}">
    </meter>
    <span class="pp-player-bar__time" aria-hidden="true">${esc(fmt(currentS))} / ${esc(fmt(durationS))}</span>
  </div>`;
}

/**
 * <pp-player-bar> custom element.
 * Dispatches 'pp-player:play', 'pp-player:pause', 'pp-player:seek' events.
 */
class PpPlayerBar extends HTMLElement {
  constructor() {
    super();
    this._currentS = 0;
    this._durationS = 0;
    this._playing = false;
  }

  connectedCallback() {
    this._render();
    this._bindEvents();
  }

  setTime(currentS, durationS) {
    this._currentS = currentS;
    this._durationS = durationS;
    this._render();
  }

  setPlaying(playing) {
    this._playing = playing;
    this._render();
  }

  _render() {
    this.innerHTML = playerBarHtml({
      currentS: this._currentS,
      durationS: this._durationS,
      playing: this._playing,
    });
    this._bindEvents();
  }

  _bindEvents() {
    const playBtn = this.querySelector('.pp-player-bar__play');
    if (playBtn) {
      playBtn.addEventListener('click', () => {
        this.dispatchEvent(new CustomEvent(this._playing ? 'pp-player:pause' : 'pp-player:play', { bubbles: true }));
      });
    }

    const track = this.querySelector('.pp-player-bar__track');
    if (track) {
      track.addEventListener('click', (e) => {
        const rect = track.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const time = frac * this._durationS;
        this.dispatchEvent(new CustomEvent('pp-player:seek', { detail: { time }, bubbles: true }));
      });

      track.addEventListener('keydown', (e) => {
        const step = this._durationS > 0 ? this._durationS * 0.05 : 1;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.dispatchEvent(new CustomEvent('pp-player:seek', { detail: { time: this._currentS + step }, bubbles: true }));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.dispatchEvent(new CustomEvent('pp-player:seek', { detail: { time: Math.max(0, this._currentS - step) }, bubbles: true }));
        }
      });
    }
  }
}

customElements.define('pp-player-bar', PpPlayerBar);
export { PpPlayerBar };
