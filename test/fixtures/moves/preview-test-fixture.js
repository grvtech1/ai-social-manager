// Browser-side fixture: mounts the editor at the Effects step and runs a canvas pixel test.
// Served from the test server at /fixture.js in the canvas pixel test.
import { api, state } from '/js/lib.js';
import { render } from '/js/views/editor.js';

async function openEffects() {
  const f = await api('GET', '/api/fixture');
  state.settings = f.settings;
  await render(document.getElementById('view'), [f.detail.item.id], { step: 'effects' });
  window.effectsReady = true;
}

window.testPreviewOverlay = async function () {
  const { mountPreviewOverlay } = await import('/js/moves/preview.js');

  // We test the overlay independently of the editor video.
  // Create a fake "video-like" object with currentTime inside the move's duration.
  const container = document.createElement('div');
  container.style.cssText = 'position:relative;width:200px;height:356px;';
  document.body.appendChild(container);

  const fakeVideo = {
    currentTime: 1.0,
    paused: false,
    duration: 5,
    getBoundingClientRect() { return { width: 200, height: 356, top: 0, left: 0 }; },
    parentNode: container,
    requestVideoFrameCallback: null,
    addEventListener() {},
    removeEventListener() {},
  };

  const moves = [{
    uid: 'test-mv',
    move: 'fixture-chip',
    moveVersion: 1,
    anchor: { wordIdx: 2, phrase: 'test', startTime: 0, duration: 5 },
    params: { text: 'Test', size: 32, color: 'blue' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    rules: [],
  }];

  const overlay = mountPreviewOverlay(fakeVideo, () => moves);

  // Find the canvas the overlay inserted into the container.
  const overlayCanvas = container.querySelector('canvas[aria-hidden="true"]');
  if (!overlayCanvas) {
    window.overlayResult = { error: 'no overlay canvas found in container' };
    overlay.cleanup();
    container.remove();
    return;
  }

  // Poll up to 20 draw cycles (handles the first cycle where module import is still in-flight).
  // overlay.nextDraw() resolves *after* clearRect + drawImage are both done, so reading
  // the canvas right after await is race-free.
  const ctx = overlayCanvas.getContext('2d');
  let nonTransparent = 0;
  for (let attempt = 0; attempt < 20; attempt++) {
    await overlay.nextDraw();
    const data = ctx.getImageData(0, 0, overlayCanvas.width, overlayCanvas.height).data;
    nonTransparent = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) nonTransparent++;
    }
    if (nonTransparent > 0) break;
  }

  window.overlayResult = {
    nonTransparent,
    totalPixels: overlayCanvas.width * overlayCanvas.height,
    canvasWidth: overlayCanvas.width,
    canvasHeight: overlayCanvas.height,
  };
  overlay.cleanup();
  container.remove();
};

openEffects().catch(e => { window.effectsError = e.stack; console.error(e); });
