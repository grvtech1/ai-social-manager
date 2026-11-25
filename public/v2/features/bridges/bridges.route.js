// R4-V2 P6-BRIDGES: the "More tools" pages (#/inbox/tools, #/ideas/tools, #/posts/tools, #/posts/<id>/tools, #/videos/<id>/tools): a small page with a Back link that
// mounts one v1 page through its bridge. render(pageEl, rest, params, deps?) -> { destroy }. A v2 page gets a DETACHED container: look nodes up on pageEl.
// Rows are in bridges.rows.js. deps (tests): paint(el, markup), mount(hostEl, { view, params }) -> { destroy }.
import { html } from '../../core/dom.js';
import { button } from '../../ui/button.js';
import { pageHeader } from '../../ui/page-header.js';
import { STRINGS as S } from '../../strings/en.js';

const T = S.bridges;
const defaultPaint = (el, markup) => { el.innerHTML = String(markup); };
const BRIDGES = Object.freeze({
  inbox: () => import('./inbox.bridge.js'),
  ideas: () => import('./ideas.bridge.js'),
  posts: () => import('./posts.bridge.js'),
  videos: () => import('./videos.bridge.js'),
});
const VIEW = Object.freeze({ inbox: 'community', ideas: 'research' });

/** What the page shows for `area` and the address parts before "tools": { view, params, back, backLabel, intro, quick }. */
function describe(area, rest, params = {}) {
  if (area === 'videos') {
    const id = rest[0];
    const enc = encodeURIComponent(id);
    const out = { id };
    if (params?.tab) out.tab = String(params.tab);
    const quick = [
      { label: T.videoQuick.fullai, href: `#/videos/${enc}/tools?tab=fullai`, key: 'fullai' },
      { label: T.videoQuick.shots, href: `#/videos/${enc}/tools?tab=shots`, key: 'shots' },
      { label: T.videoQuick.qc, href: `#/videos/${enc}/tools?tab=qc`, key: 'qc' },
    ];
    return { view: 'detail', params: out, back: `#/videos/${enc}`, backLabel: T.back.video, intro: T.intro.video, quick };
  }
  if (area !== 'posts') return { view: VIEW[area], params: {}, back: `#/${area}`, backLabel: T.back[area], intro: T.intro[area], quick: [] };
  const id = rest.length === 2 ? rest[0] : null;
  if (id === null) return { view: 'list', params: {}, back: '#/posts', backLabel: T.back.posts, intro: T.intro.posts, quick: [] };
  return { view: 'detail', params: { id }, back: `#/posts/${encodeURIComponent(id)}`, backLabel: T.back.post, intro: T.intro.post, quick: [] };
}

async function renderTools(area, pageEl, rest, params, deps = {}) {
  const paint = deps.paint ?? defaultPaint;
  const info = describe(area, rest, params);
  const doc = pageEl.ownerDocument;
  const top = doc.createElement('div');
  top.className = 'pp-bridge-top';
  paint(top, html`${pageHeader({ strip: T.strip, title: T.titles[area], summaryHtml: info.intro })}<p class="pp-bridge-back">${button({ variant: 'quiet', size: 'sm', label: info.backLabel, href: info.back })}${info.quick.map((q) => button({ variant: params?.tab === q.key ? 'secondary' : 'quiet', size: 'sm', label: q.label, href: q.href }))}</p>`);
  const host = doc.createElement('div');
  host.className = 'pp-bridge-host';
  pageEl.replaceChildren(top, host);
  pageEl.setAttribute('data-screen', `${area}-tools`);
  const mount = deps.mount ?? (await BRIDGES[area]()).mountLegacy;
  const handle = mount(host, { view: info.view, params: info.params });
  return { destroy: () => handle?.destroy?.() };
}

/** The page module of one area: { render } (what a route row's load() resolves to). */
export const forArea = (area) => Object.freeze({ render: (pageEl, rest, params, deps) => renderTools(area, pageEl, rest, params, deps) });
