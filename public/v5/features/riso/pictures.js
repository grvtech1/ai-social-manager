// Read a tile from the already loaded sheet. Only the known portrait layout of
// src/riso/stills/sheet.js qualifies. Old or differently sized sheets keep their link.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { RISO as R } from '../../strings/en.riso-desk.js';
import { reviewDialog } from '../../ui/review.dialog.js';

const P = R.picturesReview;
const COLS = 6, GAP = 6, WIDTH = 360, HEIGHT = 640;

export function pictureAt(width, height, count, i) {
  if (!Number.isSafeInteger(count) || !Number.isInteger(i) || i < 0 || i >= count) return null;
  if (width !== COLS * (WIDTH + GAP) - GAP || height !== Math.ceil(count / COLS) * (HEIGHT + GAP) - GAP) return null;
  return [(i % COLS) * (WIDTH + GAP), Math.floor(i / COLS) * (HEIGHT + GAP), WIDTH, HEIGHT];
}

export function withPicture(value, n, limit) {
  const name = fmt(P.prefix, { n });
  if (value.split('\n').at(-1) === name) return value; // the note is at this picture already
  const text = value + (value && !value.endsWith('\n') ? '\n' : '') + name;
  return text.length <= limit ? text : null;
}

/** What stays in the box when `sent` is saved: what he typed after it. A note he changed meanwhile stays whole. */
export function restOf(now, sent) {
  if (!now.startsWith(sent)) return now;
  const rest = now.slice(sent.length);
  return !rest || /^\s/.test(rest) || /\s$/.test(sent) ? rest.trimStart() : now;
}

const tile = (image, count, index) => pictureAt(image.naturalWidth, image.naturalHeight, count, index);

export function enablePictures(image) {
  const button = image.closest('.rd-proof')?.nextElementSibling;
  if (button?.matches('[data-browse]')) button.hidden = !tile(image, Number(button.dataset.browse), 0);
}

export function reviewPictures(button, box, signal) {
  const image = button.previousElementSibling.querySelector('img');
  const count = Number(button.dataset.browse);
  if (!tile(image, count, 0)) return null;
  const view = html`<header><h2 id="rd-pictures-title">${P.title}</h2><button type="button" class="btn sm" data-dismiss>${P.close}</button></header>
    <p class="review-help">${image.alt}</p>
    <canvas width="${WIDTH}" height="${HEIGHT}" role="img"></canvas>
    <div class="rd-turn"><button type="button" class="btn" data-prev>${P.prev}</button>
      <select aria-label="${P.select}">${Array.from({ length: count }, (_, i) => html`<option value="${i}">${fmt(P.position, { n: i + 1, count })}</option>`)}</select>
      <button type="button" class="btn" data-next>${P.next}</button></div>
    <p class="sr" role="status"></p>
    ${box ? html`<button type="button" class="btn" data-reference>${P.note}</button><p class="review-help" role="alert" hidden>${P.full}</p>` : ''}`;
  const { dialog, close } = reviewDialog('rd-pictures', view, signal);
  const get = (selector) => dialog.querySelector(selector);
  const canvas = get('canvas');
  const context = canvas.getContext('2d');
  const select = get('select');
  const prev = get('[data-prev]');
  const next = get('[data-next]');
  let index = 0;
  function show(i) {
    const source = tile(image, count, i);
    if (!source) return;
    index = i;
    context.drawImage(image, ...source, 0, 0, WIDTH, HEIGHT);
    select.value = String(i);
    const name = fmt(P.picture, { n: i + 1, count });
    canvas.setAttribute('aria-label', name);
    get('[role="status"]').textContent = name;
    prev.disabled = i === 0;
    next.disabled = i === count - 1;
  }
  show(0);
  prev.addEventListener('click', () => show(index - 1));
  next.addEventListener('click', () => show(index + 1));
  select.addEventListener('change', () => show(Number(select.value)));
  dialog.addEventListener('keydown', (ev) => {
    if (ev.target === select || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      show(index + (ev.key === 'ArrowRight' ? 1 : -1));
    }
  });
  get('[data-reference]')?.addEventListener('click', () => {
    const text = withPicture(box.value, index + 1, box.maxLength);
    if (text === null) { get('[role="alert"]').hidden = false; return; }
    close();
    box.closest('details').open = true;
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.focus();
    box.setSelectionRange(text.length, text.length);
  });
  return { button, close };
}
