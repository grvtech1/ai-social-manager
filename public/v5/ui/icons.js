// App v5 icons: one sprite (symbols from the approved mock's icons.js), hidden by class, and icon(name) for a <use>.
// Symbol ids carry an i- prefix: the sprite sits at the top of <body>, so a bare id (search) would clash with a page id.
import { raw } from '../core/html.js';

const SYMBOLS = Object.freeze({
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.1"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  pen: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  send: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  bigger: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  smaller: '<path d="M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7"/>',
  cut: '<circle cx="6" cy="7" r="2.6"/><circle cx="6" cy="17" r="2.6"/><path d="M8.2 8.5L20 17M8.2 15.5L20 7"/>',
  mix: '<path d="M4 7h4l8 10h4M4 17h4l2.5-3M14 10l2-3h4"/><path d="M18 5l2 2-2 2M18 15l2 2-2 2"/>',
  upload: '<path d="M12 16V4M6 10l6-6 6 6"/><path d="M4 20h16"/>',
  web: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M6.5 6.5v.1M9.5 6.5v.1M7 13h10M7 16.5h6"/>',
  ig: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5v.1"/>',
  yt: '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="M10 9l5 3-5 3z"/>',
  fb: '<circle cx="12" cy="12" r="9"/><path d="M13.5 21v-7h2.5l.5-3h-3V9.5c0-.9.4-1.5 1.6-1.5H17V5.3a14 14 0 0 0-2.3-.2c-2.4 0-3.7 1.4-3.7 3.9V11H8.5v3H11v7"/>',
});

export const SPRITE = `<svg class="sprite" aria-hidden="true" focusable="false">${Object.entries(SYMBOLS).map(([id, body]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${body}</symbol>`).join('')}</svg>`;

/** <svg class="i"><use href="#name"/></svg>; small = the 14 px size. */
export const icon = (name, { small = false } = {}) => raw(`<svg class="i${small ? ' s' : ''}" aria-hidden="true"><use href="#i-${SYMBOLS[name] ? name : 'warn'}"/></svg>`);
