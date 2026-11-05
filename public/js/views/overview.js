import { api, act, html, mount, badge, fmtDate, ago, money, state, toast } from '../lib.js';

// R4-W1 (Q2b): problems and "big story" news are told apart here; Home (home.js) uses the same split.
// Only the news alerts point at Ideas ('research'): every other alert is a problem.
const NEWS_ACTION = 'research';

/** { problems, news } from an overview: problems with danger first, plus a paused worker (once). */
export function splitAlerts(o) {
  const all = [...(o.alerts ?? [])];
  if (o.worker && !o.worker.running && !all.some((a) => /^worker is paused/.test(a.text))) {
    all.push({ level: 'warn', text: 'Background work is paused.', action: 'operations' });
  }
  const rank = (a) => (a.level === 'danger' ? 0 : 1);
  return {
    problems: all.filter((a) => a.action !== NEWS_ACTION).sort((a, b) => rank(a) - rank(b)),
    news: all.filter((a) => a.action === NEWS_ACTION),
  };
}

function alertRows(list) {
  // compare-providers = the existing plain, gapped list rule (no bullets); needs-list is the hook for its own CSS.
  return html`<ul class="compare-providers needs-list">${list.map((a) => html`<li class="spread"><span><span class="badge ${a.level === 'danger' ? 'bad' : 'warn'}">${a.level === 'danger' ? 'Urgent' : 'Warning'}</span> ${a.text}</span><a class="btn sm" href="#/${a.action}" aria-label="Open: ${a.text}">Open</a></li>`)}</ul>`;
}

/** R4-W1 (Q2b): ONE "Needs attention" card with a count; the news folds into a closed disclosure. */
export function attentionCard(o) {
  const { problems, news } = splitAlerts(o);
  if (!problems.length && !news.length) return '';
  return html`<section class="card needs-attention" aria-labelledby="needs-attention-h">
    <h2 id="needs-attention-h">${problems.length ? html`Needs attention <span class="badge bad">${problems.length}</span>` : 'No problems found'}</h2>
    ${problems.length ? alertRows(problems) : ''}
    ${news.length ? html`<details><summary>Ideas news (${news.length})</summary>${alertRows(news)}</details>` : ''}
  </section>`;
}

export async function render(el) {
  const load = async () => {
    const o = await api('GET', '/api/overview');
    const spendPct = o.budget.dailyUsd ? (o.spend.today / o.budget.dailyUsd) * 100 : 0;
    const monthPct = o.budget.monthlyUsd ? (o.spend.thisMonth / o.budget.monthlyUsd) * 100 : 0;
    const counts = o.counts;
    mount(el, html`
      <div class="view-head">
        <div><h1>Overview</h1><p class="muted">${o.brand} · ${o.ai.provider === 'template' ? 'Free template drafting (no AI provider set)' : `AI: ${o.ai.provider} / ${o.ai.model}`} · voice: ${o.voice}</p></div>
        <div class="row">
          <button class="btn" data-run="research">Run research now</button>
          <a class="btn" href="#/calendar">Calendar</a>
          <a class="btn primary" href="#/studio">Review queue (${o.reviewQueue.length})</a>
        </div>
      </div>
      ${!o.onboardingCompleted ? html`<div class="card"><h2>Working assumptions (edit in Setup)</h2><ul>${o.assumptions.map((a) => html`<li>${a}</li>`)}</ul><div class="row"><a class="btn primary" href="#/setup">Review setup</a><span class="muted small">These defaults are labelled so you can change any of them.</span></div></div>` : ''}
      <!-- R4-W1 (Q2b) -->
      ${attentionCard(o)}
      <div class="grid g4">
        ${[['In review', counts.review_required ?? 0], ['Approved / scheduled', (counts.approved ?? 0) + (counts.scheduled ?? 0)], ['Published', counts.published ?? 0], ['In production', (counts.idea ?? 0) + (counts.researched ?? 0) + (counts.scripted ?? 0) + (counts.rendered ?? 0)]].map(([l, v]) => html`<div class="card stat"><div class="label">${l}</div><div class="value">${v}</div></div>`)}
      </div>
      <div class="grid g2">
        <div class="card">
          <h2>Ready for your review</h2>
          ${o.reviewQueue.length ? html`<table><tbody>${o.reviewQueue.map((c) => html`<tr><td><a class="link-strong" href="#/studio/${c.id}">${c.title}</a>${c.sample ? html` <span class="badge info">sample</span>` : ''}<div class="muted small">${c.state_reason ?? ''}</div></td><td>${badge(c.state)}</td><td class="muted small nowrap">${ago(c.updated_at)}</td></tr>`)}</tbody></table>` : html`<div class="empty">Nothing waiting. Produce a slot from the Calendar.</div>`}
          ${o.inProgress.length ? html`<h3>In production</h3><table><tbody>${o.inProgress.map((c) => html`<tr><td><a class="link-strong" href="#/studio/${c.id}">${c.title}</a></td><td>${badge(c.state)}</td></tr>`)}</tbody></table>` : ''}
        </div>
        <div class="card">
          <h2>Today (${o.today})</h2>
          ${o.todaySlots.length ? o.todaySlots.map((s) => html`<div class="spread"><div><strong>${s.title}</strong><div class="muted small">${s.pillar} · ${s.series ?? '—'} · ${s.status}</div></div>${s.content_id ? html`<a class="btn sm" href="#/studio/${s.content_id}">Open</a>` : html`<button class="btn sm primary" data-produce="${s.id}" ${s.topic_id ? '' : 'disabled'} title="${s.topic_id ? 'Make the video for this slot' : 'Pick a topic in Ideas first'}">Produce</button>`}</div>`) : html`<div class="empty">No slot planned today. <a href="#/calendar">Generate the calendar</a>.</div>`}
          <h3>Upcoming posts</h3>
          ${o.upcomingPosts.length ? html`<table><tbody>${o.upcomingPosts.map((p) => html`<tr><td>${p.title}</td><td>${p.platform}</td><td>${badge(p.state)}</td><td class="nowrap">${fmtDate(p.scheduled_at)}</td></tr>`)}</tbody></table>` : html`<p class="muted small">None scheduled. ${o.mode === 'export_only' ? 'You are in Export-only mode: approved videos are exported for manual upload.' : ''}</p>`}
          <h3>Recently published</h3>
          ${o.recentPosts.length ? html`<table><tbody>${o.recentPosts.map((p) => html`<tr><td>${p.title}</td><td>${p.platform}</td><td>${badge(p.state)}${p.mode === 'manual' ? html` <span class="badge">manual</span>` : ''}</td><td><a href="${p.remote_url}" target="_blank" rel="noopener noreferrer">open</a></td></tr>`)}</tbody></table>` : html`<p class="muted small">No live posts yet.</p>`}
        </div>
      </div>
      <div class="grid g2">
        <div class="card">
          <h2>Spending</h2>
          <div class="spread small"><span>Today ${money(o.spend.today)} of ${money(o.budget.dailyUsd)}</span><span class="muted">${spendPct.toFixed(0)}%</span></div>
          <div class="meter ${spendPct > 90 ? 'bad' : spendPct > 70 ? 'warn' : ''}"><span data-w="${spendPct}"></span></div>
          <div class="spread small"><span>This month ${money(o.spend.thisMonth)} of ${money(o.budget.monthlyUsd)}</span><span class="muted">${monthPct.toFixed(0)}%</span></div>
          <div class="meter ${monthPct > 90 ? 'bad' : monthPct > 70 ? 'warn' : ''}"><span data-w="${monthPct}"></span></div>
          <p class="muted small">Local voice, template drafts, rendering and QC cost $0. Paid AI pauses automatically at the limit.</p>
        </div>
        <div class="card">
          <h2>Research & worker</h2>
          <p>Last research run: ${o.lastResearch ? html`${fmtDate(o.lastResearch.started_at)} ${badge(o.lastResearch.status)}` : html`<span class="muted">never — runs daily at ${state.settings?.research.dailyTime} (${state.tz})</span>`}</p>
          <p>Worker: ${o.worker.running ? badge('running') : badge('paused')} ${o.worker.current ? html`<span class="muted small">working on ${o.worker.current.type}</span>` : html`<span class="muted small">idle</span>`}</p>
          <p class="muted small">Scheduled work only runs while this app is running and the PC is awake. Missed slots follow your policy in Setup → Publishing.</p>
        </div>
      </div>
    `);
    el.querySelector('[data-run="research"]').onclick = (e) => act(e.target, () => api('POST', '/api/research/run'), 'Research queued — results appear in Research in a minute or two.');
    el.querySelectorAll('[data-produce]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        const r = await api('POST', `/api/calendar/${b.dataset.produce}/produce`);
        location.hash = `#/studio/${r.item.id}`;
      });
    });
  };
  await load();
  const timer = setInterval(() => load().catch(() => {}), 20_000);
  return { destroy: () => clearInterval(timer) };
}

export { toast };
