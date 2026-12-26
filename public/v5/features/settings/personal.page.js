// App v5 (UI3 Settings slice C2, personalization): the group's live side in the page. It writes the fixed frame of personal.view.js once (an empty file box,
// an empty words box and an unticked consent box for each upload card), fills each region from the controller's state (a region whose markup did not
// change is not touched, so what is being typed is never wiped by something else), and carries clicks and keys to the controller. Focus rules: a question
// opens with focus on Cancel; Cancel and Esc put focus back on the button that opened it; after a change focus goes back to the button or the card; a refusal
// of the box, the file or the words puts focus on that control. Changing a file, the words or the consent box closes an open question (it was about the old
// ones). The consent box is unticked after every change that was sent, and the file and the words are emptied when it worked. Browser only: the rules are in
// personal.ctl.js and personal.model.js, the markup in personal.view.js.
import { createPersonalController } from './personal.ctl.js';
import { personalSkeletonView, personalRegionViews } from './personal.view.js';
import { partOf, HEAD_BYTES } from './personal.model.js';
import { valueNow } from './settings.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const all = (box, selector) => [...(box?.querySelectorAll?.(selector) ?? [])];
const fidOf = (el) => el?.dataset?.fid ?? null;
const sectionOf = (el) => el?.closest?.('.per-card')?.id ?? null;
const here = (el) => ({ fid: fidOf(el), section: sectionOf(el) });
const UPLOADS = Object.freeze(['ref', 'photo']);
const FIELD = Object.freeze({ file: (w) => `${w}-file`, words: () => 'ref-words', consent: (w) => `${w}-consent` });

/**
 * deps: view (the Settings page), doc, request(method, path, body), upload(method, path, file, opts), listen(type, fn) on the view, isAlive(), phone() (this
 * page may not change anything), onPhone() (the app said "laptop only"), blocked() (the Save bar has a request running), reload() (Reload page), store (the
 * Settings edit store: the voice and speed the sample plays, and the saved brand memory), timeZone.
 * Returns { show(name), redraw, wipe, busy, typed, destroy }: show() reads the group (when it is on screen) and then only scrolls to the card a deep link named;
 * redraw() draws again after the page was written again; wipe() empties every typed field and closes a question.
 */
export function mountPersonal({ view, doc, request, upload, listen, isAlive, reload = () => doc.defaultView?.location?.reload?.(), phone, onPhone, blocked = () => false, store, timeZone }) {
  const inputs = () => ({ engine: valueNow(store, 'production.voice.provider'), voice: valueNow(store, 'production.voice.kokoroVoice'), speed: valueNow(store, 'production.voice.kokoroSpeed') });
  const ctl = createPersonalController({ request, upload, phone, onPhone, blocked, inputs, timeZone });
  const slot = () => view.querySelector('[data-slot="personal"]');
  let cache = new Map(); // the markup last written to each region
  let framed = null; // the slot the frame was written into
  let framedPhone = null; // and whether it was written for a phone (a phone's frame has no fields)
  let want = null; // { fids: [..], section }: where focus goes once the part it is on has been drawn
  let opener = null; // the control that opened the question that is open
  let seenDone = 0;
  let played = null; // the sample address that was last asked to play

  const findFid = (box, fid) => (fid ? all(box, '[data-fid]').find((el) => fidOf(el) === fid) ?? null : null);
  const findSection = (box, id) => (id ? all(box, '.per-card').find((el) => el.id === id) ?? null : null);
  const field = (box, fid) => findFid(box, fid);

  function settleFocus(box, had) {
    const busy = ctl.state().busy !== null;
    if (want) {
      const el = want.fids.map((fid) => findFid(box, fid)).find(Boolean) ?? (busy ? null : findSection(box, want.section));
      if (el) { focusInPlace(el); want = null; return; }
      if (!busy) want = null;
    }
    if (!had || (doc.activeElement && box.contains(doc.activeElement))) return; // focus is still where it was, or was never in this part
    focusInPlace(findFid(box, had.fid) ?? findSection(box, had.section));
  }

  const clearField = (el) => { if (el) { if (el.dataset?.perInput === 'consent') el.checked = false; else el.value = ''; } };
  /** A change that was sent ends: the consent box is unticked whatever happened; the file and the words are emptied when it worked. */
  function settleDone(state) {
    if (state.done === seenDone) return;
    seenDone = state.done;
    const which = state.message?.scope;
    if (!UPLOADS.includes(which)) return;
    const box = slot();
    clearField(field(box, FIELD.consent(which)));
    if (state.message.tone === 'error') return;
    clearField(field(box, FIELD.file(which)));
    if (which === 'ref') clearField(field(box, FIELD.words()));
  }

  function playSample(box) {
    const url = ctl.state().sample.status === 'ready' ? ctl.state().sample.url : null;
    if (!url || url === played) return;
    played = url;
    box.querySelector?.('[data-per-audio]')?.play?.()?.catch?.(() => {}); // a browser that wants a press first leaves the controls to the person
  }

  /** A question that was asked about boxes that are gone (or wiped) is closed; a change that is already running is left alone. */
  function closeQuestion() {
    opener = null;
    want = null;
    ctl.cancel();
  }

  function paint() {
    const box = slot();
    if (!box || !isAlive()) return;
    const onPhone = phone();
    if (framed !== box || framedPhone !== onPhone) { box.innerHTML = String(personalSkeletonView({ phone: onPhone })); framed = box; framedPhone = onPhone; cache = new Map(); closeQuestion(); } // a page written again has empty boxes: a question about the old ones must not stay behind
    const active = doc.activeElement;
    const had = active && box.contains(active) ? here(active) : null;
    const markup = personalRegionViews(ctl.state(), { phone: onPhone, memory: store.memory() });
    for (const region of all(box, '[data-region]')) {
      const id = region.dataset.region;
      if (!Object.hasOwn(markup, id)) continue;
      const next = String(markup[id]);
      if (cache.get(id) === next) continue;
      region.innerHTML = next;
      cache.set(id, next);
    }
    settleFocus(box, had);
    playSample(box);
  }
  const stopListening = ctl.subscribe((state) => { settleDone(state); paint(); });

  function wipe() {
    for (const el of all(slot(), '[data-per-input]')) clearField(el);
    slot()?.querySelector?.('[data-per-audio]')?.pause?.(); // a sample that is playing stops
    ctl.cancel();
    opener = null;
  }

  /** A deep link only moves the eye: it scrolls to the card and puts focus on it. It sends nothing, asks nothing and ticks nothing. */
  function reveal(name) {
    const id = partOf(name);
    const target = id ? findSection(slot(), `per-${id}`) : null;
    if (!target) return false;
    target.scrollIntoView?.({ block: 'center' });
    target.focus?.({ preventScroll: true });
    return true;
  }

  /** What the person gave a card: the file (only its first bytes are read here), the words and the consent box, as they are now. */
  async function take(which) {
    const box = slot();
    const file = field(box, FIELD.file(which))?.files?.[0] ?? null;
    let head = new Uint8Array(0);
    if (file) {
      try { head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()); } catch { head = new Uint8Array(0); }
    }
    return {
      file: file ? { name: String(file.name ?? ''), size: file.size, head } : undefined,
      body: file,
      stamp: file ? `${which}|${String(file.name ?? '')}|${file.size}|${file.lastModified}|${[...head].join('.')}` : '', // kept in memory only, to know the same file again; never sent
      words: which === 'ref' ? String(field(box, FIELD.words())?.value ?? '') : '',
      consent: field(box, FIELD.consent(which))?.checked === true,
    };
  }

  let taking = false; // a press is reading the file's first bytes: another press waits for it (one question per press)
  async function save(which, from) {
    if (taking) return;
    taking = true;
    let input;
    try { input = await take(which); } finally { taking = false; }
    if (!isAlive()) return;
    opener = from;
    want = { fids: [`cancel:${which}`], section: null };
    ctl.askSave(which, input);
    const state = ctl.state();
    if (state.confirm) return;
    want = null;
    opener = null;
    const focus = state.message?.scope === which ? state.message.focus : null;
    const control = focus && Object.hasOwn(FIELD, focus) ? FIELD[focus](which) : null;
    field(slot(), control)?.focus?.(); // the box, the file or the words the sentence is about
  }

  function remove(which, from) {
    opener = from;
    want = { fids: [`cancel:${which}`], section: null };
    ctl.askRemove(which);
    if (!ctl.state().confirm) { want = null; opener = null; }
  }

  function confirm() {
    const c = ctl.state().confirm;
    if (!c) return;
    const which = c.kind.startsWith('ref') ? 'ref' : 'photo';
    const back = opener;
    opener = null;
    want = { fids: [back?.fid, `save:${which}`, FIELD.file(which)], section: `per-${which}` };
    ctl.confirm();
  }

  function cancel() {
    const back = opener;
    opener = null;
    want = back ? { fids: [back.fid], section: back.section } : null;
    ctl.cancel();
  }

  const read = () => { if (!ctl.state().busy) ctl.load(); };
  const play = () => { want = { fids: ['play'], section: 'per-sample' }; ctl.play(); };
  const checkLaptop = () => {
    if (ctl.state().ready.status === 'loading') return; // a second press asks nothing and must not call the focus back later
    want = { fids: ['ready'], section: 'per-ready' };
    ctl.checkLaptop();
  };

  // Every press is one of these: a fixed list, looked up by the button's own name.
  const ACTIONS = new Map([
    ['save-ref', (el) => save('ref', here(el))],
    ['save-photo', (el) => save('photo', here(el))],
    ['remove-ref', (el) => remove('ref', here(el))],
    ['remove-photo', (el) => remove('photo', here(el))],
    ['confirm', () => confirm()],
    ['cancel', () => cancel()],
    ['play', play],
    ['ready', checkLaptop],
    ['refresh', read],
    ['retry', read],
    ['reload', () => reload()],
  ]);

  listen('click', (ev) => {
    const el = ev.target?.closest?.('[data-per]');
    const box = slot();
    if (!el || !box || !box.contains(el) || !isAlive()) return;
    ACTIONS.get(el.dataset.per)?.(el);
  });
  listen('keydown', (ev) => {
    const box = slot();
    if (!box || !isAlive()) return;
    if (ev.key === 'Escape' && ctl.state().confirm && box.contains(doc.activeElement)) { ev.preventDefault?.(); cancel(); }
  });
  const edited = (ev) => { // a question is about the file, the words and the box as they were: changing one closes it (focus stays where the person is typing)
    const box = slot();
    if (!box || !isAlive() || !ev.target?.dataset?.perInput || !box.contains(ev.target) || !ctl.state().confirm) return;
    opener = null;
    want = null;
    ctl.cancel();
  };
  listen('input', edited);
  listen('change', edited);

  return {
    show(name = null) {
      if (!slot()) return;
      paint();
      ctl.load();
      if (name) reveal(name);
    },
    redraw: paint,
    reveal,
    wipe,
    busy: () => ctl.state().busy !== null,
    /** Is a file chosen or a word typed in some box right now? (Leaving the page would lose it, so the leave guard asks. Nothing of it is read out or kept here.) */
    typed: () => all(slot(), '[data-per-input]').some((el) => (el.dataset.perInput === 'file' ? (el.files?.length ?? 0) > 0 : el.dataset.perInput === 'words' && String(el.value ?? '') !== '')),
    destroy() { for (const el of all(slot(), '[data-per-input]')) clearField(el); stopListening(); ctl.destroy(); },
  };
}
