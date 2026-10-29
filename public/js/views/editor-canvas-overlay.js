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
  const overlay = document.createElement('div');
  overlay.className = 'eco-overlay';
  overlay.setAttribute('aria-label', 'Position handles');
  overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
  containerEl.style.position = 'relative';
  containerEl.appendChild(overlay);

  // ── Numeric readout panel ──
  const panel = document.createElement('div');
  panel.className = 'eco-panel';
  panel.setAttribute('aria-label', 'Position values');
  panel.style.cssText = 'position:absolute;bottom:8px;left:8px;background:rgba(0,0,0,0.7);color:#fff;padding:6px 10px;border-radius:6px;font-size:12px;pointer-events:auto;display:none;gap:8px;flex-direction:column;z-index:2;';
  overlay.appendChild(panel);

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
  caption.el.style.cssText = 'position:absolute;width:120px;height:40px;transform:translate(-50%,-100%);cursor:move;background:rgba(10,140,103,0.85);border:2px solid #0a8c67;border-radius:6px;color:#fff;font-size:11px;pointer-events:auto;';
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
  card.el.style.cssText = 'position:absolute;width:80px;height:80px;transform:translate(-50%,-50%);cursor:move;background:rgba(10,140,103,0.55);border:2px dashed #0a8c67;border-radius:50%;color:#fff;font-size:11px;pointer-events:auto;display:none;';
  card.el.textContent = 'Card';
  overlay.appendChild(card.el);

  // ── Scale inputs ──
  const scaleRow = document.createElement('div');
  scaleRow.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
  scaleRow.innerHTML = '<label style="display:flex;gap:4px;align-items:center;color:#fff;font-size:11px;">Caption scale<input class="eco-cap-scale" type="number" min="0.5" max="1.5" step="0.05" style="width:52px;"></label><label style="display:flex;gap:4px;align-items:center;color:#fff;font-size:11px;" class="eco-card-scale-label">Card scale<input class="eco-card-scale" type="number" min="0.5" max="1.5" step="0.05" style="width:52px;"></label>';
  panel.appendChild(scaleRow);

  function updatePanel() {
    const cs = getCaptionState();
    const ks = getCardState();
    panel.style.display = 'flex';
    panel.querySelector('.eco-cap-scale').value = (cs.scale ?? 1).toFixed(2);
    const cardLabel = panel.querySelector('.eco-card-scale-label');
    cardLabel.style.display = ks ? '' : 'none';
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
    if (!v || !v.offsetWidth) return;
    // Use a dummy pointer event bounding-box for initial placement
    const vr = v.getBoundingClientRect();
    const cr = containerEl.getBoundingClientRect();
    const ratio = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 9 / 16;
    const w = Math.min(vr.width, vr.height * ratio);
    const h = w / ratio;
    const videoRect = {
      x: vr.left - cr.left + (vr.width - w) / 2,
      y: vr.top - cr.top + (vr.height - h) / 2,
      w, h, left: cr.left, top: cr.top,
    };

    const cs = getCaptionState();
    positionHandle(caption.el, cs, videoRect);
    caption.el.style.display = '';

    const ks = getCardState();
    if (ks) {
      positionHandle(card.el, ks, videoRect);
      card.el.style.display = '';
    } else {
      card.el.style.display = 'none';
    }
    updatePanel();
  }

  // Re-paint on resize and after video metadata loads
  const onResize = () => paint();
  window.addEventListener('resize', onResize);
  const v = containerEl.querySelector('video');
  if (v) v.addEventListener('loadedmetadata', paint, { once: true });
  paint();

  return () => {
    window.removeEventListener('resize', onResize);
    if (overlay.parentNode === containerEl) containerEl.removeChild(overlay);
  };
}
