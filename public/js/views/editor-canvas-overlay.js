// Slice 3 (M2): on-canvas overlay for the full-screen editor preview.
// Drag/resize handles for caption position and motion card position.
// Only sends a command on pointerup — 0 renders during a gesture (spec guardrail 4).
// No lib.js import: this module must be loadable in Node for unit tests.

/** Safe-area inset: handles stay at least this far from the edge (normalised 0–1). */
export const SAFE_MIN = 0.05;
export const SAFE_MAX = 0.95;
/** Snap radius around the centre axis (0.5) in normalised units. */
export const SNAP_DELTA = 0.02;

// ── Hinglish aria-labels (match the editor UI language; Task 3) ─────────────
/** aria-label for the caption drag handle — short Hinglish matching the editor. */
export const CAPTION_HANDLE_LABEL = 'Caption ki jagah';
/** aria-label for the card drag handle — short Hinglish matching the editor. */
export const CARD_HANDLE_LABEL = 'Card ki jagah';

// ── Pure helpers (exported for unit tests) ──────────────────────────────────

/** Clamp (x, y) into [SAFE_MIN, SAFE_MAX]. Returns a new object. */
export function clampSafeArea(x, y) {
  return {
    x: Math.max(SAFE_MIN, Math.min(SAFE_MAX, x)),
    y: Math.max(SAFE_MIN, Math.min(SAFE_MAX, y)),
  };
}

/**
 * Snap x and/or y to 0.5 when the value is within `delta` of the centre.
 * Returns a new object.
 */
export function snapToCenter(x, y, delta = SNAP_DELTA) {
  return {
    x: Math.abs(x - 0.5) <= delta ? 0.5 : x,
    y: Math.abs(y - 0.5) <= delta ? 0.5 : y,
  };
}

// ── Geometry helpers ─────────────────────────────────────────────────────────

/**
 * Compute the normalised (x, y) for a pointer event relative to the 9:16 video
 * letterboxed inside `containerEl`.
 */
function videoNormXY(event, containerEl) {
  const v = containerEl.querySelector('video');
  if (!v) return null;
  const vr = v.getBoundingClientRect();
  const cr = containerEl.getBoundingClientRect();
  const ratio = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 9 / 16;
  const w = Math.min(vr.width, vr.height * ratio);
  const h = w / ratio;
  const ox = vr.left - cr.left + (vr.width - w) / 2;
  const oy = vr.top - cr.top + (vr.height - h) / 2;
  return {
    x: (event.clientX - cr.left - ox) / w,
    y: (event.clientY - cr.top - oy) / h,
    videoRect: { x: ox, y: oy, w, h, left: cr.left, top: cr.top },
  };
}

function positionHandle(handleEl, point, videoRect) {
  const { x, y, w, h, left, top } = videoRect;
  handleEl.style.left = `${x + point.x * w}px`;
  handleEl.style.top = `${y + point.y * h}px`;
}

// ── Handle factory ───────────────────────────────────────────────────────────

/**
 * Create one draggable handle button. Returns { el, update(point, videoRect) }.
 * `onCommit(normPoint)` fires on pointerup — never during drag.
 */
function makeHandle(label, className, onCommit) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `eco-handle ${className}`;
  el.setAttribute('aria-label', label);
  el.setAttribute('aria-grabbed', 'false');
  let active = null;
  let lastPoint = null;

  el.addEventListener('pointerdown', (e) => {
    active = e.pointerId;
    try { el.setPointerCapture(active); } catch { /* synthetic events (tests) may not support capture */ }
    el.setAttribute('aria-grabbed', 'true');
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (active !== e.pointerId) return;
    // position updated by the parent via the videoNormXY callback
    el.dispatchEvent(new CustomEvent('eco-drag', { detail: e, bubbles: true }));
  });
  el.addEventListener('pointerup', (e) => {
    if (active !== e.pointerId) return;
    active = null;
    el.setAttribute('aria-grabbed', 'false');
    if (lastPoint) onCommit(lastPoint);
  });
  el.addEventListener('pointercancel', () => {
    active = null;
    el.setAttribute('aria-grabbed', 'false');
  });

  return {
    el,
    setLastPoint(p) { lastPoint = p; },
  };
}

// ── Main mount function ──────────────────────────────────────────────────────

/**
 * Mount drag handles over the preview video in `containerEl`.
 *
 * @param {HTMLElement} containerEl  - The `.ew-preview` or `.edit-preview` element.
 * @param {object} opts
 * @param {function():object} opts.getDraft   - Returns the current draft object.
 * @param {function():string|null} opts.getSceneId  - Returns the currently selected sceneId (may be null).
 * @param {function(object):void} opts.onCommand    - Called with a command object on pointerup only.
 * @returns {function} cleanup
 */
export function mountCanvasOverlay(containerEl, { getDraft, getSceneId, onCommand }) {
  // All static styles come from CSS classes (editor-workspace.css .eco-*).
  // Dynamic values (left/top/display) are written through the CSSOM only — never via
  // setAttribute('style', …) or innerHTML with style="" attributes, which the app's
  // style-src 'self' CSP blocks.

  const overlay = document.createElement('div');
  overlay.className = 'eco-overlay';
  overlay.setAttribute('aria-label', 'Position handles');
  containerEl.style.position = 'relative'; // CSSOM write — allowed under style-src 'self'
  containerEl.appendChild(overlay);

  // ── Caption handle ──
  function getCaptionState() {
    const d = getDraft();
    return d?.project?.package?.editSettings?.captions?.position ?? { x: 0.5, y: 0.76, scale: 1 };
  }

  const caption = makeHandle(CAPTION_HANDLE_LABEL, 'eco-caption', (np) => {
    const { x, y } = snapToCenter(...Object.values(clampSafeArea(np.x, np.y)));
    const scale = getCaptionState().scale ?? 1;
    onCommand({ type: 'caption.position', x, y, scale });
  });
  caption.el.textContent = 'Caption';
  overlay.appendChild(caption.el);

  // ── Card handle (only for motion scenes) ──
  function getCardState() {
    const d = getDraft();
    const sceneId = getSceneId();
    if (!sceneId || !d) return null;
    const scene = d.project?.package?.scenes?.find((s) => s.id === sceneId);
    if (scene?.broll?.kind !== 'motion') return null;
    const ctrl = (d.project?.package?.editSettings?.transforms ?? []).find((t) => t.sceneId === sceneId);
    return ctrl ?? { x: 0.5, y: 0.5, scale: 1, sceneId };
  }

  const card = makeHandle(CARD_HANDLE_LABEL, 'eco-card', (np) => {
    const s = getCardState();
    if (!s) return;
    const { x, y } = snapToCenter(...Object.values(clampSafeArea(np.x, np.y)));
    onCommand({ type: 'motion.control', sceneId: s.sceneId, x, y, scale: s.scale });
  });
  card.el.textContent = 'Card';
  card.el.style.display = 'none'; // CSSOM write — hidden until a motion scene is active
  overlay.appendChild(card.el);

  // ── Numeric controls panel ──
  // Placed as a SIBLING of the overlay container (appended to containerEl, not to overlay)
  // so it appears below the video frame and never covers the player's controls.
  const panel = document.createElement('div');
  panel.className = 'eco-panel';
  panel.setAttribute('aria-label', 'Position values');
  panel.style.display = 'none'; // CSSOM write — shown once paint() runs

  // Build scale rows without any inline style attributes (all styling from CSS classes).
  const scaleRow = document.createElement('div');
  scaleRow.className = 'eco-scale-row';

  const capLabel = document.createElement('label');
  capLabel.className = 'eco-scale-label';
  capLabel.appendChild(document.createTextNode('Caption scale'));
  const capInput = document.createElement('input');
  capInput.className = 'eco-cap-scale eco-scale-input';
  capInput.type = 'number'; capInput.min = '0.5'; capInput.max = '1.5'; capInput.step = '0.05';
  capLabel.appendChild(capInput);
  scaleRow.appendChild(capLabel);

  const cardScaleLabel = document.createElement('label');
  cardScaleLabel.className = 'eco-scale-label eco-card-scale-label';
  cardScaleLabel.appendChild(document.createTextNode('Card scale'));
  const cardScaleInput = document.createElement('input');
  cardScaleInput.className = 'eco-card-scale eco-scale-input';
  cardScaleInput.type = 'number'; cardScaleInput.min = '0.5'; cardScaleInput.max = '1.5'; cardScaleInput.step = '0.05';
  cardScaleLabel.appendChild(cardScaleInput);
  scaleRow.appendChild(cardScaleLabel);

  panel.appendChild(scaleRow);
  containerEl.appendChild(panel); // outside the overlay — below the video frame

  function updatePanel() {
    const cs = getCaptionState();
    const ks = getCardState();
    panel.style.display = 'flex'; // CSSOM write
    panel.querySelector('.eco-cap-scale').value = (cs.scale ?? 1).toFixed(2);
    const cardLabel = panel.querySelector('.eco-card-scale-label');
    cardLabel.style.display = ks ? '' : 'none'; // CSSOM write
    if (ks) panel.querySelector('.eco-card-scale').value = (ks.scale ?? 1).toFixed(2);
  }

  panel.querySelector('.eco-cap-scale').addEventListener('change', (e) => {
    const cs = getCaptionState();
    const scale = Math.max(0.5, Math.min(1.5, Number(e.target.value) || 1));
    onCommand({ type: 'caption.position', x: cs.x, y: cs.y, scale });
  });
  panel.querySelector('.eco-card-scale').addEventListener('change', (e) => {
    const s = getCardState();
    if (!s) return;
    const scale = Math.max(0.5, Math.min(1.5, Number(e.target.value) || 1));
    onCommand({ type: 'motion.control', sceneId: s.sceneId, x: s.x, y: s.y, scale });
  });

  // ── Keyboard support on handles ──
  function nudge(handle, stateGetter, commander) {
    handle.el.addEventListener('keydown', (e) => {
      const STEP = 0.01;
      const map = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
      if (!(e.key in map)) return;
      e.preventDefault();
      const s = stateGetter();
      if (!s) return;
      const [dx, dy] = map[e.key];
      const { x, y } = clampSafeArea(s.x + dx, s.y + dy);
      commander(x, y);
    });
  }
  nudge(caption, getCaptionState, (x, y) => {
    const scale = getCaptionState().scale ?? 1;
    onCommand({ type: 'caption.position', x, y, scale });
  });
  nudge(card, getCardState, (x, y) => {
    const s = getCardState();
    if (!s) return;
    onCommand({ type: 'motion.control', sceneId: s.sceneId, x, y, scale: s.scale });
  });

  // ── Shared drag update ──
  function onDrag(rawEvent) {
    const e = rawEvent.detail;
    const result = videoNormXY(e, containerEl);
    if (!result) return;
    const { x, y, videoRect } = result;
    const clamped = clampSafeArea(x, y);
    // Only update the handle that is actually being dragged (the element that dispatched
    // eco-drag). Setting lastPoint on the other handle would cause it to commit the wrong
    // position on a later tap (pointerdown + pointerup without any move).
    const isCaptionDrag = rawEvent.target?.closest('.eco-caption');
    if (isCaptionDrag) {
      caption.setLastPoint(clamped);
      positionHandle(caption.el, clamped, videoRect);
    } else {
      card.setLastPoint(clamped);
      positionHandle(card.el, clamped, videoRect);
    }
  }
  overlay.addEventListener('eco-drag', onDrag);

  // ── Layout / repaint ──
  function paint() {
    const v = containerEl.querySelector('video');
    const cr = containerEl.getBoundingClientRect();
    // Use the video's bounding rect when available; fall back to container so the handle
    // is placed at the draft's real position even before loadedmetadata fires.
    const vr = v ? v.getBoundingClientRect() : null;
    const displayW = vr?.width || cr.width;
    const displayH = vr?.height || cr.height;
    if (!displayW) return; // truly un-rendered — wait for resize
    const ratio = (v?.videoWidth && v?.videoHeight) ? v.videoWidth / v.videoHeight : 9 / 16;
    const w = Math.min(displayW, displayH * ratio);
    const h = w / ratio;
    const ox = vr ? (vr.left - cr.left + (vr.width - w) / 2) : (displayW - w) / 2;
    const oy = vr ? (vr.top  - cr.top  + (vr.height - h) / 2) : (displayH - h) / 2;
    const videoRect = { x: ox, y: oy, w, h, left: cr.left, top: cr.top };

    const cs = getCaptionState();
    positionHandle(caption.el, cs, videoRect); // positions at draft's caption.position
    caption.el.style.display = ''; // CSSOM write

    const ks = getCardState();
    card.el.style.display = ks ? '' : 'none'; // CSSOM writes
    if (ks) positionHandle(card.el, ks, videoRect);
    updatePanel();
  }

  // Re-paint on resize and after video metadata loads (refines aspect-ratio-based placement).
  const onResize = () => paint();
  window.addEventListener('resize', onResize);
  const v = containerEl.querySelector('video');
  if (v) v.addEventListener('loadedmetadata', paint, { once: true });
  paint();

  return () => {
    window.removeEventListener('resize', onResize);
    if (overlay.parentNode === containerEl) containerEl.removeChild(overlay);
    if (panel.parentNode === containerEl) containerEl.removeChild(panel);
  };
}
