// App v5 Ideas, All topics: the search and the filter over everything found. Only the list under the search box is redrawn. Browser wiring.
import { createRedraw } from '../../core/redraw.js';
import { TOPICS_CAP } from './ideas.api.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { unreadList } from './frame.view.js';
import { TOPIC_PART, topicRows } from './lists.model.js';
import { topicListView, topicsView } from './topics.view.js';

export function createTopicsTab(ctx) {
  let q = '';
  let filter = 'all';
  let shown = TOPIC_PART;
  let off = false; // also show what is off his subjects
  let slot = null;
  let draw = null;

  return Object.freeze({
    body: () => (!ctx.data().topics && ctx.data().error ? unreadList(W.topics.head, ctx.data().error, 'retry') : topicsView({ q: '', filter })),
    after(root) {
      const next = root.querySelector('#topic-slot');
      if (!next) return;
      if (next !== slot) {
        slot = next;
        draw = createRedraw(slot, slot.ownerDocument);
        const box = root.querySelector('input[name="q"]');
        if (box) box.value = q; // what he had typed, when the view is drawn again
      }
      const topics = ctx.data().topics;
      if (!topics) return;
      const offTopics = ctx.data().offTopics ?? [];
      const stories = topicRows(off ? [...topics, ...offTopics] : topics, { q, filter, hidden: ctx.hidden(), now: ctx.now() });
      const videos = ctx.videos();
      const offIds = new Set(offTopics.map((t) => t.id));
      draw(String(topicListView(stories.map((s) => ({ ...s, off: offIds.has(s.id), ...(videos.has(s.id) ? { videoId: videos.get(s.id) } : {}) })), {
        ...ctx.ui(), shown, searching: Boolean(q) || filter !== 'all', capped: topics.length + offTopics.length >= TOPICS_CAP,
        offCount: offTopics.filter((t) => !ctx.hidden().has(t.id)).length, off,
      })));
    },
    click(act, el) {
      if (act === 'off') { off = !off; shown = TOPIC_PART; ctx.redraw(); return true; }
      if (act === 'filter') { filter = el.dataset.filter; shown = TOPIC_PART; ctx.redraw(); return true; }
      if (act === 'more-topics') { shown += TOPIC_PART; ctx.redraw(); return true; }
      return false;
    },
    input(el) {
      if (el.name !== 'q') return false;
      q = el.value;
      shown = TOPIC_PART;
      ctx.redraw();
      return true;
    },
    submit: (name) => name === 'search',
  });
}
