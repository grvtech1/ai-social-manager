// Where a posted video can be watched, from the app's answer. Pure.
import { STRINGS } from '../strings/en.js';

const WEB = /^https:\/\/[^\s"'<>]+$/i;

/** The links that are safe to show: an https address of a platform the app knows. */
export const watchable = (links) => (Array.isArray(links) ? links : [])
  .filter((l) => Object.hasOwn(STRINGS.post.platform, l?.platform) && WEB.test(String(l.url ?? '')));
