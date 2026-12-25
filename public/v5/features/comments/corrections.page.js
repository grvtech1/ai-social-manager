// App v5 Comments, tool "Corrections": write down what was wrong, see the videos that say it, copy the short correction, move it on.
// The app only writes it down here (POST /api/corrections): nothing on YouTube or Instagram is changed.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { correctionOf, STEPS } from './corrections.model.js';

const F = COM.fix;
export const title = F.title;
export const lead = F.lead;

/** The viewer's own words, shown as theirs. What is true is his to write. */
export const quoteView = (text) => html`<figure class="cm-fix-quote"><figcaption>${F.theySaid}</figcaption><blockquote>${text}</blockquote></figure>`;

export const formView = () => html`<form class="cm-form cm-slip-form" id="cm-fix">
  <div id="cm-fix-quote-slot"></div>
  <label class="cm-field">${F.wrong}<textarea name="claimText" rows="2" maxlength="300"></textarea></label>
  <label class="cm-field">${F.truth}<textarea name="reason" rows="3" maxlength="600"></textarea></label>
  <button type="submit" class="btn y cm-main">${F.add}</button><div id="cm-fix-out"></div></form><div id="cm-fix-list"><p class="cm-hint">${F.loading}</p></div>`;

const copyRow = (c, t) => html`<li><h4>${t.label}</h4><p class="cm-copytext">${t.text}</p>${t.note ? html`<p class="cm-hint">${t.note}</p>` : ''}
  <button type="button" class="btn" data-copy="${c.id}" data-key="${t.key}" aria-label="${fmt(F.copyLabel, { what: t.label })}">${F.copy}</button></li>`;

const videoRow = (v) => html`<li><a class="cm-link" href="#/post/${encodeURIComponent(v.id)}">${v.title}</a>
  ${v.links.map((l) => html`<a class="cm-link" href="${l.url}" target="_blank" rel="noopener noreferrer">${fmt(F.watch, { platform: COM.platform[l.platform] ?? l.platform })}</a>`)}</li>`;

export const cardView = (c) => html`<article class="cm-fix cm-fix-${c.status}">
  <p class="cm-stamp cm-s-${c.status}">${F.status[c.status]}</p>
  <h3>${c.claim}</h3><p class="cm-hint">${fmt(F.because, { why: c.reason })}</p>
  ${c.videos.length ? html`<h4>${F.videos}</h4><ul class="cm-videos">${c.videos.map(videoRow)}</ul>` : html`<p class="cm-warn">${F.noVideos}</p>`}
  ${c.advise ? html`<p class="cm-warn">${F.advice}</p>` : ''}
  ${c.videos.length ? html`<details${c.status === 'review_required' ? html` open` : ''}><summary>${F.copyHead}</summary><ul class="cm-copies">${c.texts.map((t) => copyRow(c, t))}</ul></details>` : ''}
  <p class="cm-steps">${STEPS[c.status].map(([to, label]) => html`<button type="button" class="btn" data-step="${c.id}" data-to="${to}">${label}</button>`)}</p></article>`;

export const listView = (items) => (items.length ? html`${items.map(cardView)}` : html`<p class="cm-hint">${F.none}</p>`);

export function mount(root, { api, params, say, why }) {
  let alive = true;
  let items = [];
  let busy = false;
  root.innerHTML = String(formView());
  const form = root.querySelector('#cm-fix');
  const out = root.querySelector('#cm-fix-out');
  const list = root.querySelector('#cm-fix-list');
  const note = (markup) => { out.innerHTML = String(markup); say(out.textContent.trim()); };
  const bad = (words) => note(html`<p class="cm-bad" role="alert">${words}</p>`);

  async function read() {
    try {
      const rows = await api.corrections();
      if (!alive) return;
      items = (Array.isArray(rows) ? rows : []).map(correctionOf);
      list.innerHTML = String(listView(items));
    } catch (err) {
      if (alive) list.innerHTML = String(html`<p class="cm-bad" role="alert">${fmt(F.loadFailed, { why: why(err) })}</p>`);
    }
  }
  // Opened from a comment that says something is wrong: its words stand above the form, as a quote.
  if (params?.id) {
    api.list().then((rows) => {
      const found = Array.isArray(rows) ? rows.find((r) => r.id === params.id) : null;
      if (alive && found) root.querySelector('#cm-fix-quote-slot').innerHTML = String(quoteView(String(found.text).slice(0, 600)));
    }, () => {});
  }
  read();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const claim = form.elements.claimText.value.trim();
    const reason = form.elements.reason.value.trim();
    if (!claim || !reason) { bad(F.need); form.elements[claim ? 'reason' : 'claimText'].focus(); return; }
    if (busy) return;
    busy = true;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = F.adding;
    try {
      await api.addCorrection(claim, reason);
      if (!alive) return;
      form.reset();
      note(html`<p class="cm-ok">${F.added}</p>`);
      await read();
    } catch (err) {
      if (alive) bad(fmt(F.failed, { why: why(err) }));
    }
    busy = false;
    button.disabled = false;
    button.textContent = F.add;
  });

  list.addEventListener('click', async (ev) => {
    const copy = ev.target.closest('[data-copy]');
    if (copy) {
      const text = items.find((c) => c.id === copy.dataset.copy)?.texts.find((t) => t.key === copy.dataset.key);
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text.text);
        note(html`<p class="cm-ok">${fmt(F.copied, { what: text.label })}</p>`);
        copy.textContent = fmt(F.copied, { what: text.label });
      } catch {
        bad(COM.said.copyFailed);
      }
      return;
    }
    const step = ev.target.closest('[data-step]');
    if (!step || busy) return;
    busy = true;
    step.disabled = true;
    try {
      await api.setCorrection(step.dataset.step, step.dataset.to);
      note(html`<p class="cm-ok">${fmt(F.moved, { status: F.status[step.dataset.to] })}</p>`);
      await read();
    } catch (err) {
      bad(fmt(F.failed, { why: why(err) }));
      step.disabled = false;
    }
    busy = false;
  });

  return () => { alive = false; };
}
