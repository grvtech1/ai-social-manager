// The paper reel desk (UI3): #/riso the list, #/riso/video/<video id> the way in, #/riso/<reel id> one reel. While Paper drawing is
// switched off every address says so, with the link to the switch. Browser only.
import { api } from '../../../v2/core/dom.js';
import { isLaptopHost } from '../../../v2/shared/laptop-host.js';
import { html } from '../../core/html.js';
import { RISO as R } from '../../strings/en.riso-desk.js';
import { linked } from '../../ui/text-links.js';
import { risoApi } from './riso.api.js';
import { plainError, readSwitch } from './riso.data.js';
import { mountDesk } from './desk.js';
import { mountList, mountStart } from './list.js';

export const offView = () => html`<div class="wrap rd-page"><div class="rd-title"><h1>${R.offTitle}</h1></div>
<div class="rd-slip"><p>${linked(R.offText)}</p></div></div>`;

export async function mount(view, route, { apiCall = api, hostname = window.location.hostname } = {}) {
  const calls = risoApi(apiCall);
  const laptop = isLaptopHost(hostname);
  const [first, second] = route?.rest ?? [];
  let switched;
  try {
    switched = await readSwitch(calls);
  } catch (err) {
    view.innerHTML = String(html`<div class="wrap rd-page"><div class="rd-slip bad" role="alert"><p>${R.errorLoad} ${plainError(err)}</p></div></div>`);
    view.removeAttribute('aria-busy');
    return undefined;
  }
  if (!switched.on) {
    view.innerHTML = String(offView());
    view.removeAttribute('aria-busy');
    return undefined;
  }
  if (first === 'video' && second) return mountStart(view, { contentId: second, calls, laptop });
  if (first) return mountDesk(view, { id: first, calls, switched, laptop });
  return mountList(view, { calls, laptop });
}
