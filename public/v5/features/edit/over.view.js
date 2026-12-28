// "Show over these words": the panel, with his files as prints to choose from, and the one that is there with its part and
// its place. Pure: markup only; positions are SVG attributes. The panel's frame and buttons are those of the effects
// (css/effects.css .fxp), its own looks are css/over.css.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { FX } from '../../strings/en.effects.js';
import { OVER } from '../../strings/en.over.js';
import { icon } from '../../ui/icons.js';
import { kindText, momentText, nameText, ownPicture, pictureOf, secondsText, stripOf } from './over.model.js';
import { BAR, boxAbove, EDGE, fillAbove, fillOf, printOf, seamFor, tooTall, TURN } from './over.shape.js';
import { inHisPlace } from './his.view.js';

const NARROW = 0.045; // of the strip: a part of a long clip stays wide enough to take hold of
const pct = (x) => `${Math.round(x * 10000) / 100}%`;

/** The frame every state of the panel stands in. `on`: his words; `note`: why it is not in the video; `say`: what the last press did. */
function sheet({ title, on = '', seconds = 0, note = '', say = '' }, body) {
  return html`<section class="fxp ovp" aria-label="${OVER.title}"><div class="fxp-head"><h2 tabindex="-1">${title}</h2><button type="button" class="btn sm" data-ov-do="close">${OVER.close}</button></div>
${on ? html`<p class="fxp-on">${OVER.on} <q>${on}</q> <span class="ov-secs">${secondsText(seconds)}</span></p>` : ''}${note ? html`<p class="fxp-note">${note}</p>` : ''}<p class="fxp-say">${say}</p>${body}</section>`;
}

const unread = (why) => html`<p class="fxp-note" role="alert">${fmt(OVER.readFailed, { why })} <button type="button" class="link" data-ov-do="again">${OVER.again}</button></p>`;

// ---- choosing ----
function fileView(item, { current, busy }) {
  const shown = pictureOf(item);
  const off = busy || Boolean(item.why);
  const here = item.id === current;
  return html`<li class="ov-file"><button type="button" data-ov-file="${item.id}" aria-label="${nameText(item)}. ${kindText(item)}${here ? `. ${OVER.inUse}` : ''}"${off ? html` aria-disabled="true"` : ''}><span class="ov-pic">${shown ? html`<img src="${shown}" alt="" loading="lazy" decoding="async">` : ''}${item.moving ? html`<span class="ov-len">${item.seconds ? momentText(Math.round(item.seconds)) : icon('play', { small: true })}</span>` : ''}${here ? html`<span class="ov-use">${OVER.inUse}</span>` : ''}</span><span class="nm" aria-hidden="true">${nameText(item)}</span></button>${item.why ? html`<p class="fxc-why">${item.why}</p>` : ''}</li>`;
}

/** The link of a web page and, if he wants, the words to start at. web: over.web.js form(). */
function webView({ url, top, busy, said }) {
  const W = FX.web;
  return html`<button type="button" class="btn sm fxp-back" data-ov-do="web">${OVER.webBack}</button><label class="lb" for="ov-weblink">${W.link}</label><input type="text" inputmode="url" id="ov-weblink" data-ov-web="url" value="${url}" maxlength="500" autocomplete="off" spellcheck="false">
<label class="lb" for="ov-webtop">${OVER.webTop}</label><input type="text" id="ov-webtop" data-ov-web="top" value="${top}" maxlength="200" autocomplete="off">
<button type="button" class="btn k" data-ov-do="getpage"${busy ? html` aria-disabled="true" aria-busy="true"` : ''}>${busy ? W.getting : W.get}</button><p class="fxp-help">${busy ? W.wait : OVER.webHow}</p>${said ? html`<p class="fxp-note" role="alert">${said}</p>` : ''}`;
}

/**
 * head: { on, seconds, say }; list: { files, next, q, busy ('list' | 'older' | 'putting' | ''), why }; `current`: the
 * file that is there already (he chooses another one); `web`: the form for a web page (over.web.js).
 */
export function chooseView(head, { files = [], next = null, q = '', busy = '', why = '' } = {}, { current = null, web = { open: false } } = {}) {
  const tile = (to, art, name, more = '') => html`<li class="ov-file"><button type="button" class="ov-new" data-ov-do="${to}"${more}><span class="ov-pic">${icon(art)}</span><span class="nm">${name}</span></button></li>`;
  const ways = html`${tile('bring', 'upload', OVER.bring)}${tile('web', 'web', OVER.web, html` aria-expanded="${web.open}"`)}`;
  const none = busy || why ? '' : files.length ? '' : html`<p class="ov-none">${q ? fmt(OVER.nothing, { q }) : OVER.none}</p>`;
  const wait = busy === 'list' ? html`<p class="ov-none">${OVER.reading}</p>` : '';
  const failed = why ? unread(why) : '';
  const older = next ? html`<button type="button" class="btn sm" data-ov-do="older"${busy ? html` aria-disabled="true"` : ''}>${busy === 'older' ? OVER.olderBusy : OVER.older}</button>` : '';
  return sheet({ title: OVER.title, ...head }, html`<label class="ov-find"><span class="lb">${OVER.find}</span><input type="search" data-ov-find value="${q}" maxlength="80" autocomplete="off"></label>
<div class="fxp-web ov-web">${web.open ? webView(web) : ''}</div><ul class="ov-files"${busy ? html` aria-busy="true"` : ''} aria-label="${OVER.yours}">${ways}${files.map((f) => fileView(f, { current, busy: busy === 'putting' }))}</ul>${wait}${none}${failed}
${older}${current ? html`<button type="button" class="link" data-ov-do="back">${OVER.back}</button>` : ''}`);
}

// ---- the one that is there ----
/** The strip of a clip with the part that plays: a slider he can drag or move with the arrow keys. */
function partView(item, part, need) {
  const { start, latest, frame: { x, w } } = part;
  const wide = Math.max(w, NARROW);
  const at = Math.min(x, 1 - wide);
  const says = `${fmt(OVER.startsAt, { at: momentText(start) })}, ${fmt(OVER.endsAt, { at: momentText(start + need) })}`;
  return html`<div class="ov-part"><div class="fxp-lb"><h3 class="lb" id="ov-which">${OVER.which}</h3><b class="ov-at">${fmt(OVER.startsAt, { at: momentText(start) })}</b></div>
<div class="ov-strip" data-ov-strip role="slider" tabindex="0" aria-labelledby="ov-which" aria-describedby="ov-how" aria-valuemin="0" aria-valuemax="${latest}" aria-valuenow="${start}" aria-valuetext="${says}"><span class="ov-stills">${stripOf(item, item.seconds).map((url) => html`<img src="${url}" alt="" draggable="false" decoding="async">`)}</span><svg class="ov-win" aria-hidden="true"><rect class="out" x="0" y="0" width="${pct(at)}" height="100%"/><rect class="out" x="${pct(at + wide)}" y="0" width="${pct(Math.max(0, 1 - at - wide))}" height="100%"/><rect class="in" x="${pct(at)}" y="0" width="${pct(wide)}" height="100%"/></svg></div>
<p class="fxp-help" id="ov-how">${OVER.drag}</p></div>`;
}

/** A clip that ends before the words do: what the video shows then, with the press that helps. */
function shortView(item, part, need, fewer) {
  const r1 = (s) => Math.round(s * 10) / 10;
  const says = part.short && !part.start ? fmt(OVER.short, { clip: r1(item.seconds), words: r1(need), rest: r1(part.rest) }) : fmt(OVER.late, { rest: r1(part.rest) });
  const help = fewer ? html`<button type="button" class="btn sm" data-ov-do="fewer">${OVER.fewer}</button>`
    : part.start ? html`<button type="button" class="btn sm" data-ov-do="earlier">${OVER.earlier}</button>` : '';
  return html`<div class="ov-short"><p>${says}</p>${help}</div>`;
}

const SPREAD = 220; // px: the wash behind a file goes on past the edge, or its blur would let the paper in
/** One place as a small picture of the video: his still, with the file where it would stand. */
function placePicture(key, { him, file, size, lay, whole, ...stands }) {
  const [still, pic] = [ownPicture(him), ownPicture(file)];
  const image = (url, x, y, w, h, fit) => (url ? html`<image href="${url}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="${fit}"/>` : html`<rect class="ov-blank" x="${x}" y="${y}" width="${w}" height="${h}"/>`);
  const all = image(still, 0, 0, 1080, 1920, 'xMidYMid slice');
  if (key === 'print') {
    const { hole, x, y } = printOf(lay.zone, size, whole);
    const [w, h] = [hole.w + 2 * EDGE, hole.h + 2 * EDGE];
    return html`${inHisPlace(all, lay)}<g transform="rotate(${TURN} ${x} ${y})"><rect class="ov-sheet" x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}"/>${image(pic, x - hole.w / 2, y - hole.h / 2, hole.w, hole.h, 'xMidYMin slice')}</g>`;
  }
  const under = key === 'above' ? seamFor(lay.half, size) : null;
  const box = under?.up ?? 1920;
  const at = { w: 1080, h: box };
  const stood = boxAbove(size, box);
  const { fit, focus } = key === 'above' ? fillAbove(size, at, { whole, ...stands }) : fillOf(size, at, whole);
  const over = html`<rect class="ov-blank" x="0" y="0" width="1080" height="${box}"/>${fit ? html`<svg width="1080" height="${box}"><g class="ov-soft">${image(pic, -SPREAD, -SPREAD, 1080 + 2 * SPREAD, box + 2 * SPREAD, 'xMidYMid slice')}</g></svg>` : ''}${image(pic, 0, fit && under ? stood.y : 0, 1080, fit && under ? stood.h : box, fit ? 'xMidYMid meet' : focus ? 'xMidYMid slice' : 'xMidYMin slice')}`;
  if (key === 'full') return over;
  const below = html`<g transform="translate(${540 * (1 - under.scale)} ${under.y}) scale(${under.scale})">${inHisPlace(all, { ...lay.half, hairAt: lay.half.hair })}</g>`;
  return html`${below}${over}<rect class="ov-blank" x="0" y="${box}" width="1080" height="${under.seam - box}"/><rect x="0" y="${box}" width="1080" height="${under.seam - box}" fill-opacity="${BAR.dark}"/>`;
}

/** Of a file too tall for the half above him: what it does there ('goes', 'top' or 'small'); '' when it is not, or cannot stand there. */
function tallAbove(places, { size, lay, whole, ...stands }) {
  const up = { w: 1080, h: seamFor(lay.half, size).up };
  if (!tooTall(size, up) || !places.some((p) => p.key === 'above' && !p.why)) return '';
  const { fit, glide } = fillAbove(size, up, { whole, ...stands });
  return fit ? 'small' : glide ? 'goes' : 'top';
}

function placesView(places, current, drawn, tall) {
  const offered = places.filter((p) => !p.why || p.key === current);
  return html`<div class="ov-where"><h3 class="lb" id="ov-where">${OVER.where}</h3><div class="ov-places" role="group" aria-labelledby="ov-where">${offered.map(({ key }) => html`<button type="button" data-ov-place="${key}" aria-pressed="${key === current ? 'true' : 'false'}"><svg viewBox="0 0 1080 1920" aria-hidden="true" focusable="false">${placePicture(key, drawn)}</svg><span class="nm">${OVER.places[key]}</span></button>`)}</div>${tall ? html`<p class="fxp-help">${OVER.tall[tall]}</p>` : ''}${places.filter((p) => p.why && !p.say && p.key !== current).map((p) => html`<p class="fxp-help">${p.why}</p>`)}</div>`;
}

/**
 * head: { on, seconds, note, say }; item: the file; part (partOf) or null while its length is not known; need: seconds of the
 * words; places; place; drawn: { him, file, size, lay, whole } for the small pictures; fewer: whether fewer words would help;
 * playing; canPlay: there is a video on the page; trouble: why the player does not show the clip ('still': this browser cannot play it, 'unread', or '').
 */
export function adjustView(head, { item, part, need, places, place, drawn, fewer = false, playing = false, canPlay = true, trouble = '' }) {
  const wait = item.moving && !part ? html`<p class="ov-none">${OVER.loading}</p>` : '';
  const longer = part && !part.short && part.latest > 0;
  const shown = { ...drawn, moving: item.moving, seconds: need };
  const tall = tallAbove(places, shown);
  const about = [item.moving ? OVER.mute : place === 'above' && tall === 'goes' ? OVER.goes : OVER.grows, item.ai ? OVER.made : '', OVER.troubles[trouble] ?? ''].filter(Boolean).join(' ');
  const face = places.find((p) => p.say)?.why; // why no print can stand beside him: under the button, which stays in view in a low window
  return sheet({ title: item.moving ? OVER.isClip : OVER.isPicture, ...head }, html`${wait}${longer ? partView(item, part, need) : ''}${part?.rest ? shortView(item, part, need, fewer) : ''}
${placesView(places, place, shown, tall)}<p class="fxp-help">${about}</p>
<div class="fxp-acts">${canPlay ? html`<button type="button" class="btn sm k" data-ov-do="play">${playing ? OVER.stop : OVER.play}</button>` : ''}<button type="button" class="btn sm" data-ov-do="other">${OVER.other}</button></div>
${face ? html`<p class="fxp-help">${place === 'print' ? `${face} ${OVER.aboveNow}` : face}</p>` : ''}<div class="fxp-acts fxp-end"><button type="button" class="link" data-ov-do="move">${OVER.move}</button><button type="button" class="link fxp-remove" data-ov-do="off">${OVER.off}</button></div>`);
}

/** While he chooses words in the text, for a new one or to `move` the one that is there. head.on: the words he has chosen; `why`: what is in the way of them. */
export const wordsView = (head, { move = false, why = '' } = {}) => sheet({ title: move ? OVER.move : OVER.title, ...head, note: why }, html`<p>${move ? OVER.moveHow : OVER.pick}</p>
${move ? html`<div class="fxp-acts"><button type="button" class="btn sm" data-ov-do="here"${head.on && !why ? '' : html` aria-disabled="true"`}>${OVER.moveHere}</button><button type="button" class="btn sm" data-ov-do="stay">${OVER.moveStop}</button></div>` : ''}`);

/** The file is gone, or (with `move`) all its words are cut: only what still helps. */
export const lostView = (head, why, { move = false } = {}) => sheet({ title: OVER.title, ...head, note: why }, html`<div class="fxp-acts">${move ? html`<button type="button" class="btn sm k" data-ov-do="move">${OVER.move}</button>` : html`<button type="button" class="btn sm k" data-ov-do="other">${OVER.other}</button>`}<button type="button" class="link fxp-remove" data-ov-do="off">${OVER.off}</button></div>`);

/** Nothing is known of the file yet. `why`: the app could not be asked. */
export const waitView = (head, why = '') => sheet({ title: OVER.title, ...head }, why ? unread(why) : html`<p class="ov-none">${OVER.loading}</p>`);
