// App v5 Home: the new video box. Type a topic, Enter (or Ctrl+Enter) or the button starts the script; the messages are said under it. Browser only.
import { STRINGS, fmt } from '../../strings/en.js';
import { checkTopic, isSubmitKey } from './home.model.js';
import { promptView } from './home.view.js';
import { startVideo } from './home.api.js';
import { readStrong, storiesLink } from '../ideas/ways-in.js';

const H = STRINGS.home;
const made = new Map(); // title -> topic id whose start failed (see startVideo)

/** Draws the box into `slot`; onStarted() runs when a script has been started. Returns { focus } (for "Start a new video"). */
export function mountPrompt({ slot, api, onStarted }) {
  slot.innerHTML = String(promptView());
  const form = slot.querySelector('#prompt');
  const topic = form.querySelector('#topic');
  const say = form.querySelector('.say');
  const button = form.querySelector('button[type="submit"]');
  // the number of strong stories comes a moment later; the link works without it
  readStrong(api).then((strong) => {
    const link = slot.querySelector('.id-way');
    if (link && strong > 0) link.outerHTML = String(storiesLink(strong));
  });
  const setPrompt = ({ busy = false, text = '', bad = false }) => {
    say.textContent = text;
    say.classList.toggle('bad', bad);
    button.disabled = busy;
    button.toggleAttribute('aria-busy', busy);
    button.firstChild.textContent = busy ? H.writing : H.write;
  };
  topic.addEventListener('keydown', (ev) => {
    if (isSubmitKey(ev)) {
      ev.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (button.disabled) return;
    const check = checkTopic(topic.value);
    if (!check.ok) {
      setPrompt({ text: check.error, bad: true });
      topic.focus();
      return;
    }
    setPrompt({ busy: true });
    try {
      await startVideo(api, check.title, made);
      topic.value = '';
      setPrompt({ text: fmt(H.started, { title: check.title }) });
      onStarted();
    } catch (err) {
      setPrompt({ text: fmt(H.failed, { why: err?.message ?? String(err) }), bad: true });
    }
  });
  return Object.freeze({
    focus() {
      topic.scrollIntoView({ block: 'center' });
      topic.focus({ preventScroll: true });
    },
  });
}
