// UI3 "Your files": the wiring of the screen recorder's <dialog>. Browser only: the recording itself is record.session.js
// and the words are record.view.js. A recording that is not saved is never closed away: Esc, a second Esc and a press
// beside the box all leave it where it is.
import { RECORDING as R } from '../../strings/en.files-more.js';
import { createRedraw } from '../../core/redraw.js';
import { clockOf } from './record.model.js';
import { createScreenSession } from './record.session.js';
import { playerView, problemText, recordBodyView } from './record.view.js';

/**
 * deps = { dialog (RECORD_DIALOG in the page), calls, saved(row), doc, win, media, Recorder }.
 * Returns { open(), unsaved(), destroy() }.
 */
export function createRecorder({ dialog, calls, saved, doc = document, win = window, media = null, Recorder = null }) {
  const $ = (id) => dialog.querySelector(`#${id}`);
  const body = createRedraw($('fl-recbody'), doc);
  const video = $('fl-recvideo');
  let session = null;
  let url = '';
  let dropping = false;
  let ticking = null;
  let alive = true;
  let phase = '';

  const say = (text) => { $('fl-recsay').textContent = text; };
  const focus = (act) => dialog.querySelector(`[data-rec="${act}"]`)?.focus();
  const release = () => { if (url) win.URL.revokeObjectURL(url); url = ''; video.textContent = ''; video.hidden = true; };
  const elapsed = () => (session ? Date.now() - session.state().startedAt : 0);
  const draw = () => body(String(recordBodyView(session.state(), { dropping, url, elapsed: elapsed() })));

  const tick = (on) => {
    win.clearInterval(ticking);
    ticking = on ? win.setInterval(() => { const clock = $('fl-recclock'); if (clock) clock.textContent = clockOf(elapsed()); }, 500) : null;
  };

  function changed(state) {
    if (!alive) return;
    if (state.blob && !url) {
      url = win.URL.createObjectURL(state.blob);
      video.innerHTML = String(playerView(url));
      video.hidden = false;
    }
    if (!state.blob) release();
    const moved = state.phase !== phase;
    phase = state.phase;
    if (moved) tick(phase === 'recording');
    draw();
    if (!moved) { if (state.problem) say(problemText(state.problem)); return; }
    if (phase === 'recording') { say(R.running); focus('stop'); }
    else if (phase === 'ready') { say(state.problem ? problemText(state.problem) : R.watch); focus('save'); }
    else if (phase === 'saving') say(R.working);
    else if (phase === 'idle') { if (state.problem) say(problemText(state.problem)); if (dialog.open) focus('start'); }
  }

  // The browser's parts are read when he first opens the box, never before.
  const ready = () => (session ??= createScreenSession({ media: media ?? win.navigator.mediaDevices, Recorder: Recorder ?? win.MediaRecorder, calls, onChange: changed }));

  function open() {
    dropping = false;
    phase = '';
    if (ready().state().phase === 'saved') session.drop();
    draw();
    if (!dialog.open) dialog.showModal();
    focus('start');
  }

  function close() {
    session?.drop();
    release();
    tick(false);
    if (dialog.open) dialog.close();
  }

  async function save() {
    const row = await session.save();
    if (!row || !alive) return;
    close();
    saved(row);
  }

  /** May the box be left as it is? While something is not saved, it says why not. */
  function leave() {
    const at = session?.state().phase ?? 'idle';
    if (at === 'recording' || at === 'stopping') { say(R.stopFirst); return; }
    if (at === 'ready') { say(R.saveFirst); focus('save'); return; }
    if (at !== 'saving') close();
  }

  dialog.addEventListener('click', (ev) => {
    const press = ev.target.closest('[data-rec]');
    if (!press || press.getAttribute('aria-disabled') === 'true') return;
    const act = press.dataset.rec;
    if (act === 'start') session.start();
    else if (act === 'stop') session.stop();
    else if (act === 'save') save();
    else if (act === 'close') close();
    else if (act === 'ask-drop') { dropping = true; draw(); focus('keep'); }
    else if (act === 'keep') { dropping = false; draw(); focus('ask-drop'); }
    else if (act === 'drop') { dropping = false; session.drop(); }
  });
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); leave(); });
  // A browser closes a dialog on a second Esc whatever it is told: a recording that is not saved comes straight back.
  dialog.addEventListener('close', () => { if (alive && session?.unsaved() && !dialog.open) dialog.showModal(); });

  return Object.freeze({
    open,
    unsaved: () => session?.unsaved() ?? 0,
    destroy() {
      alive = false;
      tick(false);
      session?.destroy();
      release();
      if (dialog.open) dialog.close();
    },
  });
}
