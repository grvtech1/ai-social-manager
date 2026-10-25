import { api, act, html, mount, badge, fmtDate, ago, field, readForm, tabs, modal, state } from '../lib.js';
import { competitorView, inboxView } from './research-extra.js';
import { bigStoryLane, pickWeeklyTopics, whyChips, whyUp } from '../picks.js';
import { factPackRows } from '../factpack-view.js';
import { mountTrending } from './research-trending.js';

const CLAIM_TONE = { confirmed_fact: 'pass', vendor_claim: 'warn', demonstrated_result: 'info', prediction: 'warn', rumor: 'fail', advice: '' };

// The 5 categorical dismiss chips — must match DISMISS_REASONS in collector.js (no free text).
const DISMISS_CHIPS = ['Off-topic', 'Old news', 'Just PR', 'Wrong facts', 'Not for India'];

// Small india badge from demand_json.india / indiaPrice.
function indiaBadge(t) {
  const india = t.demand?.india;
  if (!india || india === 'not_stated') return html``;
  if (india === 'not_in_india') return html`<span class="badge topic-india-not">US only</span>`;
  const price = t.demand?.indiaPrice;
  return html`<span class="badge topic-india-yes">${price ? `India: ${price}` : 'India ✓'}</span>`;
}

// Category badge from score_breakdown_json.contentCategory or demand.contentCategory.
function categoryBadge(t) {
  const cat = t.demand?.contentCategory ?? t.breakdown?.contentCategory?.value;
  if (!cat || cat === 'off_scope') return html``;
  const label = { ai_tool: 'AI tool', tech_gadget: 'Gadget', ai_tech_news: 'AI news', workaround: 'How-to', security_incident: '🔒 Security' }[cat] ?? cat;
  return html`<span class="badge topic-cat">${label}</span>`;
}

// Cluster badge: shows "4 outlets · HN 1,200 pts · AI angle" when story is big enough.
function clusterBadge(t) {
  const cluster = t.demand?.cluster;
  if (!cluster) return html``;
  const publishers = Array.isArray(cluster.publishers) ? cluster.publishers.length : 0;
  const hnPoints = Number(cluster.hnPoints ?? 0);
  if (publishers < 2 && hnPoints < 500) return html``;
  const parts = [];
  if (publishers >= 2) parts.push(`${publishers} outlets`);
  if (hnPoints >= 500) parts.push(`HN ${hnPoints.toLocaleString('en-IN')} pts`);
  if (/\b(ai|chatgpt|gemini|claude|llm|gpt|openai|anthropic|deepseek|model)\b/i.test(t.title ?? '')) parts.push('AI angle');
  const label = parts.join(' · ');
  return label ? html`<span class="badge info cluster-badge" title="Badi khabar signal: ${label}">🔔 ${label}</span>` : html``;
}

/**
 * Open the "Galat hai" dismiss modal. Shows 5 reason chips; stores only the chosen chip —
 * never free text, never passed to any AI. done() is called after dismiss completes.
 */
function dismissWithReason(topicId, done) {
  const close = modal('Kyun dismiss kar rahe ho?', html`
    <div class="dismiss-chips-grid">
      ${DISMISS_CHIPS.map((r) => html`<button class="btn sm dismiss-chip" type="button" data-reason="${r}">${r}</button>`)}
      <button class="btn sm ghost" type="button" data-reason="">Reason nahi batana</button>
    </div>`.toString(), {
    onMount: (m) => {
      m.querySelectorAll('[data-reason]').forEach((btn) => {
        btn.onclick = () => act(btn, async () => {
          const reason = btn.dataset.reason || null;
          await api('POST', `/api/topics/${topicId}/dismiss`, reason ? { reason } : {});
          close();
          done();
        }, 'Topic dismiss ho gaya');
      });
    },
  });
}

// One plain-language line explaining why the topic matters.
function whyLine(t) {
  if (t.idea?.takeaway) return t.idea.takeaway;
  if (t.breakdown?.audienceRelevance?.reason) return t.breakdown.audienceRelevance.reason;
  return 'AI topic with potential for a Shorts video.';
}

// Comma-separated publisher names (up to 3).
function sourcesLine(t) {
  const pubs = [...new Set((t.evidence ?? []).map((e) => e.publisher))].slice(0, 3);
  return pubs.length ? `Sources: ${pubs.join(', ')}` : '';
}

export async function render(el) {
  mount(el, html`
    <div class="view-head">
      <div>
        <h1>Ideas</h1>
        <p class="muted ideas-health" id="ideas-health">Research chal raha hai…</p>
      </div>
      <div class="row">
        <button class="btn primary" data-run>Research chalao</button>
        <button class="btn" data-addurl>URL add karo</button>
        <button class="btn" data-addtopic>Idea dalo</button>
      </div>
    </div>

    <section class="ideas-trending" id="trending"><p class="muted">Trends load ho rahe hain…</p></section>

    <section class="ideas-picks-section">
      <h2 class="ideas-picks-heading">Is hafte ke 5 picks</h2>
      <div class="ideas-picks-grid" id="picks-grid">
        <p class="muted">Topics load ho rahe hain…</p>
      </div>
    </section>

    <details class="ideas-all-details" id="all-details">
      <summary id="all-summary" class="ideas-all-summary">Sab topics</summary>
      <div id="topics-list"></div>
    </details>

    <div class="tabs" id="r-tabs"></div>
    <div id="r-body"></div>

    <details class="ideas-more-details" id="more-details">
      <summary class="ideas-more-summary">Aur zyada (Competitor watch)</summary>
      <div id="r-more"></div>
    </details>`);

  el.querySelector('[data-run]').onclick = (e) => act(e.target, () => api('POST', '/api/research/run'), 'Research queue mein hai. Ek minute mein Topics refresh karo.');
  el.querySelector('[data-addurl]').onclick = () => addUrl(() => reloadTopics(el));
  el.querySelector('[data-addtopic]').onclick = () => addTopic(() => reloadTopics(el));

  // Competitor watch loads on first open only.
  const moreBody = el.querySelector('#r-more');
  el.querySelector('#more-details').addEventListener('toggle', function () {
    if (this.open && !moreBody.dataset.loaded) {
      moreBody.dataset.loaded = '1';
      competitorView(moreBody).catch((e) => mount(moreBody, html`<div class="alert danger">${e.message}</div>`));
    }
  });

  // Secondary tabs: inbox, evidence, sources.
  const body = el.querySelector('#r-body');
  const views = {
    async inbox() { await inboxView(body); },
    async evidence() {
      const ev = await api('GET', '/api/evidence');
      mount(body, ev.length ? html`<div class="table-wrap"><table><thead><tr><th>Publisher</th><th>Item &amp; claims</th><th>Availability / pricing / regions</th><th>Open questions</th><th>Status</th></tr></thead><tbody>
        ${ev.map((e) => html`<tr><td class="small">${e.publisher}<div class="muted">${e.trust_tier}${e.is_vendor ? ' · company' : ''}</div><div class="muted">${e.published_at ? fmtDate(e.published_at) : 'undated'}</div><div class="muted">retrieved ${ago(e.retrieved_at)}</div></td>
          <td><a href="${e.url}" target="_blank" rel="noopener noreferrer">${e.title}</a>${e.claims.map((c) => html`<div class="small">${badge(CLAIM_TONE[c.type] ?? '', c.type.replace(/_/g, ' '))} ${c.text}</div>`)}<div class="help">extraction: ${e.extraction_method} · confidence ${e.confidence}${e.why_it_matters ? ` · why it matters: ${e.why_it_matters}` : ''}</div></td>
          <td class="small">${e.availability ?? html`<span class="muted">availability not stated</span>`}<br>${e.pricing ?? html`<span class="muted">pricing not stated</span>`}<br>${e.regions ?? html`<span class="muted">regions not stated</span>`}${e.limitations ? html`<br>Limits: ${e.limitations}` : ''}</td>
          <td class="small">${e.open_questions.map((q) => html`<div>• ${q}</div>`)}</td>
          <td>${badge(e.status)}${e.check_note ? html`<div class="help">${e.check_note}</div>` : ''}<div class="row"><button class="btn sm ghost" data-flag="${e.id}">Flag…</button></div></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">Abhi koi evidence nahi.</div>`);
      body.querySelectorAll('[data-flag]').forEach((b) => {
        b.onclick = () => {
          const close = modal('Flag evidence', html`<p class="small">Disputed or retracted evidence holds any unpublished content that cites it.</p>${field({ label: 'Status', name: 'status', type: 'select', options: ['active', 'disputed', 'retracted', 'changed'] })}${field({ label: 'Note', name: 'note', type: 'textarea' })}<button class="btn primary" data-go type="button">Save</button>`.toString(), {
            onMount: (m) => {
              m.querySelector('[data-go]').onclick = (e2) => act(e2.target, async () => {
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
      mount(body, html`<p class="small muted">Configurable — kuch hard-code nahi hai. Anthropic, Meta AI aur Mistral ka koi RSS feed nahi: unke posts "URL add karo" se dalo.</p>
        <table><thead><tr><th>On</th><th>Source</th><th>Trust</th><th>Last fetch</th><th></th></tr></thead><tbody>
        ${src.map((s) => html`<tr><td><input type="checkbox" data-toggle="${s.id}" ${s.enabled ? 'checked' : ''} aria-label="Enabled"></td><td><strong>${s.name}</strong><div class="small muted">${s.url}</div></td><td>${s.trust_tier}${s.is_vendor ? ' · company' : ''}</td><td class="small">${s.last_fetched_at ? `${ago(s.last_fetched_at)} — ${s.last_status}` : 'kabhi nahi'}</td><td><button class="btn sm ghost" data-del="${s.id}">Remove</button></td></tr>`)}
        </tbody></table>
        <div class="card"><h2>Feed add karo</h2><form id="src-form" class="grid g3">
          ${field({ label: 'Name', name: 'name' })}${field({ label: 'Feed URL (RSS/Atom)', name: 'url', type: 'url' })}${field({ label: 'Publisher', name: 'publisher' })}
          ${field({ label: 'Kind', name: 'kind', type: 'select', options: ['rss', 'atom'] })}${field({ label: 'Trust tier', name: 'trust_tier', type: 'select', options: ['primary', 'reputable', 'community'] })}
          ${field({ label: 'Publisher is the company announcing (vendor)', name: 'is_vendor', type: 'checkbox' })}
          <div><button class="btn primary" type="submit">Feed add karo</button></div></form></div>`);
      body.querySelectorAll('[data-toggle]').forEach((c) => {
        c.onchange = () => act(null, () => api('PUT', `/api/sources/${c.dataset.toggle}`, { enabled: c.checked }), c.checked ? 'Enabled' : 'Disabled');
      });
      body.querySelectorAll('[data-del]').forEach((b2) => {
        b2.onclick = () => confirm('Is source ko remove karo?') && act(b2, async () => {
          await api('DELETE', `/api/sources/${b2.dataset.del}`);
          await views.sources();
        });
      });
      body.querySelector('#src-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/sources', { ...readForm(e.target), topics: ['ai'], enabled: true });
          await views.sources();
        }, 'Feed add ho gaya');
      };
    },
  };

  const show = (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`));
  tabs(el.querySelector('#r-tabs'), [['inbox', 'Idea inbox'], ['evidence', 'Evidence'], ['sources', 'Sources']], show);

  // Load health string, trends and topics in parallel.
  loadHealth(el.querySelector('#ideas-health'));
  const trendEl = el.querySelector('#trending');
  mountTrending(trendEl, { addUrl, addTopic, reload: () => reloadTopics(el) }).catch((e) => mount(trendEl, html`<div class="alert danger">${e.message}</div>`));
  reloadTopics(el);
}

async function loadHealth(healthEl) {
  try {
    const runs = await api('GET', '/api/research/runs');
    if (!runs.length) {
      healthEl.textContent = 'Abhi tak koi research run nahi hua. Upar wala button dabao.';
      return;
    }
    const last = runs[0];
    const newTopics = last.stats?.topicsCreated ?? 0;
    const stuck = runs.filter((r) => r.status === 'running').length;
    const stuckNote = stuck ? ` · ${stuck} run stuck` : '';
    healthEl.textContent = `Pichhla research: ${ago(last.started_at)} · ${newTopics} naye topics${stuckNote}`;
  } catch {
    healthEl.textContent = 'Research status nahi mila.';
  }
}

async function reloadTopics(el) {
  const grid = el.querySelector('#picks-grid');
  const listEl = el.querySelector('#topics-list');
  const summary = el.querySelector('#all-summary');

  let allTopics = [];
  try {
    allTopics = await api('GET', '/api/topics?status=candidate');
  } catch (e) {
    mount(grid, html`<div class="alert danger">${e.message}</div>`);
    return;
  }

  summary.textContent = `Sab topics (${allTopics.length})`;

  // The big-story lane first (a personal-AI-agent launch 3+ trusted outlets covered: shown whatever its rank), then
  // the week's picks without those stories.
  const lane = bigStoryLane(allTopics);
  const laneIds = new Set(lane.map((t) => t.id));
  const picks = pickWeeklyTopics(allTopics.filter((t) => !laneIds.has(t.id)), new Date());
  if (picks.length || lane.length) {
    mount(grid, html`${lane.length ? html`<p class="ideas-lane-heading"><strong>🔔 Badi khabar</strong> <span class="muted small">rank kuch bhi ho, ye yahan dikhegi</span></p>` : ''}${lane.map((t) => renderPickCard(t))}${picks.map((t) => renderPickCard(t))}`);
    grid.querySelectorAll('[data-produce]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        const r = await api('POST', `/api/topics/${b.dataset.produce}/produce`);
        location.hash = `#/studio/${r.item.id}`;
      });
    });
    grid.querySelectorAll('[data-dismiss]').forEach((b) => {
      b.onclick = () => dismissWithReason(b.dataset.dismiss, () => reloadTopics(el));
    });
    // Fact pack panel: load on first expand (one request per open).
    grid.querySelectorAll('.ideas-factpack-details').forEach((det) => {
      det.addEventListener('toggle', function onToggle() {
        if (!this.open) return;
        this.removeEventListener('toggle', onToggle); // load once
        const body = this.querySelector('.ideas-factpack-body');
        const topicId = body?.dataset.factpackId;
        if (!topicId || !body) return;
        api('GET', `/api/topics/${topicId}/factpack`).then((pack) => {
          const rows = factPackRows(pack);
          mount(body, html`<div>
            <p class="small"><strong>${rows.summary}</strong></p>
            ${rows.disputes.map((d) => html`<p class="alert warn small">⚠ ${d.context}: ${d.values.join(' vs ')}. Script mein bolo: ${d.useInstead}</p>`)}
            ${rows.confirmed.length ? html`<ol class="small ideas-factpack-facts">${rows.confirmed.map((f) => html`<li>"${f.quote}" <span class="muted">— ${f.card}${f.also ? ` (+ ${f.also}${f.match === 'similar words' ? ', milte-julte shabd' : ''})` : ''}</span>${f.disputed ? html` <span class="badge warn">number mat bolo: ${f.sayInstead}</span>` : ''}</li>`)}</ol>`
              : html`<p class="muted small">Koi fact 2 independent sources se confirm nahi hua: script mein koi fact nahi jayega, sirf advice.</p>`}
            ${rows.doNotUse.map((d) => html`<p class="small muted">🚫 ${d.url} — ${d.reason}</p>`)}
          </div>`);
        }).catch((err) => mount(body, html`<p class="alert danger small">${err.message}</p>`));
      });
    });
  } else {
    mount(grid, html`<div class="empty">Is hafte koi naya topic nahi. Research chalao ya koi idea dalo.</div>`);
  }

  // Render the full collapsed list.
  mount(listEl, allTopics.length ? html`${allTopics.map((t) => renderTopicRow(t))}` : html`<div class="empty">Koi candidate topic nahi.</div>`);
  listEl.querySelectorAll('[data-produce]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      const r = await api('POST', `/api/topics/${b.dataset.produce}/produce`);
      location.hash = `#/studio/${r.item.id}`;
    });
  });
  listEl.querySelectorAll('[data-dismiss]').forEach((b) => {
    b.onclick = () => dismissWithReason(b.dataset.dismiss, () => reloadTopics(el));
  });
}

function renderPickCard(t) {
  const chips = whyChips(t);
  const why = t.idea?.takeaway ?? (chips.length ? '' : whyLine(t));
  const srcs = sourcesLine(t);
  const cluster = clusterBadge(t);
  return html`
    <div class="ideas-pick-card">
      <div class="ideas-pick-top">
        <strong class="ideas-pick-title">${t.title}</strong>
        ${chips.length ? html`<div class="ideas-pick-chips">${chips.map((c) => html`<span class="ideas-pick-chip${c.hot ? ' hot' : ''}">${c.text}</span>`)}</div>` : ''}
        ${cluster}
        <p class="small ideas-pick-whyup">${whyUp(t)}</p>
        ${why ? html`<p class="ideas-pick-why">${why}</p>` : ''}
        ${srcs ? html`<p class="ideas-pick-sources">${srcs}</p>` : ''}
      </div>
      <details class="ideas-factpack-details">
        <summary class="small ideas-factpack-summary">Fact pack: script se pehle dekho (sources check)</summary>
        <div class="ideas-factpack-body" data-factpack-id="${t.id}"><p class="muted small">Load ho raha hai…</p></div>
      </details>
      <div class="ideas-pick-actions">
        <button class="btn primary" type="button" data-produce="${t.id}">Video banao →</button>
        <button class="btn ghost" type="button" data-dismiss="${t.id}">Hatao</button>
      </div>
    </div>`;
}

function renderTopicRow(t) {
  return html`<div class="card">
    <div class="spread">
      <div><strong>${t.title}</strong><div class="row small">${badge(t.label)} <span class="badge">${t.pillar}</span> <span class="badge">${t.kind === 'evergreen' ? 'evergreen' : 'time-sensitive'}</span>${categoryBadge(t)} ${indiaBadge(t)} ${clusterBadge(t)} <span class="muted">${t.origin.replace(/_/g, ' ')}${t.expires_at ? ` · expires ${fmtDate(t.expires_at, false)}` : ''}</span></div></div>
      <div class="row"><span class="badge info">score ${t.score.toFixed(2)}</span><button class="btn sm primary" data-produce="${t.id}">Produce</button><button class="btn sm ghost" data-dismiss="${t.id}">Dismiss</button></div></div>
    <p class="small muted">${whyUp(t)}</p>
    ${t.idea ? html`<p class="small">${t.idea.question} → <em>${t.idea.takeaway}</em></p>` : ''}
    ${t.evidence.length ? html`<table><tbody>${t.evidence.map((e) => html`<tr><td class="nowrap small">${e.publisher}<div class="muted">${e.trust_tier}${e.is_vendor ? ' · company' : ''}</div></td><td><a href="${e.url}" target="_blank" rel="noopener noreferrer">${e.title}</a><div class="row small">${e.claims.slice(0, 2).map((c) => badge(CLAIM_TONE[c.type] ?? '', c.type.replace(/_/g, ' ')))} <span class="muted">confidence ${e.confidence} · ${e.published_at ? fmtDate(e.published_at) : 'undated'}</span> ${e.status !== 'active' ? badge(e.status) : ''}</div></td></tr>`)}</tbody></table>` : ''}
    <details><summary class="small">Ye score kyun?</summary><table><tbody>${Object.entries(t.breakdown).map(([k, f]) => html`<tr><td class="small nowrap">${k.replace(/([A-Z])/g, ' $1').toLowerCase()}</td><td class="num small">${f.value.toFixed(2)} × ${f.weight}</td><td><div class="score-bar"><span data-w="${f.value * 100}"></span></div></td><td class="small">${f.reason}</td></tr>`)}</tbody></table></details>
  </div>`;
}

/**
 * "URL add karo"; `prefill` (a trend's news link, or a Google News story's outlet with a `hint` to paste the article's
 * own link) fills the form for him to check before it is added.
 */
function addUrl(done, prefill = {}) {
  const close = modal('Announcement URL add karo', html`<form id="ev-form">
    ${prefill.hint ? html`<p class="alert info small" data-hint>${prefill.hint}</p>` : ''}
    ${field({ label: 'URL', name: 'url', type: 'url', value: prefill.url ?? '' })}
    <div class="grid g2">${field({ label: 'Publisher', name: 'publisher', value: prefill.publisher ?? '' })}${field({ label: 'Trust tier', name: 'trust_tier', type: 'select', options: ['primary', 'reputable', 'community'], value: prefill.trust_tier ?? 'primary' })}</div>
    ${field({ label: 'Is company ki khud ki announcement hai', name: 'is_vendor', type: 'checkbox', value: prefill.is_vendor ?? true })}
    <p class="small muted">Agar site automated reading block kare, to ye khud bharo:</p>
    ${field({ label: 'Title (optional)', name: 'title' })}${field({ label: 'Summary (optional)', name: 'summary', type: 'textarea' })}${field({ label: 'Published (optional, YYYY-MM-DD)', name: 'published_at' })}
    <button class="btn primary" type="submit">Add karo</button></form>`.toString(), {
    onMount: (m) => {
      // A trend's link: the tier follows the address in the URL box, until he picks a tier himself.
      if (prefill.tierFor) {
        const url = m.querySelector('#ev-form [name=url]');
        const tier = m.querySelector('#ev-form [name=trust_tier]');
        let picked = false;
        tier.addEventListener('change', () => { picked = true; });
        url.addEventListener('input', () => { if (!picked) tier.value = prefill.tierFor(url.value); });
      }
      m.querySelector('#ev-form').onsubmit = (e) => {
        e.preventDefault();
        const v = readForm(e.target);
        for (const k of ['title', 'summary', 'published_at']) if (!v[k]) delete v[k];
        act(e.submitter, async () => {
          await api('POST', '/api/evidence', v);
          close();
          done();
        }, 'Evidence capture ho gaya aur ek topic ban gaya');
      };
    },
  });
}

/** "Idea dalo"; `prefill` (a trending video's title, as inspiration) fills the form for him to edit. */
function addTopic(done, prefill = {}) {
  const series = state.settings?.series ?? [];
  const close = modal('Topic idea dalo', html`<form id="t-form">${field({ label: 'Topic (audience ka ek sawaal)', name: 'title', value: prefill.title ?? '' })}${field({ label: 'Series', name: 'series', type: 'select', options: series.map((s) => ({ value: s.id, label: s.name })) })}${field({ label: 'Audience problem', name: 'problem' })}${field({ label: 'Kind', name: 'kind', type: 'select', options: [{ value: 'evergreen', label: 'Evergreen' }, { value: 'time_sensitive', label: 'Time-sensitive' }], value: prefill.kind ?? 'evergreen' })}<button class="btn primary" type="submit">Add karo</button></form>`.toString(), {
    onMount: (m) => {
      m.querySelector('#t-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/topics', readForm(e.target));
          close();
          done();
        }, 'Topic add ho gaya');
      };
    },
  });
}
