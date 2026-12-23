// App v5 (UI3 D1b): one request at a time on the Post screen. Pure: no DOM, no network.
// flags = { publish, caption, cover, afterPost, catchUp, fbCut, decision, approval }: true = that write is on its way.

/** Presses that only change the page (put saved words back, close a question): never held. */
export const LOCAL_PRESSES = Object.freeze(['captionCancel', 'afterKeep', 'coverKeep']);
export const anyInFlight = (flags) => Object.values(flags).some(Boolean);
/** May this press run now? press = 'post' | 'captionSave' | 'cover' | 'after' | 'decision' | 'approval' (catch-up and the Facebook cut ask anyInFlight) | one of LOCAL_PRESSES. */
export const mayPress = (press, flags) => LOCAL_PRESSES.includes(press) || !anyInFlight(flags);
