// App v5 Ideas, Today: the board and the "Paste a link" strip (under the big story). Browser wiring only; the rules are in the *.model.js files.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { FIRST, PART } from './board.model.js';
import { linkRequest } from './forms.model.js';
import { addLink } from './ideas.api.js';
import { pasteView } from './paste.view.js';
import { toStory } from './story.model.js';
import { boardView, failedView, loadingView } from './today.view.js';

const GOOGLE_NEWS = /^https?:\/\/news\.google\.com\//i;
const BLANK = Object.freeze({ url: '', official: false, title: '', summary: '', needWords: false, busy: false, say: '', bad: false, foundId: '' });
/** The server's own words for "I could not read that page". */
const UNREADABLE = /could not be read automatically/i;
const SEEN = /already in the evidence list/i;

export function createTodayTab(ctx) {
  let shown = FIRST;
  let weakOpen = false;
  let weakShown = PART;
  let paste = BLANK;

  const set = (patch) => { paste = Object.freeze({ ...paste, ...patch }); ctx.redraw(); };
  const found = () => {
    const id = paste.foundId;
    // taken off the board (Later, "Not for me"): this card goes too, or its button would still make the video
    const gone = !id || ctx.hidden().has(id) || ctx.laterIds().includes(id);
    const topic = gone ? null : ctx.data().topics?.find((t) => t.id === id);
    return topic ? toStory(topic, { now: ctx.now(), videoId: ctx.videos().get(topic.id) ?? null }) : null;
  };

  async function read() {
    if (paste.busy) return;
    const request = linkRequest(paste);
    if (!request.ok) { set({ say: request.problem === 'words' ? W.paste.wordsShort : W.paste.bad, bad: true, foundId: '' }); return; }
    set({ busy: true, say: '', bad: false, foundId: '' });
    try {
      const evidence = await addLink(ctx.api, request.body);
      await ctx.reloadTopics();
      if (!ctx.alive()) return;
      const topic = ctx.data().topics?.find((t) => (t.evidenceIds ?? []).includes(evidence?.id));
      const hidden = ctx.data().offTopics?.some((t) => (t.evidenceIds ?? []).includes(evidence?.id));
      const note = topic ? '' : hidden ? W.paste.foundOff : W.paste.foundNoTopic;
      set({ ...BLANK, foundId: topic?.id ?? '', say: note });
      ctx.say(note || W.paste.found);
    } catch (err) {
      if (!ctx.alive()) return;
      const why = err?.message ?? String(err);
      if (UNREADABLE.test(why)) set({ busy: false, needWords: true, say: W.paste.needWords, bad: true });
      else set({ busy: false, say: SEEN.test(why) ? W.paste.seen : fmt(W.paste.failed, { why }), bad: true });
    }
  }

  return Object.freeze({
    body() {
      const { topics, error, drafts } = ctx.data();
      if (error) return failedView(error);
      if (!topics) return loadingView();
      return boardView(ctx.board(), { ...ctx.ui(), shown, weakOpen, weakShown, drafts: drafts?.drafts });
    },
    extra: () => (ctx.data().topics ? pasteView({ ...paste, found: found() }, ctx.ui()) : ''),
    click(act, el) {
      if (act === 'more') { shown += PART; ctx.redraw(); return true; }
      if (act === 'weak') { weakOpen = !weakOpen; ctx.redraw(); return true; }
      if (act === 'more-weak') { weakShown += PART; ctx.redraw(); return true; }
      return false;
    },
    input(el) {
      const form = el.closest('[data-form="paste"]');
      if (!form) return false;
      // kept as he types, with no redraw: a redraw would move his cursor
      paste = Object.freeze({ ...paste, [el.name]: el.type === 'checkbox' ? el.checked : el.value });
      return true;
    },
    submit(name) {
      if (name !== 'paste') return false;
      read();
      return true;
    },
    /** "Read its news first" on Trending: the link is filled in for him to check before he presses. */
    fill(url) {
      if (paste.busy) return; // a link is being read: leave it, and what comes back for it
      // a Google News address is only a redirect: the app cannot read the story through it
      paste = Object.freeze(GOOGLE_NEWS.test(url) ? { ...BLANK, say: W.paste.googleNews } : { ...BLANK, url });
      shown = FIRST;
    },
  });
}
