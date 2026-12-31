// R4-V2 P7-S1: the "Keys" tab of AI. One row for each key: its name, whether it is saved and when, a password field to add or replace it,
// and Remove. The saved value is never shown: there is no way to read it back. A pasted key goes to the server in one call, the field is
// emptied at once, and no message, announcement or error ever contains it (the messages use the key's NAME).
import { html } from '../../core/dom.js';
import { button } from '../../ui/button.js';
import { field } from '../../ui/field.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { STRINGS } from '../../strings/en.js';
import { secretCheck } from './secrets.model.js';
import { saveSecret, removeSecret } from './ai.api.js';
import { dayText } from './accounts.model.js';
import { card, chip, done, problem, focusAfter, uid } from './settings-a.parts.js';
import { failText } from '../../core/request.js';

const T = STRINGS.settingsA;
const S = T.secrets;
const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));

// A token of a closed service: no field and no Save, only Remove when one is saved.
function removeOnlyRow(r, status, reason) {
  return html`<li class="pp-set-key" data-secret-row="${r.name}" data-secret-set="${r.set}" data-problem-host><div class="pp-set-key__name"><strong>${r.label}</strong>${r.hint ? html`<span class="pp-set-meta">${r.hint}</span>` : ''}${status}</div>
<div class="pp-set-key__edit">${r.set ? button({ label: S.remove, variant: 'quiet', id: uid('key-remove', r.name), action: 'secret-remove', ariaLabel: fill(S.removeAria, { name: r.label }), disabledReason: reason }) : ''}</div></li>`;
}

function rowHtml(r, readOnly) {
  const status = r.set ? chip({ tone: 'ok', word: r.updated ? fill(S.savedOn, { day: dayText(r.updated) }) : S.saved }) : chip({ tone: 'warn', word: S.notSet });
  const reason = readOnly ? T.readOnly.short : undefined;
  if (r.removeOnly) return removeOnlyRow(r, status, reason);
  const input = field({ id: `secret-${r.name}`, label: fill(r.set ? S.replaceLabel : S.addLabel, { name: r.label }), type: 'password', attrs: { autocomplete: 'new-password', spellcheck: 'false', 'data-secret': r.name } });
  return html`<li class="pp-set-key" data-secret-row="${r.name}" data-secret-set="${r.set}" data-problem-host><div class="pp-set-key__name"><strong>${r.label}</strong>${r.hint ? html`<span class="pp-set-meta">${r.hint}</span>` : ''}${status}</div>
<div class="pp-set-key__edit">${input}${button({ label: r.set ? S.replace : S.save, variant: r.set ? 'secondary' : 'neo', id: uid('key-save', r.name), action: 'secret-save', ariaLabel: fill(S.saveAria, { name: r.label }), disabledReason: reason })}${r.set ? button({ label: S.remove, variant: 'quiet', id: uid('key-remove', r.name), action: 'secret-remove', ariaLabel: fill(S.removeAria, { name: r.label }), disabledReason: reason }) : ''}</div></li>`;
}

/** The panel body for secretRows(). */
export function secretsHtml(rows, { readOnly = false } = {}) {
  const groups = rows.groups.map((g) => card({ id: `keys-${g.group.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: g.group, body: html`<ul class="pp-set-keys">${g.rows.map((r) => rowHtml(r, readOnly))}</ul>` }));
  const signIns = rows.connected.length
    ? card({ id: 'keys-signins', title: S.signInsTitle, sub: S.signInsNote, body: html`<ul class="pp-set-list">${rows.connected.map((c) => html`<li>${chip({ tone: c.set ? 'ok' : 'off', word: c.set ? S.stored : S.none })}<span>${c.label}</span></li>`)}</ul>` })
    : '';
  return html`<div class="pp-set-note" data-tone="info" role="note"><p>${S.intro}</p></div>${groups}${signIns}`;
}

/**
 * Actions of the panel. ctx = { panel, redraw(), changed() } (changed: the AI tab shows key status too, so it is updated when shown again).
 * deps (tests): save, remove, confirm, done, problem. A failed save is drawn in the row and says the old key is still in use; Replace asks first;
 * after the panel is drawn again focus goes back to the same row.
 */
export function secretActions(ctx, deps = {}) {
  const save = deps.save ?? saveSecret;
  const remove = deps.remove ?? removeSecret;
  const ask = deps.confirm ?? confirmDialog;
  const say = deps.done ?? done;
  const show = deps.problem ?? problem;
  const rowOf = (el) => el.closest('[data-secret-row]');
  const labelOf = (row) => row.querySelector('strong')?.textContent ?? '';
  const backToRow = (name) => focusAfter(ctx.panel, `[data-secret-row="${name}"] input[data-secret]`);
  return {
    'secret-save': async (el) => {
      const row = rowOf(el);
      const input = row.querySelector('input[data-secret]');
      const check = secretCheck(input.value);
      if (!check.ok) { show(check.reason, input, { invalid: true }); input.focus(); return; }
      input.removeAttribute('aria-invalid');
      const name = row.getAttribute('data-secret-row');
      const label = labelOf(row);
      if (row.getAttribute('data-secret-set') === 'true') {
        const yes = await ask({ title: fill(S.replaceTitle, { name: label }), body: S.replaceBody, confirmLabel: S.replaceConfirm, cancelLabel: T.common.cancel, danger: true, opener: el });
        if (!yes) { input.value = ''; return; }
      }
      try { await save(name, check.value); } catch (err) {
        throw Object.assign(new Error(failText(err, fill(row.getAttribute('data-secret-set') === 'true' ? S.notSaved : S.notSavedNew, { name: label }))), { cause: err }); // the server's words may be technical: the row says what happened to the key
      } finally { input.value = ''; }
      ctx.changed();
      await ctx.redraw();
      backToRow(name);
      say(fill(S.saidSaved, { name: label }));
    },
    'secret-remove': async (el) => {
      const row = rowOf(el);
      const label = labelOf(row);
      const name = row.getAttribute('data-secret-row');
      const ok = await ask({ title: fill(S.removeTitle, { name: label }), body: S.removeBody, confirmLabel: S.removeConfirm, cancelLabel: T.common.cancel, danger: true, opener: el });
      if (!ok) return;
      await remove(name);
      ctx.changed();
      await ctx.redraw();
      backToRow(name);
      say(fill(S.saidRemoved, { name: label }));
    },
  };
}
