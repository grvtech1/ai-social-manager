// App v5: what the top bar's search reads, only once he types. Videos and picture posts are read once for one opening of the list,
// files are asked for the typed words (the app also finds them by what is said in them), the Settings search is loaded from the Settings
// screen. All reads, nothing is changed. A part that cannot be read is said in the list, and the next opening tries again.
import { getAppData } from '../../v2/core/store.js';
import { api as appApi } from '../../v2/core/dom.js';

const FILE_WAIT_MS = 200;

/** The Settings screen's own search, names and addresses, loaded when first needed. */
async function loadSettingsSearch() {
  const [index, model, rules, view] = await Promise.all([
    import('../features/settings/find.index.js'), import('../features/settings/find.model.js'),
    import('../features/settings/settings.model.js'), import('../features/settings/find.view.js'),
  ]);
  const byId = new Map(index.INDEX.map((e) => [e.id, e]));
  // Where one entry of the Settings search lives. A part that is not a setting has its own address.
  const hrefOf = (e) => {
    if (e.path) return rules.fieldHref(e.path);
    if (e.live === 'keys') return rules.keyHref(e.part);
    if (e.live === 'group') return `#/settings/${e.group}`;
    return `#/settings/${e.group}?field=${encodeURIComponent(e.part)}`;
  };
  return {
    fieldHref: rules.fieldHref,
    /** store = the saved values ({ baselineValue, entries }), or null before they are read: a hidden setting is then offered as it is. */
    find(query, store) {
      return model.search(index.INDEX, query).map((entry) => {
        const waits = store ? model.waitsFor(entry, store) : null;
        // A hidden setting cannot be shown: the line leads to the choice it waits on, and says which one (as the Settings box does).
        const target = waits ? byId.get(waits.path) ?? byId.get('part:group:main') : entry;
        return { label: entry.label, place: entry.place, href: hrefOf(target), waits: waits ? view.waitLine(waits) : '' };
      });
    },
  };
}

const storeOf = (settings) => ({ entries: () => new Map(), baselineValue: (path) => path.split('.').reduce((o, k) => o?.[k], settings) });

async function readVideos(appData) {
  const data = appData();
  await data.load();
  const { snapshot, error, status } = data.store.get();
  if (!snapshot || status === 'error') throw new Error(error ?? 'The videos did not arrive');
  const [{ rowFacts }, { ASIDE }] = await Promise.all([import('../features/videos/videos.model.js'), import('../strings/en.aside.js')]);
  const lineOf = (v) => ({ id: v.id, title: v.title, lang: v.lang, coverUrl: v.coverUrl, frameUrl: v.frameUrl, ...rowFacts(v) });
  // What he set aside is out of the lists, not out of reach: the search still finds it and says where it is.
  return [...snapshot.videos.map(lineOf), ...(snapshot.aside ?? []).map((v) => ({ ...lineOf(v), note: ASIDE.mark }))];
}

const filesOf = (answer) => (answer?.groups ?? []).flatMap((g) => g.items.map((i) => ({ name: i.name, group: g.kind })));

/**
 * -> { read(query) -> { videos, pictures, files, settings, fieldHref, busy, failed }, close() }. `changed()` is called when something
 * arrives. close() forgets everything, so the next opening reads again. The deps are for tests.
 */
export function createFindSources({ changed, api = appApi, appData = getAppData, settingsSearch = loadSettingsSearch, timers = globalThis }) {
  let held = null;
  let timer = null;

  function start() {
    const mine = { videos: null, pictures: null, search: null, store: null, files: new Map(), asking: new Set(), pending: new Set(), failed: new Set() };
    held = mine;
    const get = (key, what, job) => {
      mine.pending.add(key);
      job().then((value) => { mine[key] = value; }, (err) => {
        console.error(`The search could not read ${what}`, err);
        mine.failed.add(what);
      }).finally(() => {
        mine.pending.delete(key);
        if (held === mine) changed();
      });
    };
    get('videos', 'videos', () => readVideos(appData));
    get('pictures', 'pictures', () => api('GET', '/api/image-posts'));
    get('search', 'settings', settingsSearch);
    get('store', 'settings', async () => storeOf((await api('GET', '/api/settings')).settings));
  }

  function askFiles(mine, query) {
    timers.clearTimeout(timer);
    if (query.length < 2 || mine.files.has(query) || mine.asking.has(query)) return;
    timer = timers.setTimeout(async () => {
      mine.asking.add(query);
      try {
        mine.files.set(query, filesOf(await api('GET', `/api/files?q=${encodeURIComponent(query)}`)));
      } catch (err) {
        console.error('The search could not read the files', err);
        mine.files.set(query, []);
        mine.failed.add('files');
      }
      mine.asking.delete(query);
      if (held === mine) changed();
    }, FILE_WAIT_MS);
  }

  return Object.freeze({
    read(query) {
      if (!held) start();
      const q = query.trim();
      askFiles(held, q);
      return {
        videos: held.videos ?? [],
        pictures: held.pictures ?? [],
        files: held.files.get(q) ?? [],
        settings: held.search ? held.search.find(q, held.store) : [],
        fieldHref: held.search?.fieldHref,
        busy: held.pending.size > 0 || (q.length >= 2 && !held.files.has(q)),
        failed: [...held.failed],
      };
    },
    close() {
      timers.clearTimeout(timer);
      held = null;
    },
  });
}
