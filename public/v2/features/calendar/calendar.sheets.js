// R4-V2 P6-CAL wave 4: the Pick topic and Edit slot sheets of a plan slot (v1 calendar.js had both as modals). Built on pp-dialog (a bottom sheet on a
// phone): focus goes in by the X10 rule and comes back to the button that opened it. The words are strings/en.js block `calendar.sheets`.
// save(...) does the server call; when it fails the sheet stays open with the reason in a line at its top (said assertively). closed resolves to
// { ok: true, ... } after a save, otherwise undefined. The rules are in calendar.slot.js (pure, tested).
import { createDialog, dialogButton } from '../../ui/pp-dialog.js';
import { field } from '../../ui/field.js';
import { html } from '../../core/dom.js';
import { attr, icon, fmt } from '../../ui/button.js';
import { announce } from '../../core/a11y.js';
import { STRINGS } from '../../strings/en.js';
import { STATUSES, slotForm, slotProblems, slotPatch, topicOptions } from './calendar.slot.js';
import { failText } from '../../core/request.js';

const T = STRINGS.calendar.sheets;
const FAILED_ID = 'slot-failed';
const IDS = Object.freeze({ title: 'slot-title', hook: 'slot-hook', date: 'slot-date', status: 'slot-status', notes: 'slot-notes', topic: 'slot-topic' });

const selectHtml = ({ id, label, options, value, hint }) => html`<div class="field-box"><label class="field-label" for="${id}">${label}</label><select class="input" id="${id}"${attr('aria-describedby', hint ? `${id}-hint` : null)}>${options.map((o) => html`<option value="${o.value}"${attr('lang', o.lang || null)}${attr('selected', o.value === value ? true : null)}>${o.label}</option>`)}</select>${hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : ''}</div>`;
const failedLine = (text) => (text ? html`<p class="err" id="${FAILED_ID}">${icon('alert')}<span>${text}</span></p>` : '');

/** Runs `save` once at a time; a failure is shown in the sheet and said, a success closes it with `result`. */
function submitter({ handle, save, say, button, failed, result }) {
  let busy = false;
  return async () => {
    if (busy) return;
    busy = true;
    button().setAttribute('aria-busy', 'true');
    try {
      await save();
      handle.close(result);
    } catch (err) {
      const text = failText(err, fmt(failed, { why: err.message }));
      handle.bodyEl.querySelector(`#${FAILED_ID}`)?.remove();
      handle.bodyEl.insertAdjacentHTML('afterbegin', String(failedLine(text)));
      say('assertive', text);
    } finally {
      busy = false;
      button().removeAttribute('aria-busy');
    }
  };
}

const footer = (doc, words, submitBtn, handle) => [dialogButton(doc, { label: words.cancel, variant: 'quiet', onClick: () => handle.close() }), submitBtn];

/** { slot: plan item, topics: GET /api/topics rows, save(topicId) } -> the open dialog handle (handle.closed resolves { ok, topicId } or undefined). */
export function openPickTopic({ slot, topics, save, say = announce, doc = globalThis.document, opener = null }) {
  const options = topicOptions(topics);
  let submitBtn = null;
  const handle = createDialog({
    title: T.pick.title, sheet: true, closeLabel: T.pick.close, doc, opener,
    content: (body) => {
      body.innerHTML = options.length
        ? String(selectHtml({ id: IDS.topic, label: T.pick.label, options, value: slot.topicId ?? options[0].value, hint: T.pick.hint }))
        : `<p class="hint">${T.pick.none}</p>`;
    },
    footer: (foot, h) => {
      submitBtn = dialogButton(doc, {
        label: T.pick.submit, variant: 'primary', role: 'submit',
        onClick: () => {
          const topicId = h.bodyEl.querySelector(`#${IDS.topic}`)?.value;
          if (topicId) submitter({ handle: h, save: () => save(topicId), say, button: () => submitBtn, failed: T.pick.failed, result: { ok: true, topicId } })();
        },
      });
      if (!options.length) submitBtn.setAttribute('aria-disabled', 'true');
      foot.append(...footer(doc, T.pick, submitBtn, h));
    },
  });
  return handle.open();
}

const editFields = (v, p) => html`${field({ id: IDS.title, label: T.edit.fields.title, value: v.title, required: true, error: p.title ? T.edit.errors.title : null })}${field({ id: IDS.hook, label: T.edit.fields.hook, value: v.hook })}${field({ id: IDS.date, label: T.edit.fields.date, type: 'date', value: v.date, required: true, error: p.date ? T.edit.errors.date : null })}${selectHtml({ id: IDS.status, label: T.edit.fields.status, options: STATUSES.map((s) => ({ value: s, label: T.edit.statuses[s] })), value: v.status })}${field({ id: IDS.notes, label: T.edit.fields.notes, type: 'textarea', value: v.notes })}`;

/** { slot: plan item, save(patch), dateLabel } -> the open dialog handle (handle.closed resolves { ok, patch } or undefined). */
export function openEditSlot({ slot, save, dateLabel, say = announce, doc = globalThis.document, opener = null }) {
  let submitBtn = null;
  const read = (body) => Object.fromEntries(Object.keys(slotForm({})).map((k) => [k, body.querySelector(`#${IDS[k]}`)?.value ?? '']));
  function show(body, values, problems) {
    body.innerHTML = String(editFields(values, problems));
    const first = ['title', 'date'].find((k) => problems[k]);
    if (first) { body.querySelector(`#${IDS[first]}`)?.focus({ preventScroll: true }); say('assertive', T.edit.errors[first]); }
  }
  function attempt(h) {
    const values = read(h.bodyEl);
    const problems = slotProblems(values);
    if (Object.keys(problems).length) { show(h.bodyEl, values, problems); return; }
    const patch = slotPatch(values);
    submitter({ handle: h, save: () => save(patch), say, button: () => submitBtn, failed: T.edit.failed, result: { ok: true, patch } })();
  }
  const handle = createDialog({
    title: fmt(T.edit.title, { date: dateLabel }), sheet: true, closeLabel: T.edit.close, doc, opener,
    content: (body) => { body.innerHTML = String(editFields(slotForm(slot), {})); },
    footer: (foot, h) => {
      submitBtn = dialogButton(doc, { label: T.edit.submit, variant: 'primary', role: 'submit', onClick: () => attempt(h) });
      foot.append(...footer(doc, T.edit, submitBtn, h));
    },
  });
  return handle.open();
}
