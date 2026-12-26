// App v5 Ideas, Sources: on or off, add, remove (asks first). A phone is told that sources are changed at the laptop (the server refuses it).
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { sourceRequest } from './forms.model.js';
import { createSource, deleteSource, loadSources, setSource } from './ideas.api.js';
import { unreadList } from './frame.view.js';
import { sourcesView } from './sources.view.js';

const S = W.sources;

export function createSourcesTab(ctx) {
  let list = null;
  let failed = null; // the list was never read
  let ui = { removing: '', busy: '', say: '', bad: false, laptopOnly: false, values: {}, formSay: '' };

  const set = (patch) => { ui = { ...ui, ...patch }; ctx.redraw(); };
  async function read() {
    try {
      const next = await loadSources(ctx.api);
      if (ctx.alive()) { list = next; failed = null; ctx.redraw(); }
    } catch (err) {
      if (ctx.alive() && !list) { failed = err; ctx.redraw(); }
      else if (ctx.alive()) set({ say: fmt(S.failedSave, { why: err?.message ?? String(err) }), bad: true });
    }
  }
  const refused = (err) => {
    if (err?.code === 'laptop_only') return { laptopOnly: true, busy: '', removing: '', say: '' };
    const issues = Array.isArray(err?.details) ? err.details.map((d) => d?.message).filter(Boolean).join('. ') : '';
    return { busy: '', say: fmt(S.failedSave, { why: issues || (err?.message ?? String(err)) }), bad: true };
  };
  async function write(id, call, done) {
    if (ui.busy) return false;
    set({ busy: id, say: '' });
    try {
      await call();
      await read();
      if (!ctx.alive()) return false;
      set({ busy: '', removing: '', say: done, bad: false });
      if (done) ctx.say(done);
      return true;
    } catch (err) {
      if (ctx.alive()) set(refused(err));
      return false;
    }
  }
  async function add() {
    const request = sourceRequest(ui.values);
    if (!request.ok) { set({ formSay: S.bad }); return; }
    set({ formSay: '' });
    if (await write('new', () => createSource(ctx.api, request.body), fmt(S.added, { name: request.body.name }))) set({ values: {} });
  }
  const byId = (id) => list?.find((s) => s.id === id);

  return Object.freeze({
    open() { read(); },
    body: () => (failed ? unreadList(S.head, failed) : sourcesView(list, { ...ui, now: ctx.now() })),
    click(act, el) {
      if (act === 'reread') { failed = null; ctx.redraw(); read(); return true; }
      const id = el.dataset.id;
      if (act === 'toggle') { const s = byId(id); if (s) write(id, () => setSource(ctx.api, id, !s.enabled), ''); return true; }
      if (act === 'remove') { set({ removing: id }); ctx.focus(`yes:${id}`); return true; }
      if (act === 'remove-no') { const was = ui.removing; set({ removing: '' }); ctx.focus(`remove:${was}`); return true; }
      if (act === 'remove-yes') { const name = byId(id)?.name ?? ''; write(id, () => deleteSource(ctx.api, id), fmt(S.removed, { name })); return true; }
      return false;
    },
    input(el) {
      if (!el.closest('[data-form="source"]')) return false;
      ui = { ...ui, values: { ...ui.values, [el.name]: el.type === 'checkbox' ? el.checked : el.value } };
      return true;
    },
    submit(name) {
      if (name !== 'source') return false;
      add();
      return true;
    },
  });
}
