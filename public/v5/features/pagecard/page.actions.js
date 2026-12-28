// What a press starts on "Show a web page": take a picture, open it, show three frames, put it on the line. `page` is the
// screen's own handle: { calls, from (the screen he came from), get(), set(patch), setUi(patch), done(), gone() }. A refusal changes no part of his draft.
import { PAGECARD as W } from '../../strings/en.pagecard.js';
import { bodyOf, fitWords, frameBlock, namedFor, needsLook, putBlock, screenOf, signOf, withPicture } from './page.model.js';

const E = W.errors;
const BY_CODE = Object.freeze({ capture_blocked: E.blocked, capture_timeout: E.slow });
const said = (err) => [err?.message, err?.hint].filter(Boolean).join(' ') || E.generic;
export const captureSaid = (err) => (err?.code === 'busy' ? E.busy : BY_CODE[err?.code] ?? said(err));

/** { sourceId | url, top? } from the slip, or null when nothing usable was chosen. */
export function captureBody({ source, url, top }) {
  const lower = top.trim() ? { top: top.trim() } : {};
  if (source !== 'url') return source ? { sourceId: source, ...lower } : null;
  return /^https?:\/\/\S+$/i.test(url.trim()) ? { url: url.trim(), ...lower } : null;
}

export function createActions(page) {
  const busy = () => page.get().ui.busy !== '';

  /** Reads the words and boxes of the picture the draft is on. */
  async function open() {
    const { draft } = page.get();
    if (!draft.asset) return;
    const id = draft.asset.id;
    page.set({ picture: null, places: null });
    page.setUi({ openError: '', shown: '' });
    try {
      const picture = await page.calls.picture(id);
      if (page.gone() || page.get().draft.asset?.id !== id) return;
      // The answer knows whether he has looked at this picture: the line's own copy may be older.
      page.set({ picture, draft: Object.freeze({ ...page.get().draft, asset: picture.asset }) });
      page.setUi({ pageUrl: picture.page.url });
    } catch (err) {
      if (!page.gone()) page.setUi({ openError: `${W.openFailed} ${said(err)}` });
    }
  }

  async function use(asset, sourceId = null) {
    const before = page.get().draft;
    const next = withPicture(before, asset, sourceId);
    const dropped = Boolean((before.type && !next.type) || (before.click && !next.click));
    page.set({ draft: next });
    page.setUi({ choosing: false, captureError: '', putError: '', pickSaid: dropped ? W.keptFromOld : '', pickShown: dropped, frames: null, framesError: '' });
    await open();
    const { picture, screen, draft } = page.get();
    if (!page.gone() && picture?.asset.id === asset.id && draft.asset?.id === asset.id) page.set({ draft: namedFor(draft, screen, picture.page.url) });
  }

  async function take(body) {
    if (busy()) return;
    if (!body) { page.setUi({ captureError: page.get().ui.source === 'url' ? E.address : E.choose }); return; }
    page.setUi({ busy: 'take', captureError: '' });
    try {
      const { asset } = await page.calls.capture(page.get().screen.id, body);
      if (page.gone()) return;
      const screen = page.get().screen;
      page.set({ screen: Object.freeze({ ...screen, earlier: Object.freeze([asset, ...screen.earlier]) }) });
      page.setUi({ busy: '' });
      await use(asset, body.sourceId ?? null);
    } catch (err) {
      if (!page.gone()) page.setUi({ busy: '', captureError: captureSaid(err) });
    }
  }

  async function frames() {
    const { screen, draft, places, ui } = page.get();
    if (ui.busy || frameBlock(draft, places)) return;
    const sign = signOf(draft);
    page.setUi({ busy: 'frames', framesError: '' });
    try {
      const answer = await page.calls.frames(screen.id, bodyOf(screen, draft));
      if (page.gone()) return;
      page.setUi({ busy: '', frames: Object.freeze({ sign, files: answer.frames ?? [], full: answer.layout === 'full screen', seconds: answer.seconds, missing: answer.missing ?? [] }) });
      page.reveal();
    } catch (err) {
      if (!page.gone()) page.setUi({ busy: '', framesError: err?.code === 'busy' ? E.previewBusy : said(err) });
    }
  }

  /** The line as it is now. His draft is left alone, except a "say" word that the new line no longer has. */
  async function reread() {
    const { screen } = page.get();
    const [presenter, plan] = await Promise.all([page.calls.presenter(screen.id), page.calls.storyboard(screen.id)]);
    if (page.gone()) return null;
    const fresh = screenOf(screen.id, screen.lineId, presenter, plan);
    page.set({ screen: fresh, draft: fresh.n ? fitWords(page.get().draft, fresh.said) : page.get().draft });
    return fresh;
  }

  async function send() {
    page.setUi({ busy: 'put', putError: '', ask: null });
    const { screen } = page.get();
    try {
      let { draft } = page.get();
      if (needsLook(draft)) {
        if (!draft.looked) throw new Error(W.needTick);
        await page.calls.looked(draft.asset.id);
        draft = Object.freeze({ ...draft, asset: Object.freeze({ ...draft.asset, privacy_checked: 1 }) });
        page.set({ draft });
      }
      // in the middle of an edit no video is made yet: Next makes it there, with the cuts he has not saved
      await page.calls.put(screen.id, { ...bodyOf(screen, draft), versionId: screen.versionId, ...(page.from === 'edit' ? { later: true } : {}) });
      if (!page.gone()) page.done();
    } catch (err) {
      if (page.gone()) return;
      if (err?.status !== 409) { page.setUi({ busy: '', putError: said(err) }); return; }
      try {
        const fresh = await reread();
        if (!fresh) return;
        const why = fresh.block?.text ?? (err.code === 'plan_outdated' ? E.changed : said(err));
        page.setUi({ busy: '', putError: fresh.n ? why : E.lineGone });
      } catch (again) {
        if (!page.gone()) page.setUi({ busy: '', putError: said(again) });
      }
    }
  }

  /** "Put it on this line": asks first when it ends his OK of the plan. */
  function put() {
    const { screen, draft, places, ui } = page.get();
    if (ui.busy || putBlock(screen, draft, places)) return undefined;
    if (screen.approved) { page.setUi({ ask: 'put' }); return undefined; }
    return send();
  }

  return Object.freeze({ open, use, take, frames, put, send });
}
