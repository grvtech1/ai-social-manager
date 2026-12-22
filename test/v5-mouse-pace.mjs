// The app's press guard (public/v5/core/press-guard.js) swallows a press inside a question box that comes within half a second of another
// button at about the same spot: nobody reads that fast. A test's mouse is faster than a hand (and its page scrolls each button to the same
// spot), so the real-mouse helpers of the browser tests wait this out before answering a question.
import { QUESTIONS, WAIT_MS } from '../public/v5/core/press-guard.js';

export async function pace(evalJs, selector) {
  const asked = await evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)})?.closest(${JSON.stringify(QUESTIONS)}))`);
  if (asked) await new Promise((resolve) => setTimeout(resolve, WAIT_MS + 50));
}
