// The app's press guard (public/v5/core/press-guard.js) swallows a press inside a question box that comes within half a second of another
// button at about the same spot: nobody reads that fast. A test's mouse is faster than a hand (and its page scrolls each button to the same
// spot), so the real-mouse helpers of the browser tests wait this out before answering a question.
import { QUESTIONS, WAIT_MS } from '../public/v5/core/press-guard.js';

export async function pace(evalJs, selector) {
  const asked = await evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)})?.closest(${JSON.stringify(QUESTIONS)}))`);
  if (asked) await new Promise((resolve) => setTimeout(resolve, WAIT_MS + 50));
}

/**
 * Where a hand would press: the middle of the element, scrolled into view, once it stands still: { x, y } (or null when there is no such element).
 * A panel that opens, an answer that arrives or a picture that loads moves the page for a moment, and a press aimed before that lands beside it.
 */
export const aim = (evalJs, selector) => evalJs(`(async () => {
  const place = () => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const twoFrames = () => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
  let at = place();
  for (let i = 0; at && i < 30; i += 1) {
    await twoFrames();
    const now = place();
    if (now && Math.hypot(now.x - at.x, now.y - at.y) < 0.5) return now;
    at = now;
  }
  return at;
})()`);
