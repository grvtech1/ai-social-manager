// What his presses, choices and typing do on "Show a web page". `page` = the route's handle. Typing is kept without a redraw, so
// the caret stays where it is. Browser only.
import { PAGECARD as W } from '../../strings/en.pagecard.js';
import { captureBody } from './page.actions.js';
import { addStamp, addTyped, changeMark, changeStamp, pressWord, removeMark, removeStamp } from './page.model.js';
import { wordAt } from './page.words.model.js';

const REACH_ON_SCREEN = 18; // how far from a word a finger may land, in screen px

export function wireEvents(view, page) {
  const { actions, signal } = page;
  const on = (type, fn, extra = {}) => view.addEventListener(type, fn, { signal, ...extra });
  const draftTo = (draft, ui = {}) => page.set({ draft, ui: Object.freeze({ ...page.get().ui, putError: '', ...ui }) });

  const chosenBody = () => captureBody(page.get().ui);

  function retake() {
    const { screen, draft, ui } = page.get();
    if (!ui.pageUrl) return;
    const source = screen.sources.some((s) => s.id === draft.sourceId) ? draft.sourceId : 'url';
    actions.take(captureBody({ source, url: ui.pageUrl, top: ui.top }));
  }

  function addWords() {
    const { screen, draft, picture, places, ui } = page.get();
    if (!picture || places === null) return;
    const out = addTyped(draft, picture.words, ui.typed, screen);
    draftTo(out.draft, { pickSaid: out.said, pickShown: !out.ok, typed: out.ok ? '' : ui.typed });
    const box = view.querySelector('input[name="typed"]');
    if (box) box.value = page.get().ui.typed;
    page.focus(box ? 'typed' : 'frames');
  }

  function pickAt(ev, sheet) {
    const { screen, draft, picture, places, ui } = page.get();
    if (!picture || places === null || ui.busy) return;
    const shown = sheet.querySelector('img').getBoundingClientRect();
    if (!shown.width || !shown.height) return;
    const scale = picture.css.w / shown.width;
    const i = wordAt(picture.words, (ev.clientX - shown.left) * scale, (ev.clientY - shown.top) * (picture.css.h / shown.height), Math.max(14, REACH_ON_SCREEN * scale));
    if (i < 0) { page.setUi({ pickSaid: W.noWordThere, pickShown: true }); return; }
    const out = pressWord(draft, picture.words, i, screen);
    draftTo(out.draft, { pickSaid: out.said, pickShown: out.draft.marks.length === draft.marks.length }); // a new mark is seen in the list: it is only said aloud
  }

  const acts = {
    take: () => actions.take(chosenBody()),
    retake,
    choose: () => { page.setUi({ choosing: true }); page.focus(`source-${page.get().ui.source}`); },
    'keep-picture': () => { page.setUi({ choosing: false, captureError: '' }); page.focus('choose'); },
    use: (el) => {
      const asset = page.get().screen.earlier.find((a) => a.id === el.dataset.asset);
      if (asset && !page.get().ui.busy) actions.use(asset);
    },
    zoom: () => page.setUi({ big: !page.get().ui.big }),
    'add-typed': addWords,
    restart: () => { draftTo(Object.freeze({ ...page.get().draft, first: null }), { pickSaid: '' }); },
    'remove-mark': (el) => {
      const draft = removeMark(page.get().draft, Number(el.dataset.i));
      draftTo(draft, { pickSaid: '' });
      page.focus(draft.marks.length ? `remove-${Math.min(Number(el.dataset.i), draft.marks.length - 1)}` : 'typed');
    },
    'add-stamp': () => {
      const draft = addStamp(page.get().draft);
      draftTo(draft);
      page.focus(`stamp-${draft.stamps.length - 1}`);
    },
    'remove-stamp': (el) => { draftTo(removeStamp(page.get().draft, Number(el.dataset.i))); page.focus('add-stamp'); },
    frames: () => actions.frames(),
    put: async () => { await actions.put(); if (page.get().ui.ask) page.focus('ask-no'); },
    'ask-no': () => { page.setUi({ ask: null }); page.focus('put'); },
    'ask-go': () => actions.send(),
    'leave-no': () => page.answerLeave(false),
    'leave-go': () => page.answerLeave(true),
    reload: () => page.reload(),
  };

  on('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (el && view.contains(el)) {
      if (el.getAttribute('aria-disabled') !== 'true' && Object.hasOwn(acts, el.dataset.act)) acts[el.dataset.act](el);
      return;
    }
    const sheet = ev.target.closest('[data-sheet]');
    if (sheet) pickAt(ev, sheet);
  });

  on('change', (ev) => {
    const el = ev.target;
    const { draft } = page.get();
    if (!draft) return; // a stamp's words are kept as he types: a redraw on leaving the box would swallow his next press
    if (el.name === 'source') page.setUi({ source: el.value, captureError: '' });
    else if (el.dataset.markStyle !== undefined) draftTo(changeMark(draft, Number(el.dataset.markStyle), { style: el.value }));
    else if (el.dataset.markWord !== undefined) draftTo(changeMark(draft, Number(el.dataset.markWord), { word: el.value }));
    else if (el.dataset.stampKind !== undefined) draftTo(changeStamp(draft, Number(el.dataset.stampKind), { kind: el.value }));
    // Another size or another cover is another picture to the viewer: what he said he looked at is asked again.
    else if (el.name === 'show') draftTo(Object.freeze({ ...draft, show: el.value }));
    else if (el.name === 'blurImages' || el.name === 'coverFields') draftTo(Object.freeze({ ...draft, [el.name]: el.checked, looked: false }));
    else if (el.name === 'looked') draftTo(Object.freeze({ ...draft, looked: el.checked }));
  });

  on('input', (ev) => {
    const el = ev.target;
    const state = page.get();
    if (!state.draft) return;
    if (el.name === 'url' || el.name === 'top' || el.name === 'typed') page.keep({ ui: Object.freeze({ ...state.ui, [el.name]: el.value }) });
    else if (el.dataset.stampText !== undefined) {
      page.keep({ draft: changeStamp(state.draft, Number(el.dataset.stampText), { text: el.value }) });
      view.querySelector('.pc-frames')?.classList.add('stale');
    }
  });

  on('keydown', (ev) => {
    const el = ev.target;
    if (ev.key === 'Enter' && el.matches?.('input[name="typed"]')) { ev.preventDefault(); addWords(); return; }
    if (ev.key === 'Enter' && el.matches?.('input[name="url"], input[name="top"]')) { ev.preventDefault(); actions.take(chosenBody()); return; }
    if (ev.key !== 'Escape' || !page.get().draft) return;
    const { ask, leaving } = page.get().ui;
    if (leaving) page.answerLeave(false);
    else if (ask) acts['ask-no']();
    else if (page.get().draft.first !== null) acts.restart();
  });

  // The picture's own load tells that it is open: only then can he mark it, and only then is he asked whether he looked at it.
  on('load', (ev) => {
    if (!ev.target.matches?.('[data-still]')) return;
    const id = page.get().draft?.asset?.id;
    if (id && page.get().ui.shown !== id) page.setUi({ shown: id });
  }, { capture: true });
  on('error', (ev) => {
    if (ev.target.matches?.('[data-still]')) page.setUi({ openError: W.openFailed, shown: '' });
  }, { capture: true });
}
