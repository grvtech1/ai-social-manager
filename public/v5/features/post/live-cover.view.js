// "Put a new cover on it" under "Your posts": a line for each live post, and under it the question with the picture that would go. Pure. The safe
// button comes first; while the cover is on its way both are aria-disabled, so they keep the focus (the wire ignores presses then).
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';

const T = CHECK_POST.live;

function question(item, busy) {
  const wait = busy ? html` aria-disabled="true"` : '';
  return html`<section class="confirm live-ask" role="group" aria-labelledby="live-ask-h"><img class="live-pic" src="${item.url}" alt="${fmt(T.picture, item)}">
    <div><b id="live-ask-h">${fmt(T.title, item)}</b><span>${fmt(T.say, item)}</span>${item.same ? html`<span>${fmt(T.same, item)}</span>` : ''}
    <div class="acts"><button type="button" class="btn sm" data-live="no"${wait}>${T.keep}</button><button type="button" class="btn sm k" data-live="go"${wait}${busy ? html` aria-busy="true"` : ''}>${busy ? T.working : fmt(T.confirm, item)}</button></div>
    ${busy || !item.current ? '' : html`<button type="button" class="tlink" data-live="pick">${T.another}</button>`}</div></section>`;
}

/** posts = coverPosts(...); asking = coverToSend(...) while its question is open. '' while no post of this video is live. */
export function liveCoverView({ posts, instagram = false, asking = null, busy = false }) {
  if (!posts.length && !instagram) return '';
  const line = (p) => html`<div class="live-line"><span>${fmt(T.line, p)}</span><button type="button" class="btn sm" data-live="open" data-post="${p.id}" aria-label="${fmt(T.openFor, p)}"${asking ? html` aria-disabled="true"` : ''}>${T.open}</button></div>`;
  return html`<div class="box live">${posts.map((p) => html`${line(p)}${asking?.id === p.id ? question(asking, busy) : ''}`)}${instagram ? html`<p class="live-note">${T.instagram}</p>` : ''}</div>`;
}
