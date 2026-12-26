// App v5 (UI3 Settings slice C2, personalization): what the Personalization group does, with no DOM in it (so the rules run under node --test).
//   - It reads the clip, the photo and the facts about this computer (GET only) and shows only what the app said; a damaged answer is "not known".
//   - Every change is its own press and its own question first: Save the clip / Save the photo (a question that says what the consent allows),
//     Remove (a question that says what goes). Nothing is sent until the question is answered Yes; Cancel is the first button (the page starts focus there).
//   - A clip is ONE request (the file as the body). A photo is two (the file, then the setting that puts it in use); if the second fails the photo is
//     kept as "saved, not in use yet" and pressing Save with the same file uses it without sending the file again.
//   - One request at a time (a double press sends one), also while the Save bar has one running (`blocked`). The sample is its own request: it changes
//     nothing, so it may run beside the others, but only one at a time.
//   - After EVERY change the state is read again and the sentence is from THAT read, never from what was pressed: a failure says "still in use" or
//     "nothing is saved now" only when the read shows it, and says nothing of the kind for a lost connection (the app may have saved).
//   - A phone sends nothing. The file is never read here (only the facts the page took from it) and no file name is ever kept or repeated.
// Every message comes from a code or from the state read back; the app's own words are never shown.
import { personal as P } from '../../strings/en.personal.js';
import { checkFile, checkWords, uploadRule, refUploadRequest, refClearRequest, photoUploadRequest, photoUseRequest, photoClearRequest, assetIdOf, sampleRequest, localMediaUrl, kindOf } from './personal.model.js';
import { send, sendFile } from './personal.api.js';
import { part, readRefPart, readPhotoPart, readToolsPart, readReadyPart } from './personal.reads.js';

const RETRY = new Set(['offline', 'other', 'unread']);
const NO_SAMPLE = Object.freeze({ status: 'idle', url: null });
const say = (kind, scope, tone = 'error', text = P.errors[kind], focus = null) => Object.freeze({ tone, kind, scope, text, focus, retry: tone === 'error' && RETRY.has(kind), reload: tone === 'error' && (kind === 'stale' || kind === 'notShown') });

/** What a finished change says. `shows` = the read shows what was asked; `stays(data)` = the proof sentence when it shows the old state ('' = none). */
function outcome({ failure, own, shows, said, lost, stays, scope }) {
  const kind = failure ? kindOf(failure) : null;
  if (kind === 'laptop' || kind === 'stale') return say(kind, scope);
  if (own.status !== 'ready') return say('unread', scope);
  if (!failure) return shows ? say('done', scope, 'ok', said) : say('notShown', scope);
  if (shows) return say('done', scope, 'info', lost);
  const proof = kind === 'offline' ? '' : stays(own.data);
  return say(kind, scope, 'error', [P.errors[kind], proof].filter(Boolean).join(' '));
}

/**
 * createPersonalController({ request, upload, phone, onPhone, blocked, inputs, timeZone }): request(method, path, body) and upload(method, path, file, opts) are
 * the Settings screen's own; phone() says whether this page is limited to a phone's rights; onPhone() is called when the app says "laptop only"; blocked()
 * says the Save bar has a request running; inputs() gives { engine, voice, speed } as the page shows them now.
 * Returns { state, subscribe, load, play, checkLaptop, askSave, askRemove, confirm, cancel, destroy }.
 */
export function createPersonalController({ request, upload, phone = () => false, onPhone = () => {}, blocked = () => false, inputs = () => ({}), timeZone }) {
  let state = Object.freeze({ ref: part(), photo: part(), tools: part(), ready: part(), confirm: null, busy: null, doing: null, sample: NO_SAMPLE, message: null, done: 0 });
  let alive = true;
  let pending = null; // what the open question is about: { which, body, ext, words, stamp }
  let sent = null; // a photo that was uploaded but could not be put in use: { stamp, id }
  const reads = { ref: 0, photo: 0, tools: 0 }; // the newest read of a part wins: an older, slower answer is dropped
  const listeners = new Set();

  const set = (patch) => {
    if (!alive) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn(state);
  };
  const refuseOnPhone = (scope) => {
    if (!phone()) return false;
    set({ confirm: null, message: say('laptop', scope) });
    return true;
  };
  const free = (scope) => {
    if (!alive || state.busy) return false;
    if (blocked()) { set({ message: say('waiting', scope) }); return false; }
    return true;
  };
  const fail = (kind, scope, focus) => { set({ confirm: null, message: say(kind, scope, 'error', P.errors[kind], focus) }); };

  const READERS = { ref: () => readRefPart(request, { timeZone }), photo: () => readPhotoPart(request), tools: () => readToolsPart(request, inputs()) };
  async function readPart(name) {
    reads[name] += 1;
    const mine = reads[name];
    const own = await READERS[name]();
    if (alive && mine === reads[name]) set({ [name]: own });
    return own;
  }

  async function load() {
    if (!alive) return;
    set({ ref: state.ref.data ? state.ref : part('loading'), photo: state.photo.data ? state.photo : part('loading'), tools: state.tools.data ? state.tools : part('loading'), message: null });
    for (const name of ['ref', 'photo', 'tools']) { if (!alive) return; await readPart(name); } // one read at a time
  }

  /** His press on the card "Is this laptop ready?". A check that is running is not asked a second time; a phone asks nothing. */
  async function checkLaptop() {
    if (!alive || phone() || state.ready.status === 'loading') return;
    set({ ready: part('loading') });
    set({ ready: await readReadyPart(request) });
  }

  async function play() {
    if (!alive || state.sample.status === 'making' || refuseOnPhone('sample')) return;
    const want = sampleRequest(inputs());
    if (!want.ok) { set({ sample: NO_SAMPLE, message: say(want.kind, 'sample', 'error', P.sample[want.kind]) }); return; }
    set({ sample: Object.freeze({ status: 'making', url: null }), message: null });
    try {
      const url = localMediaUrl((await send(request, want.request))?.url);
      set(url ? { sample: Object.freeze({ status: 'ready', url }) } : { sample: NO_SAMPLE, message: say('failed', 'sample', 'error', P.sample.failed) });
    } catch (err) {
      const kind = kindOf(err);
      if (kind === 'laptop' && alive) onPhone();
      set({ sample: NO_SAMPLE, message: say(kind === 'laptop' || kind === 'stale' ? kind : 'failed', 'sample', 'error', kind === 'laptop' || kind === 'stale' ? P.errors[kind] : P.sample.failed) });
    }
  }

  /**
   * Save is asked: the file, the words (a clip) and the consent box are checked first, each with its own sentence (and the control the page should focus).
   * `input` = { file: { name, size, head }, body (the file itself, only ever sent), stamp, words, consent }. Nothing is sent: a question opens.
   */
  function askSave(which, input) {
    if (!uploadRule(which) || !free(which) || refuseOnPhone(which)) return;
    const file = checkFile(which, input?.file);
    if (!file.ok) return fail(file.kind, which, 'file');
    const words = which === 'ref' ? checkWords(input?.words) : { ok: true, text: null };
    if (!words.ok) return fail(words.kind, which, 'words');
    if (input?.consent !== true) return fail('noConsent', which, 'consent');
    pending = Object.freeze({ which, body: input.body, ext: file.ext, words: words.text, stamp: typeof input.stamp === 'string' ? input.stamp : '' });
    set({ confirm: Object.freeze({ kind: `${which}-save` }), message: null });
  }

  function askRemove(which) {
    if (!uploadRule(which) || !free(which) || refuseOnPhone(which)) return;
    const there = which === 'ref' ? state.ref.data?.state === 'saved' : state.photo.data?.state === 'set';
    if (!there) { fail('nothingToRemove', which, null); return; }
    pending = null;
    set({ confirm: Object.freeze({ kind: `${which}-remove` }), message: null });
  }

  /** A finished change: read the part again, then say what THAT shows. `write()` returns the failure (an error, or null) and may add `uploaded`. */
  async function perform(which, op, write, judge) {
    set({ busy: which, doing: `${which}-${op}`, confirm: null, message: null });
    const result = await write();
    if (result.failure && kindOf(result.failure) === 'laptop' && alive) onPhone();
    if (!alive) return;
    const own = await readPart(which);
    if (!alive) return;
    set({ busy: null, doing: null, message: outcome({ ...judge(result, own), failure: result.failure, own, scope: which }), done: state.done + 1 });
  }

  const attempt = async (fn) => { try { await fn(); return null; } catch (err) { return err ?? new Error('failed'); } };

  function saveClip(job) {
    const before = state.ref.data?.id ?? null;
    return perform('ref', 'save', async () => ({ failure: await attempt(() => sendFile(upload, refUploadRequest(job.ext, job.words), job.body)) }), (result, own) => ({
      shows: own.data?.state === 'saved' && own.data.id !== before, said: P.said.refSaved, lost: P.errors.refSavedLost,
      stays: (d) => (d.state === 'saved' ? P.errors.stillThere : P.errors.noneNow),
    }));
  }

  async function writePhoto(job) {
    let id = sent?.stamp === job.stamp && job.stamp ? sent.id : null; // the same file again: the picture is already uploaded
    let failure = null;
    if (!id) {
      failure = await attempt(async () => { id = assetIdOf(await sendFile(upload, photoUploadRequest(job.ext), job.body)); if (!id) throw Object.assign(new Error('damaged'), { code: 'damaged' }); });
      if (!failure) sent = Object.freeze({ stamp: job.stamp, id });
    }
    if (id && !failure) failure = await attempt(() => send(request, photoUseRequest(id)));
    return { failure, id };
  }

  function savePhoto(job) {
    return perform('photo', 'save', () => writePhoto(job), (result, own) => {
      const named = Boolean(result.id) && own.data?.state === 'set' && own.data.id === result.id; // the setting names it
      const inUse = named && own.data.found === true; // and the app's own list shows its row: only then it is "saved and in use"
      if (named) sent = null;
      const uploadedOnly = !named && Boolean(result.id) && own.status === 'ready';
      return {
        shows: inUse, said: P.said.photoSaved, lost: P.errors.photoSavedLost,
        stays: (d) => (uploadedOnly ? P.errors.photoNotInUse : d.state === 'set' ? P.errors.stillThere : P.errors.noneNow),
      };
    });
  }

  const removeClip = () => perform('ref', 'remove', async () => ({ failure: await attempt(() => send(request, refClearRequest())) }), (result, own) => ({
    shows: own.data?.state === 'none', said: P.said.refRemoved, lost: P.errors.refGoneLost, stays: (d) => (d.state === 'saved' ? P.errors.refStillThere : ''),
  }));

  const removePhoto = () => perform('photo', 'remove', async () => ({ failure: await attempt(() => send(request, photoClearRequest())) }), (result, own) => ({
    shows: own.data?.state === 'none', said: P.said.photoRemoved, lost: P.errors.photoGoneLost, stays: (d) => (d.state === 'set' ? P.errors.photoStillThere : ''),
  }));

  /** Yes to the open question: the one write of it. A second press finds no question and does nothing. */
  async function confirm() {
    const c = state.confirm;
    if (!c || !free('group')) return;
    const scope = c.kind.startsWith('ref') ? 'ref' : 'photo';
    if (refuseOnPhone(scope)) return;
    const job = pending;
    pending = null;
    if (c.kind === 'ref-save' && job?.which === 'ref') await saveClip(job);
    else if (c.kind === 'photo-save' && job?.which === 'photo') await savePhoto(job);
    else if (c.kind === 'ref-remove') await removeClip();
    else if (c.kind === 'photo-remove') await removePhoto();
    else set({ confirm: null });
  }

  return Object.freeze({
    state: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    load, play, checkLaptop, askSave, askRemove, confirm,
    cancel() { if (alive && state.confirm && !state.busy) { pending = null; set({ confirm: null }); } },
    destroy() { alive = false; pending = null; sent = null; listeners.clear(); },
  });
}
