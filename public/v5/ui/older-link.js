// The line under a screen that leads to the older look at the same video. One line in the shell, not one in every screen: which
// screens have it comes from the route table (core/older-look.js). A plain link: a screen with unsaved work is kept by the browser's own question.
import { html } from '../core/html.js';
import { olderHref } from '../core/older-look.js';
import { OLDER } from '../strings/en.older.js';

export function olderView(href) {
  if (!href) return '';
  const words = href.includes('to=video') ? OLDER.video : OLDER.posts;
  // One quiet line: what the choice does is explained in Settings only.
  return html`<p class="older-at"><a class="tlink" href="${href}">${words}</a></p>`;
}

/** Puts the line after `view`; returns update(), to call when a screen has been drawn. */
export function mountOlderLink(view, { doc = globalThis.document, win = globalThis.window } = {}) {
  const slot = doc.createElement('div');
  view.after(slot);
  return () => { slot.innerHTML = String(olderView(olderHref(win.location.hash))); };
}
