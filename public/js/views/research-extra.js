// Research → Idea inbox and Competitor watch tabs.
import { api, act, html, mount, badge, fmtDate, modal, num } from '../lib.js';
import { openAiCompare } from './ai-compare.js';

export async function inboxView(body) {
  const d = await api('GET', '/api/ideas/drafts');
  mount(body, html`
    <div class="card"><div class="spread"><div><h2>Idea inbox</h2>
      <p class="small">Every Monday, when fewer than 10 unplanned ideas remain, the AI drafts new ones <strong>only from evidence the research run stored</strong>. Each factual claim must quote that evidence word for word; the quote is matched against the stored text and re-checked on the live page. Nothing reaches the calendar until you approve it.</p>
      <p class="small muted">Unplanned ideas: <strong>${d.pool}</strong> · your approved ideas: ${d.custom}</p></div>
      <div class="row"><button class="btn primary" data-refill type="button">Draft ideas now</button><button class="btn" data-manual type="button">Add an idea (JSON)</button><button class="btn" data-compare type="button" title="One idea sent to each free AI that has a key (Gemini, OpenRouter, and Groq or Cloudflare when their keys are saved), name hidden — the better result goes to inbox">AI compare: 1 idea</button></div></div></div>
    ${d.drafts.length ? d.drafts.map((x) => html`<div class="card idea-card">
      <div class="spread"><div><strong>${x.idea.title}</strong> ${badge(x.status === 'pending' ? 'pass' : 'warn', x.status === 'pending' ? 'verified' : 'needs fixing')} <span class="badge">${x.idea.series}</span> <span class="muted small">${fmtDate(x.created_at)}</span></div>
        <div class="row">${x.status === 'pending' ? html`<button class="btn sm primary" data-approve="${x.id}" type="button">Approve</button>` : ''}<button class="btn sm" data-edit="${x.id}" type="button">Edit &amp; re-check</button><button class="btn sm ghost" data-reject="${x.id}" type="button">Reject</button></div></div>
      <p class="small">${x.idea.question} → <em>${x.idea.takeaway}</em></p>
      <p class="small">Hook: “${x.idea.hooks[x.idea.recommendedHook]?.text ?? ''}”</p>
      ${x.verification.claims?.length ? html`<table><tbody>${x.verification.claims.map((c) => html`<tr><td class="small nowrap">${c.id}</td><td class="small">${x.idea.claims.find((k) => k.id === c.id)?.text ?? ''}</td><td class="small">${badge(c.ok ? 'pass' : 'fail', c.ok ? 'ok' : 'blocked')} ${c.note}</td></tr>`)}</tbody></table>` : ''}
      ${x.verification.problems?.length ? html`<div class="alert warn"><span>${x.verification.problems.join(' · ')}</span></div>` : ''}
    </div>`) : html`<div class="empty">No drafts waiting. ${d.pool >= 10 ? 'The idea pool is healthy.' : 'Use “Draft ideas now” (needs an AI provider and some research evidence).'}</div>`}`);
  const redraw = () => inboxView(body);
  body.querySelector('[data-refill]').onclick = (e) => act(e.target, () => api('POST', '/api/ideas/refill'), 'Drafting in the background — refresh this tab in a minute.');
  body.querySelector('[data-manual]').onclick = () => ideaEditor(null, null, redraw);
  body.querySelector('[data-compare]').onclick = (e) => act(e.target, () => openAiCompare({ task: 'ideas', onPicked: () => redraw() }));
  body.querySelectorAll('[data-approve]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('POST', `/api/ideas/drafts/${b.dataset.approve}/approve`);
      await redraw();
    }, 'Added to your ideas — the calendar can use it now');
  });
  body.querySelectorAll('[data-reject]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('POST', `/api/ideas/drafts/${b.dataset.reject}/reject`);
      await redraw();
    }, 'Rejected');
  });
  body.querySelectorAll('[data-edit]').forEach((b) => {
    b.onclick = () => ideaEditor(b.dataset.edit, d.drafts.find((x) => x.id === b.dataset.edit).idea, redraw);
  });
}

function ideaEditor(draftId, idea, done) {
  const template = idea ?? { title: '', series: 'ai-in-30', pillar: 'tutorial', kind: 'evergreen', audience: '', problem: '', question: '', takeaway: '', durationSeconds: 40, viewerAction: 'save', demoRequired: false, cover: '', hooks: [{ text: '', angle: 'question', rationale: '' }, { text: '', angle: 'contrast', rationale: '' }, { text: '', angle: 'outcome', rationale: '' }], recommendedHook: 0, scenes: [{ role: 'context', narration: '', visual: { type: 'title', headline: '' } }], claims: [], sources: [], cta: { text: 'Save this for later.', action: 'save' }, demoInstructions: [], tags: [], hashtags: [] };
  const close = modal(draftId ? 'Edit idea and re-check' : 'Add an idea', html`
    <p class="small">Same shape as <code>config/idea-bank.json</code>. Facts need a claim with a source (<code>sources[].url</code>); advice needs none. Saving builds a test video package and runs the quality checks — it is added only if they pass.</p>
    <textarea id="idea-json" rows="22" spellcheck="false">${JSON.stringify(template, null, 2)}</textarea>
    <button class="btn primary" data-save type="button">Check &amp; add</button><div id="idea-err"></div>`.toString(), {
    wide: true,
    onMount: (m) => {
      m.querySelector('[data-save]').onclick = (e) => act(e.target, async () => {
        let parsed;
        try {
          parsed = JSON.parse(m.querySelector('#idea-json').value);
        } catch (err) {
          throw new Error(`Invalid JSON: ${err.message}`);
        }
        await api('POST', '/api/ideas', { idea: parsed, draftId });
        close();
        await done();
      }, 'Idea added');
    },
  });
}

export async function competitorView(body) {
  const d = await api('GET', '/api/competitors');
  mount(body, html`
    <div class="card"><div class="spread"><div><h2>Competitor watch</h2>
      <p class="small">Recent uploads from the channels in Setup → Advanced → "Competitor references" (one per line: <code>@handle</code>, a <code>UC…</code> channel ID or a channel URL), ranked by views per day. <strong>Outlier</strong> = 3× that channel's usual pace: a sign the question resonates. Use it for <em>what</em> people want — never copy a script or visuals.</p>
      ${d.keyConfigured ? '' : html`<div class="alert info"><span>Needs a free YouTube Data API key: Google Cloud Console → enable "YouTube Data API v3" → Credentials → API key. Paste it in Setup → Secrets.</span></div>`}</div>
      <button class="btn" data-refresh type="button" ${d.keyConfigured ? '' : 'disabled'}>Refresh now</button></div></div>
    ${d.videos.length ? html`<div class="table-wrap"><table><thead><tr><th>Video</th><th>Channel</th><th class="num">Views</th><th class="num">Per day</th><th>Published</th><th></th></tr></thead><tbody>
      ${d.videos.map((v) => html`<tr><td><a href="${v.url}" target="_blank" rel="noopener noreferrer">${v.title}</a> ${v.outlier ? badge('pass', 'outlier') : ''}</td><td class="small">${v.channel}</td><td class="num">${num(v.views)}</td><td class="num">${num(v.viewsPerDay)}</td><td class="small nowrap">${fmtDate(v.published_at, false)}</td><td><button class="btn sm" data-topic="${v.video_id}" type="button">Make my version</button></td></tr>`)}
    </tbody></table></div>` : html`<div class="empty">${d.channels.length ? 'No videos fetched yet.' : 'Add competitor channels in Setup → Advanced → "Competitor references" first.'}</div>`}`);
  body.querySelector('[data-refresh]').onclick = (e) => act(e.target, () => api('POST', '/api/competitors/refresh'), 'Refreshing in the background — reopen this tab in a minute.');
  body.querySelectorAll('[data-topic]').forEach((b) => {
    b.onclick = () => act(b, () => api('POST', `/api/competitors/${b.dataset.topic}/topic`), 'Added to Ranked topics as your own angle');
  });
}
