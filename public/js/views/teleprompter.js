// Near-lens teleprompter: one sentence at a time, large, at the very top of the screen, so with
// the phone (or webcam) sitting right above the screen your eyes stay a few centimetres from
// the lens and you look at the viewer, not at a script. Display only; it records nothing.
// Space / → / click: next · ← back · + / − text size · Esc: close. On a phone (no keys) the same
// controls are buttons at the bottom, and the text sizes are larger (a phone screen is narrow).
// Shot by shot (the recording card's shots): each point is a shot recorded on its own; its last line
// says to stop, and a shot whose line carries a sourced fact is marked ★ (say it exactly).

const SIZES = [3.2, 3.8, 4.5, 5.3, 6.2]; // vw
const PHONE_SIZES = [6.5, 8, 9.5, 11, 12.5]; // vw, for screens narrower than 700 px
const sentences = (text) => (String(text).match(/[^.!?।]+[.!?।]*["”']?/g) ?? [String(text)]).map((s) => s.trim()).filter(Boolean);
const PAUSES = { '/': 'short', '//': 'long' };
const ENERGY = { intense: '🔥 INTENSE', high: '⚡ HIGH ENERGY', normal: '🙂 NORMAL', calm: '😌 CALM' };

// Same comparison as cueWords in src/content/package-schema.js (the server checks it on save).
const words = (text) => String(text).replace(/(^|\s)\/\/?(?=\s|$)/g, ' ').replace(/\*/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).join(' ');

/**
 * A delivery cue as teleprompter lines: each line a list of { word, stress } and
 * { pause: 'short' | 'long' }, split where a sentence ends (a pause after it stays on its line).
 */
export function cueLines(cue) {
  const lines = [[]];
  let stress = false;
  let ended = false; // the line's last word ended a sentence: the next word starts a new line
  for (const raw of String(cue).trim().split(/\s+/).filter(Boolean)) {
    if (PAUSES[raw]) {
      lines.at(-1).push({ pause: PAUSES[raw] });
      continue;
    }
    if (raw.startsWith('*')) stress = true;
    const closes = /[^*]\*/.test(raw); // a star after a letter ends the stressed words
    const word = raw.replace(/\*/g, '');
    if (word) {
      if (ended) lines.push([]);
      lines.at(-1).push({ word, stress });
      ended = /[.!?।]["”']?$/.test(word);
    }
    if (closes) stress = false;
  }
  return lines.filter((l) => l.length);
}

/**
 * Every sentence of the script, with the point it belongs to (a new point = a short pause).
 * A point with a delivery cue that says the narration also carries its marked words and its
 * energy, pace and tone; otherwise the plain sentences are shown.
 */
export function prompterLines(pkg) {
  return pkg.scenes.flatMap((scene, point) => {
    const d = scene.delivery;
    const style = d ? { energy: d.energy ?? null, pace: d.pace ?? null, tone: d.tone ?? null } : null;
    if (d?.cue && words(d.cue) === words(scene.narration)) {
      return cueLines(d.cue).map((tokens, k) => ({ text: tokens.filter((t) => t.word).map((t) => t.word).join(' '), tokens, style, point, startsPoint: k === 0 && point > 0 }));
    }
    return sentences(scene.narration).map((text, k) => ({ text, style, point, startsPoint: k === 0 && point > 0 }));
  });
}

/**
 * What the small line under the current one says: the next line, or, in shot mode, that the shot
 * ends here (stop the camera, then the next shot).
 */
export function nextLabel(lines, at, shots = null) {
  const next = lines[at + 1];
  if (!next) return '— end —';
  if (!next.startsPoint) return next.text;
  return shots ? `■ Shot ${lines[at].point + 1} done: stop the camera · next, shot ${next.point + 1}: ${next.text}` : `(pause) ${next.text}`;
}

/** "🔥 INTENSE · fast · surprised" for a line's energy, pace and tone ('' when none). */
export function styleLabel(style) {
  if (!style) return '';
  return [ENERGY[style.energy], style.pace && style.pace !== 'normal' ? style.pace : null, style.tone].filter(Boolean).join(' · ');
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

export function openTeleprompter(pkg, { shots = null } = {}) {
  const lines = prompterLines(pkg);
  const points = pkg.scenes.length;
  let at = 0;
  const sizes = window.innerWidth < 700 ? PHONE_SIZES : SIZES;
  let size = Math.min(sizes.length - 1, Math.max(0, recall()));
  const root = document.createElement('div');
  root.className = 'prompter';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Teleprompter');
  root.tabIndex = -1;
  const opener = document.activeElement;
  root.innerHTML = '<div class="prompter-band"><p class="prompter-cue" data-cue></p><p class="prompter-line" data-line></p><p class="prompter-next" data-next></p></div>'
    + '<div class="prompter-foot"><span data-where></span><span class="prompter-keys">Yellow = stress · ⏸ = pause · Space / → next · ← back · + / − size · Esc close</span>'
    + '<span class="prompter-tools"><button type="button" data-act="back" aria-label="Previous line">◀</button><button type="button" data-act="smaller" aria-label="Smaller text">A−</button>'
    + '<button type="button" data-act="bigger" aria-label="Bigger text">A+</button><button type="button" data-act="close" aria-label="Close">✕</button></span></div>';
  document.body.appendChild(root);
  const cueEl = root.querySelector('[data-cue]');
  const lineEl = root.querySelector('[data-line]');
  const nextEl = root.querySelector('[data-next]');
  const whereEl = root.querySelector('[data-where]');

  // Built from text nodes only: the script never becomes HTML.
  const fill = (cur) => {
    lineEl.replaceChildren();
    if (!cur?.tokens) {
      lineEl.textContent = cur?.text ?? '';
      return;
    }
    cur.tokens.forEach((t, i) => {
      if (i) lineEl.append(' ');
      const span = document.createElement('span');
      if (t.pause) {
        span.className = `pz ${t.pause}`;
        span.textContent = t.pause === 'long' ? '⏸⏸' : '⏸';
      } else {
        if (t.stress) span.className = 'st';
        span.textContent = t.word;
      }
      lineEl.append(span);
    });
  };

  const draw = () => {
    const cur = lines[at];
    lineEl.style.fontSize = `${sizes[size]}vw`;
    nextEl.style.fontSize = `${sizes[size] * 0.55}vw`;
    cueEl.style.fontSize = `${sizes[size] * 0.38}vw`;
    const exact = shots?.[cur?.point ?? 0]?.exact;
    cueEl.textContent = [exact ? '★ SAY IT EXACTLY' : '', styleLabel(cur?.style)].filter(Boolean).join(' · ');
    cueEl.dataset.energy = cur?.style?.energy ?? '';
    fill(cur);
    nextEl.textContent = nextLabel(lines, at, shots);
    whereEl.textContent = `${shots ? 'Shot' : 'Point'} ${(cur?.point ?? 0) + 1} of ${points} · line ${at + 1} of ${lines.length}`;
  };
  const close = () => {
    document.removeEventListener('keydown', onKey);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    root.remove();
    if (opener?.isConnected) opener.focus?.();
  };
  // Tab stays on the visible tool buttons (on a laptop there are none: focus stays on the dialog itself).
  const trapTab = (e) => {
    e.preventDefault();
    const tools = [...root.querySelectorAll('button')].filter((b) => b.offsetParent !== null);
    if (!tools.length) return root.focus();
    const at = tools.indexOf(document.activeElement);
    const to = at < 0 ? (e.shiftKey ? tools.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + tools.length) % tools.length;
    tools[to].focus();
    return undefined;
  };
  const step = (d) => {
    at = Math.min(lines.length - 1, Math.max(0, at + d));
    draw();
  };
  const onKey = (e) => {
    if (e.code === 'Tab') return trapTab(e);
    if (e.code === 'Space' && e.target.closest?.('button')) return undefined; // Space presses the focused tool button
    if (['Space','ArrowRight', 'PageDown'].includes(e.code)) step(1);
    else if (['ArrowLeft', 'PageUp'].includes(e.code)) step(-1);
    else if (e.key === '+' || e.key === '=') size = Math.min(sizes.length - 1, size + 1);
    else if (e.key === '-') size = Math.max(0, size - 1);
    else if (e.code === 'Escape') return close();
    else return undefined;
    e.preventDefault();
    remember(size);
    draw();
    return undefined;
  };
  document.addEventListener('keydown', onKey);
  // Buttons for touch screens; a tap anywhere else is the next line.
  root.querySelector('.prompter-tools').addEventListener('click', (e) => {
    e.stopPropagation();
    const actName = e.target.closest('[data-act]')?.dataset.act;
    if (actName === 'close') return close();
    if (actName === 'back') step(-1);
    else if (actName === 'smaller') size = Math.max(0, size - 1);
    else if (actName === 'bigger') size = Math.min(sizes.length - 1, size + 1);
    else return undefined;
    remember(size);
    draw();
    return undefined;
  });
  root.addEventListener('click', () => step(1));
  // Full screen when the browser allows it (it needs the click that opened the prompter).
  root.requestFullscreen?.().catch(() => {});
  draw();
  root.focus();
  return close;
}
