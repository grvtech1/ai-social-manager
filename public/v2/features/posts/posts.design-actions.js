// P09 step 4: the buttons the design tools add to the post page: Approve (a single's own words), Approve anyway (a phone-size miss only),
// Make one picture from a slide, Undo last change and Export picture. posts.route.js spreads these into its action table. The laptop-only
// answer of a paired phone is not handled here: the route's fail() shows it once as a toast.
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.posts;
const D = T.design;

/** deps: ctx, id, patch(change), view() -> { model, ui }, saved(run) (refuses with unsaved text), write(name, body, said, opts) -> run, reload(opts). */
export function designActions({ ctx, id, patch, view, saved, write, reload }) {
  return {
    approve: saved(async () => write('approve', undefined, view().model.design?.single ? D.single.approved : T.actions.approved, { focusPrimary: true })()),
    // The phone check found text that is small there: he approves anyway, and the server keeps a small-text warning with the approval.
    'approve-anyway': saved(write('approve', { smallText: true }, T.actions.approved, { focusPrimary: true })),
    // One picture from the slide in view: a new post that is drawn like any other.
    'slide-single': saved(async () => {
      const { model, ui } = view();
      patch({ error: null, result: null });
      const made = await ctx.send('single', id, { slideId: model.slides[ui.selected].slideId });
      ctx.note(D.singleStarted);
      ctx.go(`#/posts/${encodeURIComponent(made.post.id)}`);
    }),
    // Undo names the version he is looking at; a post that changed since answers 409 with the server's own sentence and the page is read again.
    // Any other failure (another 409 too) goes to the page's one error line, with the server's words.
    undo: saved(async () => {
      patch({ error: null, result: null });
      try {
        await ctx.send('undo', id, { specHash: view().model.design.specHash });
      } catch (err) {
        if (err?.status !== 409 || err.message !== D.undoConflict) throw err;
        patch({ error: D.undoConflict });
        await reload();
        ctx.say('assertive', D.undoConflict);
        return;
      }
      ctx.note(D.undone);
      await reload();
    }),
    // Save the approved single in a folder: nothing is posted. The page then says where it is.
    'export-single': async () => {
      patch({ error: null, result: null, exported: null });
      const made = await ctx.send('exportSingle', id, {});
      patch({ exported: { dir: String(made?.dir ?? '') } });
      ctx.say('polite', `${D.single.saved} ${made?.dir ?? ''}`);
      await reload({ focusPrimary: true });
    },
  };
}
