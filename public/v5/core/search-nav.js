// App v5: typing in the top bar's search box from another screen opens Videos, where the matches are shown. Pure: win and guard are passed in.
import { parseHash } from '../../v2/core/route-parse.js';

/**
 * -> search(text, { enter }). A screen with unsaved work asks before it is left (guard() returns its question): there he is asked once, not at
 * every letter; Enter asks again.
 */
export function createSearchNav({ win, guard = () => null }) {
  let askedOn = null;
  return (text, { enter = false } = {}) => {
    const { hash } = win.location;
    if (!text.trim()) { askedOn = null; return; }
    if (parseHash(hash)?.name === 'videos' || (guard() && askedOn === hash && !enter)) return;
    askedOn = hash;
    win.location.hash = '#/videos';
  };
}
