// Slice 8 (M2): live preview overlay for moves on the editor's <video> element.
//
// mountPreviewOverlay(video, getMoves) → { refresh, cleanup }
//   video    — the HTMLVideoElement inside .ew-preview
//   getMoves — () => moves[]  called each frame to get the current (possibly unsaved) list
//
// The overlay draws each kept move's frame(t, d, params, style) SVG over the video in near-real-
// time: a param change is visible in < 100 ms because the canvas redraws on the next rAF tick.
//
// Layout: a simple zone map (top / middle / bottom) mapped to the 9:16 phone canvas.
// When the engine's layout module is available at /js/moves/layout.js it is imported instead.
//
// CSP: script-src 'self' — move modules are loaded from /moves/lib/:id.js (served from the app's
// own origin by the /moves/* static route in api-moves.js).

const FRAME_W = 1080;
const FRAME_H = 1920;

// Simple zone map: maps zone name to (x, y) in the 9:16 canvas, as fractions.
const ZONE_MAP = {
  top:    { x: 0.5, y: 0.15 },
  middle: { x: 0.5, y: 0.5  },
  bottom: { x: 0.5, y: 0.82 },
};

function zonePos(zone) {
  return ZONE_MAP[zone] ?? ZONE_MAP.middle;
}

/** Load the layout module from the engine if available; fall back to the simple zone map. */
let layoutModule = null;
async function ensureLayout() {
  if (layoutModule !== null) return layoutModule;
  try {
    layoutModule = await import('/js/moves/layout.js');
  } catch {
    layoutModule = false; // not available yet
  }
  return layoutModule;
}

/** Cache of loaded move modules: id → { move } | 'loading' | 'error'. */
const moveModuleCache = new Map();

async function getMoveModule(id) {
  if (moveModuleCache.has(id)) {
    const v = moveModuleCache.get(id);
    if (v === 'loading' || v === 'error') return null;
    return v;
  }
  moveModuleCache.set(id, 'loading');
  try {
    const mod = await import(`/moves/lib/${id}.js`);
    const m = mod.move ?? null;
    moveModuleCache.set(id, m);
    return m;
  } catch {
    moveModuleCache.set(id, 'error');
    return null;
  }
}

/** Draw an SVG string onto a canvas at a given zone position. */
async function drawSvg(ctx2d, svgString, { x, y, w, h, canvasW, canvasH }) {
  const blob = new Blob([svgString], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    // Draw centred on the zone position.
    const dx = Math.round(x * canvasW - w / 2);
    const dy = Math.round(y * canvasH - h / 2);
    ctx2d.drawImage(img, dx, dy, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Mount an overlay canvas on top of the given video element.
 * Returns { refresh, cleanup }.  Call refresh() when params change without waiting for a new
 * animation frame; the next rAF tick will redraw.
 */
export function mountPreviewOverlay(video, getMoves, getTokens = null) {
  // Create canvas sized to match the video display box.
  const canvas = document.createElement('canvas');
  canvas.style.position = 'absolute';
  canvas.style.top = '0';
  canvas.style.left = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.pointerEvents = 'none';
  canvas.setAttribute('aria-hidden', 'true');

  // Wrap video in a positioned container so the canvas can overlay it.
  const parent = video.parentNode;
  if (parent) {
    try {
      // getComputedStyle requires a real DOM element.
      if (parent instanceof Element && getComputedStyle(parent).position === 'static') {
        parent.style.position = 'relative';
      }
    } catch { /* non-DOM parent in tests; skip */ }
    parent.appendChild(canvas);
  }

  let rafId = null;
  let disposed = false;
  let needsRedraw = false;
  let drawing = false; // guard against concurrent async drawFrame calls
  const ctx2d = canvas.getContext('2d');

  // nextDraw() resolves after the next complete render cycle.
  let drawResolvers = [];
  function notifyDrawComplete() {
    const rs = drawResolvers;
    drawResolvers = [];
    for (const r of rs) r();
  }

  let lastW = 0;
  let lastH = 0;
  function syncCanvasSize() {
    const rect = video.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (w === lastW && h === lastH) return; // No change — do not reset the context.
    lastW = w;
    lastH = h;
    canvas.width = w;   // This resets the context transform — scale must follow.
    canvas.height = h;
    ctx2d.scale(dpr, dpr);
  }

  async function drawFrame() {
    if (disposed) return;
    // Guard: prevent concurrent async draws.  A new rAF can fire while the previous
    // drawFrame is awaiting drawSvg; without this guard, two calls can overlap their
    // drawImage calls and accumulate alpha (source-over stacking), making semi-transparent
    // moves appear fully opaque.
    if (drawing) {
      scheduleNextFrame(); // retry on the next frame
      return;
    }
    drawing = true;
    needsRedraw = false;

    try {
      const moves = getMoves?.() ?? [];
      const keptMoves = moves.filter((m) => m.status !== 'drop');

      syncCanvasSize();
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);

      if (!keptMoves.length || video.paused && video.currentTime === 0) {
        return; // notifyDrawComplete called in finally
      }

      const videoTime = video.currentTime;
      const layout = await ensureLayout();
      const canvasW = canvas.width / (window.devicePixelRatio || 1);
      const canvasH = canvas.height / (window.devicePixelRatio || 1);

      for (const m of keptMoves) {
        const mod = await getMoveModule(m.move);
        if (!mod) continue;
        // Anchor word time: use resolvedStart (set by getTimeline after a render), falling back to
        // a rough estimate based on video position.
        // L3: resolvedStart is the correct field; anchor.startTime was never stored.
        const anchorStart = m.resolvedStart ?? (videoTime > 0 ? Math.max(0, videoTime - 0.5) : 0);

        // Duration: use resolvedEnd-resolvedStart (set by getTimeline using clamp(m.duration,1,10)).
        // For a fresh suggestion not yet saved, compute from m.duration with the same clamp.
        // Never use anchor.duration (a now-removed legacy field).
        const ANCHOR_DEFAULT_DUR = 2.5;
        const ANCHOR_MIN_DUR = 1;
        const ANCHOR_MAX_DUR = 10;
        const duration = m.resolvedEnd != null && m.resolvedStart != null
          ? m.resolvedEnd - m.resolvedStart
          : Math.min(Math.max(m.duration ?? ANCHOR_DEFAULT_DUR, ANCHOR_MIN_DUR), ANCHOR_MAX_DUR);
        const localT = videoTime - anchorStart;
        if (localT < 0 || localT > duration) continue;

        let svgStr;
        try {
          // RC2: use shared timeline tokens from getTokens (passed by effectsStep as a separate
          // variable, not injected into each move). Fall back to m.styleTokens for legacy callers,
          // then to a minimal accent-only token.
          const sharedTokens = getTokens?.() ?? null;
          const tokens = sharedTokens ?? m.styleTokens ?? { accent: m.style?.accent ?? '#1C36D6' };
          svgStr = mod.frame(localT, duration, m.params ?? {}, tokens);
        } catch {
          continue;
        }
        if (!svgStr) continue;

        // Resolve position from zone or the engine layout module.
        let pos;
        if (layout && typeof layout.placeMove === 'function') {
          try { pos = layout.placeMove(m, canvasW, canvasH); } catch { pos = null; }
        }
        if (!pos) {
          const zone = zonePos(m.place?.zone ?? 'top');
          const boxPx = mod.size?.(m.params ?? {}) ?? { w: 200, h: 80 };
          // Scale from 1080×1920 to display canvas.
          const scaleX = canvasW / FRAME_W;
          const scaleY = canvasH / FRAME_H;
          pos = { x: zone.x, y: zone.y, w: Math.round(boxPx.w * scaleX), h: Math.round(boxPx.h * scaleY) };
        }

        try {
          await drawSvg(ctx2d, svgStr, { ...pos, canvasW, canvasH });
        } catch { /* SVG draw failed (malformed SVG); skip this move */ }
      }
    } finally {
      drawing = false;
      scheduleNextFrame();
      notifyDrawComplete();
    }
  }

  function scheduleNextFrame() {
    if (disposed) return;
    if (typeof video.requestVideoFrameCallback === 'function') {
      video.requestVideoFrameCallback(() => { if (!disposed) { needsRedraw = true; drawFrame(); } });
    } else {
      rafId = requestAnimationFrame(() => { if (!disposed) drawFrame(); });
    }
  }

  // Start the loop.
  scheduleNextFrame();

  // Resize when video layout changes (only when video is a real DOM Element).
  const ro = new ResizeObserver(() => { needsRedraw = true; });
  if (video instanceof Element) ro.observe(video);

  return {
    /** Signal an immediate redraw (e.g. after a param change). */
    refresh() {
      needsRedraw = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => { if (!disposed) drawFrame(); });
    },
    /**
     * Returns a Promise that resolves after the next complete render cycle.
     * Useful in tests to avoid reading the canvas between clearRect and drawImage.
     */
    nextDraw() {
      return new Promise((resolve) => { drawResolvers.push(resolve); });
    },
    /** Remove the canvas and cancel all pending frames. */
    cleanup() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.remove();
      notifyDrawComplete(); // unblock any pending nextDraw() callers
    },
  };
}
