import { api, act, html, mount, badge, fmtDate, tabs, field, readForm, markdown, raw, state } from '../lib.js';

export async function render(el) {
  mount(el, html`<div class="view-head"><div><h2>Reports &amp; learning</h2><p class="muted">Weekly reports state how strong the evidence is. Patterns are saved with their evidence, and one viral post is never treated as a rule.</p></div></div><div class="tabs" id="l-tabs"></div><div id="l-body"></div>`);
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
    // The rules his feedback teaches (src/learning): suggested, confirmed by him, undone by him.
    async rules() {
      const [d, judges] = await Promise.all([api('GET', '/api/learning/rules'), api('GET', '/api/learning/how-he-judges').catch(() => null)]);
      const by = (s) => d.rules.filter((r) => r.status === s);
      const row = (r) => html`<div class="qc-item rule-item"><span>${badge(r.status === 'confirmed' ? 'pass' : r.status === 'candidate' ? 'warn' : '', r.status)}</span><div>
        <strong>${r.text}</strong>
        <div class="help">${KIND_LABEL[r.kind] ?? r.kind}${r.evidence.length ? ` · ${r.evidence.map(evidenceText).join(', ')}` : ''}${r.history.length ? ` · ${fmtDate(r.history.at(-1).at)}: ${r.history.at(-1).to}${r.history.at(-1).why ? ` (${r.history.at(-1).why})` : ''}` : ''}</div>
        <div class="row">${r.status !== 'confirmed' ? html`<button class="btn sm primary" type="button" data-confirm="${r.key}" data-rev="${r.rev ?? ''}">Yes, keep this rule</button>` : ''}${r.status === 'confirmed' || r.status === 'candidate' ? html`<button class="btn sm" type="button" data-undo="${r.key}">${r.status === 'confirmed' ? 'Undo' : 'No thanks'}</button>` : ''}</div></div></div>`;
      mount(body, html`<div class="card"><div class="spread"><h2>Rules from your feedback</h2><button class="btn sm" data-seed type="button">Starter pack (reviews 99–104)</button></div>
        <p class="small">A rule does nothing until you confirm it, and you can take it back any time. Rules come only from a fixed list: a prompt gets the rule's own sentence, never your words. Nothing learned approves a video, ticks a manual check or loosens a failed check.</p>
        <h3>In use</h3>${by('confirmed').length ? by('confirmed').map(row) : html`<p class="muted small">None yet.</p>`}
        <h3>Suggested</h3>${by('candidate').length ? by('candidate').map(row) : html`<p class="muted small">None right now. Feedback on a video (the 💬 button under it) suggests rules once a point comes up on two videos.</p>`}
        ${by('refuted').length || by('expired').length ? html`<details><summary class="small">Not wanted or expired (${by('refuted').length + by('expired').length})</summary>${[...by('refuted'), ...by('expired')].map(row)}</details>` : ''}</div>
        ${calibrationCard(d.calibration ?? [], d.calibrationRule)}
        ${judges ? html`<div class="card"><h2>How you judge</h2><p class="small">One page from what you did in the app (your rules, your QC ticks, the points your feedback keeps naming, your choices in AI Edit) and the lessons the app holds itself to. Never your words. Saved as <code>${judges.path}</code> for the editor to read.</p><details><summary class="small">Show the page (${judges.lines} lines)</summary><pre class="small">${judges.markdown}</pre></details></div>` : ''}`);
      body.querySelector('[data-seed]').onclick = (e) => act(e.target, async () => {
        await api('POST', '/api/learning/seed');
        await views.rules();
      }, 'Starter pack added as suggestions: confirm the ones you want');
      body.querySelectorAll('[data-confirm]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/learning/rules/${encodeURIComponent(b.dataset.confirm)}/confirm`, b.dataset.rev ? { seen: b.dataset.rev } : {})
            .catch(async (err) => { if (err.status === 409) await views.rules(); throw err; });
          await views.rules();
        }, 'Rule in use');
      });
      body.querySelectorAll('[data-undo]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/learning/rules/${encodeURIComponent(b.dataset.undo)}/undo`);
          await views.rules();
        }, 'Taken back');
      });
    },
  };
  tabs(el.querySelector('#l-tabs'), [['reports', 'Weekly reports'], ['learning', 'Learning log'], ['rules', 'Rules']], (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`)));
}

const KIND_LABEL = { prompt: 'storyboard and take prompts', qc_mute: 'a QC warning shown as noted', setting: 'a Setup value', param: 'a Setup number, one step' };
const pct = (x) => `${Math.round(x * 100)}%`;
// A rule's evidence: a tag of his feedback, or how he answered a QC warning on the videos he approved.
const evidenceText = (e) => (e.check
  ? `from your QC ticks: left as it was on ${e.leftAsIs} of ${e.videos} videos (95%: ${pct(e.low)} to ${pct(e.high)})`
  : `from your feedback: "${e.tag}" on ${e.videos} videos`);

// How his QC ticks read (src/learning/calibrate.js): for each warning met on the videos he approved, how often he left
// it as it was and how often he changed the video until it went away, with the 95% range of the first.
function calibrationCard(rows, rule = { minVideos: 5, muteFrom: 0.6 }) {
  if (!rows.length) return '';
  const note = (r) => (!r.rule || r.protected ? 'always asked' : r.suggested ? 'a mute is suggested above' : !r.enough ? 'too few videos to say'
    : r.share >= 0.75 ? 'mostly left as it was: not sure enough yet' : r.high <= 0.3 ? 'you nearly always fix it' : 'mixed');
  return html`<div class="card"><h2>How your QC ticks read</h2>
    <p class="small">Each video you approved counts once per warning: left as it was (you ticked it), or fixed (the video changed until it went away). A craft warning you leave on ${rule.minVideos} videos or more, its 95% range starting at ${pct(rule.muteFrom)} or above, is offered as "noted, not asked". Honesty, rights, privacy and the critic's own checks are always asked.</p>
    <div class="table-wrap"><table><thead><tr><th>Warning</th><th class="num">Videos</th><th class="num">Left as it was</th><th class="num">Fixed</th><th>95% range (left)</th><th></th></tr></thead><tbody>
    ${rows.map((r) => html`<tr><td>${r.label ?? r.check}</td><td class="num">${r.videos}</td><td class="num">${r.leftAsIs}</td><td class="num">${r.fixed}</td><td>${pct(r.low)} to ${pct(r.high)}</td><td class="muted">${note(r)}</td></tr>`)}</tbody></table></div></div>`;
}

function loopCard(st) {
  const weights = st ? Object.entries(st.seriesWeights ?? {}) : [];
  return html`<div class="card"><div class="spread"><h2>What your results are steering</h2><button class="btn sm" data-loop type="button">Recompute now</button></div>
    <p class="small">Each post is scored against your own posts on the same platform at ~72 h (60 % retention, 40 % shares/saves). A series only moves the plan after ${st?.minPosts ?? 8}+ scored posts that are clearly apart from your other posts, and the effect is shrunk toward neutral. The content mix stays yours.</p>
    ${!st ? html`<p class="muted small">Not computed yet — it runs with each weekly report.</p>` : html`
      <p class="small muted">${st.scoredPosts} scored post(s) · computed ${fmtDate(st.computedAt)}</p>
      <div class="grid g2"><div><h3>Series</h3>${st.series.length ? html`<table><tbody>${st.series.map((x) => html`<tr><td>${x.name}</td><td class="num">${x.n} posts</td><td class="num">score ${x.mean}</td><td>${x.ready ? badge(x.weight > 1 ? 'pass' : x.weight < 1 ? 'warn' : '', `${x.weight}× in the calendar`) : html`<span class="muted small">needs ${st.minPosts} posts</span>`}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No scored posts yet.</p>`}</div>
      <div><h3>Hook angles</h3>${st.hooks.length ? html`<table><tbody>${st.hooks.map((x) => html`<tr><td>${x.name}</td><td class="num">${x.n} posts</td><td class="num">score ${x.mean}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No scored posts yet.</p>`}
      <p class="small">For you to look at only: hooks follow each idea's own recommendation.</p></div></div>
      ${weights.length ? '' : html`<p class="help">No series has enough posts to change the plan yet.</p>`}`}</div>`;
}
