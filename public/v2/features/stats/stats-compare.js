import { html, api as defaultApi } from '../../core/dom.js';
import { STRINGS as S } from '../../strings/en.js';
import { failText } from '../../core/request.js';

const T = S.stats.compare;
const PATH = '/api/analytics/compare';
const HOUR_LABELS = new Map([[24, '24 hours'], [72, '72 hours'], [168, '7 days']]);
const METRICS = {
  youtube: [
    ['shownInFeed', 'Shown in feed'], ['stayedToWatchPct', 'Stayed to watch', '%'],
    ['engagedViews', 'Engaged views'], ['views', 'Views'],
    ['averageViewDuration', 'Average watch', ' s'], ['averageViewPercentage', 'Average viewed', '%'], ['shares', 'Shares'],
  ],
  instagram: [
    ['reach', 'Accounts reached'], ['reels_skip_rate', 'Skipped in 3 s', '%'],
    ['ig_reels_avg_watch_time', 'Average watch', ' s', 1000], ['views', 'Views'], ['shares', 'Shares'], ['saved', 'Saves'],
  ],
};
const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const postLabel = post => {
  const date = new Date(post.publishedAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const trial = post.trial ? ` · ${T.trial}` : '';
  return `${date} · ${post.title}${trial}`;
};

function valueCell(reading, suffix = '', divisor = 1) {
  if (!reading) return html`<td class="st-compare-missing">${T.missing}</td>`;
  return html`<td><b>${number(reading.value / divisor)}${suffix}</b><small>${number(reading.ageHours)} h · ${reading.source === 'manual_form' ? T.entered : T.recorded}</small></td>`;
}

function entryForm(post, side) {
  const selected = post.currentHours ?? post.availableHours.at(-1);
  if (!selected) return html`<div class="st-compare-entry"><strong>${side === 'a' ? T.a : T.b}</strong><p class="st-note">${T.notDue}</p></div>`;
  const historical = selected !== post.currentHours;
  const fields = post.platform === 'youtube'
    ? [['shownInFeed', T.shown, 10000000000, 1], ['stayedPct', T.stayed, 100, 'any']]
    : [['skipRate', T.skip, 100, 'any']];
  return html`<form data-compare-metric="${side}" class="st-compare-entry">
    <strong>${side === 'a' ? T.a : T.b}</strong>
    <label>${T.checkIn}<select name="hours">
      ${post.availableHours.map(hours => html`<option value="${hours}" ${hours === selected ? 'selected' : ''}>${HOUR_LABELS.get(hours)}</option>`)}
    </select></label>
    <label data-reading-age ${historical ? '' : 'hidden'}>${T.readingAge}
      <input type="number" name="readingAgeHours" min="0" step="any" inputmode="decimal" ${historical ? 'required' : 'disabled'}>
      <small>${T.readingHelp}</small>
    </label>
    ${fields.map(([name, label, max, step]) => html`<label>${label}
      <input type="number" min="0" max="${max}" step="${step}" name="${name}"></label>`)}
    <button type="submit">${T.save}</button>
  </form>`;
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

function tablesHtml(platform, checkIns) {
  return checkIns.map(({ hours, a: first, b: second }) => html`
      <table class="st-compare-table"><caption>${HOUR_LABELS.get(hours)}</caption>
        <thead><tr><th scope="col">${T.metric}</th><th scope="col">${T.a}</th><th scope="col">${T.b}</th></tr></thead>
        <tbody>${METRICS[platform].map(([key, label, suffix, divisor]) => html`<tr>
          <th scope="row">${label}</th>${valueCell(first[key], suffix, divisor)}${valueCell(second[key], suffix, divisor)}
        </tr>`)}</tbody>
      </table>`);
}

export function mountComparison(box, { api = defaultApi, signal, say = () => {} } = {}) {
  const draw = markup => { if (!signal?.aborted) box.innerHTML = String(markup); };
  draw(html`<section class="st-card" aria-labelledby="st-compare-title">
    <h2 class="st-h" id="st-compare-title">${T.title}</h2>
    <p class="st-note">${T.about}</p>
    <div class="st-compare-pickers">
      <label>${T.platform}<select name="compare-platform"><option value="youtube">YouTube</option><option value="instagram">Instagram</option></select></label>
      <label>${T.a}<select name="compare-a" disabled></select></label>
      <label>${T.b}<select name="compare-b" disabled></select></label>
    </div>
    <p class="st-note" data-compare-status></p>
    <button type="button" data-compare-retry hidden>${T.retry}</button>
    <div data-comparison></div>
  </section>`);
  if (signal?.aborted) return;
  const platform = box.querySelector('[name="compare-platform"]');
  const a = box.querySelector('[name="compare-a"]');
  const b = box.querySelector('[name="compare-b"]');
  const notice = box.querySelector('[data-compare-status]');
  const retry = box.querySelector('[data-compare-retry]');
  const result = box.querySelector('[data-comparison]');
  let posts = null;
  let active = null;
  let request = 0;
  let saving = false;

  function announce(text, canRetry = false) {
    notice.textContent = text;
    retry.hidden = !canRetry;
    if (text) say(canRetry ? 'assertive' : 'polite', text);
  }
  function choose(select, other) {
    const prior = select.value;
    const options = posts.filter(post => post.platform === platform.value && post.id !== other.value);
    select.replaceChildren(new Option(T.choose, ''), ...options.map(post => new Option(postLabel(post), post.id)));
    if (options.some(post => post.id === prior)) select.value = prior;
    select.disabled = options.length === 0;
  }
  async function loadPair({ afterSave = false } = {}) {
    const token = ++request;
    if (!afterSave) {
      active = null;
      result.replaceChildren();
    }
    if (!a.value || !b.value) { announce(T.pickTwo); return; }
    announce(T.loading);
    try {
      const next = await api('GET', `${PATH}?${new URLSearchParams({ a: a.value, b: b.value })}`);
      if (signal?.aborted || token !== request) return;
      if (afterSave) {
        result.querySelector('.st-compare-windows').innerHTML = String(html`${tablesHtml(next.a.platform, next.checkIns)}`);
      } else {
        active = next;
        result.innerHTML = String(comparisonHtml(next));
      }
      announce(afterSave ? T.saved : '');
      if (afterSave) notice.focus({ preventScroll: true });
    } catch (error) {
      if (!signal?.aborted && token === request) announce(failText(error, afterSave ? T.refreshFailed : T.failed), true);
    }
  }
  async function loadPosts() {
    announce(T.loading);
    try {
      const data = await api('GET', PATH);
      if (signal?.aborted) return;
      posts = data.posts;
      if (!posts.some(post => post.platform === 'youtube') && posts.some(post => post.platform === 'instagram')) platform.value = 'instagram';
      choose(a, b);
      choose(b, a);
      announce(posts.length ? T.pickTwo : T.empty);
    } catch (error) {
      if (!signal?.aborted) announce(failText(error, T.failed), true);
    }
  }
  notice.tabIndex = -1;
  platform.addEventListener('change', () => {
    if (!posts) return;
    a.value = '';
    b.value = '';
    choose(a, b);
    choose(b, a);
    loadPair();
  }, { signal });
  a.addEventListener('change', () => { if (posts) { choose(b, a); loadPair(); } }, { signal });
  b.addEventListener('change', () => { if (posts) { choose(a, b); loadPair(); } }, { signal });
  retry.addEventListener('click', () => posts ? loadPair({ afterSave: Boolean(active) }) : loadPosts(), { signal });
  result.addEventListener('change', event => {
    if (event.target.name !== 'hours') return;
    const form = event.target.form;
    const post = active?.[form.dataset.compareMetric];
    if (!post) return;
    const historical = Number(event.target.value) !== post.currentHours;
    const age = form.elements.readingAgeHours;
    age.value = '';
    age.required = historical;
    age.disabled = !historical;
    age.closest('[data-reading-age]').hidden = !historical;
  }, { signal });
  result.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    const post = active?.[form.dataset.compareMetric];
    if (!post || saving) return;
    const { hours, readingAgeHours, ...values } = Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ''));
    const body = { hours: Number(hours), values };
    if (readingAgeHours !== undefined) body.readingAgeHours = Number(readingAgeHours);
    if (!Object.keys(values).length) { announce(T.blank); return; }
    const token = request;
    const buttons = [...result.querySelectorAll('button[type="submit"]')];
    saving = true;
    buttons.forEach(button => { button.disabled = true; });
    try {
      await api('POST', `${PATH}/${encodeURIComponent(post.id)}/numbers`, body);
      if (!signal?.aborted && request === token) {
        if (form.elements.hours.value === hours && (form.elements.readingAgeHours.value || undefined) === readingAgeHours) {
          for (const [name, value] of Object.entries(values)) {
            if (form.elements[name].value === value) form.elements[name].value = '';
          }
        }
        await loadPair({ afterSave: true });
      }
    } catch (error) {
      if (!signal?.aborted && request === token) announce(failText(error, T.saveFailed));
    } finally {
      saving = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  }, { signal });
  loadPosts();
}
