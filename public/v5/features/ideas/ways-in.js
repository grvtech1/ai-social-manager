// App v5: the ways into Ideas from other screens: Home's link beside the topic box (with the number of strong stories) and Videos' link. Pure
// apart from readStrong, which only reads.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { loadStrong } from './ideas.api.js';

export const storiesLink = (strong) => html`<a class="link id-way" href="#/ideas" data-focus="stories">${strong > 1 ? fmt(W.home.many, { n: strong }) : strong === 1 ? W.home.one : W.home.link}</a>`;

export const findStoryLink = () => html`<a class="link id-way" href="#/ideas" data-focus="find-story">${W.videosLink}</a>`;

/** The number of strong stories, or null when it cannot be read (the link then has no number). */
export async function readStrong(api) {
  try {
    const n = (await loadStrong(api))?.strong;
    return Number.isInteger(n) ? n : null;
  } catch {
    return null;
  }
}
