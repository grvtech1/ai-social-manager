// App v5: the ways into Ideas from other screens: Home's link beside the topic box (with the number of strong stories) and Videos' link. Pure
// apart from readStrong, which only reads.
import { readLater } from '../../../v2/features/ideas/ideas.later.js';
import { browserStorage } from '../../core/drafts.js';
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { loadStrong } from './ideas.api.js';

export const storiesLink = (strong) => html`<a class="link id-way" href="#/ideas" data-focus="stories">${strong > 1 ? fmt(W.home.many, { n: strong }) : strong === 1 ? W.home.one : W.home.link}</a>`;

export const findStoryLink = () => html`<a class="link id-way" href="#/ideas" data-focus="find-story">${W.videosLink}</a>`;

/** The number of strong stories on the board (those he kept for Later are not on it), or null when it cannot be read. */
export async function readStrong(api, storage = browserStorage()) {
  try {
    const { strong, ids } = (await loadStrong(api)) ?? {};
    if (!Number.isInteger(strong)) return null;
    const later = new Set(readLater(storage));
    return strong - (ids ?? []).filter((id) => later.has(id)).length;
  } catch {
    return null;
  }
}
