// App v5 Comments: what stays while he moves inside the app. The screen is drawn again on every change of address, but a reply that is
// waiting its 8 seconds, his typing and an unanswered send must not be forgotten with it. Memory only: a reload starts clean.
import { createSendFlow } from './send.flow.js';

/** Leaving with a reply still waiting: the seconds stand still while he is asked. "Leave" stops it; nothing is sent. */
function leaveQuestion(flow) {
  let answer = null;
  return {
    asking: () => Boolean(answer),
    /** true: go on. A promise: he is being asked (onAsk draws the question). */
    mayLeave(onAsk) {
      if (!flow.waiting().length) return true;
      flow.pause();
      return new Promise((resolve) => {
        answer = (go) => {
          answer = null;
          if (go) flow.cancelAll();
          else flow.resume();
          onAsk();
          resolve(go);
        };
        onAsk();
      });
    },
    answerLeave(go) { answer?.(go); },
  };
}

export function createSession({ api, clock }) {
  let listener = null; // the screen that is open now
  const early = []; // what the send flow said while no screen was open
  const flow = createSendFlow({ api, clock, emit: (event) => (listener ? listener(event) : early.push(event)) });
  return Object.freeze({
    flow,
    drafts: new Map(), // comment id -> what is in his answer box
    standard: new Set(), // ids whose text is the app's standard one, not written by AI
    unsure: new Set(), // ids whose draft the AI was not sure of
    drafting: new Set(), // ids a draft is being written for; kept here so that coming back never asks (or pays) twice
    draftRuns: new Map(), // id -> the request still out
    uncertain: new Map(), // id -> { reason, lastJobId }: a send with no clear answer; he checks the platform first
    notes: new Map(), // id -> why the last try was not sent
    topics: new Set(), // ids already saved as a video idea
    cache: { last: null }, // the last reading, so a screen drawn again does not start from nothing
    ...leaveQuestion(flow),
    listen(fn) {
      listener = fn;
      while (listener && early.length) listener(early.shift());
      return () => { if (listener === fn) listener = null; };
    },
  });
}
