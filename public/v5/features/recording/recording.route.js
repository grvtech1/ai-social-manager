// UI3 "Edit your recording" (#/recording): from the videos he filmed to the Edit screen of a new recording, which waits for his words. The files,
// his tick and the button are the shared part (features/add); looking at this page makes nothing. Browser only.
import { html } from '../../core/html.js';
import { makeReturn } from '../../core/return-target.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { ADD } from '../../strings/en.add.js';
import { createAddPart } from '../add/add.part.js';
import { guardUnsaved } from '../record/leave.js';

const page = () => html`<div class="wrap add-page"><header class="add-top"><h1>${ADD.page.title}</h1><p>${ADD.page.line}</p></header><div id="add-part"></div></div>`;

export function mount(view) {
  view.innerHTML = String(page());
  view.removeAttribute('aria-busy');
  const part = createAddPart({
    root: view.querySelector('#add-part'),
    back: makeReturn({ route: 'recording' }),
    done: ({ id }) => { window.location.hash = `#/edit/${encodeURIComponent(id)}`; },
  });
  const unguard = guardUnsaved({ register: leaveGuard.set, count: part.count, ask: part.ask, win: window });
  return () => { unguard(); part.destroy(); };
}
