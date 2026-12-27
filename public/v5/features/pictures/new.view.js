// A new picture post as markup: today's stories as cuttings on the desk, the tricks and office jobs as two slips, his own words, then the look. One choice for
// the whole page (radio buttons), and the bar at the bottom says what is picked, who writes it and holds the ONE main button. Pure; no style attributes.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { PIC } from '../../strings/en.pictures.js';
import { langOf } from '../../../v2/features/posts/posts.api.js';
import { whenText } from '../ideas/words.js';
import { AUTO, looksView } from './looks.view.js';
import { aiLine, bodyOf, FIRST_STORIES, isGuide, lookFor, looksFor, NOTE_MAX, OWN, pickOf } from './new.model.js';

const N = MAKE.new;
const L = MAKE.look;
const LATIN = 'hi-Latn'; // the app's own themes are Hinglish in Latin letters
const plural = (n, one, many) => (n === 1 ? one : fmt(many, { n }));

const radio = (key, st) => html`<input type="radio" name="pic-about" value="${key}"${st.about === key ? html` checked` : ''}>`;
const langAttr = (lang) => (lang ? html` lang="${lang}"` : '');
const foldView = (label, rows) => html`<details class="pic-fold"><summary class="pic-summary">${label}</summary><div class="pic-fold-in">${rows}</div></details>`;

/** One story as a newspaper cutting: who wrote it and when, its headline, a stamp when many people talk about it. */
const storyView = (s, i, st, now) => html`<label class="cut c${i % 4} pic-story${i === 0 ? ' pic-story-lead' : ''}">${radio(s.key, st)}<span class="mast"><span class="mast-name">${s.publisher || N.news.noPublisher}</span>${s.at ? html` <span class="mast-age">${whenText(s.at, now)}</span>` : ''}</span>${s.trending ? html`<span class="stamp s-strong pic-story-hot">${N.news.trending}</span>` : ''}<span class="pic-story-h"${langAttr(langOf(s.title))}><span class="pic-mk">${s.title}</span></span></label>`;

/** A story in the fold: one line of the same newspaper. */
const storyLine = (s, st, now) => html`<label class="pic-pick">${radio(s.key, st)}<span class="pic-pick-t"${langAttr(langOf(s.title))}><span class="pic-mk">${s.title}</span></span><span class="pic-pick-m">${[s.publisher, s.at ? whenText(s.at, now) : ''].filter(Boolean).join(', ')}</span></label>`;

function newsView(m, st, now) {
  const [first, rest] = [m.news.slice(0, FIRST_STORIES), m.news.slice(FIRST_STORIES)];
  const body = first.length
    ? html`<div class="pic-stories">${first.map((s, i) => storyView(s, i, st, now))}</div>${rest.length ? foldView(plural(rest.length, N.news.moreOne, N.news.more), rest.map((s) => storyLine(s, st, now))) : ''}`
    : html`<div class="pic-slip"><p><b>${N.news.none}</b></p><p class="muted">${N.news.noneHelp}</p></div>`;
  return html`<section class="pic-src pic-src-news" aria-labelledby="pn-news"><div class="pic-src-head"><h2 id="pn-news">${N.news.title}</h2><p>${N.news.why}</p></div>${body}</section>`;
}

const themeRow = (t, st, note = '') => html`<label class="pic-pick">${radio(t.key, st)}<span class="pic-pick-t" lang="${LATIN}"><span class="pic-mk">${t.theme}</span></span>${note ? html`<span class="pic-pick-m">${note}</span>` : ''}</label>`;

function themeView(kind, m, st) {
  const [next, ...rest] = m[kind];
  if (!next) return '';
  return html`<section class="pic-slip pic-src-${kind}" aria-labelledby="pn-${kind}"><h2 id="pn-${kind}" class="pic-slip-h">${N[kind].title}</h2><p class="muted pic-slip-why">${N[kind].why}</p>${themeRow(next, st, N.theme.next)}${rest.length ? foldView(plural(rest.length, N.theme.moreOne, N.theme.more), rest.map((t) => themeRow(t, st))) : ''}</section>`;
}

const kindRadio = (kind, st) => html`<label class="pic-radio"><input type="radio" name="pic-own-kind" value="${kind}"${st.ownKind === kind ? html` checked` : ''}><span>${N[kind].title}</span></label>`;

/** His own words: one line until he picks it, then the box under it (pictures-make.css). What he typed stays in the box when he picks something else. */
const ownView = (st) => html`<section class="pic-slip pic-src-own" aria-labelledby="pn-own-h"><label class="pic-pick pic-pick-head">${radio('own', st)}<span class="pic-slip-h" id="pn-own-h">${N.own.title}</span></label>
<div class="pic-own-in"><label class="pic-lab" for="pn-own">${N.own.label}</label><input class="pic-in" type="text" id="pn-own" autocomplete="off" aria-describedby="pn-own-help" value="${st.own}"><p class="muted pic-help" id="pn-own-help">${fmt(N.own.help, OWN)}</p>
<fieldset class="pic-radios pic-own-kinds"><legend>${N.own.kind}</legend>${kindRadio('daily', st)}${kindRadio('work', st)}</fieldset></div></section>`;

/** The look: one line with the look in force; the covers only while he is choosing. */
export function lookPart(st) {
  if (isGuide(st.model, st)) return html`<div class="pic-looks pic-looks-shut"><h2 class="pic-src-h">${L.title}</h2><p>${L.guide}</p></div>`;
  const { kind } = pickOf(st.model, st);
  const now = lookFor(st.model, st.look, kind);
  const dropped = now.dropped ? html`<p class="pic-look-gone" role="status">${fmt(L.dropped, { name: now.dropped })}</p>` : '';
  if (st.looksOpen) return html`<fieldset class="pic-looks"><legend class="pic-src-h" id="pn-look-h" tabindex="-1">${L.title}</legend>${dropped}${looksView({ looks: looksFor(st.model, kind), picked: now.id, first: [AUTO] })}</fieldset>`;
  return html`<div class="pic-looks pic-looks-shut"><h2 class="pic-src-h">${L.title}</h2><p><b>${now.name}.</b> ${now.id === 'auto' ? L.autoHelp : ''}</p>${dropped}<button type="button" class="btn sm" data-new="looks" data-focus="looks">${L.choose}</button></div>`;
}

const noteView = (st) => html`<details class="pic-fold pic-note-ai"${st.note ? html` open` : ''}><summary class="pic-summary">${N.note.title}</summary><div class="pic-fold-in"><label class="sr" for="pn-note">${N.note.title}</label><textarea class="pic-in" id="pn-note" rows="3" maxlength="${NOTE_MAX}" aria-describedby="pn-note-help">${st.note}</textarea><p class="muted pic-help" id="pn-note-help">${N.note.help}</p></div></details>`;

/** The bar: what is picked and who writes it, and Make it. A problem is said first, in the place he pressed. */
export function newBar(st) {
  const pick = pickOf(st.model, st);
  const { body, why } = bodyOf(st.model, st);
  const off = !body || st.busy || Boolean(st.hold);
  const problem = st.hold || st.error;
  const say = problem ? html`<p class="pic-say" id="pic-say" role="alert" tabindex="-1">${problem}${st.hold ? html` <a class="link" href="#/pictures">${N.error.toList}</a>` : ''}</p>` : '';
  const line = body
    ? html`<p class="pic-bar-line"><span class="pic-bar-k">${N.bar.about}</span> <span class="pic-bar-t"${langAttr(pick.kind === 'news' ? langOf(pick.title) : LATIN)}>${pick.title}</span></p><p class="pic-bar-who">${aiLine(st.model)}</p>`
    : html`<p class="pic-bar-line" id="pic-why">${why}</p>`;
  return html`<div class="pic-bar-in"><div class="pic-bar-text">${say}${line}</div><div class="pic-bar-acts"><button type="button" class="btn y pic-main" data-new="make" data-focus="main"${st.busy ? html` aria-busy="true"` : ''}${body ? '' : html` aria-describedby="pic-why"`}${off ? html` disabled` : ''}>${st.busy ? N.bar.making : N.bar.make}</button></div></div>`;
}

/* Small drawings of the two kinds: a fan of pictures, a page with a list. */
const DRAWING = Object.freeze({
  carousel: html`<svg viewBox="0 0 48 44" width="48" height="44" aria-hidden="true"><rect x="3" y="8" width="24" height="30"/><rect x="11" y="5" width="24" height="33"/><rect x="19" y="2" width="26" height="36"/><path d="M24 30l6-8 4 5 3-3 4 6z"/></svg>`,
  guide: html`<svg viewBox="0 0 48 44" width="48" height="44" aria-hidden="true"><rect x="9" y="2" width="30" height="40"/><path d="M14 10h20M14 19l2 2 3-4M23 20h11M14 27l2 2 3-4M23 28h11M14 36h20"/></svg>`,
});

/** Which kind of post, before what it is about. Only where the server takes the choice. */
const shapeView = (st) => {
  if (!st.model.shapes) return '';
  const choice = (key) => html`<label class="pic-shape"><input type="radio" name="pic-shape" value="${key}"${st.shape === key ? html` checked` : ''}>${DRAWING[key]}<span><b>${N.shape[key].title}</b><small>${N.shape[key].help}</small></span></label>`;
  return html`<fieldset class="pic-shapes"><legend class="pic-src-h">${N.shape.legend}</legend><div class="pic-shape-row">${choice('carousel')}${choice('guide')}</div><p class="muted pic-help">${N.shape.one}</p></fieldset>`;
};

const head = html`<p class="pic-crumb"><a class="back" href="#/pictures">${icon('back', { small: true })}${PIC.backToList}</a></p><h1 class="sec">${N.title}</h1>`;

/** The page. `now` = the time the ages are counted from. */
export function newView(st, now = Date.now()) {
  if (st.phase === 'loading') return html`<div class="wrap pic-page pic-new" aria-busy="true">${head}<p class="muted" role="status">${PIC.opening}</p></div>`;
  if (st.phase === 'failed') return html`<div class="wrap pic-page pic-new">${head}<div class="board-state" role="alert"><span>${fmt(PIC.loadFailed, { why: st.why })}</span><button type="button" class="btn sm" data-new="retry">${PIC.retry}</button></div></div>`;
  const m = st.model;
  return html`<div class="wrap pic-page pic-new">${head}<p class="pic-new-lead">${N.lead}</p>${shapeView(st)}
<div class="pic-desk" role="radiogroup" aria-label="${N.own.label}">${newsView(m, st, now)}<div class="pic-desk-side">${themeView('daily', m, st)}${themeView('work', m, st)}${ownView(st)}</div></div>
<div class="pic-extra"><div id="pn-look">${lookPart(st)}</div>${noteView(st)}</div>
<div class="pic-bar" id="pn-bar">${newBar(st)}</div></div>`;
}
