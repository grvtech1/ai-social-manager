// R4-V2 P4-B1: Today's markup and its repaint. todayHtml() turns the page model (today.api.js) into markup with the P3 primitives:
// the day line, the problems band (first, closed), ONE lead card with ONE primary button, the film strip, then Ready to record,
// Videos in progress, Today's plan and My videos. Every text comes from strings/en.js (block `today`); a title from the data is
// always escaped by the html`` door. No inline style, no handler attribute: one delegated click listener (bindToday) does the work.
import { html } from '../../core/dom.js';
import { icon, fmt } from '../../ui/button.js';
import { problemsBand, bindProblemsBand, togglePbandDetails, togglePbandAll } from '../../ui/problems-band.js';
import { nextActionCard, publishedMoment } from '../../ui/next-action.js';
import { filmStrip, runFilmCounts } from '../../ui/film-strip.js';
import { listRow, videoRow } from '../../ui/list-row.js';
import { poster } from '../../ui/poster.js';
import { tag } from '../../ui/tag.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.today;
const shortTitle = (title) => String(title ?? '');

// ---------- pieces ----------
function dayLine(model) {
  if (model.empty) return model.summary;
  return html`${model.day.parts.map((p, i) => html`${i ? ' · ' : ''}<strong class="${p.tone === 'bad' ? 'tday-bad' : ''}">${p.strong}</strong>${p.rest}`)}`;
}

/** The v5 page head: one h1 that is the small strip line ("Today · Fri 6 Nov"), then the day line. Short on purpose: the lead card must end within 600 px of 900 (plan 5.4). */
const head = (strip, sub) => html`<header class="page-head tday-top"><h1 class="strip mono" tabindex="-1">${T.title}${strip ? ` · ${strip}` : ''}</h1>${sub ? html`<p class="page-sub">${sub}</p>` : ''}</header>`;

function heroPoster(hero) {
  if (!hero.video) return poster({ video: { short: T.hero.none.poster, hook: T.hero.none.posterHook, style: 'neo' }, size: 'lg' });
  return poster({ video: { title: shortTitle(hero.video.title), short: shortTitle(hero.video.title) }, size: 'lg' });
}

function lead(model, published) {
  const hero = model.hero;
  if (published) {
    return publishedMoment({ video: { title: published.title, short: shortTitle(published.title), poster: poster({ video: { short: shortTitle(published.title) }, size: 'lg' }) }, platforms: published.platforms, next: published.next });
  }
  return nextActionCard({
    marker: hero.marker, title: hero.title, accentWord: hero.accent, contextHtml: hero.context, facts: hero.facts,
    primary: hero.primary, secondary: hero.secondary ?? undefined, poster: heroPoster(hero),
  });
}

function card(id, title, count, link, body) {
  const n = count == null ? '' : html`<span class="tday-n">${count}</span>`;
  const more = link ? html`<a class="tday-link" href="${link.href}">${link.label}</a>` : '';
  return html`<section class="tday-card" aria-labelledby="${id}"><div class="tday-head"><h2 class="tday-h" id="${id}">${title}${n}</h2>${more}</div>${body}</section>`;
}

function recordCard(rec) {
  if (!rec.count) return '';
  const rows = rec.items.map((v) => html`<li>${listRow({
    thumbHtml: poster({ video: { short: shortTitle(v.title) }, size: 'sm' }), title: v.title,
    metaHtml: html`${tag({ stage: 'record' })} <span>${v.reason || T.record.waiting}</span>`,
    button: { label: T.record.open, href: `#/videos/${encodeURIComponent(v.id)}` },
  })}</li>`);
  const more = rec.more ? html`<p class="tday-more small">${fmt(T.record.more, { n: rec.more })}</p>` : '';
  return card('h-rec', T.record.title, rec.count, { href: '#/videos?stage=record', label: T.record.all }, html`<ul class="tday-rows">${rows}</ul>${more}`);
}

/** Ready and coming up: every approved video waiting for his publish tap (newest first) and every scheduled one (soonest first). */
function queueCard(queue) {
  if (!queue || (!queue.ready.count && !queue.upcoming.count)) return '';
  // One ready video and nothing scheduled: the lead card above already shows exactly that video, so this card would only repeat it
  if (queue.ready.count === 1 && !queue.upcoming.count) return '';
  const href = (id) => `#/videos/${encodeURIComponent(id)}`;
  const readyRows = queue.ready.items.map((v) => html`<li>${listRow({
    thumbHtml: poster({ video: { short: shortTitle(v.title) }, size: 'sm' }), title: v.title,
    metaHtml: html`${tag({ stage: 'ready' })} <span>${v.next ? `${T.queue.next} · ` : ''}${fmt(T.queue.approved, { ago: v.since })}</span>`,
    button: { label: T.queue.publish, href: href(v.id) },
  })}</li>`);
  const upcomingRows = queue.upcoming.items.map((v) => html`<li>${listRow({
    thumbHtml: poster({ video: { short: shortTitle(v.title) }, size: 'sm' }), title: v.title,
    metaHtml: html`${tag({ stage: 'scheduled' })} <span>${fmt(T.queue.goesOut, { when: v.when })}</span>`,
    button: { label: T.queue.open, href: href(v.id) },
  })}</li>`);
  const group = (title, rows, more) => (rows.length ? html`<p class="tday-plan-t">${title}</p><ul class="tday-rows">${rows}</ul>${more ? html`<p class="tday-more small">${fmt(T.queue.more, { n: more })}</p>` : ''}` : '');
  return card('h-queue', T.queue.title, queue.ready.count + queue.upcoming.count, { href: '#/videos?stage=ready', label: T.queue.allReady },
    html`${group(T.queue.readyHeading, readyRows, queue.ready.more)}${group(T.queue.upcomingHeading, upcomingRows, queue.upcoming.more)}`);
}

function workingCard(list) {
  if (!list.length) return '';
  const rows = list.map((v) => html`<li>${videoRow({ video: { id: v.id, title: v.title, short: shortTitle(v.title), stage: v.stage } })}</li>`);
  return card('h-work', T.working.title, list.length, { href: '#/videos', label: T.working.all }, html`<ul class="tday-rows">${rows}</ul>`);
}

function planCard(plan) {
  if (!plan.length) return '';
  const rows = plan.map((s) => html`<li class="tday-plan"><p class="tday-plan-t">${s.title}</p>${s.lines.map((l) => html`<p class="small">${l}</p>`)}${s.href ? html`<a class="small" href="${s.href}">${T.plan.open}</a>` : ''}</li>`);
  return card('h-plan', T.plan.title, null, null, html`<ul class="tday-rows">${rows}</ul>`);
}

function mineCard(mine) {
  if (!mine.length) return '';
  const rows = mine.map((v) => html`<li class="tday-mine"><p class="row-t">${v.title}</p><p class="row-s small">${v.chips.length ? v.chips.map((c) => `${c.platform} ${c.views || '—'}`).join(' · ') : T.mine.noViews}${v.when ? ` · ${v.when}` : ''}</p></li>`);
  return card('h-mine', T.mine.title, null, { href: '#/stats', label: T.mine.numbers }, html`<ul class="tday-rows">${rows}</ul>`);
}

/** The result of the last action, written on the page (the live regions are for screen readers only): an error box, or a plain line. */
function statusLine(status) {
  if (!status) return '';
  if (status.tone === 'error') return html`<div class="errbox" data-slot="status" data-tone="error">${icon('alert')}<p class="errbox-what">${status.text}</p></div>`;
  return html`<p class="tday-status" data-slot="status" data-tone="ok">${status.text}</p>`;
}

/** The whole page body. `ui` = { published: { title, platforms, next } | null, flash: { <stage>: true }, status: { tone: 'ok' | 'error', text } | null }. */
export function todayHtml(model, ui = {}) {
  return html`${head(model.strip, dayLine(model))}${statusLine(ui.status)}<div class="tday-stack">${problemsBand({ rows: model.problems, jobsLine: model.jobsLine })}${lead(model, ui.published)}${filmStrip({ counts: model.film.counts, needsYou: model.film.needsYou, flash: ui.flash ?? {} })}${queueCard(model.queue)}<div class="tday-grid"><div class="tday-col">${recordCard(model.record)}${workingCard(model.working)}</div><div class="tday-col">${planCard(model.plan)}${mineCard(model.mine)}</div></div></div>`;
}

export function errorHtml(what) {
  return html`${head('', '')}<div class="tday-stack"><div class="errbox">${icon('alert')}<p class="errbox-what">${what}</p><div class="errbox-act"><button class="btn btn-primary" type="button" data-action="retry">${icon('refresh')}${T.retry}</button><a class="btn btn-quiet" href="#/settings/system">${T.openSystem}</a></div></div></div>`;
}

// ---------- repaint ----------
const band = (root) => root.querySelector('#pband');

/** Writes the page into `root` and keeps what he had open: the band's Details / Show all, and the focused button. */
export function paint(root, markup, { prevCounts = null, counts = null } = {}) {
  const old = band(root);
  const wasOpen = old?.getAttribute('data-open') === 'true';
  const wasAll = old?.getAttribute('data-all') === 'true';
  const focused = root.contains(root.ownerDocument?.activeElement) ? root.ownerDocument.activeElement.getAttribute?.('data-action') : null;
  root.innerHTML = String(markup);
  if (wasOpen) { const b = root.querySelector('[data-action="pband-details"]'); if (b) togglePbandDetails(b); }
  if (wasAll) { const b = root.querySelector('[data-action="pband-all"]'); if (b) togglePbandAll(b); }
  if (focused) root.querySelector(`[data-action="${focused}"]`)?.focus({ preventScroll: true });
  if (counts) runFilmCounts(root, prevCounts, counts);
}

/** Stages whose number changed since the last paint (they flash once). */
export function changedStages(prev, next) {
  if (!prev) return {};
  return Object.fromEntries(Object.keys(next).filter((k) => prev[k] !== next[k]).map((k) => [k, true]));
}

/**
 * One click listener for the page: the band's two toggles and every [data-action] of the page.
 * `actions` = { <name>: (button) => void | Promise }; a failing action is handed to `onError`. A second click while one runs is ignored.
 */
export function bindToday(root, actions, onError) {
  bindProblemsBand(root);
  let busy = false;
  root.addEventListener('click', async (ev) => {
    const el = ev.target?.closest?.('[data-action]');
    const name = el?.getAttribute('data-action');
    if (!el || !actions[name]) return;
    if (el.getAttribute('aria-disabled') === 'true') { ev.preventDefault(); return; } // an unavailable button (it names its reason) does nothing
    const link = el.tagName === 'A' && el.getAttribute('href');
    if (link && name !== 'ackpub') return; // a real link: the browser goes there
    if (!link) ev.preventDefault(); // ackpub on a link: the action runs and the browser still goes to the next video
    if (busy) return;
    busy = true;
    el.setAttribute('aria-busy', 'true');
    try { await actions[name](el); } catch (err) { onError(err); } finally { busy = false; el.removeAttribute?.('aria-busy'); }
  });
}
