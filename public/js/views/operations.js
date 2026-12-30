import { api, act, html, mount, badge, fmtDate, ago, money, tabs, modal, state, toast } from '../lib.js';

// A vault snapshot's name is its UTC time with - for : and . (2026-10-18T02-30-00-000Z).
const stampIso = (s) => `${s.slice(0, 10)}T${s.slice(11, 13)}:${s.slice(14, 16)}:${s.slice(17, 19)}.${s.slice(20, 23)}Z`;
const gb = (n) => (n / 1e9).toFixed(2);

// Kaggle accounts (src/cloud/accounts.js): each saved token's account, the jobs it does, and this Kaggle week's GPU.
const ROLE_LABEL = { render: 'Video render', transcribe: 'Takes transcription', clips: 'AI clips', voice: 'Voice (IndicF5)' };
const hours = (m) => (m / 60).toFixed(1);
function kaggleCard(k) {
  const name = (a) => (a.configured ? a.owner ?? 'token saved: press Check' : 'no token');
  const nearly = (a) => a.owner && a.minutes >= k.budgetMinutes - k.reserveMinutes;
  const weekStart = new Date(k.weekStart).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return html`<div class="card"><div class="spread"><h2>Kaggle accounts (free GPU)</h2><button class="btn sm" type="button" data-kg-check>Check accounts</button></div>
    <p class="small">Each job type uses its own account, so a render, a transcription and AI clips can run at the same time. Tokens go in Setup → Secrets (account 1, 2, 3). An account that has nearly used its week (${hours(k.budgetMinutes)} h, half an hour kept back) gets no new work: this PC does it, and you pick another account here. Nothing switches account by itself.${k.cloudOn ? '' : ' The cloud is off now: Setup → Advanced → Kaggle.'}</p>
    <div class="table-wrap"><table><thead><tr><th>Account</th><th>Kaggle user</th><th>Does</th><th class="num">This week</th><th></th></tr></thead><tbody>
    ${k.accounts.map((a) => html`<tr><td>Account ${a.slot}</td><td>${a.configured ? html`<strong>${name(a)}</strong>` : html`<span class="muted">${name(a)}</span>`}</td>
      <td>${a.roles.length ? a.roles.map((r) => ROLE_LABEL[r]).join(', ') : html`<span class="muted">—</span>`}</td>
      <td class="num">${hours(a.minutes)} / ${hours(k.budgetMinutes)} h</td><td>${nearly(a) ? badge('warn', 'nearly used') : a.configured ? badge('pass', 'ok') : ''}</td></tr>`)}
    ${k.others.map((o) => html`<tr><td class="muted">outside tools</td><td>${o.owner}</td><td class="muted">runs made outside the app</td><td class="num">${hours(o.minutes)} h</td><td></td></tr>`)}
    </tbody></table></div>
    ${(k.fellBack ?? []).map((f) => html`<div class="alert warn small"><span>${ROLE_LABEL[f.role]}: account ${f.chosen} has no token saved, so account 1 does it. Save its token in Setup → Secrets, or choose another account below.</span></div>`)}
    <p class="help">Kaggle week since ${weekStart} (Saturday 00:00 UTC; kaggle.com shows the exact quota).</p>
    <div class="row">${Object.keys(ROLE_LABEL).map((r) => html`<label class="small">${ROLE_LABEL[r]}
      <select data-kg-role="${r}">${k.accounts.map((a) => html`<option value="${a.slot}" ${k.chosen[r] === a.slot ? 'selected' : ''}>Account ${a.slot}${a.owner ? ` (${a.owner})` : a.configured ? '' : ' (no token)'}</option>`)}</select></label>`)}
      <button class="btn sm primary" type="button" data-kg-save>Save</button></div></div>`;
}
const size = (n) => (n >= 1e9 ? `${gb(n)} GB` : `${(n / 1e6).toFixed(1)} MB`);

/** The backup folder's vault (src/ops/vault.js): off, not reachable, or its newest snapshot with test and restore. */
function vaultCard(v) {
  if (!v?.configured) {
    return html`<div class="alert info"><span><b>Off-laptop copy: off.</b> To keep your recordings and database in your Google Drive too: install Google Drive for desktop, sign in, then Setup → Advanced → backup folder <code>G:\\My Drive</code>. Each recording is stored there once; each day adds the database.</span></div>`;
  }
  if (!v.reachable) return html`<div class="alert danger"><span><b>The backup folder is not reachable.</b> ${v.problem ?? ''}</span></div>`;
  // Shown and started from: the newest snapshot this laptop's app made (a folder someone put there is flagged).
  const n = v.newestKnown ?? (v.newest?.unreadable ? null : v.newest);
  const pickStamp = n?.stamp ?? v.stamps?.[0];
  return html`<p class="small"><b>Vault in ${v.dir}</b>: ${n ? `newest snapshot ${fmtDate(n.createdAt)} (${ago(n.createdAt)}), ${n.uploads} files, ${gb(n.bytes)} GB; ${v.count} snapshot${v.count === 1 ? '' : 's'} kept.` : v.count ? `${v.count} snapshot${v.count === 1 ? '' : 's'}, none readable as this app's.` : 'no snapshot yet. Back up now makes the first (every recording is uploaded once).'}</p>
    ${v.lastError ? html`<div class="alert danger"><span>The last backup to the folder failed (${ago(v.lastError.at)}): ${v.lastError.error}</span></div>`
      : v.count && v.stale ? html`<div class="alert warn"><span>${n ? `The newest snapshot made here is from ${ago(n.createdAt)}` : 'No recent snapshot made here'}: the daily backup has not reached the folder since.</span></div>` : ''}
    ${v.newest && !v.newest.known ? html`<div class="alert warn"><span>The newest snapshot in the folder was not made by the app on this laptop (fine after a new PC or a reinstall; otherwise someone else wrote to the folder). A restore of one like it asks you first.</span></div>` : ''}
    ${pickStamp ? html`<div class="row vault-controls"><button class="btn sm" data-vault-verify="${pickStamp}">Test vault</button> <select data-vault-stamp aria-label="Vault snapshot to restore">${v.stamps.map((s) => html`<option value="${s}" ${s === pickStamp ? 'selected' : ''}>${fmtDate(stampIso(s))}</option>`)}</select> <button class="btn sm ghost" data-vault-restore>Restore from the vault…</button></div>` : ''}`;
}

/** Follow a job until it ends (a backup's first copy to Google Drive can take some minutes). */
async function waitForJob(id, { everyMs = 2000, maxMs = 70 * 60_000 } = {}) {
  for (const until = Date.now() + maxMs; Date.now() < until;) {
    const { job } = await api('GET', `/api/jobs/${id}`);
    if (['succeeded', 'failed', 'cancelled'].includes(job.status)) return job;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  throw new Error('The backup is still running: Operations → Jobs shows it');
}

function backupSummary(r) {
  if (r?.note) return r.note;
  const here = `Backup written (${(r.size / 1e6).toFixed(1)} MB${r.databaseOnly ? ', database' : ''})`;
  const vault = r.vault ? `; vault: ${r.vault.newUploads} new file${r.vault.newUploads === 1 ? '' : 's'} (${(r.vault.newBytes / 1e6).toFixed(0)} MB) uploaded once, ${r.vault.uploads} in all` : '';
  return `${here}${vault}${r.vaultError ? `. The backup to the folder FAILED: ${r.vaultError}` : ''}`;
}

export async function render(el) {
  mount(el, html`<div class="view-head"><div><h1>System</h1><p class="muted">Local scheduling only works while this app runs and the PC is awake. Jobs are stored in SQLite and survive restarts; an interrupted publish is reconciled with the platform before any retry.</p></div></div><div class="tabs" id="o-tabs"></div><div id="o-body"></div>`);
  const body = el.querySelector('#o-body');
  const views = {
    async controls() {
      const o = await api('GET', '/api/ops');
      const p = o.ops.paused;
      mount(body, html`
        ${o.lastBackup && o.lastBackup.ok === false ? html`<div class="backup-failed-banner">
          <div>
            <strong>Backup failed</strong>
            <p>${o.lastBackup.problem ?? 'Backup could not complete'} &mdash; <a href="#/operations">Check in Operations.</a></p>
          </div>
        </div>` : ''}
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
            ${vaultCard(o.vault)}
            <button class="btn primary" data-backup>Back up now</button>
            <h3>On this laptop</h3>
            <div class="backup-items">${o.backups.map((b) => html`<div class="backup-item"><div class="small"><b title="${b.name}">${fmtDate(b.createdAt)}</b> ${b.databaseOnly ? html`<span class="badge info">database only</span>` : html`<span class="badge">with recordings</span>`} <span class="muted nowrap">${size(b.size)}</span></div>
              <div class="row"><button class="btn sm ghost" data-verify="${b.name}">Test restore</button> <button class="btn sm ghost" data-restore="${b.name}">Restore…</button> <button class="btn sm ghost" data-delete="${b.name}" data-full="${b.databaseOnly ? '' : '1'}">Delete…</button></div></div>`)}</div>
            <p class="help">Test restore unpacks a backup to one side and checks its database and recordings; your live data is not touched.${o.vault.configured ? ' With the backup folder on, new backups here hold the database only (your recordings are in the vault, once each); older full backups stay until you delete them.' : ''}</p></div>
        </div>
        <div class="card"><h2>Database housekeeping</h2>
          <p class="small">Deletes old rows from job logs and AI cache (older than ${state.settings?.backup?.dbPruneAfterDays ?? 90} days). The scheduler runs this automatically. The button deletes immediately — the audit trail (backups, secrets, account events) is never pruned.</p>
          <button class="btn sm" data-db-prune>Delete old rows now</button> <span id="db-prune-result" class="small muted"></span>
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
        const job = await api('POST', '/api/ops/backup');
        // Asked now, not taken from when the page loaded: the worker may have been paused or resumed since.
        if ((await api('GET', '/api/ops')).ops.paused.worker) return { note: 'Backup queued: the background worker is paused, so it runs when you resume it' };
        toast('Backing up… (the first copy to Google Drive uploads every recording once; later ones only what is new)');
        const done = await waitForJob(job.id);
        await views.controls();
        if (done.status !== 'succeeded') throw new Error(`Backup failed: ${done.last_error ?? done.status}`);
        return done.result;
      }, backupSummary);
      body.querySelectorAll('[data-vault-verify]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          const r = await api('POST', '/api/ops/backup/vault/verify', { stamp: b.dataset.vaultVerify });
          toast(r.ok ? `Vault test passed: ${r.contentItems} videos, ${r.uploads} files (${r.hashed} re-hashed), database intact` : `Vault test FAILED: ${r.problem}`, r.ok ? '' : 'bad');
        });
      });
      body.querySelectorAll('[data-vault-restore]').forEach((b) => {
        b.onclick = () => {
          const stamp = body.querySelector('[data-vault-stamp]').value;
          if (!confirm(`Restore from the vault snapshot of ${fmtDate(stampIso(stamp))}? Its recordings are copied back from the backup folder (Google Drive downloads them, so this can take a while), and the restore is applied when the app restarts. The current database and uploads are kept as .pre-restore copies, and publishing stays stopped until you lift the emergency stop.`)) return;
          act(b, async () => {
            try {
              toast((await api('POST', '/api/ops/backup/vault/restore', { stamp })).note);
            } catch (err) {
              // Not a snapshot this app made: only on his explicit word, with what that means spelled out.
              if (err.code !== 'untrusted_snapshot' || !confirm(`${err.message}\n\nIs this snapshot yours? OK restores it.`)) throw err;
              toast((await api('POST', '/api/ops/backup/vault/restore', { stamp, trustUnknown: true })).note);
            }
          });
        };
      });
      body.querySelectorAll('[data-delete]').forEach((b) => {
        const warn = b.dataset.full && !o.vault.newest ? ' It holds your recordings, and the backup folder has no snapshot yet.' : '';
        b.onclick = () => confirm(`Delete ${b.dataset.delete} from this laptop? This cannot be undone.${warn}`) && act(b, async () => {
          await api('POST', '/api/ops/backup/delete', { name: b.dataset.delete });
          await views.controls();
        }, 'Backup deleted');
      });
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
      body.querySelector('[data-db-prune]')?.addEventListener('click', (e) => act(e.target, async () => {
        const r = await api('POST', '/api/jobs/run/ops.prune');
        const done = await waitForJob(r.id);
        const res = done.result ?? {};
        const row = (n, v) => v > 0 ? `${n}: ${v}` : null;
        const parts = [row('job_events', res.jobEvents), row('ai_cache', res.aiCache), row('audit_log', res.auditLog)].filter(Boolean);
        const msg = parts.length ? `Pruned: ${parts.join(' · ')}` : 'Nothing to prune yet';
        body.querySelector('#db-prune-result').textContent = msg;
        return { note: msg };
      }));
    },
    async jobs() {
      const jobs = await api('GET', '/api/jobs');
      mount(body, html`<div class="row">${['research.run', 'planning.autodraft', 'report.weekly', 'ops.backup', 'accounts.refresh', 'experiments.analyze'].map((t) => html`<button class="btn sm" data-run="${t}">Run ${t}</button>`)}</div>
        <div class="table-wrap"><table><thead><tr><th>Type</th><th>Status</th><th>Attempts</th><th>Run after</th><th>Updated</th><th>Error</th><th></th></tr></thead><tbody>
        ${jobs.map((j) => html`<tr><td><code>${j.type}</code></td><td>${badge(j.status)}</td><td class="num">${j.attempts}/${j.max_attempts}</td><td class="small">${fmtDate(j.run_after)}</td><td class="small">${ago(j.updated_at)}</td><td class="small">${j.last_error ?? ''}</td>
          <td class="nowrap"><button class="btn sm ghost" data-events="${j.id}">Log</button>${['failed', 'paused', 'cancelled'].includes(j.status) && !j.askAgain && !j.type.startsWith('publish.post') ? html`<button class="btn sm" data-retry="${j.id}">Retry</button>` : ''}${['queued', 'paused', 'failed'].includes(j.status) ? html`<button class="btn sm ghost" data-cancel="${j.id}">Cancel</button>` : ''}</td></tr>`)}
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
      const [c, k] = await Promise.all([api('GET', '/api/costs'), api('GET', '/api/cloud/accounts').catch(() => null)]);
      mount(body, html`${k ? kaggleCard(k) : ''}<div class="grid g3">
          <div class="card stat"><div class="label">Today (${c.day})</div><div class="value">${money(c.today)}</div><div class="small muted">limit ${money(c.limits.dailyUsd)}</div></div>
          <div class="card stat"><div class="label">This month</div><div class="value">${money(c.thisMonth)}</div><div class="small muted">limit ${money(c.limits.monthlyUsd)}</div></div>
          <div class="card stat"><div class="label">Per-job cap</div><div class="value">${money(c.limits.perJobMaxUsd)}</div><div class="small muted">larger estimates are refused</div></div></div>
        <div class="card"><h2>Recent paid calls</h2>${c.recent.length ? html`<table><thead><tr><th>When</th><th>Provider</th><th>Operation</th><th>Model</th><th class="num">Estimate</th><th class="num">Actual</th></tr></thead><tbody>${c.recent.map((r) => html`<tr><td class="small">${fmtDate(r.at)}</td><td>${r.provider}</td><td>${r.operation}</td><td class="small">${r.model ?? ''}</td><td class="num">${money(r.estimated_usd)}</td><td class="num">${r.actual_usd === null ? '—' : money(r.actual_usd)}${r.cached ? ' (cache)' : ''}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No paid calls yet. Template drafts, the Windows voice and rendering are free.</p>`}</div>
        <div class="card"><h2>Price table</h2><pre>${JSON.stringify(c.pricing, null, 2)}</pre><p class="help">Edit config/pricing.json. Unknown prices block paid calls so limits can always be enforced.</p></div>`);
      body.querySelector('[data-kg-check]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
        await api('POST', '/api/cloud/accounts/check');
        await views.costs();
      }, 'Accounts checked'));
      body.querySelector('[data-kg-save]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
        const accounts = Object.fromEntries([...body.querySelectorAll('[data-kg-role]')].map((s) => [s.dataset.kgRole, Number(s.value)]));
        await api('PUT', '/api/settings', { cloud: { accounts } });
        window.dispatchEvent(new Event('app:settings-changed'));
        await views.costs();
      }, 'Saved: each job uses its account'));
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
    async pulse() {
      const d = await api('GET', '/api/ops/pulse');
      const pct = (t) => t.total ? `${Math.round((t.failed / t.total) * 100)}%` : '—';
      const flag = (t) => t.total >= 5 && t.failed / t.total >= 0.30;
      mount(body, html`
        <div class="card">
          <h2>Ops Pulse — last 24 h</h2>
          ${d.types24h.length ? html`<table><thead><tr><th>Job type</th><th class="num">Total</th><th class="num">OK</th><th class="num">Failed</th><th class="num">Fail %</th></tr></thead><tbody>
            ${d.types24h.map((t) => html`<tr class="${flag(t) ? 'row-warn' : ''}"><td>${t.type}</td><td class="num">${t.total}</td><td class="num">${t.succeeded}</td><td class="num">${t.failed}</td><td class="num">${pct(t)}</td></tr>`)}
          </tbody></table>` : html`<p class="muted small">No completed jobs in the last 24 h.</p>`}
          ${d.errorGroups.length ? html`<h3>Error fingerprints (24 h)</h3>
            <table><thead><tr><th>Type</th><th>Error</th><th class="num">Count</th></tr></thead><tbody>
              ${d.errorGroups.map((g) => html`<tr><td>${g.type}</td><td class="small">${g.last_error ?? '(no message)'}</td><td class="num">${g.count}</td></tr>`)}
            </tbody></table>` : ''}
        </div>
        <div class="card">
          <h2>Last 7 days</h2>
          ${d.types7d.length ? html`<table><thead><tr><th>Job type</th><th class="num">Total</th><th class="num">OK</th><th class="num">Failed</th><th class="num">Fail %</th></tr></thead><tbody>
            ${d.types7d.map((t) => html`<tr><td>${t.type}</td><td class="num">${t.total}</td><td class="num">${t.succeeded}</td><td class="num">${t.failed}</td><td class="num">${pct(t)}</td></tr>`)}
          </tbody></table>` : html`<p class="muted small">No completed jobs in the last 7 days.</p>`}
        </div>`);
    },
    async doctor() {
      const d = await api('GET', '/api/ops/health');
      const ICON = { green: '🟢', amber: '🟡', red: '🔴' };
      mount(body, html`<div class="card">
        <div class="spread"><h2>Connection Doctor</h2><button class="btn sm" data-refresh>Refresh</button></div>
        <p class="small">Live check of accounts, tokens and disk. Telegram gets one alert per issue per day (Operations → Connection Doctor).</p>
        <table><thead><tr><th>Source</th><th>Status</th><th>Detail</th></tr></thead><tbody>
          ${d.sources.map((s) => html`<tr>
            <td><strong>${s.label}</strong></td>
            <td>${ICON[s.status] ?? '?'} ${s.status}</td>
            <td class="small ${s.status === 'red' ? 'text-danger' : s.status === 'amber' ? 'text-warn' : 'muted'}">${s.detail ?? '—'}</td>
          </tr>`)}
        </tbody></table>
      </div>`);
      body.querySelector('[data-refresh]').onclick = () => views.doctor();
    },
  };
  tabs(el.querySelector('#o-tabs'), [['controls', 'Controls & backups'], ['jobs', 'Jobs'], ['costs', 'Costs'], ['dataflows', 'Data flows'], ['assets', 'Assets & rights'], ['logs', 'Logs'], ['pulse', 'Ops Pulse'], ['doctor', 'Connection Doctor']], (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`)));
}
