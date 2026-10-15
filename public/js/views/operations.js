import { api, act, html, mount, badge, fmtDate, ago, money, tabs, modal, state, toast } from '../lib.js';

export async function render(el) {
  mount(el, html`<div class="view-head"><div><h1>Operations</h1><p class="muted">Local scheduling only works while this app runs and the PC is awake. Jobs are stored in SQLite and survive restarts; an interrupted publish is reconciled with the platform before any retry.</p></div></div><div class="tabs" id="o-tabs"></div><div id="o-body"></div>`);
  const body = el.querySelector('#o-body');
  const views = {
    async controls() {
      const o = await api('GET', '/api/ops');
      const p = o.ops.paused;
      mount(body, html`
        <div class="grid g2">
          <div class="card"><h2>Emergency stop</h2><p class="small">Stops all publishing immediately — including uploads in progress (they pause and resume later from where they stopped).</p>
            <button class="btn danger ${o.ops.emergencyStop ? 'on' : ''}" data-estop>${o.ops.emergencyStop ? 'Emergency stop is ON — release' : 'Activate emergency stop'}</button></div>
          <div class="card"><h2>Pause controls</h2>
            ${[['worker', 'Background worker (all jobs)'], ['scheduler', 'Scheduler (daily research, drafting, backups, reports)'], ['paidGeneration', 'Paid AI and voice generation'], ['publishing', 'Publishing']].map(([k, l]) => html`<label class="check field"><input type="checkbox" data-pause="${k}" ${p[k] ? 'checked' : ''}><span>Pause ${l}</span></label>`)}</div>
        </div>
        <div class="grid g2">
          <div class="card"><h2>Worker & scheduler</h2><p>Worker: ${o.worker.running ? badge('running') : badge('paused')} ${o.worker.current ? html`<span class="small">on ${o.worker.current.type}</span>` : html`<span class="small muted">idle</span>`}</p>
            ${o.worker.health && !o.worker.health.ok ? html`<div class="alert danger"><span>${o.worker.health.problem}</span></div>` : ''}
            <p>Last scheduler tick: ${o.lastSchedulerTick ? `${fmtDate(o.lastSchedulerTick)} (${ago(o.lastSchedulerTick)})` : 'never'}</p>
            <h3>Missed-time gaps (sleep, shutdown, app stopped)</h3>${o.sleepGaps.length ? html`<ul class="small">${o.sleepGaps.map((g) => html`<li>${fmtDate(g.from)} → ${fmtDate(g.to)} (${g.minutes} min)</li>`)}</ul>` : html`<p class="small muted">None recorded.</p>`}
            <p class="small">Policy for missed publish slots: <strong>${state.settings?.publishing.missedPolicy.replace(/_/g, ' ')}</strong> (grace ${state.settings?.publishing.missedGraceMinutes} min). Daily jobs missed while asleep run once on wake.</p></div>
          <div class="card"><h2>Backups</h2><p class="small">Database snapshot + your uploads. Renders/exports can be regenerated; secrets are not included (reconnect accounts after restoring on another PC).</p>
            <button class="btn primary" data-backup>Back up now</button>
            <table><tbody>${o.backups.map((b) => html`<tr><td class="small">${b.name}</td><td class="num small">${(b.size / 1e6).toFixed(1)} MB</td><td><button class="btn sm ghost" data-verify="${b.name}">Test restore</button> <button class="btn sm ghost" data-restore="${b.name}">Restore…</button></td></tr>`)}</tbody></table><p class="help">Test restore unpacks a backup to one side and checks its database and recordings; your live data is not touched.</p></div>
        </div>`);
      body.querySelector('[data-estop]').onclick = (e) => act(e.target, async () => {
        await api('POST', '/api/ops/emergency-stop', { on: !o.ops.emergencyStop });
        window.dispatchEvent(new Event('app:settings-changed'));
        await views.controls();
      });
      body.querySelectorAll('[data-pause]').forEach((c) => {
        c.onchange = () => act(null, () => api('POST', '/api/ops/pause', { component: c.dataset.pause, paused: c.checked }), `${c.dataset.pause} ${c.checked ? 'paused' : 'resumed'}`);
      });
      body.querySelector('[data-backup]').onclick = (e) => act(e.target, async () => {
        const r = await api('POST', '/api/ops/backup');
        await views.controls();
        return r;
      }, (r) => `Backup written (${(r.size / 1e6).toFixed(1)} MB)`);
      body.querySelectorAll('[data-verify]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          const r = await api('POST', '/api/ops/backup/verify', { name: b.dataset.verify });
          toast(r.ok ? `Restore test passed: ${r.contentItems} videos, ${r.assets} files, database intact` : `Restore test FAILED: ${r.problem}`, r.ok ? '' : 'bad');
        });
      });
      body.querySelectorAll('[data-restore]').forEach((b) => {
        b.onclick = () => confirm(`Stage restore of ${b.dataset.restore}? It is applied on the next restart; the current database is kept as a .pre-restore copy.`) && act(b, async () => {
          const r = await api('POST', '/api/ops/restore', { name: b.dataset.restore });
          toast(r.note);
        });
      });
    },
    async jobs() {
      const jobs = await api('GET', '/api/jobs');
      mount(body, html`<div class="row">${['research.run', 'planning.autodraft', 'report.weekly', 'ops.backup', 'accounts.refresh', 'experiments.analyze'].map((t) => html`<button class="btn sm" data-run="${t}">Run ${t}</button>`)}</div>
        <div class="table-wrap"><table><thead><tr><th>Type</th><th>Status</th><th>Attempts</th><th>Run after</th><th>Updated</th><th>Error</th><th></th></tr></thead><tbody>
        ${jobs.map((j) => html`<tr><td><code>${j.type}</code></td><td>${badge(j.status)}</td><td class="num">${j.attempts}/${j.max_attempts}</td><td class="small">${fmtDate(j.run_after)}</td><td class="small">${ago(j.updated_at)}</td><td class="small">${j.last_error ?? ''}</td>
          <td class="nowrap"><button class="btn sm ghost" data-events="${j.id}">Log</button>${['failed', 'paused', 'cancelled'].includes(j.status) && !j.type.startsWith('publish.post') ? html`<button class="btn sm" data-retry="${j.id}">Retry</button>` : ''}${['queued', 'paused', 'failed'].includes(j.status) ? html`<button class="btn sm ghost" data-cancel="${j.id}">Cancel</button>` : ''}</td></tr>`)}
        </tbody></table></div>`);
      body.querySelectorAll('[data-run]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/jobs/run/${b.dataset.run}`);
          await views.jobs();
        }, 'Queued');
      });
      body.querySelectorAll('[data-events]').forEach((b) => {
        b.onclick = async () => {
          const r = await api('GET', `/api/jobs/${b.dataset.events}`);
          modal(`Job ${r.job.type}`, html`<p class="small">Payload: <code>${JSON.stringify(r.job.payload)}</code></p><table><tbody>${r.events.map((e) => html`<tr><td class="small nowrap">${fmtDate(e.at)}</td><td>${badge(e.level === 'error' ? 'fail' : e.level === 'warn' ? 'warn' : '', e.level)}</td><td class="small">${e.message}</td></tr>`)}</tbody></table>${r.job.result ? html`<h3>Result</h3><pre>${JSON.stringify(r.job.result, null, 2)}</pre>` : ''}`.toString());
        };
      });
      for (const [attr, path] of [['data-retry', 'retry'], ['data-cancel', 'cancel']]) {
        body.querySelectorAll(`[${attr}]`).forEach((b) => {
          b.onclick = () => act(b, async () => {
            await api('POST', `/api/jobs/${b.getAttribute(attr)}/${path}`);
            await views.jobs();
          });
        });
      }
    },
    async costs() {
      const c = await api('GET', '/api/costs');
      mount(body, html`<div class="grid g3">
          <div class="card stat"><div class="label">Today (${c.day})</div><div class="value">${money(c.today)}</div><div class="small muted">limit ${money(c.limits.dailyUsd)}</div></div>
          <div class="card stat"><div class="label">This month</div><div class="value">${money(c.thisMonth)}</div><div class="small muted">limit ${money(c.limits.monthlyUsd)}</div></div>
          <div class="card stat"><div class="label">Per-job cap</div><div class="value">${money(c.limits.perJobMaxUsd)}</div><div class="small muted">larger estimates are refused</div></div></div>
        <div class="card"><h2>Recent paid calls</h2>${c.recent.length ? html`<table><thead><tr><th>When</th><th>Provider</th><th>Operation</th><th>Model</th><th class="num">Estimate</th><th class="num">Actual</th></tr></thead><tbody>${c.recent.map((r) => html`<tr><td class="small">${fmtDate(r.at)}</td><td>${r.provider}</td><td>${r.operation}</td><td class="small">${r.model ?? ''}</td><td class="num">${money(r.estimated_usd)}</td><td class="num">${r.actual_usd === null ? '—' : money(r.actual_usd)}${r.cached ? ' (cache)' : ''}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No paid calls yet. Template drafts, the Windows voice and rendering are free.</p>`}</div>
        <div class="card"><h2>Price table</h2><pre>${JSON.stringify(c.pricing, null, 2)}</pre><p class="help">Edit config/pricing.json. Unknown prices block paid calls so limits can always be enforced.</p></div>`);
    },
    async dataflows() {
      const d = await api('GET', '/api/dataflows');
      mount(body, html`<p class="small">${d.note}</p><table><thead><tr><th>Flow</th><th>Where</th><th>What is sent</th><th>Cost</th><th>Active</th></tr></thead><tbody>${d.flows.map((f) => html`<tr><td><strong>${f.name}</strong><div class="help">${f.direction}</div></td><td class="small">${f.hosts.join(', ') || 'this PC only'}</td><td class="small">${f.sends}</td><td class="small">${f.cost}</td><td>${f.active ? badge('active') : badge('', 'off')}</td></tr>`)}</tbody></table>`);
    },
    async assets() {
      const assets = await api('GET', '/api/assets');
      mount(body, assets.length ? html`<table><thead><tr><th>Asset</th><th>Kind</th><th>Rights</th><th>Privacy</th><th></th></tr></thead><tbody>${assets.map((a) => html`<tr><td>${a.url ? html`<a href="${a.url}" target="_blank" rel="noopener">${a.original_name}</a>` : a.original_name}<div class="help">${fmtDate(a.created_at)}${a.content_id ? ` · item ${a.content_id}` : ''}</div></td><td>${a.kind}</td><td class="small">${a.usage_rights}${a.license ? ` · ${a.license}` : ''}${a.kind === 'music' ? ` · platforms: ${a.platforms.join(', ')}` : ''}${a.voice_consent ? ' · voice consent ✓' : ''}</td>
        <td>${['screenshot', 'screen_recording', 'page_still'].includes(a.kind) ? (a.privacy_checked ? badge('pass', 'checked') : html`<button class="btn sm" data-priv="${a.id}">I checked it</button>`) : '—'}</td><td><button class="btn sm ghost" data-del="${a.id}">Delete</button></td></tr>`)}</tbody></table>` : html`<div class="empty">No uploads yet.</div>`);
      body.querySelectorAll('[data-priv]').forEach((b) => {
        b.onclick = () => confirm('Confirm you watched/viewed it and it shows no names, emails, tokens, browser tabs, notifications or other private information.') && act(b, async () => {
          await api('POST', `/api/assets/${b.dataset.priv}/privacy-checked`);
          await views.assets();
        });
      });
      body.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = () => confirm('Delete this file?') && act(b, async () => {
          await api('DELETE', `/api/assets/${b.dataset.del}`);
          await views.assets();
        });
      });
    },
    async logs() {
      const logs = await api('GET', '/api/logs');
      mount(body, html`<p class="small muted">Today's structured log (newest first, secrets redacted). Files: data/logs/app-YYYY-MM-DD.jsonl</p><table><tbody>${logs.map((l) => html`<tr><td class="small nowrap">${fmtDate(l.ts)}</td><td>${badge(l.level === 'error' ? 'fail' : l.level === 'warn' ? 'warn' : '', l.level)}</td><td class="small">${l.msg}${l.data ? html`<div class="help">${JSON.stringify(l.data).slice(0, 300)}</div>` : ''}</td></tr>`)}</tbody></table>`);
    },
  };
  tabs(el.querySelector('#o-tabs'), [['controls', 'Controls & backups'], ['jobs', 'Jobs'], ['costs', 'Costs'], ['dataflows', 'Data flows'], ['assets', 'Assets & rights'], ['logs', 'Logs']], (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`)));
}
