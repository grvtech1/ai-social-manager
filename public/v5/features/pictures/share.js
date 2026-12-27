// Taking a post to another app: the caption with its hashtags to the clipboard, the pictures to his downloads. A sheet of its own, so the post page is not a
// line longer. Nothing is sent to the app or anywhere else. The first part is pure; mountShare() puts the sheet on the page (browser only).
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';

const S = MORE.share;
const GAP_MS = 300; // the browser drops downloads that start all at once

/** What goes on the clipboard: his words as he has them now (also before the app has them), as the app joins them when it posts. */
export function captionText(doc, shown = '') {
  if (!doc) return String(shown ?? '');
  return [String(doc.caption ?? '').trim(), (doc.hashtags ?? []).join(' ')].filter(Boolean).join('\n\n');
}

/** One download per picture, named in the order of the post. */
export const pictureFiles = (slides) => Object.freeze((slides ?? []).map((s) => Object.freeze({ n: s.n, href: s.src, name: `slide-${String(s.n).padStart(2, '0')}.${/\.png$/i.test(s.src) ? 'png' : 'jpg'}` })));

/** Why the pictures cannot be saved right now ('' = they can): what is on screen must be what he has. */
export const saveProblem = ({ making, unsaved, files }) => (making ? S.drawing : unsaved ? S.unsaved : files.length ? '' : S.none);

/** The inside of the sheet. st = { say, text } (`text` = shown for him to copy when the browser will not). */
export function shareSheet(st, { files, problem }) {
  const list = problem ? html`<p class="pic-help">${problem}</p>` : html`<button type="button" class="btn" data-share="save" data-focus="share-save">${S.save}</button>
<ul class="pic-sh-files">${files.map((f) => html`<li><a href="${f.href}" download="${f.name}"><img src="${f.href}" alt="" decoding="async"><span>${fmt(S.saveOne, { n: f.n })}</span></a></li>`)}</ul>`;
  return html`<h2 id="pic-sh-h">${S.title}</h2><p class="pic-help">${S.copyHelp}</p><button type="button" class="btn k" data-share="copy" data-focus="share-copy">${S.copy}</button>
<p class="pic-more-say" role="status">${st.say}</p>${st.text ? html`<textarea class="pic-in" rows="6" readonly data-share-text>${st.text}</textarea>` : ''}${list}
<div class="pic-dlg-acts"><button type="button" class="btn" data-share="close" data-focus="share-close">${S.close}</button></div>`;
}

/** model() = the page's model; editor = the post's editor. The press that opens it stands by the caption (data-share="open"). */
export function mountShare({ view, model, editor, signal, doc = document, clipboard = navigator.clipboard }) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'pic-dlg pic-sh';
  dialog.setAttribute('aria-labelledby', 'pic-sh-h');
  doc.body.append(dialog);
  let st = Object.freeze({ say: '', text: '' });

  const content = () => {
    const m = model();
    const files = pictureFiles(m?.slides);
    return { files, problem: saveProblem({ making: m?.making, unsaved: editor.unsaved(), files }) };
  };
  const draw = (patch = {}, focus = '') => {
    st = Object.freeze({ ...st, ...patch });
    dialog.innerHTML = String(shareSheet(st, content()));
    if (focus) dialog.querySelector(`[data-focus="${focus}"]`)?.focus();
  };

  async function copy() {
    const text = captionText(editor.doc(), model()?.caption);
    try {
      await clipboard.writeText(text);
      draw({ say: S.copied, text: '' }, 'share-copy');
    } catch {
      draw({ say: S.notCopied, text }, 'share-copy'); // an address without https gives no clipboard: he selects it
      dialog.querySelector('[data-share-text]')?.select();
    }
  }

  function save() {
    const { files, problem } = content();
    if (problem) { draw(); return; }
    files.forEach((f, i) => setTimeout(() => {
      if (signal.aborted) return;
      const link = doc.createElement('a');
      link.href = f.href;
      link.download = f.name;
      dialog.append(link);
      link.click();
      link.remove();
    }, i * GAP_MS));
    draw({ say: S.saving }, 'share-save');
  }

  view.addEventListener('click', (ev) => {
    if (!ev.target.closest?.('[data-share="open"]')) return;
    draw({ say: '', text: '' });
    dialog.showModal();
    dialog.querySelector('[data-share="copy"]')?.focus();
  }, { signal });
  dialog.addEventListener('click', (ev) => {
    const act = ev.target.closest?.('button[data-share]')?.dataset.share;
    if (act === 'copy') copy();
    else if (act === 'save') save();
    else if (act === 'close') dialog.close();
  }, { signal });
  signal.addEventListener('abort', () => dialog.remove(), { once: true });
}
