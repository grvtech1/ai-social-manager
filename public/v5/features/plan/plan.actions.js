// UI3 step 11 (C, D, E): what a press on the plan page does. One request at a time: while it is on its way every other press is
// ignored, and after any answer, a refusal or a lost one too, the plan is read again before a button comes back. Nothing is ever
// sent again by itself. Approving, taking a scene out and planning again ask first. No page code here: the route gives the calls,
// the reading, the screen state and the focus.
import { fmt } from '../../strings/en.js';
import { PLAN } from '../../strings/en.plan.js';
import { lostReply } from '../../core/write-guard.js';
import { approveError, approveOutcome } from './plan.model.js';
import { cardFrom, savedPages, toolsOf, unsavedScene } from './plan.tools.model.js';

const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');
const attention = (text) => Object.freeze({ tone: 'attention', text });
const ok = (text) => Object.freeze({ tone: 'ok', text });
const OPENER = Object.freeze({ approve: 'main', again: 'ask-again', out: 'tool-out', split: 'tool-split', twice: 'tool-twice' });

/** A page put on another scene keeps its lines and stamps, not the spoken words of the first scene they were timed to. */
const untimed = ({ word, ...rest }) => rest;
const forAnotherScene = (spec) => ({
  ...spec,
  ...(spec.marks && { marks: spec.marks.map(untimed) }),
  ...(spec.stamps && { stamps: spec.stamps.map(untimed) }),
  ...(spec.type && { type: untimed(spec.type) }),
  ...(spec.click && { click: untimed(spec.click) }),
});

export function createPlanActions({ id, calls, load, setUi, focus, reveal = () => {}, get, gone }) {
  const busy = () => get().ui.busy;
  const model = () => get().model;
  const sceneOf = (sceneId) => model()?.scenes.find((s) => s.id === sceneId) ?? null;

  /** One write: send it, read the plan again, then say how it went. `said(error, answer)` makes the line. */
  async function write(send, said) {
    if (busy()) return null;
    setUi({ busy: true, said: null });
    let answer = null;
    let error = null;
    try {
      answer = await send();
    } catch (err) {
      error = err;
    }
    if (gone()) return null;
    let read = await load({ quiet: true });
    if (!read && !gone()) read = await load(); // a plan that cannot be read says so, with Try again: no button works on an old one
    if (gone()) return null;
    setUi({ busy: false, ask: null, said: said(error, answer) });
    return { error, read };
  }

  const changed = (words = PLAN.saved) => (error, answer) => {
    if (!error) return ok(answer?.unchanged ? PLAN.nothing : words);
    if (error.code === 'plan_outdated') return attention(PLAN.outdated);
    return attention(lostReply(error) ? PLAN.lost : why(error));
  };
  const approved = (error, answer) => {
    if (!error) return approveOutcome(answer);
    return lostReply(error) ? attention(PLAN.lost) : approveError(error);
  };

  const nothing = () => setUi({ said: ok(PLAN.nothing) });
  /** Typed words that were not saved: open their scene and say so, instead of approving without them. */
  function unsaved() {
    const typed = unsavedScene(model(), get().ui.drafts);
    if (!typed) return false;
    setUi({ ask: null, open: typed.id, said: attention(fmt(PLAN.tools.unsaved, { n: typed.n })) });
    focus('save-words');
    return true;
  }

  function ask(kind, extra = {}) {
    if (busy()) return;
    setUi({ ask: Object.freeze({ kind, versionId: model().versionId, asks: model().asks, busy: false, ...extra }), said: null });
    focus('ask-no');
  }
  function cancel() {
    const open = get().ui.ask;
    if (!open || busy()) return;
    setUi({ ask: null });
    focus(OPENER[open.kind]);
  }
  /** What a yes about one scene sends, and what is said when it is done. */
  function sceneChange({ kind, sceneId, at, versionId }) {
    if (kind === 'split') return [() => calls.split(id, sceneId, at, versionId), PLAN.split.done];
    if (kind === 'twice') return [() => calls.twice(id, sceneId, versionId), PLAN.twice.done];
    return [() => calls.takeOut(id, sceneId, versionId), PLAN.out.done];
  }

  /** The yes of the open question: it acts on the version he saw when it was asked. */
  async function yes() {
    const open = get().ui.ask;
    if (!open || busy()) return;
    if (open.versionId !== model().versionId) { // the plan moved on while the question was open
      setUi({ ask: null, said: attention(PLAN.outdated) });
      return;
    }
    if (open.kind === 'approve' && unsaved()) return;
    if (open.kind === 'split' && !open.at) return; // no word pressed yet
    setUi({ ask: Object.freeze({ ...open, busy: true }) });
    if (open.kind === 'approve') await write(() => calls.approve(id, open.versionId), approved);
    else if (open.kind === 'again') await write(() => calls.make(id, open.versionId, open.asks), changed(''));
    else {
      const [send, words] = sceneChange(open);
      const done = await write(send, changed(words));
      if (done && !done.error) setUi({ open: null });
    }
    if (!gone()) focus('main');
  }

  function picture(scene, key) {
    const [kind, assetId] = [key.split(':')[0], key.slice(key.indexOf(':') + 1)];
    // The picture the scene shows now is not sent again: that would only take his OK back.
    if (toolsOf(scene, model()).pictures.some((p) => p.key === key && p.on)) return null;
    const versionId = model().versionId;
    const show = scene.show === 'face' ? null : scene.show;
    if (kind === 'card') return () => calls.clip(id, { sceneId: scene.id, kind: 'visual', versionId });
    if (kind === 'rec') return () => calls.clip(id, { sceneId: scene.id, kind: 'recording', assetId, versionId });
    const page = savedPages(model()).find((p) => p.assetId === assetId);
    return page ? () => calls.page(id, { sceneId: scene.id, assetId, page: forAnotherScene(page.spec), show, versionId }) : null;
  }

  function save(scene) {
    const tools = toolsOf(scene, model());
    if (!tools.words) return;
    const card = cardFrom(scene, tools.words, get().ui.drafts?.[scene.id]);
    if (card.missing) { setUi({ said: attention(PLAN.tools.needWords) }); return; }
    if (scene.motion && JSON.stringify(card.motion) === JSON.stringify(scene.motion)) { nothing(); return; }
    const show = scene.show === 'face' ? null : scene.show;
    write(() => calls.card(id, { sceneId: scene.id, motion: card.motion, show, versionId: model().versionId }), changed()).then((done) => {
      if (done && !done.error) setUi({ drafts: Object.freeze({ ...get().ui.drafts, [scene.id]: undefined }) });
    });
  }

  /** The word where the second line starts. */
  function pickWord(at) {
    const open = get().ui.ask;
    if (open?.kind !== 'split') return;
    setUi({ ask: Object.freeze({ ...open, at }) });
    reveal(); // the two halves push the answers out of sight
  }

  /** A button of the open scene's tools. */
  function tool(act, value) {
    const scene = sceneOf(get().ui.open);
    if (!scene || busy() || !model().tools.on) return;
    if (act === 'out' || act === 'twice') { ask(act, { sceneId: scene.id }); return; }
    if (act === 'split') { ask('split', { sceneId: scene.id, at: null }); return; }
    if (act === 'word') { pickWord(Number(value)); return; }
    if (act === 'save') { save(scene); return; }
    const versionId = model().versionId;
    if (act === 'up' || act === 'down') write(() => calls.move(id, scene.id, act, versionId), changed());
    else if (act === 'place') {
      if (value === scene.show) nothing();
      else write(() => calls.place(id, scene.id, value, versionId), changed());
    } else if (act === 'picture') {
      const send = picture(scene, value);
      if (send) write(send, changed());
      else nothing();
    }
  }

  function click(ev) {
    const hit = (selector) => ev.target.closest(selector);
    const button = hit('[data-plan], [data-tool], [data-plan-ask]');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    const { plan, tool: act, value, asset, planAsk } = button.dataset;
    if (planAsk) { if (planAsk === 'no') cancel(); else yes(); return; }
    if (act) { tool(act, value); return; }
    const now = model()?.button;
    if (plan === 'approve') { if (now?.on && !now.go && get().ui.ask?.kind !== 'approve' && !unsaved()) ask('approve'); }
    else if (plan === 'ask-again') ask('again');
    else if (plan === 'make') { if (now?.on) write(() => calls.make(id, model().versionId, model().asks), changed('')); }
    else if (plan === 'looked') write(() => calls.looked(asset), changed('')).then((done) => { if (done) focus('main'); });
  }

  return Object.freeze({ click, cancel });
}

export const newPlanWords = (ownPicks) => ok(fmt(PLAN.again.arrived, { n: ownPicks }));
