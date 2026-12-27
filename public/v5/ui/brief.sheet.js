// App v5: the sheet with today's brief, over whatever screen he is on. Opened by the search and by anything with
// data-brief. Read when it is opened; a link in it, Close, Escape or going to another page takes it away.
import { briefModel } from './brief.model.js';
import { briefView } from './brief.view.js';

/** -> open(), which also answers a second press while the sheet is up (nothing more happens). */
export function mountBrief({ doc, win, api }) {
  let sheet = null;
  let asked = 0; // only the newest reading draws
  const shut = () => {
    asked += 1;
    sheet?.close();
    sheet?.remove();
    sheet = null;
  };
  // drawn whole: the keyboard is put back on Close, or it would be left on a button that is gone
  const draw = (state) => {
    if (!sheet) return;
    sheet.innerHTML = String(briefView(state));
    if (sheet.open) sheet.querySelector('[data-brief-close]')?.focus();
  };
  async function read() {
    asked += 1;
    const mine = asked;
    draw({ busy: true });
    let state;
    try {
      state = { model: briefModel(await api('GET', '/api/brief')) };
    } catch {
      state = { error: true };
    }
    if (mine === asked) draw(state);
  }
  function open() {
    if (sheet) return;
    sheet = doc.createElement('dialog');
    sheet.className = 'brief';
    sheet.setAttribute('aria-labelledby', 'brief-h');
    sheet.addEventListener('close', (ev) => { if (ev.target === sheet) shut(); }); // Escape closes it by itself
    sheet.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-brief-close], a[href]')) shut();
      else if (ev.target.closest('[data-brief-again]')) read();
    });
    doc.body.append(sheet);
    read();
    sheet.showModal();
  }
  doc.addEventListener('click', (ev) => { if (ev.target.closest?.('[data-brief]')) open(); });
  win.addEventListener('hashchange', shut);
  return open;
}
