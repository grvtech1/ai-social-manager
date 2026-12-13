import { html, api as defaultApi } from '../../core/dom.js';
import { STRINGS as S } from '../../strings/en.js';
import { failText } from '../../core/request.js';

const T = S.stats.compare;
const PATH = '/api/analytics/compare';
const PLATFORMS = ['youtube', 'instagram'];

// One table row per stored metric; its label is T.metrics[key]. divisor turns milliseconds into seconds.
const row = (key, unit = '', divisor = 1) => Object.freeze({ key, unit, divisor });
export const METRICS = Object.freeze({
  youtube: [row('shownInFeed'), row('stayedToWatchPct', T.units.percent), row('engagedViews'), row('views'),
    row('averageViewDuration', T.units.seconds), row('averageViewPercentage', T.units.percent), row('shares')],
  instagram: [row('reach'), row('reels_skip_rate', T.units.percent), row('ig_reels_avg_watch_time', T.units.seconds, 1000),
    row('views'), row('shares'), row('saved')],
});
// The numbers you can type per platform (the server accepts exactly these keys).
const ENTRY = Object.freeze({
  youtube: [{ name: 'shownInFeed', label: T.shown, max: 10_000_000_000, step: 1 }, { name: 'stayedPct', label: T.stayed, max: 100, step: 'any' }],
  instagram: [{ name: 'skipRate', label: T.skip, max: 100, step: 'any' }],
});

// Formatters are built once: Intl objects are costly to create on every cell.
const NUMBER = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const WHEN = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const hoursLabel = hours => T.hours[hours] ?? T.ageShort.replace('{hours}', NUMBER.format(hours));
// Intl.DateTimeFormat throws on a bad date (toLocaleDateString said "Invalid Date"): leave the date out instead.
const dateOf = iso => (Number.isFinite(Date.parse(iso)) ? WHEN.format(new Date(iso)) : '');
const postLabel = post => [dateOf(post.publishedAt), post.title, post.trial ? T.trial : ''].filter(Boolean).join(' · ');
const sideName = side => (side === 'a' ? T.a : T.b);

function valueCell(reading, { unit, divisor }) {
  if (!reading) return html`<td class="st-compare-missing">${T.missing}</td>`;
  const age = T.ageShort.replace('{hours}', NUMBER.format(reading.ageHours));
  return html`<td><b>${NUMBER.format(reading.value / divisor)}${unit}</b><small>${age} · ${reading.source === 'manual_form' ? T.entered : T.recorded}</small></td>`;
}

function entryForm(post, side) {
  const selected = post.currentHours ?? post.availableHours.at(-1);
  if (!selected) return html`<div class="st-compare-entry"><strong>${sideName(side)}</strong><p class="st-note">${T.notDue}</p></div>`;
  const historical = selected !== post.currentHours;
  return html`<form data-compare-metric="${side}" class="st-compare-entry">
    <strong>${sideName(side)}</strong>
    <label>${T.checkIn}<select name="hours">
      ${post.availableHours.map(hours => html`<option value="${hours}" ${hours === selected ? 'selected' : ''}>${hoursLabel(hours)}</option>`)}
    </select></label>
    <label data-reading-age ${historical ? '' : 'hidden'}>${T.readingAge}
      <input type="number" name="readingAgeHours" min="0" step="any" inputmode="decimal" ${historical ? 'required' : 'disabled'}>
      <small>${T.readingHelp}</small>
    </label>
    ${ENTRY[post.platform].map(({ name, label, max, step }) => html`<label>${label}
      <input type="number" min="0" max="${max}" step="${step}" name="${name}"></label>`)}
    <button type="submit">${T.save}</button>
  </form>`;
}

function tablesHtml(platform, checkIns) {
  return checkIns.map(({ hours, a: first, b: second }) => html`
      <table class="st-compare-table"><caption>${hoursLabel(hours)}</caption>
        <thead><tr><th scope="col">${T.metric}</th><th scope="col">${T.a}</th><th scope="col">${T.b}</th></tr></thead>
        <tbody>${METRICS[platform].map(metric => html`<tr>
          <th scope="row">${T.metrics[metric.key]}</th>${valueCell(first[metric.key], metric)}${valueCell(second[metric.key], metric)}
        </tr>`)}</tbody>
      </table>`);
}

export function comparisonHtml({ a, b, checkIns }) {
  const audience = a.trial && b.trial ? T.bothTrials : a.trial || b.trial ? T.audience : '';
  return html`${audience ? html`<p class="st-note">${audience}</p>` : ''}
    <section class="st-compare-check-in" aria-labelledby="st-compare-entry-title">
      <h3 id="st-compare-entry-title">${T.enterNumbers}</h3>
      <p class="st-note">${T.entryHelp} <a href="#/stats?tab=more">${T.more}</a></p>
      <div class="st-compare-pickers st-compare-entry-pair">${entryForm(a, 'a')}${entryForm(b, 'b')}</div>
    </section>
    <div class="st-compare-windows">${tablesHtml(a.platform, checkIns)}</div>`;
}

function shellHtml() {
  return html`<section class="st-card" aria-labelledby="st-compare-title">
    <h2 class="st-h" id="st-compare-title">${T.title}</h2>
    <p class="st-note">${T.about}</p>
    <div class="st-compare-pickers">
      <label>${T.platform}<select name="compare-platform">${PLATFORMS.map(p => html`<option value="${p}">${T.platforms[p]}</option>`)}</select></label>
      <label>${T.a}<select name="compare-a" disabled></select></label>
      <label>${T.b}<select name="compare-b" disabled></select></label>
    </div>
    <p class="st-note" data-compare-status tabindex="-1"></p>
    <button type="button" data-compare-retry hidden>${T.retry}</button>
    <div data-comparison></div>
  </section>`;
}

/** What a check-in form sends: blank boxes are left out; hours and the reading age go as numbers. */
export function readForm(form) {
  const { hours, readingAgeHours, ...values } = Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ''));
  const body = { hours: Number(hours), values };
  if (readingAgeHours !== undefined) body.readingAgeHours = Number(readingAgeHours);
  return { hours, readingAgeHours, values, body };
}

/** After a save, empty only the boxes still holding what was sent (anything typed meanwhile stays). */
function clearSent(form, sent) {
  const sameCheckIn = form.elements.hours.value === sent.hours && (form.elements.readingAgeHours.value || undefined) === sent.readingAgeHours;
  if (!sameCheckIn) return;
  for (const [name, value] of Object.entries(sent.values)) {
    if (form.elements[name].value === value) form.elements[name].value = '';
  }
}

/** A past check-in needs the post's age at reading time; the current one does not. */
function showReadingAge(form, historical) {
  const age = form.elements.readingAgeHours;
  age.value = '';
  age.required = historical;
  age.disabled = !historical;
  age.closest('[data-reading-age]').hidden = !historical;
}

function refsOf(box) {
  const q = selector => box.querySelector(selector);
  return {
    platform: q('[name="compare-platform"]'), a: q('[name="compare-a"]'), b: q('[name="compare-b"]'),
    notice: q('[data-compare-status]'), retry: q('[data-compare-retry]'), result: q('[data-comparison]'),
  };
}

/** The screen's shared parts: its elements, the data calls, and what it knows right now (posts, the pair shown, requests). */
function createContext(refs, { api, signal, say }) {
  const state = { posts: null, active: null, request: 0, saving: false };
  return {
    refs, api, signal, state,
    live: token => !signal?.aborted && token === state.request,
    announce(text, canRetry = false) {
      refs.notice.textContent = text;
      refs.retry.hidden = !canRetry;
      if (text) say(canRetry ? 'assertive' : 'polite', text);
    },
  };
}

function choose(ctx, select, other) {
  const prior = select.value;
  const options = ctx.state.posts.filter(post => post.platform === ctx.refs.platform.value && post.id !== other.value);
  select.replaceChildren(new Option(T.choose, ''), ...options.map(post => new Option(postLabel(post), post.id)));
  if (options.some(post => post.id === prior)) select.value = prior;
  select.disabled = options.length === 0;
}
const refill = ctx => { choose(ctx, ctx.refs.a, ctx.refs.b); choose(ctx, ctx.refs.b, ctx.refs.a); };

async function loadPair(ctx, { afterSave = false } = {}) {
  const { refs, state } = ctx;
  const token = ++state.request;
  if (!afterSave) { state.active = null; refs.result.replaceChildren(); }
  if (!refs.a.value || !refs.b.value) { ctx.announce(T.pickTwo); return; }
  ctx.announce(T.loading);
  try {
    const next = await ctx.api('GET', `${PATH}?${new URLSearchParams({ a: refs.a.value, b: refs.b.value })}`);
    if (!ctx.live(token)) return;
    if (afterSave) refs.result.querySelector('.st-compare-windows').innerHTML = String(html`${tablesHtml(next.a.platform, next.checkIns)}`);
    else { state.active = next; refs.result.innerHTML = String(comparisonHtml(next)); }
    ctx.announce(afterSave ? T.saved : '');
    if (afterSave) refs.notice.focus({ preventScroll: true });
  } catch (error) {
    if (ctx.live(token)) ctx.announce(failText(error, afterSave ? T.refreshFailed : T.failed), true);
  }
}

async function loadPosts(ctx) {
  ctx.announce(T.loading);
  try {
    const data = await ctx.api('GET', PATH);
    if (ctx.signal?.aborted) return;
    ctx.state.posts = data.posts;
    const has = platform => data.posts.some(post => post.platform === platform);
    if (!has('youtube') && has('instagram')) ctx.refs.platform.value = 'instagram';
    refill(ctx);
    ctx.announce(data.posts.length ? T.pickTwo : T.empty);
  } catch (error) {
    if (!ctx.signal?.aborted) ctx.announce(failText(error, T.failed), true);
  }
}

async function save(ctx, form) {
  const { state, refs } = ctx;
  const post = state.active?.[form.dataset.compareMetric];
  if (!post) return;
  if (state.saving) { ctx.announce(T.busy); return; }
  const sent = readForm(form);
  if (!Object.keys(sent.values).length) { ctx.announce(T.blank); return; }
  const token = state.request;
  const buttons = [...refs.result.querySelectorAll('button[type="submit"]')];
  state.saving = true;
  buttons.forEach(button => { button.disabled = true; });
  try {
    await ctx.api('POST', `${PATH}/${encodeURIComponent(post.id)}/numbers`, sent.body);
    if (ctx.live(token)) { clearSent(form, sent); await loadPair(ctx, { afterSave: true }); }
  } catch (error) {
    if (ctx.live(token)) ctx.announce(failText(error, T.saveFailed));
  } finally {
    state.saving = false;
    buttons.forEach(button => { button.disabled = false; });
  }
}

function changeHours(ctx, select) {
  const post = ctx.state.active?.[select.form.dataset.compareMetric];
  if (post) showReadingAge(select.form, Number(select.value) !== post.currentHours);
}

export function mountComparison(box, { api = defaultApi, signal, say = () => {} } = {}) {
  if (signal?.aborted) return;
  box.innerHTML = String(shellHtml());
  const refs = refsOf(box);
  const ctx = createContext(refs, { api, signal, say });
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal });
  const repick = () => { if (ctx.state.posts) { refill(ctx); loadPair(ctx); } };
  on(refs.platform, 'change', () => {
    if (!ctx.state.posts) return;
    refs.a.value = '';
    refs.b.value = '';
    repick();
  });
  on(refs.a, 'change', repick);
  on(refs.b, 'change', repick);
  on(refs.retry, 'click', () => (ctx.state.posts ? loadPair(ctx, { afterSave: Boolean(ctx.state.active) }) : loadPosts(ctx)));
  on(refs.result, 'change', event => { if (event.target.name === 'hours') changeHours(ctx, event.target); });
  on(refs.result, 'submit', event => { event.preventDefault(); save(ctx, event.target); });
  loadPosts(ctx);
}
