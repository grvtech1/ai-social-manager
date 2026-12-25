// App v5: Comments (#/comments?cat=&id=, and ?view=paste|corrections|dm for the three smaller tools). One desk: the pile of comments and
// the sheet of the chosen one. Nothing is sent without his press on "Send this reply", and then only after eight seconds with an Undo.
import { api } from '../../../v2/core/dom.js';
import { getAppData } from '../../../v2/core/store.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { browserStorage } from '../../core/drafts.js';
import { createCommentsApi } from './comments.api.js';
import { createSession } from './comments.session.js';
import { createController } from './comments.ctl.js';
import { viewOf } from './comments.model.js';
import { mountDesk } from './comments.page.js';

const TOOL_PAGES = Object.freeze({ paste: () => import('./paste.page.js'), corrections: () => import('./corrections.page.js'), dm: () => import('./dm.page.js') });
const clock = { now: () => Date.now(), setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (t) => window.clearTimeout(t) };
let session = null; // lives as long as the app: a waiting reply and his typing survive a move inside Comments

function theSession(calls) {
  if (session) return session;
  session = createSession({ api: calls, clock });
  // Closing or reloading the tab stops a waiting reply: the browser asks him first.
  window.addEventListener('beforeunload', (ev) => { if (session.flow.unfinished().length) ev.preventDefault(); });
  return session;
}

const copy = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

export async function mount(view, route) {
  const calls = createCommentsApi(api);
  const own = theSession(calls);
  const asked = viewOf(route?.params);
  let stopPage;
  let redraw = () => {};

  const inside = (to) => parseHash(to)?.name === 'comments';
  leaveGuard.set(({ to }) => (inside(to) ? true : own.mayLeave(() => redraw())));

  if (asked.view) {
    const { mountTool } = await import('./tool.page.js');
    const page = await TOOL_PAGES[asked.view]();
    const tool = mountTool(view, { api: calls, session: own, params: route.params, page, onRedraw: (fn) => { redraw = fn; } });
    stopPage = tool.destroy;
  } else {
    const appData = getAppData();
    let desk = null;
    const controller = createController({
      api: calls, session: own, clock, storage: browserStorage(), copy, view: asked,
      videos: () => appData.store.get().snapshot?.videos ?? [],
      onChange: () => desk?.paint(),
      say: (words) => desk?.say(words),
    });
    desk = mountDesk(view, { controller, session: own });
    redraw = () => desk.paint();
    const stopWatch = appData.store.subscribe(() => desk.paint()); // the covers arrive with the videos
    appData.load();
    controller.load();
    stopPage = () => {
      stopWatch();
      controller.destroy();
      desk.destroy();
    };
  }

  return () => {
    stopPage();
    // Gone to another screen: what has not left yet is not sent (the router asked him first).
    if (parseHash(window.location.hash)?.name !== 'comments') own.flow.cancelAll();
  };
}
