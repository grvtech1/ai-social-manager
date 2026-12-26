// The one question before a Kaggle run (pure): what it uses, what leaves the laptop, whose account. Only his own slot 1 is ever chosen
// beforehand; the account is never switched for him.
import { html } from '../../core/html.js';
import { RISO as R } from '../../strings/en.riso-desk.js';
import { fmt } from '../../strings/en.js';

const count = (n) => Math.round(n).toLocaleString('en-US');

/** accounts = GET /api/riso/voice/accounts, week = GET /api/cloud/accounts (or null), account = the one he picked (or null). */
export function askModel({ lines, takes, accounts, week, account = null }) {
  const list = (accounts?.accounts ?? []).map((a) => Object.freeze({ owner: a.owner, mine: a.slot === 1 }));
  const selected = list.find((a) => a.owner === account)?.owner ?? (account ? null : list.find((a) => a.mine)?.owner ?? null);
  const minutes = week?.accounts?.find((a) => a.owner === selected)?.minutes ?? (selected ? week?.others?.find((a) => a.owner === selected)?.minutes : undefined);
  const budget = week?.budgetMinutes;
  const known = typeof minutes === 'number' && typeof budget === 'number';
  const full = accounts?.slotsAvailable === false;
  return Object.freeze({
    lines, takes, accounts: Object.freeze(list), selected,
    week: selected && known ? fmt(R.ask.week, { owner: selected, used: count(minutes), budget: count(budget) }) : selected ? R.ask.weekUnknown : '',
    used: selected && known ? Object.freeze({ used: count(minutes), budget: count(budget) }) : null,
    block: !list.length ? R.ask.none : full ? fmt(R.ask.full, { max: accounts.maxRuns }) : null,
    canStart: Boolean(selected && list.length && !full && lines > 0 && takes > 0),
  });
}

export function askView(model, busy = false) {
  const many = fmt(model.lines === 1 ? R.ask.linesOne : R.ask.lines, { n: model.lines, takes: model.takes });
  const off = busy || !model.canStart;
  return html`<div class="rd-ask" role="alertdialog" aria-labelledby="rd-ask-title">
<h3 id="rd-ask-title">${R.ask.title}</h3>
<p class="rd-ask-n">${many}</p>
<p>${R.ask.leaves}</p>
${model.accounts.length ? html`<label class="rd-field"><span>${R.ask.account}</span><select data-account data-focus="account">
${model.selected ? '' : html`<option value="">${R.ask.choose}</option>`}
${model.accounts.map((a) => html`<option value="${a.owner}"${a.owner === model.selected ? html` selected` : ''}>${a.mine ? fmt(R.ask.mine, { owner: a.owner }) : a.owner}</option>`)}
</select></label>` : ''}
${model.week ? html`<p>${model.week}</p>` : ''}
${model.block ? html`<p class="rd-bad" role="alert">${model.block}</p>` : ''}
<div class="rd-acts"><button type="button" class="btn y" data-act="voice-start" data-focus="voice-start"${off ? html` disabled` : ''}${busy ? html` aria-busy="true"` : ''}><b>${fmt(model.lines === 1 ? R.ask.startOne : R.ask.start, { n: model.lines, takes: model.takes })}</b>
<span>${model.used ? fmt(R.ask.goWeek, model.used) : R.ask.goUnknown}</span></button>
<button type="button" class="btn" data-act="voice-no" data-focus="voice-no">${R.ask.cancel}</button></div>
</div>`;
}
