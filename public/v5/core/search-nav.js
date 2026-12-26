// App v5: typing in the top bar's search box from another screen opens Videos, where the matches are shown. Pure: win and guard are passed in.
import { parseHash } from '../../v2/core/route-parse.js';

/**
 * -> search(text, { enter }). A screen with unsaved work asks before it is left (guard() returns its guard, one per visit of a screen):
 * there he is asked once, not at every letter; Enter asks again, and so does the next visit.
 */
export function createSearchNav({ win, guard = () => null }) {
  let askedOn = null;
  return (text, { enter = false } = {}) => {
    const { hash } = win.location;
    if (!text.trim()) { askedOn = null; return; }
    const held = guard();
    if (parseHash(hash)?.name === 'videos' || (held && askedOn?.hash === hash && askedOn.held === held && !enter)) return;
    askedOn = { hash, held };
    win.location.hash = '#/videos';
  };
}
