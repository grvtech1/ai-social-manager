// App v5 Ideas, All topics: the search and the filter over everything found. Only the list under the search box is redrawn. Browser wiring.
import { createRedraw } from '../../core/redraw.js';
import { TOPICS_CAP } from './ideas.api.js';
import { TOPIC_PART, topicRows } from './lists.model.js';
import { topicListView, topicsView } from './topics.view.js';

export function createTopicsTab(ctx) {
  let q = '';
  let filter = 'all';
  let shown = TOPIC_PART;
  let slot = null;
  let draw = null;

  return Object.freeze({
    body: () => topicsView({ q: '', filter }),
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
      const stories = topicRows(topics, { q, filter, hidden: ctx.hidden(), now: ctx.now() });
      const videos = ctx.videos();
      draw(String(topicListView(stories.map((s) => (videos.has(s.id) ? { ...s, videoId: videos.get(s.id) } : s)), {
        ...ctx.ui(), shown, searching: Boolean(q) || filter !== 'all', capped: topics.length >= TOPICS_CAP,
      })));
    },
    click(act, el) {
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
