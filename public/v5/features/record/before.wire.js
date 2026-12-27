// Record's "Before you record" and the printed sheet: reads the checks, the count of takes and the recording card, and keeps
// the sheet on the page for printing. Read only. Browser only.
import { SHEET } from '../../strings/en.record-before.js';
import { beforeModel } from './before.model.js';
import { beforeView, sheetView } from './before.view.js';
import { cardView } from './card.view.js';

const enc = encodeURIComponent;

/** box: #rec-before (the slip); sheetBox: #rec-sheet (the printed sheet's line). recorded(): whether a take was made on this page. -> { draw, remove } */
export function wireBefore({ box, sheetBox, id, detail, api, recorded, doc = document, print = () => window.print() }) {
  const sheet = doc.createElement('article');
  sheet.className = 'rec-card';
  sheet.setAttribute('aria-label', SHEET.label);
  let gone = false;
  let model = null;
  let earlier = 0; // takes the app already has
  let state = 'reading';
  let shown = '';
  let shownSheet = '';

  function draw() {
    if (gone) return;
    const next = beforeView({ id, model, first: !earlier && !recorded() });
    if (next !== shown) { box.innerHTML = next; shown = next; }
    const line = sheetView(state);
    if (line !== shownSheet) { sheetBox.innerHTML = line; shownSheet = line; }
  }
  const read = (path) => api('GET', `/api/content/${enc(id)}/${path}`).catch(() => null);

  async function readSheet() {
    const answer = await read('recording-card');
    if (gone) return;
    const markup = cardView(answer?.card);
    sheet.innerHTML = markup;
    if (markup) doc.body.append(sheet);
    state = markup ? 'ready' : 'failed';
    draw();
  }

  sheetBox.addEventListener('click', (ev) => {
    const act = ev.target.closest('[data-before]')?.dataset.before;
    if (act === 'print') print();
    if (act === 'retry') readSheet();
  });

  Promise.all([read('hookcheck'), read('script-quality'), read('takes')]).then(([hooks, quality, takes]) => {
    if (gone) return;
    model = beforeModel({ detail, hooks, quality });
    earlier = takes?.total ?? takes?.takes?.length ?? 0;
    draw();
  });
  readSheet();

  return Object.freeze({ draw, remove() { gone = true; sheet.remove(); } });
}
