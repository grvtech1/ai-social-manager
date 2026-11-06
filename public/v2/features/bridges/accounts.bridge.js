// R4-V2 P6-BRIDGES: Settings > Accounts "More tools". mountLegacy(hostEl, { view }) -> { ready, destroy }:
//   view 'connections' : the v1 publishing page: the posts table (retry, cancel, check platform, collect metrics, apply cover) and the weekly bundle
//   view 'assets'      : the "Assets and rights" tab of the v1 operations page (its other tabs are hidden: Settings > System has them)
//   view 'tools'       : both, one after the other, each under its own heading (the default; one destroy closes both)
import { mountLegacyView, loaderFor, refuse } from './legacy-mount.js';
import { STRINGS as S } from '../../strings/en.js';

const T = S.bridges;
const IMPORTS = Object.freeze({
  publishing: () => import('../../../js/views/publishing.js'),
  operations: () => import('../../../js/views/operations.js'),
});

/** operations.js draws eight tabs and opens the first; open Assets and rights and hide the tab strip. */
async function openAssets(page) {
  const tab = page.querySelector('[data-tab="assets"]');
  if (!tab) throw new Error(T.noAssets);
  tab.click();
  page.querySelector('#o-tabs')?.setAttribute('hidden', '');
}

const SINGLE = Object.freeze({
  connections: (deps) => ({ name: 'connections', load: loaderFor(IMPORTS, 'publishing', deps) }),
  assets: (deps) => ({ name: 'assets', load: loaderFor(IMPORTS, 'operations', deps), after: openAssets }),
});

function mountBoth(hostEl, deps) {
  const doc = hostEl.ownerDocument;
  const parts = [['connections', T.accounts.posts], ['assets', T.accounts.assets]].map(([view, title]) => {
    const section = doc.createElement('section');
    section.className = 'pp-bridge-section';
    const heading = doc.createElement('h2');
    heading.className = 'pp-bridge-section__title';
    heading.textContent = title;
    const body = doc.createElement('div');
    section.append(heading, body);
    return { section, body, view };
  });
  hostEl.replaceChildren(...parts.map((p) => p.section));
  const handles = parts.map((p) => mountLegacyView(p.body, SINGLE[p.view](deps), deps));
  return {
    ready: Promise.all(handles.map((h) => h.ready)).then(() => undefined),
    destroy() {
      for (const h of handles) h.destroy();
      hostEl.replaceChildren();
    },
  };
}

export function mountLegacy(hostEl, { view = 'tools' } = {}, deps = {}) {
  if (view === 'tools') return mountBoth(hostEl, deps);
  if (Object.hasOwn(SINGLE, view)) return mountLegacyView(hostEl, SINGLE[view](deps), deps);
  return mountLegacyView(hostEl, { name: 'connections', load: refuse(T.badView) }, deps);
}
