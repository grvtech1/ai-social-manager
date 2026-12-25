// App v5 Comments: what stays while he moves inside the app. The screen is drawn again on every change of address, but a reply that is
// waiting its 8 seconds, his typing and an unanswered send must not be forgotten with it. Memory only: a reload starts clean.
import { createSendFlow } from './send.flow.js';

export function createSession({ api, clock }) {
  let listener = null; // the screen that is open now
  const early = []; // what the send flow said while no screen was open
  const flow = createSendFlow({ api, clock, emit: (event) => (listener ? listener(event) : early.push(event)) });
  return Object.freeze({
    flow,
    drafts: new Map(), // comment id -> what is in his answer box
    standard: new Set(), // ids whose text is the app's standard one, not written by AI
    uncertain: new Map(), // id -> { reason, lastJobId }: a send with no clear answer; he checks the platform first
    notes: new Map(), // id -> why the last try was not sent
    topics: new Set(), // ids already saved as a video idea
    listen(fn) {
      listener = fn;
      while (listener && early.length) listener(early.shift());
      return () => { if (listener === fn) listener = null; };
    },
  });
}
