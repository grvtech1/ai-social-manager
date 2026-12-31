// App v5 W3.2 S3: the "Your posts" panel of the Post screen. Pure: model in, markup out (core/html.js escapes every value).
import { html } from '../../core/html.js';
import { pointed } from './post.links.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { afterPost } from '../../strings/en.after-post.js';
import { LOGO } from './post.view.js';
import { rowButtons, afterView, byHandView } from './after-post.view.js';

const S = STRINGS.postStates;

/**
 * One row per platform: logo, name, what to do, and the state in one word. '' when the video has no post to show.
 * `after` = { state (the after-Post flow's), phone, limited, canExport, tz, contentId }: with it each row also has its buttons (after-post.view.js)
 * and a sentence that names Review links to this video there; without it, neither. after.live = liveFacts(): a live post's link and count.
 * The time of a waiting post is said once, by the head of the page, so its row does not say it again.
 */
const waiting = (e) => (e.state === 'scheduled' || e.state === 'pending' || e.state === 'scheduled_remote') && !e.say;

/** What happened and when, then what helps (fail.model.js). */
const whyLines = (why, contentId) => (why
  ? html`<span class="d pl-why">${pointed(why.say, contentId)}${why.when ? html` <span class="pl-at">${why.when}</span>` : ''}</span>${why.help ? html`<span class="d">${pointed(why.help, contentId)}</span>` : ''}`
  : '');

function liveLine(e, facts) {
  if (!facts) return '';
  const link = facts.url ? html`<a class="btn sm pa-btn" href="${facts.url}" target="_blank" rel="noopener noreferrer">${fmt(CHECK_POST.head.openOn, { name: STRINGS.post.platform[e.key] })}</a>` : '';
  return html`${facts.numbers ? html`<span class="d pl-nums">${facts.numbers}</span>` : ''}${link ? html`<span class="pa">${link}</span>` : ''}`;
}
export function statesView(entries, after = null) {
  if (!entries.length) {
    // No post yet: only Export and the hand-posted links can be here, so the panel is about uploading by hand. That is the rare way, so it is one
    // folded line above the decisions; it stands open while something in it needs him, and stays as he left it when it is drawn again (after.unfolded).
    if (!after?.canExport && !after?.manual?.length) return '';
    const { step, error, busy } = after.state;
    return html`<details class="box pstates by-hand"${after.exportOnly || after.unfolded || step || error || busy ? html` open` : ''}><summary class="sh">${afterPost.upload.heading}</summary><p class="d">${after.gone ? afterPost.upload.sayGone : afterPost.upload.say}</p>${afterView(after)}</details>`;
  }
  const rows = entries.map((e) => html`<div class="pl"><span class="lg lg-${e.key}">${icon(LOGO[e.key])}</span><div><b>${e.name}</b>${whyLines(e.why, after?.contentId)}${e.todo && !waiting(e) ? html`<span class="d">${pointed(e.todo, after?.contentId)}</span>` : ''}${e.looked ? html`<span class="d pa-look">${e.looked.text} ${e.looked.when}</span>` : ''}${liveLine(e, after?.live?.[e.postId])}${e.key === 'instagram' && e.sent ? html`<span class="d">${CHECK_POST.live.instagram}</span>` : ''}${rowButtons(e, after)}</div><div class="rt"><span class="chip ${e.tone}">${e.word}</span></div></div>`);
  return html`<section class="box pstates" aria-label="${S.heading}"><h3 class="sh">${S.heading}</h3><div class="plats">${rows}</div>${after ? byHandView(after) : ''}</section>`;
}
