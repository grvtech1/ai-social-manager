// App v5 Calendar: the videos read again from the server. The shared store's load() never rejects (it keeps the old list and sets
// status 'error'), so a failed refresh is turned into a thrown error here: the plan must not be checked against an old list as if it were fresh.
import { CAL } from '../../strings/en.calendar.js';

/** `appData` = { load({force}), store.get() -> { status, error, snapshot } }. Resolves to the video list, or throws when the refresh failed. */
export async function freshVideosOf(appData) {
  await appData.load({ force: true });
  const { status, error, snapshot } = appData.store.get();
  if (status === 'error') throw new Error(error || CAL.change.videosUnread);
  return snapshot?.videos ?? [];
}
