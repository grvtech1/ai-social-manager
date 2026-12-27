// UI3 "Your files": adding. Choose, drop or paste; one form for each file; the upload goes to this laptop's own app and
// nowhere else. Browser only: the rules are in add.model.js.
import { FILES as F } from '../../strings/en.files.js';
import { fmt } from '../../strings/en.js';
import { ACCEPT, fileProblem, paramsOf, pastedName, problemsOf } from './add.model.js';
import { addFormView, refusedView } from './add.view.js';

const A = F.adding;
const why = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');

/**
 * `deps` = { page, dialog, calls, say(text), added(id, { last }), target(), only, doc, win }. `target()` is the video a new
 * file is for ({ contentId, title, kind }), or null. `only`: one file at a time, of these kinds ({ accept, problem(file) }).
 * Returns { choose(), busy(), destroy() }.
 */
export function createAdder({ page, dialog, calls, say, added, target = () => null, only = null, doc = document, win = window }) {
  const problem = only?.problem ?? fileProblem;
  let queue = []; // the chosen files still to add: [{ file, pasted }]
  let total = 0;
  let sending = false;
  let src = '';
  let alive = true;
  let drags = 0;
  let unshown = null; // added while more files were still waiting: shown when the last form is left

  const release = () => { if (src) win.URL.revokeObjectURL(src); src = ''; };
  const open = () => { if (!dialog.open) dialog.showModal(); };
  function close() {
    queue = [];
    release();
    dialog.textContent = '';
    if (dialog.open) dialog.close();
    const one = unshown;
    unshown = null;
    if (one && alive) added(one.id, { last: true, name: one.name });
  }

  function valuesOf(form) {
    const data = new win.FormData(form);
    const text = (name) => String(data.get(name) ?? '');
    return { kind: text('kind'), rights: text('rights'), license: text('license'), credit: text('credit'), generator: text('generator'), rules: data.has('rules'), youtube: data.has('youtube'), instagram: data.has('instagram') };
  }

  function showFields(form) {
    const { kind, rights } = valuesOf(form);
    const other = rights === 'cc' || rights === 'licensed';
    for (const name of ['license', 'credit']) form.querySelector(`[data-field="${name}"]`).hidden = !other;
    form.querySelector('[data-field="license"] span').textContent = rights === 'licensed' ? A.may : A.license;
    form.querySelector('[data-field="generator"]').hidden = false;
    for (const group of ['ai_video', 'music']) form.querySelector(`[data-group="${group}"]`).hidden = kind !== group;
  }

  function showProblems(form, problems) {
    for (const line of form.querySelectorAll('[data-problem]')) {
      const message = problems[line.dataset.problem] ?? '';
      line.textContent = message;
      line.hidden = !message;
    }
    for (const name of ['license', 'credit', 'generator']) form.querySelector(`input[name="${name}"]`).setAttribute('aria-invalid', String(Boolean(problems[name])));
  }

  /** A warning goes as soon as what it asked for is there. New ones wait for the next press on "Add". */
  function settle(form) {
    const now = problemsOf(valuesOf(form), queue[0].file);
    const shown = [...form.querySelectorAll('[data-problem]')].filter((line) => !line.hidden).map((line) => line.dataset.problem);
    showProblems(form, Object.fromEntries(shown.filter((name) => now[name]).map((name) => [name, now[name]])));
  }

  function next() {
    release();
    if (!queue.length) { close(); return; }
    const item = queue[0];
    src = win.URL.createObjectURL(item.file);
    const to = target();
    dialog.innerHTML = String(addFormView(item, src, { i: total - queue.length + 1, n: total, want: to?.kind, video: to?.title }));
    open();
    const form = dialog.querySelector('form');
    showFields(form);
    (form.querySelector('input[name="kind"]:checked') ? form.querySelector('input[name="rights"]') : form.querySelector('input[name="kind"]'))?.focus();
  }

  /** Files from the chooser, a drop or the clipboard. The ones that cannot be added are named; the rest get a form each. */
  function take(files, { pasted = false } = {}) {
    if (!alive || sending || !files.length) return;
    const list = (only ? files.slice(0, 1) : files).map((file) => ({ file, pasted }));
    const refused = list.map(({ file }) => problem(file)).filter(Boolean);
    queue = list.filter(({ file }) => !problem(file));
    total = queue.length;
    if (!refused.length) { next(); return; }
    release();
    dialog.innerHTML = String(refusedView(refused, { others: queue.length }));
    open();
    dialog.querySelector('[data-again]').focus();
  }

  // One hidden file field for the whole page; the browser's own dialog opens inside his press (it allows it only there).
  const field = doc.createElement('input');
  field.type = 'file';
  field.accept = only?.accept ?? ACCEPT;
  field.multiple = !only;
  field.hidden = true;
  field.dataset.flChoose = '';
  field.addEventListener('change', () => {
    const files = [...field.files];
    field.value = ''; // the same file can be chosen again
    take(files);
  });
  page.append(field);
  const choose = () => field.click();

  async function send(form) {
    if (sending) return;
    const { file } = queue[0];
    const values = valuesOf(form);
    const problems = problemsOf(values, file);
    showProblems(form, problems);
    const first = Object.keys(problems)[0];
    if (first) {
      (form.querySelector(`input[name="${first}"]`) ?? form.querySelector(`[data-group="${first === 'where' ? 'music' : first}"] input`))?.focus();
      say(problems[first]);
      return;
    }
    sending = true;
    const failed = form.querySelector('[data-failed]');
    const working = form.querySelector('[data-working]');
    const button = form.querySelector('[data-send]');
    failed.hidden = true;
    working.textContent = fmt(A.working, { name: file.name });
    working.hidden = false;
    button.textContent = A.sending;
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-disabled', 'true');
    form.querySelector('[data-skip]').hidden = true;
    say(working.textContent);
    try {
      const to = target();
      const row = await calls.add(file, { ...paramsOf(values, file), ...(to ? { content_id: to.contentId } : {}) });
      sending = false;
      if (!alive) return;
      queue = queue.slice(1);
      const last = queue.length === 0;
      unshown = last ? null : { id: row.id, name: file.name };
      say(fmt(A.done, { name: file.name }));
      next(); // the next form, or closed
      await added(row.id, { last, name: file.name });
    } catch (err) {
      sending = false;
      if (!alive) return;
      working.hidden = true;
      failed.textContent = fmt(A.failed, { why: why(err) });
      failed.hidden = false;
      button.textContent = A.send;
      button.removeAttribute('aria-busy');
      button.removeAttribute('aria-disabled');
      form.querySelector('[data-skip]').hidden = false;
    }
  }

  const gone = new AbortController(); // the dialog stays in the page when this one goes
  dialog.addEventListener('submit', (ev) => { ev.preventDefault(); send(ev.target); }, { signal: gone.signal });
  dialog.addEventListener('change', (ev) => { const form = ev.target.closest('form'); if (form) { showFields(form); settle(form); } }, { signal: gone.signal });
  dialog.addEventListener('input', (ev) => { const form = ev.target.closest('form'); if (form) settle(form); }, { signal: gone.signal });
  dialog.addEventListener('click', (ev) => {
    if (sending) return;
    if (ev.target.closest('[data-again]')) { close(); choose(); } else if (ev.target.closest('[data-skip]')) { queue = queue.slice(1); next(); }
    else if (ev.target.closest('[data-go]')) next(); else if (ev.target.closest('[data-cancel]')) close();
  }, { signal: gone.signal });
  // Esc leaves the form, never an upload that is on its way.
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); if (!sending) close(); }, { signal: gone.signal });

  const hasFiles = (ev) => [...(ev.dataTransfer?.types ?? [])].includes('Files');
  const marked = (on) => page.classList.toggle('dropping', on);
  const onDrag = {
    dragenter: (ev) => { if (!hasFiles(ev)) return; ev.preventDefault(); drags += 1; marked(true); },
    dragover: (ev) => { if (hasFiles(ev)) ev.preventDefault(); },
    dragleave: (ev) => { if (!hasFiles(ev)) return; drags = Math.max(0, drags - 1); if (!drags) marked(false); },
    drop: (ev) => { if (!hasFiles(ev)) return; ev.preventDefault(); drags = 0; marked(false); if (!dialog.open) take([...ev.dataTransfer.files]); }, // an open form keeps its own files
    paste: (ev) => {
      if (dialog.open) return;
      const pictures = [...(ev.clipboardData?.files ?? [])].filter((f) => f.type === 'image/png' || f.type === 'image/jpeg');
      if (!pictures.length) return;
      ev.preventDefault();
      take(pictures.map((f) => new win.File([f], f.name && f.name !== 'image.png' ? f.name : pastedName(f.type), { type: f.type })), { pasted: true });
    },
  };
  page.dataset.drop = A.dropHere;
  for (const [type, handler] of Object.entries(onDrag)) doc.addEventListener(type, handler);

  return Object.freeze({
    choose,
    busy: () => sending,
    destroy() {
      alive = false;
      for (const [type, handler] of Object.entries(onDrag)) doc.removeEventListener(type, handler);
      release();
      if (dialog.open) dialog.close();
      field.remove();
      gone.abort();
    },
  });
}
