// A real photo or his own picture on a slide, as a small state machine. No DOM. Nothing is sent without a press. Before anything that changes the slides:
// his words go out first (the browser keeps them by slide number, and a new slide moves the numbers), the post is read again, and it must still be one he can
// change (a photo or a picture takes an approval back without asking, so an approval he did not agree to give up stops it). One press, one request: a
// lost reply is never sent again, the app is asked whether the picture arrived.
import { lostReply } from '../../core/write-guard.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';
import { Q_MIN, USAGE, afterOf, captionMax, hasAsset, ownProblem, photoBody, photoRows, pictureSignature, shotBody, uploadQuery } from './photo.model.js';

const P = MORE.photo;
export const KEPT = Object.freeze(['q', 'heading', 'line', 'credit']);
// what is emptied once a picture is in: only what went with it (a heading he typed is not lost by putting a photo on the cover)
const SENT = Object.freeze({ cover: [], slide: ['heading', 'line'], own: ['heading', 'line', 'credit', 'tick', 'rights', 'file', 'asset'] });
const EMPTY = Object.freeze({ heading: '', line: '', credit: '', tick: false, rights: false, file: null, asset: null });

/**
 * calls = moreApi(); editor = { saveNow(), doc(), view() }; reload() reads the post again (throws when it cannot); raw() = the last reading;
 * kept = { read(name), keep(name, text) } (his typed words stay in this browser).
 */
export function createPhoto({ calls, editor, reload, raw, kept, at = () => 0, onChange = () => {} }) {
  const words = Object.fromEntries(KEPT.map((k) => [k, kept.read(k)]));
  let st = Object.freeze({ ...EMPTY, picked: null, error: '', ...words, open: false, way: 'real', rows: null, searching: false, kind: 'screenshot', usage: 'owned', busy: '', say: '' });
  const assign = (patch) => { st = Object.freeze({ ...st, ...patch }); return st; };
  const set = (patch) => { assign(patch); onChange(st); };

  /** What he types or ticks. Silent: the box already shows it. */
  function typed(name, value) {
    if (!(name in st) || (st.busy.startsWith('own') && !KEPT.includes(name))) return; // his words are always taken; a tick is not changed mid-way
    assign({ [name]: value });
    if (KEPT.includes(name)) kept.keep(name, value);
  }

  /** A choice that changes what the sheet shows. */
  function choose(name, value) {
    if (st.busy) return;
    if (name === 'kind' && (value === 'screenshot' || value === 'photo')) set({ kind: value, asset: null, error: '' });
    else if (name === 'usage' && USAGE.includes(value)) set({ usage: value, asset: null });
    else if (name === 'picked') assign({ picked: Number(value) });
  }

  function file(picked) {
    if (st.busy || !picked) return;
    set({ file: picked, asset: null, tick: false, rights: false, error: '' }); // a new picture: he looks at it again
  }

  function open(way) {
    const patch = { open: true, way, say: '' };
    if (way === 'real' && !st.q) patch.q = String(raw()?.spec?.photoQuery ?? (raw()?.kind === 'news' ? raw()?.title ?? '' : '')).slice(0, 100);
    set(patch);
  }
  const close = () => set({ open: false });

  async function search() {
    if (st.searching || st.busy) return;
    const q = st.q.trim();
    if (q.length < Q_MIN) { set({ error: P.short }); return; }
    set({ searching: true, error: '' });
    try {
      set({ rows: photoRows(await calls.searchPhotos(q.slice(0, 100))), searching: false });
    } catch (err) {
      set({ searching: false, error: whyText(err) });
    }
  }

  /** '' when the slides may be changed now, otherwise why not. */
  async function notNow() {
    if (!(await editor.saveNow())) return P.notSaved;
    try { await reload(); } catch { return P.unread; }
    if (raw()?.job) return P.wait;
    return editor.view().arranging ? '' : P.moved;
  }

  const read = async () => { try { await reload(); return true; } catch { return false; } };
  /** His words as they go with a request. */
  const nowSaid = () => Object.freeze({ heading: st.heading, line: st.line, credit: st.credit });
  /** `sent` = 'cover', 'slide' or 'own'; `said` = the words that went with it: a box he has typed in since is left as it is.
   * The sheet closes, unless he has turned it to the other way meanwhile. */
  const done = (sent, said, say) => {
    const gone = SENT[sent].filter((k) => !KEPT.includes(k) || st[k] === said[k]);
    for (const k of gone) if (KEPT.includes(k)) kept.keep(k, '');
    const way = sent === 'own' ? 'own' : 'real';
    set({ ...Object.fromEntries(gone.map((k) => [k, EMPTY[k]])), picked: null, error: '', busy: '', open: st.way === way ? false : st.open, say });
  };
  /** A request failed: the reason, or (no clear reply) what the app holds now. `arrived()` = the picture is there. */
  async function failed(err, arrived, sent, said, say) {
    const known = await read();
    if (!lostReply(err)) { set({ busy: '', error: fmt(P.failed, { why: whyText(err) }) }); return; }
    if (known && arrived()) done(sent, said, say);
    else set({ busy: '', error: P.unsure });
  }

  /** `use` = 'cover' or 'slide', for row `i` of the search. */
  async function usePhoto(i, use) {
    const row = st.rows?.[i];
    if (st.busy || !row || (use !== 'cover' && use !== 'slide')) return;
    set({ busy: `${use}:${i}`, error: '' });
    const stop = await notNow();
    if (stop) { set({ busy: '', error: stop }); return; }
    const doc = editor.doc();
    const before = pictureSignature(doc);
    const said = nowSaid();
    const body = photoBody({ title: row.title, use, heading: st.heading, line: st.line, after: afterOf(doc, st.picked, at()) }, captionMax(raw()));
    try { await calls.addPhoto(body); } catch (err) { await failed(err, () => pictureSignature(editor.doc()) !== before, use, said, P.addedPhoto); return; }
    await read();
    done(use, said, P.addedPhoto);
  }

  async function addOwn() {
    if (st.busy) return;
    const problem = ownProblem(st);
    if (problem) { set({ error: problem }); return; }
    set({ busy: 'own', error: '' });
    const stop = await notNow();
    if (stop) { set({ busy: '', error: stop }); return; }
    const { kind } = st;
    let asset = st.asset;
    try {
      // the same file is not stored twice when the slide was refused the first time
      if (!asset) { asset = await calls.upload(st.file, uploadQuery(st)); assign({ asset }); }
      if (kind === 'screenshot') await calls.privacyChecked(asset.id); // only after his tick (ownProblem)
    } catch (err) {
      set({ busy: '', error: lostReply(err) ? P.unsure : fmt(P.failed, { why: whyText(err) }) });
      return;
    }
    const doc = editor.doc();
    const said = nowSaid();
    const body = shotBody({ assetId: asset.id, kind, ...said, after: afterOf(doc, st.picked, at()) }, captionMax(raw()));
    try { await calls.addShot(body); } catch (err) { await failed(err, () => hasAsset(editor.doc(), asset.id), 'own', said, P.addedOwn); return; }
    await read();
    done('own', said, P.addedOwn);
  }

  return Object.freeze({ state: () => st, typed, choose, file, open, close, search, use: usePhoto, addOwn, /** He opened the slides again: an old sentence is not news. */ quiet() { assign({ say: '' }); } });
}
