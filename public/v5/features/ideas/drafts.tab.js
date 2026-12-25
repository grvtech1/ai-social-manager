// App v5 Ideas, Drafts: approve, reject, ask the AI for new ones (and follow that job until it ends), and write an idea of his own. Browser wiring.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { createRedraw } from '../../core/redraw.js';
import { draftsView, ownFormView } from './drafts.view.js';
import { ownIdea } from './forms.model.js';
import { addIdea, approveDraft, askForDrafts, loadDrafts, loadJob, rejectDraft } from './ideas.api.js';

const D = W.drafts;
const EVERY_MS = 3_000;
const LOOKS = 100; // 5 minutes, then he is told to come back

export function createDraftsTab(ctx) {
  let ui = { asking: false, busy: '', say: '', bad: false };
  let form = null; // { values, problem, say, busy } while his own idea is open
  let timer = null;
  let slot = null;
  let drawForm = null;

  const set = (patch) => { ui = { ...ui, ...patch }; ctx.redraw(); };
  const stop = () => { if (timer !== null) ctx.timers.clearTimeout(timer); timer = null; };

  async function read() {
    try {
      const drafts = await loadDrafts(ctx.api);
      if (!ctx.alive()) return;
      ctx.patch({ drafts });
    } catch (err) {
      if (ctx.alive()) set({ say: fmt(D.failed, { why: err?.message ?? String(err) }), bad: true });
    }
  }

  function follow(jobId, looks = 0) {
    timer = ctx.timers.setTimeout(async () => {
      timer = null;
      let job = null;
      try { job = (await loadJob(ctx.api, jobId))?.job ?? null; } catch { /* a lost look is not the end of the job: look again */ }
      if (!ctx.alive()) return;
      if (job?.status === 'done' || job?.status === 'succeeded') { await read(); set({ asking: false, say: D.askDone, bad: false }); ctx.say(D.askDone); return; }
      if (job?.status === 'failed' || job?.status === 'cancelled') { set({ asking: false, say: fmt(D.askFailed, { why: `${job.last_error ?? ''}`.split('\n')[0].replace(/\.?$/, '.') }), bad: true }); return; }
      if (job?.status === 'deferred' || looks >= LOOKS) { set({ asking: false, say: D.askLater, bad: false }); return; }
      follow(jobId, looks + 1);
    }, EVERY_MS);
  }

  async function ask() {
    if (ui.asking) return;
    set({ asking: true, say: '', bad: false });
    try {
      const job = await askForDrafts(ctx.api);
      if (ctx.alive()) follow(job?.id);
    } catch (err) {
      if (ctx.alive()) set({ asking: false, say: fmt(D.askFailed, { why: `${err?.message ?? err}`.replace(/\.?$/, '.') }), bad: true });
    }
  }

  async function decide(id, call, done) {
    if (ui.busy) return;
    set({ busy: id, say: '' });
    try {
      await call(ctx.api, id);
      await read();
      if (!ctx.alive()) return;
      set({ busy: '', say: done, bad: false });
      ctx.say(done);
      if (call === approveDraft) await ctx.reloadTopics();
    } catch (err) {
      if (ctx.alive()) set({ busy: '', say: fmt(D.failed, { why: err?.message ?? String(err) }), bad: true });
    }
  }

  async function save() {
    if (form.busy) return;
    const made = ownIdea(form.values, ctx.data().settings ?? {});
    if (!made.ok) { form = { ...form, problem: made.field, say: '' }; ctx.redraw(); ctx.focus(`own:${made.field}`); return; }
    form = { ...form, problem: '', say: '', busy: true };
    ctx.redraw();
    try {
      await addIdea(ctx.api, made.idea);
      await ctx.reloadTopics();
      await read();
      if (!ctx.alive()) return;
      form = null;
      set({ say: D.ownSaved, bad: false });
      ctx.say(D.ownSaved);
      ctx.focus('own');
    } catch (err) {
      if (!ctx.alive()) return;
      const issues = Array.isArray(err?.details) ? ` ${err.details.filter((d) => typeof d === 'string').join('. ')}` : '';
      form = { ...form, busy: false, say: fmt(D.ownRefused, { why: `${err?.message ?? err}${issues}` }) };
      ctx.redraw();
    }
  }

  return Object.freeze({
    open() { read(); },
    close: stop,
    body: () => draftsView(ctx.data().drafts ?? null, ui),
    /** The form has its own slot inside the view, so a list that changes under it never takes away what he is typing. */
    after(root) {
      const next = root.querySelector('#own-slot');
      if (!next) return;
      if (next !== slot) { slot = next; drawForm = createRedraw(slot, slot.ownerDocument); }
      drawForm(form ? String(ownFormView(form)) : '');
    },
    click(act, el) {
      if (act === 'ask') { ask(); return true; }
      if (act === 'approve') { decide(el.dataset.id, approveDraft, D.approved); return true; }
      if (act === 'reject') { decide(el.dataset.id, rejectDraft, D.rejected); return true; }
      if (act === 'own') { form = form ?? { values: {}, problem: '', say: '', busy: false }; ctx.redraw(); ctx.focus('own:title'); return true; }
      if (act === 'own-close') { form = null; ctx.redraw(); ctx.focus('own'); return true; }
      return false;
    },
    input(el) {
      if (!form || !el.closest('[data-form="own"]')) return false;
      form = { ...form, values: { ...form.values, [el.name]: el.value } };
      return true;
    },
    submit(name) {
      if (name !== 'own') return false;
      save();
      return true;
    },
  });
}
