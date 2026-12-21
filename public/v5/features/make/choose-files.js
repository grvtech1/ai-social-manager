// App v5 P08 C5: the browser's file dialog for "Use a clip from one of my reels" (a clip and its timeline file, together) and "Use my own Paper drawing" (one file).
// One hidden field is made for each click and removed when he has chosen or cancelled. It is opened inside the click (a browser allows it only there).
//   chooseFiles(kind, doc?) -> Promise<File[]>   kind 'clip' | 'drawing'; a cancel gives [] (nothing is sent)
const ACCEPT = Object.freeze({
  clip: '.mp4,video/mp4,.json,application/json',
  drawing: '.png,.jpg,.jpeg,.mp4,image/png,image/jpeg,video/mp4',
});

export function chooseFiles(kind, doc = document) {
  return new Promise((resolve) => {
    if (!ACCEPT[kind]) throw new TypeError(`unknown kind ${kind}`);
    const field = doc.createElement('input');
    field.type = 'file';
    field.accept = ACCEPT[kind];
    field.multiple = kind === 'clip';
    field.style.display = 'none';
    const done = (files) => { field.remove(); resolve(files); };
    field.addEventListener('change', () => done([...field.files]), { once: true });
    field.addEventListener('cancel', () => done([]), { once: true });
    doc.body.append(field);
    field.click();
  });
}
