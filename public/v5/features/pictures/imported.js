// An imported design (his own finished pictures): why its words cannot change, a copy that can, and its checks once more. A small state machine and its
// markup. No DOM; one press sends one request. The server gives back the copy made before when he asks twice, so a lost reply may be pressed again.
import { html } from '../../core/html.js';
import { lostReply } from '../../core/write-guard.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';
import { problemWords } from './imported.model.js';

const M = MORE.imported;
const SHOWN = 5;
const IDLE = Object.freeze({ busy: '', say: '', bad: false });

/** calls = moreApi(); reload() reads the post again; go(id) opens the copy. */
export function createImported({ calls, reload, go, onChange = () => {} }) {
  let st = IDLE;
  const set = (patch) => { st = Object.freeze({ ...st, ...patch }); onChange(st); };

  async function copy() {
    if (st.busy) return;
    set({ busy: 'copy', say: '', bad: false });
    let id = null;
    try { id = await calls.copyToTemplate(); } catch (err) {
      set({ busy: '', say: lostReply(err) ? M.copyUnsure : fmt(M.copyFailed, { why: whyText(err) }), bad: true });
      return;
    }
    if (id) { go(id); return; } // still busy: the copy opens
    set({ busy: '', say: M.copyUnsure, bad: true });
  }

  async function check() {
    if (st.busy) return;
    set({ busy: 'check', say: '', bad: false });
    let failure = null;
    try { await calls.runChecks(); } catch (err) { failure = err ?? new Error(''); }
    await reload().catch(() => {});
    if (!failure) { set({ busy: '' }); return; }
    set({ busy: '', say: lostReply(failure) ? M.checkUnsure : fmt(M.checkFailed, { why: whyText(failure) }), bad: true });
  }

  return Object.freeze({ state: () => st, copy, check });
}

/** It takes the place of the editing parts (picture.edit.view.js). A checked design is one line with its one press: Approve is not pushed down. */
export function importedView(raw, st = IDLE) {
  const unchecked = raw.importStatus === 'saved_unchecked';
  const failed = raw.importChecks === 'failed';
  const copy = html`<button type="button" class="pic-inline-act" data-imp="copy" data-focus="imp-copy"${st.busy ? html` disabled` : ''}>${st.busy === 'copy' ? M.copying : M.copy}</button>`;
  const problems = unchecked && failed && Array.isArray(raw.generation?.import?.problems) ? raw.generation.import.problems.map((x) => problemWords(x) ?? M.problem.other) : [];
  const checking = Boolean(raw.checking) || st.busy === 'check';
  const checks = unchecked
    ? html`<p class="pic-note">${failed ? M.failed : M.pending}</p>${problems.length ? html`<ul class="pic-problems">${problems.slice(0, SHOWN).map((p) => html`<li>${p}</li>`)}${problems.length > SHOWN ? html`<li>${fmt(M.more, { n: problems.length - SHOWN })}</li>` : ''}</ul>` : ''}<button type="button" class="btn sm" data-imp="check" data-focus="imp-check"${checking || st.busy ? html` disabled` : ''}>${checking ? M.checking : M.check}</button>`
    : '';
  return html`<section class="pic-edit" id="pic-edit"><p class="muted pic-ro">${M.why} ${copy}</p>${checks}<p class="pic-more-say${st.bad ? ' is-no' : ''}" role="status">${st.say}</p></section>`;
}
