// R4-V2 P7-S1: System > Safety and backups. The emergency stop (a confirm that starts on Cancel), the four pause switches, the background
// work line, backups (back up now, test, restore, delete, the backup folder) and the database clean-up. Backups and clean-up are laptop only:
// on a phone those buttons show the reason and nothing is sent. A phone may STOP and PAUSE (safe from anywhere); RELEASE and RESUME are
// laptop actions (the server refuses them from the phone), so there they are unavailable and say "Only on the laptop".
// Words: settingsA.system. Data: system.api.js.
import { html } from '../../core/dom.js';
import { attr, button, fmt, plural } from '../../ui/button.js';
import { switchControl } from '../../ui/switch.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { STRINGS } from '../../strings/en.js';
import { estopPlan, pauseRows, workerLine, backupRows, backupSummary, stampIso, whenText, sizeText } from './system.model.js';
import { setEmergencyStop, setPause, backupNow, verifyBackup, restoreBackup, deleteBackup, verifyVault, restoreVault, pruneOldRows } from './system.api.js';
import { card, chip, done, problem, uid } from './settings-a.parts.js';

const T = STRINGS.settingsA;
const S = T.system;

const why = (readOnly) => (readOnly ? T.readOnly.short : undefined);

function estopCard(ops, readOnly) {
  const on = Boolean(ops.ops.emergencyStop);
  // On a phone the stop stays available; only releasing it is unavailable.
  const body = html`<p class="pp-set-card__sub">${on ? S.estop.onText : S.estop.offText}</p>
<div class="pp-set-actions">${button({ label: on ? S.estop.releaseButton : S.estop.stopButton, variant: on ? 'neo' : 'danger', action: 'estop', disabledReason: on && readOnly ? S.onlyLaptop : undefined })}</div>`;
  return card({ id: 'sys-estop', title: S.estop.title, head: chip({ tone: on ? 'bad' : 'ok', word: on ? S.estop.on : S.estop.off }), body });
}

/**
 * One pause switch. A switch that is ON means the part is RUNNING (as on the Automations page); `r.on` from the model is the server's "paused", so the switch shows its opposite.
 * On a phone a running part may be switched off (a pause); it is marked data-phone-ok so the phone lock leaves it alone.
 * A paused part (switch off) would be resumed by switching it on: it stays locked, with the reason written beside it and linked to it.
 */
function pauseRow(r, readOnly) {
  const resume = readOnly && r.on;
  const whyId = `pause-${r.key}-why`;
  const label = html`<span class="field-label" id="pause-${r.key}-l">${r.label}</span>`;
  const text = resume ? html`<span class="pp-set-switch__text">${label}<span class="hint" id="${whyId}">${S.onlyLaptop}</span></span>` : label;
  return html`<li class="pp-set-switch"${attr('data-phone-ok', readOnly && !r.on ? true : null)}>${text}${switchControl({ id: `pause-${r.key}`, labelledBy: `pause-${r.key}-l`, on: !r.on, describedBy: resume ? whyId : null })}</li>`;
}

function pausesCard(ops, readOnly) {
  const rows = pauseRows(ops.ops.paused).map((r) => pauseRow(r, readOnly));
  return card({ id: 'sys-pause', title: S.pauses.title, sub: S.pauses.sub, body: html`<ul class="pp-set-rows">${rows}</ul>` });
}

function workerCard(ops) {
  const gaps = ops.sleepGaps ?? [];
  const last = ops.lastSchedulerTick ? fmt(S.worker.lastTick, { when: whenText(ops.lastSchedulerTick) }) : S.worker.neverTick;
  const asleep = gaps.length ? html`<p class="pp-set-meta">${plural(gaps.length, S.worker.asleep)}</p>` : '';
  const workerPausedFlag = Boolean(ops.ops?.paused?.worker);
  const workerTone = workerPausedFlag ? 'warn' : ops.worker?.running === false ? 'off' : 'ok';
  const workerWord = workerPausedFlag ? S.worker.pausedWord : ops.worker?.running === false ? S.worker.notRunningWord : S.worker.runningWord;
  return card({ id: 'sys-worker', title: S.worker.title, head: chip({ tone: workerTone, word: workerWord }), body: html`<p class="pp-set-card__sub">${workerLine(ops)}</p><p class="pp-set-meta">${last}</p>${asleep}` });
}

function vaultHtml(v, readOnly) {
  const B = S.backups;
  if (!v?.configured) return html`<div class="pp-set-note" data-tone="info"><p>${B.vaultOff}</p></div>`;
  if (!v.reachable) return html`<div class="pp-set-note" data-tone="bad"><p><strong>${B.vaultLost}</strong> ${v.problem ?? ''}</p></div>`;
  const n = v.newestKnown ?? (v.newest?.unreadable ? null : v.newest);
  const stamp = n?.stamp ?? v.stamps?.[0];
  const line = n ? fmt(B.vaultNewest, { when: whenText(n.createdAt), files: n.uploads, size: sizeText(n.bytes), count: v.count }) : v.count ? B.vaultNoneReadable : B.vaultNone;
  const warn = v.lastError ? html`<p class="err">${fmt(B.vaultLastFailed, { error: v.lastError.error })}</p>` : v.count && v.stale ? html`<p class="err">${B.vaultStale}</p>` : '';
  const foreign = v.newest && !v.newest.known ? html`<p class="pp-set-meta">${B.vaultForeign}</p>` : '';
  const pick = stamp
    ? html`<div class="pp-set-actions"><div class="field-box"><label class="field-label" for="vault-stamp">${B.vaultPick}</label><select class="input" id="vault-stamp">${(v.stamps?.length ? v.stamps : [stamp]).map((s) => html`<option value="${s}">${whenText(stampIso(s))}</option>`)}</select></div>${button({ label: B.vaultTest, variant: 'quiet', action: 'vault-verify', disabledReason: why(readOnly) })}${button({ label: B.vaultRestore, variant: 'quiet', action: 'vault-restore', disabledReason: why(readOnly) })}</div>`
    : '';
  return html`<p class="pp-set-card__sub">${line}</p>${warn}${foreign}${pick}`;
}

function backupsCard(ops, readOnly) {
  const B = S.backups;
  const rows = backupRows(ops.backups);
  const list = rows.length
    ? html`<ul class="pp-set-rows">${rows.map((b) => html`<li data-backup="${b.name}"><span><strong>${b.created}</strong> <span class="pp-set-meta">${b.holds} · ${b.size}</span></span><span class="pp-set-actions">${button({ label: B.test, variant: 'quiet', size: 'sm', id: uid('bk-test', b.name), action: 'backup-verify', ariaLabel: fmt(B.testAria, { when: b.created }), disabledReason: why(readOnly) })}${button({ label: B.restore, variant: 'quiet', size: 'sm', id: uid('bk-restore', b.name), action: 'backup-restore', ariaLabel: fmt(B.restoreAria, { when: b.created }), disabledReason: why(readOnly) })}${button({ label: B.delete, variant: 'quiet', size: 'sm', id: uid('bk-delete', b.name), action: 'backup-delete', ariaLabel: fmt(B.deleteAria, { when: b.created }), disabledReason: why(readOnly) })}</span></li>`)}</ul>`
    : html`<p class="pp-set-meta">${B.none}</p>`;
  const failed = ops.lastBackup && ops.lastBackup.ok === false ? html`<div class="pp-set-note" data-tone="bad"><p><strong>${B.failed}</strong> ${ops.lastBackup.problem ?? ''}</p></div>` : '';
  return card({ id: 'sys-backups', title: B.title, sub: B.sub, body: html`${failed}${vaultHtml(ops.vault, readOnly)}<div class="pp-set-actions">${button({ label: B.now, variant: 'neo', action: 'backup-now', disabledReason: why(readOnly) })}</div><h3 class="pp-set-h3">${B.laptop}</h3>${list}<p class="pp-set-meta" data-slot="backup-result"></p><p class="pp-set-meta">${B.help}</p>` });
}

function pruneCard(readOnly) {
  return card({ id: 'sys-prune', title: S.prune.title, sub: S.prune.sub, body: html`<div class="pp-set-actions">${button({ label: S.prune.button, variant: 'secondary', action: 'prune', disabledReason: why(readOnly) })}</div><p class="pp-set-meta" data-slot="prune-result"></p>` });
}

/** The panel body for GET /api/ops. */
export function safetyHtml(ops, { readOnly = false } = {}) {
  return html`<div class="pp-set-grid">${estopCard(ops, readOnly)}${workerCard(ops)}</div><div class="pp-set-grid">${pausesCard(ops, readOnly)}${pruneCard(readOnly)}</div>${backupsCard(ops, readOnly)}`;
}

const result = (root, slot, text) => { const el = root.querySelector(`[data-slot="${slot}"]`); if (el) el.textContent = text; };

/**
 * Actions of the panel. ctx = { root (the page), reload() (draws the panel again), ops() (the data on screen), focus(...selectors) (back to a control after the redraw) }.
 * deps (tests): the api calls, confirm, done and problem. A failed test is drawn at the button that ran it.
 */
export function safetyActions(ctx, deps = {}) {
  const A = { setEmergencyStop, backupNow, verifyBackup, deleteBackup, verifyVault, restoreBackup, restoreVault, pruneOldRows, ...deps };
  const say = deps.done ?? done;
  const show = deps.problem ?? problem;
  const back = (...selectors) => ctx.focus?.(...selectors);
  const rowName = (el) => el.closest('[data-backup]')?.getAttribute('data-backup');
  const ask = (el, o) => (deps.confirm ?? confirmDialog)({ cancelLabel: T.common.cancel, danger: true, opener: el, ...o });
  return {
    estop: async (el) => {
      const plan = estopPlan(Boolean(ctx.ops().ops.emergencyStop));
      if (!await ask(el, { title: plan.title, body: plan.body, confirmLabel: plan.confirmLabel, danger: plan.danger, cancelLabel: plan.cancelLabel })) return;
      const on = await A.setEmergencyStop(plan.nextOn);
      await ctx.reload();
      back('[data-action="estop"]');
      say(on ? S.estop.saidOn : S.estop.saidOff);
    },
    'backup-now': async (el) => {
      el.setAttribute('aria-busy', 'true');
      result(ctx.root, 'backup-result', S.backups.working);
      const r = await A.backupNow().catch((err) => { result(ctx.root, 'backup-result', ''); throw err; });
      await ctx.reload();
      back('[data-action="backup-now"]');
      say(r.queued ? S.backups.queued : backupSummary(r.job.result));
    },
    'backup-verify': async (el) => {
      const r = await A.verifyBackup(rowName(el));
      if (r.ok) say(fmt(S.backups.testOk, { videos: r.contentItems, files: r.assets })); else show(fmt(S.backups.testFailed, { problem: r.problem }), el);
    },
    'backup-restore': async (el) => {
      if (!await ask(el, { title: S.backups.restoreTitle, body: S.backups.restoreBody, confirmLabel: S.backups.restoreConfirm })) return;
      say((await A.restoreBackup(rowName(el))).note);
    },
    'backup-delete': async (el) => {
      const ops = ctx.ops();
      const row = ops.backups.find((b) => b.name === rowName(el));
      const warn = row && !row.databaseOnly && !ops.vault?.newest ? ` ${S.backups.deleteWarn}` : '';
      if (!await ask(el, { title: S.backups.deleteTitle, body: `${S.backups.deleteBody}${warn}`, confirmLabel: S.backups.deleteConfirm })) return;
      await A.deleteBackup(rowName(el));
      await ctx.reload();
      back('[data-action="backup-now"]');
      say(S.backups.saidDeleted);
    },
    'vault-verify': async (el) => {
      const r = await A.verifyVault(ctx.root.querySelector('#vault-stamp').value);
      if (r.ok) say(fmt(S.backups.vaultTestOk, { videos: r.contentItems, files: r.uploads })); else show(fmt(S.backups.testFailed, { problem: r.problem }), el);
    },
    'vault-restore': async (el) => {
      const stamp = ctx.root.querySelector('#vault-stamp').value;
      if (!await ask(el, { title: S.backups.vaultRestoreTitle, body: fmt(S.backups.vaultRestoreBody, { when: whenText(stampIso(stamp)) }), confirmLabel: S.backups.restoreConfirm })) return;
      try { say((await A.restoreVault(stamp)).note); } catch (err) {
        if (err?.code !== 'untrusted_snapshot') throw err;
        if (!await ask(el, { title: S.backups.untrustedTitle, body: `${err.message} ${S.backups.untrustedBody}`, confirmLabel: S.backups.untrustedConfirm })) return;
        say((await A.restoreVault(stamp, { trustUnknown: true })).note);
      }
    },
    prune: async (el) => {
      el.setAttribute('aria-busy', 'true');
      const r = await A.pruneOldRows();
      const P = S.prune.parts;
      const parts = [[P.jobEvents, r.jobEvents], [P.aiCache, r.aiCache], [P.auditLog, r.auditLog]].filter(([, n]) => n > 0).map(([name, n]) => `${name}: ${n}`);
      const text = parts.length ? fmt(S.prune.removed, { parts: parts.join(', ') }) : S.prune.nothing;
      result(ctx.root, 'prune-result', text);
      say(text);
    },
  };
}

/**
 * One click on a pause switch. A second click while the first call runs is ignored (no toggle), so a fast double click cannot end on the wrong
 * state; a failed call flips the switch back. `allow(el)` false (a phone must not resume) = the click is not taken and nothing flips.
 * Returns whether the click was taken.
 */
export function createPauseClick({ toggle, apply, fail, busy = new Set(), allow = () => true }) {
  return async (el) => {
    if (!allow(el) || busy.has(el.id)) return false;
    busy.add(el.id);
    const on = toggle(el);
    try { await apply(el, on); } catch (err) { toggle(el); fail(err, el); } finally { busy.delete(el.id); }
    return true;
  };
}

/** The pause switches act at once (no save bar: it is a switch on a machine, not a form). A failed call flips the switch back. `running` = the state of the switch after the click. */
export function pauseSwitch(el, running) {
  const key = el.id.replace(/^pause-/, '');
  return setPause(key, !running).then(() => done(fmt(running ? S.pauses.saidResumed : S.pauses.saidPaused, { what: S.pauses[key].toLowerCase() })));
}
