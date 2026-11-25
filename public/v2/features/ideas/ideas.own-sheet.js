// R4-V2 P6-B3: the "Start a video" sheet for a topic of his own: one field, the server's 5 to 120 character rule checked first, one button.
// Built on pp-dialog (a bottom sheet on a phone). The words are strings/en.js block `ideas.own`. start(title) does the two server calls
// (api.startOwn); when it fails the sheet stays open with the reason under the field. closed resolves to { ok: true, title } or undefined.
import { createDialog, dialogButton } from '../../ui/pp-dialog.js';
import { field, bindFieldCounters } from '../../ui/field.js';
import { fmt } from '../../ui/button.js';
import { announce } from '../../core/a11y.js';
import { STRINGS } from '../../strings/en.js';
import { titleProblem, TITLE_MAX } from './ideas.model.js';
import { failText } from '../../core/request.js';

const T = STRINGS.ideas.own;
const FIELD_ID = 'own-title';

const formHtml = (value, error) => String(field({ id: FIELD_ID, label: T.label, hint: T.hint, value, error, max: TITLE_MAX, counter: true, required: true }));

/** deps: start(title) -> Promise, say(kind, text), doc. Returns the pp-dialog handle (already open). */
export function openOwnSheet({ start, say = announce, doc = globalThis.document }) {
  let busy = false;
  let submitBtn = null;
  const input = (body) => body.querySelector(`#${FIELD_ID}`);

  function showError(body, value, message) {
    body.innerHTML = formHtml(value, message);
    input(body).focus({ preventScroll: true });
    say('assertive', message);
  }

  async function submit(handle) {
    if (busy) return;
    const body = handle.bodyEl;
    const value = input(body).value;
    const problem = titleProblem(value);
    if (problem) { showError(body, value, T.errors[problem]); return; }
    busy = true;
    submitBtn.setAttribute('aria-busy', 'true');
    try {
      await start(value.trim());
      handle.close({ ok: true, title: value.trim() });
    } catch (err) {
      showError(body, value, failText(err, fmt(T.failed, { why: err.message })));
    } finally {
      busy = false;
      submitBtn.removeAttribute('aria-busy');
    }
  }

  const dialog = createDialog({
    title: T.title, sheet: true, closeLabel: T.close, doc,
    content: (body, handle) => {
      body.innerHTML = formHtml('', null);
      bindFieldCounters(body, say);
      body.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target?.id === FIELD_ID && !ev.isComposing) { ev.preventDefault(); submit(handle); }
      });
    },
    footer: (foot, handle) => {
      submitBtn = dialogButton(doc, { label: T.submit, variant: 'primary', role: 'submit', onClick: () => submit(handle) });
      foot.append(dialogButton(doc, { label: T.cancel, variant: 'quiet', onClick: () => handle.close() }), submitBtn);
    },
  });
  return dialog.open();
}
