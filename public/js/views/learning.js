import { api, act, html, mount, badge, fmtDate, tabs, field, readForm, markdown, raw, state } from '../lib.js';

export async function render(el) {
  mount(el, html`<div class="view-head"><div><h1>Reports &amp; learning</h1><p class="muted">Weekly reports state how strong the evidence is. Patterns are saved with their evidence, and one viral post is never treated as a rule.</p></div></div><div class="tabs" id="l-tabs"></div><div id="l-body"></div>`);
  const body = el.querySelector('#l-body');
  const views = {
    async reports() {
      const reports = await api('GET', '/api/reports');
      mount(body, html`<div class="row"><button class="btn primary" data-gen>Generate this week's report</button><span class="muted small">Also generated automatically every ${state.settings?.analytics.weeklyReportDay} at ${state.settings?.analytics.weeklyReportTime}.</span></div>
        <div class="grid g2"><div class="list" id="rep-list">${reports.map((r) => html`<button class="list-item" data-rep="${r.id}" type="button"><strong>${r.period_start} → ${r.period_end}</strong><div class="small muted">${fmtDate(r.created_at)}</div></button>`)}</div><div class="card md" id="rep-body"><p class="muted">Select a report.</p></div></div>`);
      const open = async (id) => {
        const r = await api('GET', `/api/reports/${id}`);
        mount(body.querySelector('#rep-body'), raw(markdown(r.body_md)));
      };
      body.querySelectorAll('[data-rep]').forEach((b) => {
        b.onclick = () => open(b.dataset.rep);
      });
      body.querySelector('[data-gen]').onclick = (e) => act(e.target, async () => {
        const r = await api('POST', '/api/reports/weekly');
        await views.reports();
        await open(r.id);
      });
      if (reports[0]) open(reports[0].id);
    },
    async learning() {
      const [log, recs, st] = await Promise.all([api('GET', '/api/learning'), api('GET', '/api/recommendations'), api('GET', '/api/learning/state')]);
      mount(body, html`${loopCard(st)}<div class="grid g2"><div>
        <div class="card"><h2>Learning log</h2>${log.length ? log.map((l) => html`<div class="qc-item"><span></span><div><strong>${l.title}</strong> ${badge(l.status === 'supported' ? 'pass' : l.status === 'refuted' ? 'fail' : '', l.status)}<div class="small">${l.pattern}</div><div class="help">Evidence: ${l.evidence.length ? l.evidence.map((e) => (typeof e === 'string' ? e : `${e.key} (${e.scoredPosts ?? '?'} posts)`)).join(', ') : 'none yet'} · updated ${fmtDate(l.updated_at)}</div></div></div>`) : html`<p class="muted small">Nothing logged yet.</p>`}</div>
        <div class="card"><h2>Add a pattern</h2><form id="learn-form">${field({ label: 'Title', name: 'title' })}${field({ label: 'Pattern (what you think is true)', name: 'pattern', type: 'textarea' })}${field({ label: 'Evidence (post or experiment IDs, comma separated)', name: 'evidence', attrs: 'data-type="csv"' })}${field({ label: 'Status', name: 'status', type: 'select', options: ['hypothesis', 'supported', 'refuted', 'retired'], help: '"Supported" needs at least two pieces of evidence.' })}<button class="btn primary" type="submit">Save</button></form></div></div>
        <div class="card"><h2>Recent recommendations</h2>${recs.length ? html`<ul>${recs.map((r) => html`<li>${r.body} <span class="badge">${r.strength}</span></li>`)}</ul>` : html`<p class="muted small">Generated with each weekly report.</p>`}</div></div>`);
      body.querySelector('[data-loop]').onclick = (e) => act(e.target, async () => {
        await api('POST', '/api/learning/update');
        await views.learning();
      }, 'Recomputed from your results');
      body.querySelector('#learn-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/learning', readForm(e.target));
          await views.learning();
        }, 'Saved');
      };
    },
  };
  tabs(el.querySelector('#l-tabs'), [['reports', 'Weekly reports'], ['learning', 'Learning log']], (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`)));
}

function loopCard(st) {
  const weights = st ? Object.entries(st.seriesWeights ?? {}) : [];
  return html`<div class="card"><div class="spread"><h2>What your results are steering</h2><button class="btn sm" data-loop type="button">Recompute now</button></div>
    <p class="small">Each post is scored against your own posts on the same platform at ~72 h (60 % retention, 40 % shares/saves). A series or hook angle only moves the plan after ${st?.minPosts ?? 3}+ scored posts, and the effect is shrunk toward neutral, so one lucky video cannot take over. The content mix stays yours.</p>
    ${!st ? html`<p class="muted small">Not computed yet — it runs with each weekly report.</p>` : html`
      <p class="small muted">${st.scoredPosts} scored post(s) · computed ${fmtDate(st.computedAt)}</p>
      <div class="grid g2"><div><h3>Series</h3>${st.series.length ? html`<table><tbody>${st.series.map((x) => html`<tr><td>${x.name}</td><td class="num">${x.n} posts</td><td class="num">score ${x.mean}</td><td>${x.ready ? badge(x.weight > 1 ? 'pass' : x.weight < 1 ? 'warn' : '', `${x.weight}× in the calendar`) : html`<span class="muted small">needs ${st.minPosts} posts</span>`}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No scored posts yet.</p>`}</div>
      <div><h3>Hook angles</h3>${st.hooks.length ? html`<table><tbody>${st.hooks.map((x) => html`<tr><td>${x.name}</td><td class="num">${x.n} posts</td><td class="num">score ${x.mean}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No scored posts yet.</p>`}
      <p class="small">${st.preferredHookAngle ? html`Preferred when available: <strong>${st.preferredHookAngle}</strong>` : "No clear hook winner yet — hooks follow each idea's own recommendation."}</p></div></div>
      ${weights.length ? '' : html`<p class="help">No series has enough posts to change the plan yet.</p>`}`}</div>`;
}
