// The app's press guard (public/v5/core/press-guard.js) swallows a second, different button pressed at about the same spot within half a
// second: nobody reads that fast. A test's mouse is faster than a hand (and its page scrolls each button to the same spot), so the real
// mouse helpers of the browser tests wait this out before a press.
import { WAIT_MS } from '../public/v5/core/press-guard.js';

let last = 0;

export async function pace() {
  const left = last + WAIT_MS + 50 - Date.now();
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  last = Date.now();
}
