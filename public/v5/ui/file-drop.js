// UI3: files dropped anywhere on the page. While he drags files over it, `page` has the class "dropping" and `words` stand over it
// (files.css); take(files) gets what he let go. Dragging anything but files does nothing. Browser only. Returns stop().
export function onFileDrop({ page, words, take, doc = document }) {
  const wired = new AbortController();
  let over = 0; // dragenter and dragleave come for every element he passes
  const mark = (n) => { over = Math.max(0, n); page.classList.toggle('dropping', over > 0); };
  const on = (type, step) => doc.addEventListener(type, (ev) => {
    if (![...(ev.dataTransfer?.types ?? [])].includes('Files')) return;
    ev.preventDefault(); // else the browser opens the file and the page is gone
    step(ev);
  }, { signal: wired.signal });
  page.dataset.drop = words;
  on('dragenter', () => mark(over + 1));
  on('dragover', () => {});
  on('dragleave', () => mark(over - 1));
  on('drop', (ev) => { mark(0); take([...ev.dataTransfer.files]); });
  return () => { wired.abort(); mark(0); };
}
