// App v5 Ideas: the open story's sheet: finding the story (also one already made), flagging a page, and checking the facts on the source pages
// (only on his press: the app then reads those pages). Browser wiring only.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { flagSource, loadFactPack, loadTopics } from './ideas.api.js';
import { sameStories, toStory } from './story.model.js';
import { missingView, storyView } from './story.view.js';

const BLANK = Object.freeze({ flagging: '', flagSay: '', flagBad: false, pack: null, checking: false, checkError: '' });

export function createStorySheet(ctx) {
  let id = '';
  let view = BLANK;
  let made = null; // stories that already became a video: read once, only when the open one is not on the board
  let looked = false;

  const set = (patch) => { view = Object.freeze({ ...view, ...patch }); ctx.redraw(); };
  const topicOf = () => ctx.data().topics?.find((t) => t.id === id) ?? made?.find((t) => t.id === id) ?? null;

  async function lookAmongMade() {
    if (looked) return;
    looked = true;
    try {
      made = await loadTopics(ctx.api, 'selected');
    } catch {
      made = [];
      looked = false;
    }
    if (ctx.alive()) ctx.redraw();
  }

  async function mark(sourceId, status, note) {
    try {
      await flagSource(ctx.api, sourceId, status, note);
      await ctx.reloadTopics();
      if (!ctx.alive()) return;
      set({ flagging: '', flagSay: status === 'active' ? W.story.unflagged : W.story.flagged, flagBad: false });
      ctx.say(view.flagSay);
      ctx.focus(status === 'active' ? `flag:${sourceId}` : `unflag:${sourceId}`);
    } catch (err) {
      if (ctx.alive()) set({ flagSay: fmt(W.story.flagFailed, { why: err?.message ?? String(err) }), flagBad: true });
    }
  }

  async function check() {
    if (view.checking) return;
    const asked = id;
    set({ checking: true, checkError: '' });
    try {
      const pack = await loadFactPack(ctx.api, asked);
      if (ctx.alive() && asked === id) set({ checking: false, pack });
    } catch (err) {
      if (ctx.alive() && asked === id) set({ checking: false, checkError: err?.message ?? String(err) });
    }
  }

  return Object.freeze({
    /** `next` = the story in the address, or ''. */
    show(next) {
      if (next !== id) { id = next; view = BLANK; }
    },
    id: () => id,
    /** The sheet's inside, or null while the stories are still loading. */
    markup() {
      if (!id || !ctx.data().topics) return null;
      const topic = topicOf();
      if (!topic) {
        if (!looked) { lookAmongMade(); return null; }
        return made === null ? null : missingView();
      }
      const videos = ctx.videos();
      const story = toStory(topic, { now: ctx.now(), videoId: videos.get(topic.id) ?? null });
      const others = sameStories(ctx.data().topics, id).map((t) => toStory(t, { now: ctx.now() }));
      return storyView(story, { ...ctx.ui(), ...view, others, now: ctx.now() });
    },
    title: () => topicOf()?.title ?? '',
    click(act, el) {
      if (act === 'flag') { set({ flagging: el.dataset.source, flagSay: '' }); ctx.focus(`note:${el.dataset.source}`); return true; }
      if (act === 'flag-cancel') { const was = view.flagging; set({ flagging: '', flagSay: '' }); ctx.focus(`flag:${was}`); return true; }
      if (act === 'unflag') { mark(el.dataset.source, 'active', ''); return true; }
      if (act === 'check') { check(); return true; }
      return false;
    },
    submit(name, form) {
      if (name !== 'flag') return false;
      const note = form.elements.note.value.trim();
      if (!note) { set({ flagSay: W.story.needNote, flagBad: true }); return true; }
      mark(form.dataset.source, 'disputed', note);
      return true;
    },
  });
}
