// Near-lens teleprompter: one sentence at a time, large, at the very top of the screen, so with
// the phone (or webcam) sitting right above the screen your eyes stay a few centimetres from
// the lens and you look at the viewer, not at a script. Display only; it records nothing.
// Space / → / click: next · ← back · + / − text size · Esc: close.

const SIZES = [3.2, 3.8, 4.5, 5.3, 6.2]; // vw
const sentences = (text) => (String(text).match(/[^.!?।]+[.!?।]*["”']?/g) ?? [String(text)]).map((s) => s.trim()).filter(Boolean);

/** Every sentence of the script, with the point it belongs to (a new point = a short pause). */
export function prompterLines(pkg) {
  return pkg.scenes.flatMap((scene, point) => sentences(scene.narration).map((text, k) => ({ text, point, startsPoint: k === 0 && point > 0 })));
}

const recall = () => {
  try {
    return Number(localStorage.getItem('asm.prompter.size')) || 2;
  } catch {
    return 2;
  }
};
const remember = (v) => {
  try {
    localStorage.setItem('asm.prompter.size', String(v));
  } catch {
    // storage blocked: the size is simply not remembered
  }
};

export function openTeleprompter(pkg) {
  const lines = prompterLines(pkg);
  const points = pkg.scenes.length;
  let at = 0;
  let size = Math.min(SIZES.length - 1, Math.max(0, recall()));
  const root = document.createElement('div');
  root.className = 'prompter';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Teleprompter');
  root.innerHTML = '<div class="prompter-band"><p class="prompter-line" data-line></p><p class="prompter-next" data-next></p></div>'
    + '<div class="prompter-foot"><span data-where></span><span>Space / → next · ← back · + / − size · Esc close</span></div>';
  document.body.appendChild(root);
  const lineEl = root.querySelector('[data-line]');
  const nextEl = root.querySelector('[data-next]');
  const whereEl = root.querySelector('[data-where]');

  const draw = () => {
    const cur = lines[at];
    lineEl.style.fontSize = `${SIZES[size]}vw`;
    nextEl.style.fontSize = `${SIZES[size] * 0.55}vw`;
    lineEl.textContent = cur?.text ?? '';
    const next = lines[at + 1];
    nextEl.textContent = !next ? '— end —' : next.startsPoint ? `(pause) ${next.text}` : next.text;
    whereEl.textContent = `Point ${(cur?.point ?? 0) + 1} of ${points} · line ${at + 1} of ${lines.length}`;
  };
  const close = () => {
    document.removeEventListener('keydown', onKey);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    root.remove();
  };
  const step = (d) => {
    at = Math.min(lines.length - 1, Math.max(0, at + d));
    draw();
  };
  const onKey = (e) => {
    if (['Space', 'ArrowRight', 'PageDown'].includes(e.code)) step(1);
    else if (['ArrowLeft', 'PageUp'].includes(e.code)) step(-1);
    else if (e.key === '+' || e.key === '=') size = Math.min(SIZES.length - 1, size + 1);
    else if (e.key === '-') size = Math.max(0, size - 1);
    else if (e.code === 'Escape') return close();
    else return undefined;
    e.preventDefault();
    remember(size);
    draw();
    return undefined;
  };
  document.addEventListener('keydown', onKey);
  root.addEventListener('click', () => step(1));
  // Full screen when the browser allows it (it needs the click that opened the prompter).
  root.requestFullscreen?.().catch(() => {});
  draw();
  return close;
}
