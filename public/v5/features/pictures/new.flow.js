// A new picture post as a small state machine. No DOM and no timers. Opening reads the choices with one GET; ONE press of "Make it" sends one request, and
// nothing is sent by picking, typing or opening a look. A lost reply holds everything: the app may be making the post already, so it is never sent twice.
import { lostReply } from '../../core/write-guard.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { bodyOf, lookFor, newModel, NOTE_MAX, pickOf, START } from './new.model.js';

const E = MAKE.new.error;
/** The server's refusal of a story that is too old by now or got a post meanwhile (src/imageposts/generate.js prepareImagePost). */
export const storyGone = (err) => err?.status === 409 && /cannot be used for an image post/i.test(String(err.message ?? ''));

/**
 * load() = the options; create(body) = the new post's id (or null); go(id) = open that post; onChange(part, state) = draw: 'page' (all of it), 'looks' (the
 * looks and the bar) or 'bar'. A box he types in is never drawn again by a key. words = { own, ownKind, note } he typed here before and did not use yet;
 * keep(name, text) = remember one of them ('' = forget it).
 */
export function createNewFlow({ load, create, go, onChange = () => {}, words = {}, keep = () => {} }) {
  let st = Object.freeze({ ...START, ...words, about: words.own ? 'own' : null, phase: 'loading', why: '', model: null, looksOpen: false, busy: false, error: '', hold: '' });
  const set = (part, patch) => { st = Object.freeze({ ...st, ...patch }); onChange(part, st); };
  const kind = () => (st.model ? pickOf(st.model, st).kind : null);

  async function open() {
    set('page', { phase: 'loading', why: '' });
    try { set('page', { phase: 'ready', model: newModel(await load()) }); } catch (err) { set('page', { phase: 'failed', why: whyText(err) }); }
  }

  /** A pick can change the kind of post, and with it the looks that suit. */
  function choose(patch) {
    const before = kind();
    st = Object.freeze({ ...st, ...patch, error: '' });
    onChange(kind() === before ? 'bar' : 'looks', st);
  }

  async function make() {
    if (st.phase !== 'ready' || st.busy || st.hold) return;
    const { body } = bodyOf(st.model, st);
    if (!body) return;
    set('bar', { busy: true, error: '' });
    let id = null;
    try {
      id = await create(body);
    } catch (err) {
      if (lostReply(err)) { set('bar', { busy: false, hold: E.hold }); return; }
      if (!storyGone(err)) { set('bar', { busy: false, error: fmt(E.failed, { why: whyText(err) }) }); return; }
      const model = await load().then(newModel, () => st.model); // the list he sees next no longer holds that story
      set('page', { busy: false, about: null, model, error: E.gone });
      return;
    }
    if (!id) { set('bar', { busy: false, hold: E.hold }); return; }
    for (const name of st.about === 'own' ? ['note', 'own', 'ownKind'] : ['note']) keep(name, ''); // the post has them now
    go(id); // still busy: the button stays off until the new post is on the screen
  }

  return Object.freeze({
    state: () => st,
    open,
    pick: (key) => choose({ about: key }),
    own(text) { const own = String(text ?? ''); keep('own', own); choose({ own, about: 'own' }); },
    ownKind(k) { const ownKind = k === 'work' ? 'work' : 'daily'; keep('ownKind', ownKind); choose({ ownKind, about: 'own' }); },
    note(text) { const note = String(text ?? '').slice(0, NOTE_MAX); keep('note', note); st = Object.freeze({ ...st, note }); },
    shape: (s) => set('looks', { shape: s === 'guide' ? 'guide' : 'carousel' }),
    look: (id) => set('bar', { look: id }),
    looks: (on) => set('looks', { looksOpen: Boolean(on) }),
    lookNow: () => lookFor(st.model, st.look, kind()),
    make,
  });
}
