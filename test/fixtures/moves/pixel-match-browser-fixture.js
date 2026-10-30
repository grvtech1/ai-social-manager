// Browser-side fixture for the pixel-match test.
// Served at /fixture.js in the pixel-match test server.
//
// The pixel-match test does not open the editor; it mounts the preview overlay
// directly over a fake 1080 × 1920 video object so that the browser draws the
// move at its native 1:1 scale — matching the resolution of the Resvg reference.
//
// Exposed globals:
//   window.pixelMatchReady  – truthy after setup is complete
//   window.pixelMatchSetup() → Promise  – mount the overlay, wait for first draw
//   window.captureAt(t)     → Promise<number[]>  – RGBA pixel array for the chip region
//   window.pixelMatchCleanup() → void  – remove canvas and container

// The fake video is 1080 × 1920 logical pixels with no scaling.
// Zone 'top' (x=0.5, y=0.15) places the 192 × 80 chip at:
//   dx = Math.round(0.5 × 1080 − 192/2) = 444
//   dy = Math.round(0.15 × 1920 − 80/2) = 248
const CANVAS_W = 1080;
const CANVAS_H = 1920;
const CHIP_DX = 444;
const CHIP_DY = 248;
const CHIP_W = 192;
const CHIP_H = 80;

let _overlay = null;
let _container = null;
let _video = null;

window.pixelMatchSetup = async function () {
  // Force DPR = 1 before the canvas is created.
  // preview.js reads window.devicePixelRatio in syncCanvasSize() which is called from
  // the first drawFrame().  Setting it here, before mountPreviewOverlay, guarantees
  // the canvas is created at exactly 1080 × 1920 hardware pixels.
  try {
    Object.defineProperty(window, 'devicePixelRatio', { get: () => 1, configurable: true });
  } catch { /* already overridden or non-configurable */ }

  const { mountPreviewOverlay } = await import('/js/moves/preview.js');

  _container = document.createElement('div');
  _container.style.cssText =
    `position:absolute;top:0;left:0;width:${CANVAS_W}px;height:${CANVAS_H}px;overflow:hidden;`;
  document.body.appendChild(_container);

  // A fake video object that reports a fixed 1080 × 1920 layout rect.
  // paused:false prevents the early-return guard in preview.js drawFrame().
  _video = {
    currentTime: 0.20,   // start inside the fully-opaque region (alpha = 1)
    paused: false,
    duration: 2,
    getBoundingClientRect() {
      return { width: CANVAS_W, height: CANVAS_H, top: 0, left: 0, right: CANVAS_W, bottom: CANVAS_H };
    },
    parentNode: _container,
    requestVideoFrameCallback: null,
    addEventListener() {},
    removeEventListener() {},
  };

  const moves = [{
    uid: 'px-mv-1',
    move: 'pixel-match-move',
    moveVersion: 1,
    // L3: use top-level duration (what the render engine stores) not anchor.duration (legacy field).
    // resolvedStart=0 so preview.js uses it directly; resolvedEnd=2 gives duration=2.
    duration: 2,
    resolvedStart: 0,
    resolvedEnd: 2,
    anchor: { wordIdx: 0, phrase: '' },
    params: {},
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    rules: [],
  }];

  _overlay = mountPreviewOverlay(_video, () => moves);

  // Wait up to 30 draw cycles for non-transparent pixels.
  // The first cycle may return an empty canvas while the module import is in-flight.
  const canvas = () => _container.querySelector('canvas[aria-hidden="true"]');
  for (let attempt = 0; attempt < 30; attempt++) {
    await _overlay.nextDraw();
    const c = canvas();
    if (!c) continue;
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(CHIP_DX, CHIP_DY, 1, 1).data;
    if (d[3] > 0) break; // non-transparent → overlay has rendered
  }

  window.pixelMatchReady = true;
};

window.captureAt = async function (t) {
  if (!_overlay || !_video) return null;
  _video.currentTime = t;
  _overlay.refresh();
  // Wait for up to 10 draw cycles.  The concurrency guard in preview.js ensures each
  // cycle is a complete, non-overlapping draw; waiting for at least 2 complete draws
  // (after a refresh) ensures the canvas pixels correspond to the requested time.
  for (let i = 0; i < 10; i++) {
    await _overlay.nextDraw();
    const c = _container.querySelector('canvas[aria-hidden="true"]');
    if (!c) continue;
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(CHIP_DX, CHIP_DY, 1, 1).data;
    // On the first nextDraw after refresh(), clearRect has cleared the canvas.
    // A non-zero alpha means a draw with actual content completed — sample at that point.
    if (i >= 1 && d[3] > 0) break;
  }

  const c = _container.querySelector('canvas[aria-hidden="true"]');
  if (!c) return null;
  const ctx = c.getContext('2d');
  const imageData = ctx.getImageData(CHIP_DX, CHIP_DY, CHIP_W, CHIP_H);
  return Array.from(imageData.data); // plain Array so CDP returnByValue works
};

window.pixelMatchCleanup = function () {
  if (_overlay) { _overlay.cleanup(); _overlay = null; }
  if (_container) { _container.remove(); _container = null; }
  _video = null;
};
