// "Keep this look and sound": the wiring of keep.view.js. The kept looks are read once when the screen opens; using one is an editor command (Undo takes it back).
import { fmt } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { choseOwn, hasOwn, keepView, keptOf, nameProblem, newestOf, offerView, useKept } from './keep.view.js';

const LIST = '/api/editor/presets';
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/** name(): what stands in the name field; focus(selector): where the focus goes after the next drawing. */
export function createKeep({ api, state, press, redraw, tell, name, focus, signal }) {
  let presets = [];
  let naming = false;
  let saving = false;
  let say = '';
  const locked = () => state().s.draft.stale;
  const read = async () => { presets = await api('GET', LIST); };
  const tellAll = (text) => { say = text; tell(text); redraw(); };
  const saved = (called) => { naming = false; focus('#e-keep'); tellAll(fmt(CS.kept, { name: called })); };

  async function save() {
    const called = name().trim();
    const problem = nameProblem(called, presets);
    if (saving || problem) return saving ? undefined : tellAll(problem);
    saving = true;
    try {
      let { pkg } = state().s;
      await press('keep', () => { ({ pkg } = state().s); return null; }); // in its turn: a look he picked a moment before is in it
      await api('POST', LIST, { name: called, ...keptOf(pkg) });
      await read().catch(() => {}); // kept all the same: the list is read again next time
      if (!signal.aborted) saved(called);
    } catch (err) {
      await read().catch(() => {}); // the answer may have been lost after it was kept
      if (signal.aborted) return;
      if (nameProblem(called, presets)) saved(called); else tellAll(fmt(CS.keepFailed, { why: why(err) }));
    } finally { saving = false; }
  }
  const ASK = Object.freeze({
    ask: () => { naming = true; say = ''; focus('#e-keep-name'); redraw(); },
    cancel: () => { naming = false; say = ''; focus('#e-keep'); redraw(); },
    save,
  });
  return Object.freeze({
    DO: Object.freeze({
      keep: (what) => ASK[what]?.(),
      kept: (id) => {
        const preset = presets.find((p) => p.id === id);
        return preset && press(`kept ${id}`, () => useKept(preset), () => tellAll(fmt(CS.offered, { name: preset.name })));
      },
    }),
    start: () => read().then(() => { if (!signal.aborted) redraw(); }).catch(() => {}), // none on offer then; the panel works without them
    offer: () => { const best = locked() || choseOwn(state().s.pkg) ? null : newestOf(presets); return best ? offerView(best) : ''; },
    view: () => keepView({ presets, own: hasOwn(state().s.pkg), naming, say, locked: locked() }),
    /** Enter saves and Escape puts the name field away. */
    key(ev) {
      if (!naming || !ev.target?.closest?.('#e-keep-name') || !['Enter', 'Escape'].includes(ev.key)) return false;
      ev.preventDefault();
      ASK[ev.key === 'Enter' ? 'save' : 'cancel']();
      return true;
    },
    closed: () => { naming = false; say = ''; },
  });
}
