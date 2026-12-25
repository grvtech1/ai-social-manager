// App v5 Ideas, Drafts: approve, reject, ask the AI for new ones (and follow that job until it ends), and write an idea of his own. Browser wiring.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { createRedraw } from '../../core/redraw.js';
import { createWriteGuard, lostReply } from '../../core/write-guard.js';
import { draftsView, ownFormView } from './drafts.view.js';
import { unreadList } from './frame.view.js';
import { ownIdea } from './forms.model.js';
import { addIdea, approveDraft, askForDrafts, loadDrafts, rejectDraft } from './ideas.api.js';
import { createJobWatch, jobError } from './job-watch.js';
import { refillOutcome } from './lists.model.js';

const D = W.drafts;
const EVERY_MS = 3_000;
const LOOKS = 100; // 5 minutes, then he is told to come back

export function createDraftsTab(ctx) {
  let ui = { asking: false, busy: '', say: '', bad: false };
  let form = null; // { values, problem, say, busy } while his own idea is open
  let failed = null; // the drafts were never read
  let lost = ''; // the title whose save got no answer
  const once = createWriteGuard();
  let slot = null;
  let drawForm = null;

  const set = (patch) => { ui = { ...ui, ...patch }; ctx.redraw(); };

  async function read() {
    try {
      const drafts = await loadDrafts(ctx.api);
      if (!ctx.alive()) return;
      failed = null;
      ctx.patch({ drafts });
    } catch (err) {
      if (ctx.alive() && !ctx.data().drafts) { failed = err; ctx.redraw(); }
      else if (ctx.alive()) set({ say: fmt(D.failed, { why: err?.message ?? String(err) }), bad: true });
    }
  }

  /** The job ended: new ideas, or why none were written. */
  async function asked(end, job) {
    if (end === 'failed') { set({ asking: false, say: fmt(D.askFailed, { why: jobError(job) }), bad: true }); return; }
    if (end !== 'done') { set({ asking: false, say: D.askLater, bad: false }); return; }
    await read();
    if (!ctx.alive()) return;
    const { say, bad } = refillOutcome(job.result, ctx.now());
    set({ asking: false, say, bad });
    ctx.say(say);
  }
  const watch = createJobWatch(ctx, { every: EVERY_MS, looks: LOOKS, onEnd: asked });

  async function ask() {
    if (ui.asking) return;
    set({ asking: true, say: '', bad: false });
    try {
      const job = await askForDrafts(ctx.api);
      if (ctx.alive()) watch.start(job?.id);
    } catch (err) {
      if (ctx.alive()) set({ asking: false, say: fmt(D.askFailed, { why: `${err?.message ?? err}`.replace(/\.?$/, '.') }), bad: true });
    }
  }

  async function decide(id, call, done) {
    if (ui.busy || !once(done)) return;
    const list = ctx.data().drafts?.drafts ?? [];
    const at = list.findIndex((x) => x.id === id);
    const near = list[at + 1] ?? list[at - 1]; // where the focus goes when this draft leaves the list
    set({ busy: id, say: '' });
    try {
      await call(ctx.api, id);
      await read();
      if (!ctx.alive()) return;
      set({ busy: '', say: done, bad: false });
      ctx.say(done);
      ctx.focus(!near ? 'ask' : `${near.status === 'pending' ? 'approve' : 'reject'}:${near.id}`);
      if (call === approveDraft) await ctx.reloadTopics();
    } catch (err) {
      await read(); // it may be gone or decided already, or the answer was lost: show what is there now
      if (ctx.alive()) set({ busy: '', say: fmt(D.failed, { why: err?.message ?? String(err) }), bad: true });
    }
  }

  /** Is an idea with this title among his topics now? */
  async function arrived(title) {
    try { await ctx.reloadTopics(); } catch { return false; }
    return [...(ctx.data().topics ?? []), ...(ctx.data().offTopics ?? [])].some((t) => t.title === title);
  }
  async function added() {
    await read();
    if (!ctx.alive()) return;
    const hidden = ctx.data().offTopics?.some((t) => t.title === form.values.title?.trim());
    const note = hidden ? D.ownSavedOff : D.ownSaved;
    form = null;
    lost = '';
    set({ say: note, bad: false });
    ctx.say(note);
    ctx.focus('own');
  }
  async function save() {
    if (form.busy) return;
    const made = ownIdea(form.values, ctx.data().settings ?? {});
    if (!made.ok) { form = { ...form, problem: made.field, say: '' }; ctx.redraw(); ctx.focus(`own:${made.field}`); return; }
    form = { ...form, problem: '', say: '', busy: true };
    ctx.redraw();
    const { title } = made.idea;
    try {
      // after a lost answer, look before sending: the laptop may have taken it
      if (!(lost === title && await arrived(title))) {
        await addIdea(ctx.api, made.idea);
        await ctx.reloadTopics();
      }
      await added();
    } catch (err) {
      const unsure = lostReply(err);
      if (unsure && await arrived(title)) { await added(); return; }
      if (!ctx.alive()) return;
      if (unsure) lost = title;
      const issues = Array.isArray(err?.details) ? ` ${err.details.filter((d) => typeof d === 'string').join('. ')}` : '';
      form = { ...form, busy: false, say: unsure ? D.ownLost : fmt(D.ownRefused, { why: `${err?.message ?? err}${issues}` }) };
      ctx.redraw();
    }
  }

  return Object.freeze({
    open() { read(); watch.resume(); },
    close: watch.pause,
    body: () => (failed && !ctx.data().drafts ? unreadList(D.head, failed) : draftsView(ctx.data().drafts ?? null, ui)),
    /** The form has its own slot inside the view, so a list that changes under it never takes away what he is typing. */
    after(root) {
      const next = root.querySelector('#own-slot');
      if (!next) return;
      if (next !== slot) { slot = next; drawForm = createRedraw(slot, slot.ownerDocument); }
      drawForm(form ? String(ownFormView(form)) : '');
    },
    click(act, el) {
      if (act === 'reread') { failed = null; ctx.redraw(); read(); return true; }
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
