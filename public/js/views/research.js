import { api, act, html, mount, badge, fmtDate, ago, field, readForm, tabs, modal, state } from '../lib.js';
import { competitorView, inboxView } from './research-extra.js';

const CLAIM_TONE = { confirmed_fact: 'pass', vendor_claim: 'warn', demonstrated_result: 'info', prediction: 'warn', rumor: 'fail', advice: '' };

export async function render(el) {
  mount(el, html`
    <div class="view-head"><div><h1>Research</h1><p class="muted">Sources are untrusted data: claims are labelled (confirmed / company claim / demonstrated / prediction / rumour) and topics are ranked by an explainable score. "Trending" needs a real demand signal; otherwise a topic is an editorial recommendation.</p></div>
      <div class="row"><button class="btn primary" data-run>Run research now</button><button class="btn" data-addurl>Add announcement URL</button><button class="btn" data-addtopic>Add topic idea</button></div></div>
    <div class="tabs" id="r-tabs"></div><div id="r-body"></div>`);
  const body = el.querySelector('#r-body');
  el.querySelector('[data-run]').onclick = (e) => act(e.target, () => api('POST', '/api/research/run'), 'Research queued. Refresh Topics in a minute.');
  el.querySelector('[data-addurl]').onclick = () => addUrl(() => show('evidence'));
  el.querySelector('[data-addtopic]').onclick = () => addTopic(() => show('topics'));

  const views = {
    async topics() {
      const topics = await api('GET', '/api/topics?status=candidate');
      mount(body, topics.length ? html`${topics.map((t) => html`<div class="card">
        <div class="spread"><div><strong>${t.title}</strong><div class="row small">${badge(t.label)} <span class="badge">${t.pillar}</span> <span class="badge">${t.kind === 'evergreen' ? 'evergreen' : 'time-sensitive'}</span> <span class="muted">${t.origin.replace(/_/g, ' ')}${t.expires_at ? ` · expires ${fmtDate(t.expires_at, false)}` : ''}</span></div></div>
          <div class="row"><span class="badge info">score ${t.score.toFixed(2)}</span><button class="btn sm primary" data-produce="${t.id}">Produce</button><button class="btn sm ghost" data-dismiss="${t.id}">Dismiss</button></div></div>
        ${t.idea ? html`<p class="small">${t.idea.question} → <em>${t.idea.takeaway}</em></p>` : ''}
        ${t.evidence.length ? html`<table><tbody>${t.evidence.map((e) => html`<tr><td class="nowrap small">${e.publisher}<div class="muted">${e.trust_tier}${e.is_vendor ? ' · company' : ''}</div></td><td><a href="${e.url}" target="_blank" rel="noopener noreferrer">${e.title}</a><div class="row small">${e.claims.slice(0, 2).map((c) => badge(CLAIM_TONE[c.type] ?? '', c.type.replace(/_/g, ' ')))} <span class="muted">confidence ${e.confidence} · ${e.published_at ? fmtDate(e.published_at) : 'undated'}</span> ${e.status !== 'active' ? badge(e.status) : ''}</div></td></tr>`)}</tbody></table>` : ''}
        <details><summary class="small">Why this score?</summary><table><tbody>${Object.entries(t.breakdown).map(([k, f]) => html`<tr><td class="small nowrap">${k.replace(/([A-Z])/g, ' $1').toLowerCase()}</td><td class="num small">${f.value.toFixed(2)} × ${f.weight}</td><td><div class="score-bar"><span data-w="${f.value * 100}"></span></div></td><td class="small">${f.reason}</td></tr>`)}</tbody></table>
          ${t.demand?.available && t.demand.provider === 'youtube_search' ? html`<p class="small">Demand: median ${t.demand.medianViews.toLocaleString('en-IN')} views across ${t.demand.matches} recent YouTube shorts (${t.demand.windowDays} days) ${t.demand.samples?.map((s) => html` · <a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title.slice(0, 50)}</a>`)}</p>` : t.demand?.available ? html`<p class="small">Demand: ${t.demand.matches} Hacker News stories, ${t.demand.points} points (${t.demand.note}) ${t.demand.samples?.map((s) => html` · <a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title.slice(0, 50)}</a>`)}</p>` : html`<p class="small muted">No demand signal measured.</p>`}</details>
      </div>`)}` : html`<div class="empty">No candidate topics. Run research, or add an idea.</div>`);
      body.querySelectorAll('[data-produce]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          const r = await api('POST', `/api/topics/${b.dataset.produce}/produce`);
          location.hash = `#/studio/${r.item.id}`;
        });
      });
      body.querySelectorAll('[data-dismiss]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/topics/${b.dataset.dismiss}/dismiss`);
          await views.topics();
        });
      });
    },
    async evidence() {
      const ev = await api('GET', '/api/evidence');
      mount(body, ev.length ? html`<div class="table-wrap"><table><thead><tr><th>Publisher</th><th>Item & claims</th><th>Availability / pricing / regions</th><th>Open questions</th><th>Status</th></tr></thead><tbody>
        ${ev.map((e) => html`<tr><td class="small">${e.publisher}<div class="muted">${e.trust_tier}${e.is_vendor ? ' · company' : ''}</div><div class="muted">${e.published_at ? fmtDate(e.published_at) : 'undated'}</div><div class="muted">retrieved ${ago(e.retrieved_at)}</div></td>
          <td><a href="${e.url}" target="_blank" rel="noopener noreferrer">${e.title}</a>${e.claims.map((c) => html`<div class="small">${badge(CLAIM_TONE[c.type] ?? '', c.type.replace(/_/g, ' '))} ${c.text}</div>`)}<div class="help">extraction: ${e.extraction_method} · confidence ${e.confidence}${e.why_it_matters ? ` · why it matters: ${e.why_it_matters}` : ''}</div></td>
          <td class="small">${e.availability ?? html`<span class="muted">availability not stated</span>`}<br>${e.pricing ?? html`<span class="muted">pricing not stated</span>`}<br>${e.regions ?? html`<span class="muted">regions not stated</span>`}${e.limitations ? html`<br>Limits: ${e.limitations}` : ''}</td>
          <td class="small">${e.open_questions.map((q) => html`<div>• ${q}</div>`)}</td>
          <td>${badge(e.status)}${e.check_note ? html`<div class="help">${e.check_note}</div>` : ''}<div class="row"><button class="btn sm ghost" data-flag="${e.id}">Flag…</button></div></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No evidence yet.</div>`);
      body.querySelectorAll('[data-flag]').forEach((b) => {
        b.onclick = () => {
          const close = modal('Flag evidence', html`<p class="small">Disputed or retracted evidence holds any unpublished content that cites it. Use Community → Corrections to fix published videos.</p>${field({ label: 'Status', name: 'status', type: 'select', options: ['active', 'disputed', 'retracted', 'changed'] })}${field({ label: 'Note', name: 'note', type: 'textarea' })}<button class="btn primary" data-go type="button">Save</button>`.toString(), {
            onMount: (m) => {
              m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
                await api('POST', `/api/evidence/${b.dataset.flag}/status`, { status: m.querySelector('[name=status]').value, note: m.querySelector('[name=note]').value });
                close();
                await views.evidence();
              }, 'Saved');
            },
          });
        };
      });
    },
    async sources() {
      const src = await api('GET', '/api/sources');
      mount(body, html`<p class="small muted">Configurable — nothing is hard-coded. Anthropic, Meta AI and Mistral publish no RSS feed: add their posts with "Add announcement URL".</p>
        <table><thead><tr><th>On</th><th>Source</th><th>Trust</th><th>Last fetch</th><th></th></tr></thead><tbody>
        ${src.map((s) => html`<tr><td><input type="checkbox" data-toggle="${s.id}" ${s.enabled ? 'checked' : ''} aria-label="Enabled"></td><td><strong>${s.name}</strong><div class="small muted">${s.url}</div></td><td>${s.trust_tier}${s.is_vendor ? ' · company' : ''}</td><td class="small">${s.last_fetched_at ? `${ago(s.last_fetched_at)} — ${s.last_status}` : 'never'}</td><td><button class="btn sm ghost" data-del="${s.id}">Remove</button></td></tr>`)}
        </tbody></table>
        <div class="card"><h2>Add a feed</h2><form id="src-form" class="grid g3">
          ${field({ label: 'Name', name: 'name' })}${field({ label: 'Feed URL (RSS/Atom)', name: 'url', type: 'url' })}${field({ label: 'Publisher', name: 'publisher' })}
          ${field({ label: 'Kind', name: 'kind', type: 'select', options: ['rss', 'atom'] })}${field({ label: 'Trust tier', name: 'trust_tier', type: 'select', options: ['primary', 'reputable', 'community'] })}
          ${field({ label: 'Publisher is the company announcing (vendor)', name: 'is_vendor', type: 'checkbox' })}
          <div><button class="btn primary" type="submit">Add feed</button></div></form></div>`);
      body.querySelectorAll('[data-toggle]').forEach((c) => {
        c.onchange = () => act(null, () => api('PUT', `/api/sources/${c.dataset.toggle}`, { enabled: c.checked }), c.checked ? 'Enabled' : 'Disabled');
      });
      body.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = () => confirm('Remove this source?') && act(b, async () => {
          await api('DELETE', `/api/sources/${b.dataset.del}`);
          await views.sources();
        });
      });
      body.querySelector('#src-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/sources', { ...readForm(e.target), topics: ['ai'], enabled: true });
          await views.sources();
        }, 'Feed added');
      };
    },
    async runs() {
      const runs = await api('GET', '/api/research/runs');
      mount(body, runs.length ? html`<table><thead><tr><th>Started</th><th>Status</th><th>Sources</th><th>New evidence</th><th>Topics</th><th>Skipped</th><th>Failures</th></tr></thead><tbody>${runs.map((r) => html`<tr><td>${fmtDate(r.started_at)}</td><td>${badge(r.status)}</td><td>${r.stats.fetchedSources ?? 0}/${r.stats.sources ?? 0}</td><td>${r.stats.newEvidence ?? 0}</td><td>+${r.stats.topicsCreated ?? 0} / ~${r.stats.topicsUpdated ?? 0}</td><td class="small">${r.stats.skippedOld ?? 0} old · ${r.stats.skippedIrrelevant ?? 0} off-topic · ${r.stats.known ?? 0} known</td><td class="small">${(r.stats.failedSources ?? []).map((f) => html`<div>${f.name}: ${f.error}</div>`)}</td></tr>`)}</tbody></table>` : html`<div class="empty">No runs yet. Research runs daily at ${state.settings?.research.dailyTime} while the app is running.</div>`);
    },
  };
  views.inbox = () => inboxView(body);
  views.competitors = () => competitorView(body);
  const show = (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`));
  tabs(el.querySelector('#r-tabs'), [['topics', 'Ranked topics'], ['inbox', 'Idea inbox'], ['competitors', 'Competitor watch'], ['evidence', 'Evidence'], ['sources', 'Sources'], ['runs', 'Runs']], show);
}

function addUrl(done) {
  const close = modal('Add an announcement URL', html`<form id="ev-form">
    ${field({ label: 'URL', name: 'url', type: 'url' })}
    <div class="grid g2">${field({ label: 'Publisher', name: 'publisher' })}${field({ label: 'Trust tier', name: 'trust_tier', type: 'select', options: ['primary', 'reputable', 'community'] })}</div>
    ${field({ label: 'This is the company\'s own announcement', name: 'is_vendor', type: 'checkbox', value: true })}
    <p class="small muted">If the site blocks automated reading, fill these in yourself:</p>
    ${field({ label: 'Title (optional)', name: 'title' })}${field({ label: 'Summary (optional)', name: 'summary', type: 'textarea' })}${field({ label: 'Published (optional, YYYY-MM-DD)', name: 'published_at' })}
    <button class="btn primary" type="submit">Add</button></form>`.toString(), {
    onMount: (m) => {
      m.querySelector('#ev-form').onsubmit = (e) => {
        e.preventDefault();
        const v = readForm(e.target);
        for (const k of ['title', 'summary', 'published_at']) if (!v[k]) delete v[k];
        act(e.submitter, async () => {
          await api('POST', '/api/evidence', v);
          close();
          done();
        }, 'Evidence captured and a topic was created');
      };
    },
  });
}

function addTopic(done) {
  const series = state.settings?.series ?? [];
  const close = modal('Add a topic idea', html`<form id="t-form">${field({ label: 'Topic (one audience question)', name: 'title' })}${field({ label: 'Series', name: 'series', type: 'select', options: series.map((s) => ({ value: s.id, label: s.name })) })}${field({ label: 'Audience problem', name: 'problem' })}${field({ label: 'Kind', name: 'kind', type: 'select', options: [{ value: 'evergreen', label: 'Evergreen' }, { value: 'time_sensitive', label: 'Time-sensitive' }] })}<button class="btn primary" type="submit">Add</button></form>`.toString(), {
    onMount: (m) => {
      m.querySelector('#t-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/topics', readForm(e.target));
          close();
          done();
        }, 'Topic added');
      };
    },
  });
}
