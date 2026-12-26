// App v5 Comments: the frame of a smaller tool (Paste comments, Corrections, Comment to DM): a way back, its heading, its own page.
// A reply that is still waiting its eight seconds goes on here, so leaving from here asks the same question.
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { leaveView, noteView } from './comments.view.js';

export const why = (err) => `${String(err?.message ?? err).replace(/[.!?]+$/, '')}.`;

const frame = (page) => html`<div class="wrap cm-page cm-tool"><a class="cm-link cm-back-link" href="#/comments">${COM.sheet.back}</a>
<h1>${page.title}</h1><p class="cm-lead">${page.lead}</p><div id="cm-ask-slot"></div><div id="cm-note-slot"></div><div id="cm-tool-slot"></div><p class="sr" id="cm-say" role="status"></p></div>`;

/** page: { title, lead, mount(root, { api, params, say }) -> destroy? } */
export function mountTool(view, { api, session, params, page, onRedraw, win = window }) {
  view.innerHTML = String(frame(page));
  const $ = (id) => view.querySelector(`#${id}`);
  const ask = createRedraw($('cm-ask-slot'), view.ownerDocument);
  const note = createRedraw($('cm-note-slot'), view.ownerDocument);
  const say = (words) => { $('cm-say').textContent = words; };
  const paint = () => {
    const asked = session.asking();
    if (ask(asked ? String(leaveView()) : '') && asked) $('cm-ask-slot').querySelector('[data-focus="leave-no"]')?.focus();
    const waiting = session.flow.waiting().map((id) => ({ id, ...session.flow.state(id) }));
    note(String(noteView(null, waiting.map((w) => ({ ...w, seconds: 8 })))));
    for (const el of view.querySelectorAll('[data-count]')) {
      const w = session.flow.state(el.dataset.count);
      if (w?.phase === 'wait') el.textContent = fmt(COM.wait.other, { name: el.dataset.name, n: w.seconds });
    }
  };
  const press = (ev) => {
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (act === 'leave-no') session.answerLeave(false);
    else if (act === 'leave-go') session.answerLeave(true);
    else if (act === 'undo-send') { session.flow.undo(ev.target.closest('[data-act]').dataset.id); paint(); }
  };
  view.addEventListener('click', press);
  onRedraw(paint);
  paint();
  const timer = win.setInterval(paint, 500);
  const destroy = page.mount($('cm-tool-slot'), { api, params, say, why });
  return Object.freeze({
    destroy() {
      win.clearInterval(timer);
      view.removeEventListener('click', press);
      destroy?.();
    },
  });
}
