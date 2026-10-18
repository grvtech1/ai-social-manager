// "Feedback on this video": a rating and his own words, kept for learning (src/learning). His words stay on this
// PC: the app sorts them itself, asks with chips when unsure, and a rule it suggests does nothing until he says yes.
import { api, act, html, modal, mount, toast, fmtDate } from '../lib.js';

const RATE = [['up', '👍', 'Achha'], ['meh', '😐', 'Theek-thaak'], ['down', '👎', 'Pasand nahi']];
const EMOJI = Object.fromEntries(RATE.map(([k, e]) => [k, e]));

/** The feedback dialog for one video. */
export function openFeedback(item) {
  modal(`Feedback: ${item.title}`, html`
    <p class="small muted">Jo laga woh apne shabdon mein likho. Ye kisi AI ko nahi jaata (app ke database aur uske backup mein rehta hai). App khud samjhega, na samjhe to poochhega.</p>
    <div class="seg" role="group" aria-label="Rating">${RATE.map(([k, e, label]) => html`<button type="button" data-rate="${k}" aria-pressed="false" title="${label}">${e} ${label}</button>`)}</div>
    <label class="field"><span>Kya laga?</span><textarea data-fb-text maxlength="2000" rows="3" placeholder="Jaise: speed thodi off lagi, ya tip form wala hissa gayab hai"></textarea></label>
    <div class="row"><button class="btn primary" data-fb-send type="button">Bhejo</button></div>
    <div data-fb-result></div>
    <h3>Is video par pehle</h3><div data-fb-list><p class="muted small">…</p></div>`.toString(), { wide: true, onMount: (root) => setup(root, item) });
}

function setup(root, item) {
  let rating = null;
  let labels = {};
  const $ = (sel) => root.querySelector(sel);
  root.querySelectorAll('[data-rate]').forEach((b) => {
    b.onclick = () => {
      rating = rating === b.dataset.rate ? null : b.dataset.rate;
      root.querySelectorAll('[data-rate]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.rate === rating)));
    };
  });
  const tagList = (tags) => (tags.length ? html`<p class="small">Samjha: ${tags.map((t) => html`<span class="badge info">${labels[t.tag] ?? t.tag}</span> `)}</p>` : '');
  const showResult = (r) => {
    const fb = r.feedback;
    mount($('[data-fb-result]'), html`<div class="card">
      ${tagList(fb.tags.filter((t) => t.tag !== 'pace_unsure'))}
      ${r.ask ? html`<p class="small"><strong>${r.ask.question}</strong></p><div class="row">${r.ask.chips.map((c) => html`<button class="btn sm" type="button" data-pick="${c.tag}">${c.label}</button>`)}</div>` : ''}
      ${r.suggestions?.length ? html`<p class="small muted">Aage bhi aisa hi chahiye? Rule tabhi chalega jab aap haan bolo, aur kabhi bhi wapas le sakte ho.</p>${r.suggestions.map((s) => html`<div class="row small"><span>${s.text}</span><button class="btn sm" type="button" data-rule="${s.key}">Haan, ye rule rakho</button></div>`)}` : ''}
    </div>`);
    $('[data-fb-result]').querySelectorAll('[data-pick]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        showResult({ ...(await api('POST', `/api/feedback/${fb.id}/pick`, { tag: b.dataset.pick })), ask: null });
        await loadList();
      }, 'Yaad rakh liya');
    });
    $('[data-fb-result]').querySelectorAll('[data-rule]').forEach((b) => {
      // The button stays off once the rule is kept (act() turns its own button back on when it finishes).
      b.onclick = async () => {
        b.disabled = true;
        const kept = await act(null, async () => {
          await api('POST', `/api/learning/rules/${encodeURIComponent(b.dataset.rule)}/confirm`);
          return true;
        }, 'Rule rakh liya: Reports & learning → Rules mein dikhega');
        if (kept) b.textContent = 'Rule chal raha hai';
        else b.disabled = false;
      };
    });
  };
  const loadList = async () => {
    const d = await api('GET', `/api/content/${item.id}/feedback`);
    labels = d.tags ?? {};
    const mine = d.feedback.filter((f) => f.text || f.rating);
    mount($('[data-fb-list]'), mine.length ? html`${mine.slice(0, 20).map((f) => html`<div class="qc-item"><span>${f.rating ? EMOJI[f.rating] : ''}</span><div><div class="small">${f.text ?? ''}</div><div class="help">${fmtDate(f.created_at)} · ${f.source}${f.tags.length ? ' · ' : ''}${f.tags.map((t) => labels[t.tag] ?? t.tag).join(', ')}</div></div></div>`)}` : html`<p class="muted small">Abhi tak kuch nahi.</p>`);
  };
  $('[data-fb-send]').onclick = (e) => act(e.currentTarget, async () => {
    const text = $('[data-fb-text]').value.trim();
    if (!rating && !text) {
      toast('Ek rating ya kuch shabd likho', 'bad');
      return;
    }
    const r = await api('POST', `/api/content/${item.id}/feedback`, { rating, text: text || null });
    showResult(r);
    $('[data-fb-text]').value = '';
    await loadList();
  }, 'Feedback rakh liya');
  loadList().catch((err) => mount($('[data-fb-list]'), html`<p class="small text-bad">Could not load: ${err.message}</p>`));
}
