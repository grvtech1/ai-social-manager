// App v5 P1 (A2): what a look can really do, said before anything is made. Pure.
//  - previewTag: a look the server limits to "preview_only" (3D title, Paper drawing) carries visible text, never colour only,
//    with a hidden sentence so a screen reader hears what it means.
//  - freshView: a ready 3D shot whose voice length changed keeps its preview and says so in plain words; nothing starts by itself.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';

const M = STRINGS.make;

export const previewTag = (previewOnly) => (previewOnly ? html`<span class="mk-prev">${M.previewOnly}<span class="mk-sr"> ${M.previewOnlyHint}</span></span>` : '');

const FRESH_WORDS = Object.freeze({ stale: M.freshStale, unverified: M.freshUnverified });

/** card = a board card ({ fresh: 'stale' | 'unverified' | null }). Read-only text: the same on the phone. */
/** card = a board card ({ sourceCheck }): his look on a real demo step stays, with a warning in words. Read-only: the same on the phone. */
export const sourceView = (card) => (card?.sourceCheck ? html`<p class="mk-why mk-src">${M.sourceCheck}</p>` : '');

export const freshView = (card) => (FRESH_WORDS[card?.fresh] ? html`<p class="mk-why mk-fresh" data-fresh="${card.fresh}">${FRESH_WORDS[card.fresh]}</p>` : '');
