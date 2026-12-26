// What the app learned: the wiring of "Bring in numbers". Choosing or dropping a file only LOOKS (dryRun, nothing written); the button
// that names the count adds exactly what was looked at.
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { dayValue, importBody, lookModel, MAX_BYTES } from './bring.model.js';
import { bringView, lookBusy, lookError, lookView } from './bring.view.js';
import { press, why } from './parts.js';

const T = L.bring;
const URL_IMPORT = '/api/analytics/import-native';

export function createBring(page, api, { signal, after }) {
  const slot = page.slot('bring');
  slot.innerHTML = String(bringView(new Date().toLocaleDateString('en-CA')));
  const form = slot.querySelector('form');
  const look = slot.querySelector('[data-look]');
  let chosen = null; // { csv, fileTime }
  let shown = null; // the request the look was made with
  let turn = 0; // an answer for an earlier file or choice is dropped

  const clear = () => { turn += 1; shown = null; look.innerHTML = ''; };

  /** `focus` only for a new file: a change of the platform or the day keeps him on that box. */
  async function preview({ focus = false } = {}) {
    if (!chosen) return;
    const mine = ++turn;
    shown = null;
    look.innerHTML = String(lookBusy());
    const input = { csv: chosen.csv, fileTime: chosen.fileTime, platform: form.elements.platform.value, day: form.elements.day.value };
    try {
      const body = importBody(input, { dryRun: true });
      const result = await api('POST', URL_IMPORT, body);
      if (mine !== turn || !page.live()) return;
      shown = { csv: body.csv, platform: body.platform, asOf: body.asOf };
      look.innerHTML = String(lookView(lookModel(result, { asOf: body.asOf })));
      if (focus) look.querySelector('[data-look-head]').focus({ preventScroll: true });
    } catch (err) {
      if (mine === turn && page.live()) look.innerHTML = String(lookError(why(err)));
    }
  }

  async function take(file) {
    clear();
    chosen = null;
    if (!file) return;
    page.say(''); // the line of an earlier press must not lie over the new look
    const mine = turn;
    if (file.size > MAX_BYTES) { look.innerHTML = String(lookError(T.tooBig)); return; }
    let csv;
    try {
      csv = await file.text();
    } catch {
      if (mine === turn) look.innerHTML = String(lookError(T.unread));
      return;
    }
    if (mine !== turn || !page.live()) return; // another file was chosen while this one was read
    chosen = { csv, fileTime: file.lastModified };
    form.elements.day.value = dayValue(Math.min(file.lastModified, Date.now()));
    await preview({ focus: true });
  }

  form.addEventListener('submit', (ev) => ev.preventDefault(), { signal });
  form.addEventListener('change', (ev) => (ev.target.name === 'file' ? take(ev.target.files[0]) : preview()), { signal });
  // A file dropped anywhere on the section is taken; without this the browser would leave the page to show the file.
  slot.addEventListener('dragover', (ev) => ev.preventDefault(), { signal });
  slot.addEventListener('drop', (ev) => {
    ev.preventDefault();
    take(ev.dataTransfer?.files?.[0]);
  }, { signal });

  return {
    actions: {
      'bring-add': (button) => shown && press(page, button, () => api('POST', URL_IMPORT, shown), {
        done: (r) => (r.observations === 1 ? T.addedOne : fill(T.added, { n: r.observations })),
        after: async () => { form.reset(); chosen = null; clear(); slot.focus({ preventScroll: true }); await after(); },
      }),
      'bring-cancel': () => { form.reset(); chosen = null; clear(); form.elements.file.focus({ preventScroll: true }); },
    },
  };
}
