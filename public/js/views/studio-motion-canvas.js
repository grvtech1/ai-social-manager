// This canvas is the motion card's own coordinate system, never the presenter's full video frame.
const clamp = (value) => Math.max(0, Math.min(1, value));
function validGeometry(rect, frame, area) {
  if (![rect?.left, rect?.top, rect?.width, rect?.height, frame?.w, frame?.h, area?.x, area?.y, area?.w, area?.h].every(Number.isFinite)
    || rect.width <= 0 || rect.height <= 0 || frame.w <= 0 || frame.h <= 0 || area.w <= 0 || area.h <= 0) throw new Error('Motion canvas geometry is unavailable');
}
export function pointToMotionArea(clientX, clientY, imageRect, frame, area) {
  validGeometry(imageRect, frame, area);
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) throw new Error('Invalid pointer position');
  return { x: clamp(((clientX - imageRect.left) * frame.w / imageRect.width - area.x) / area.w), y: clamp(((clientY - imageRect.top) * frame.h / imageRect.height - area.y) / area.h) };
}
export function motionAreaToPoint(x, y, imageRect, frame, area) {
  validGeometry(imageRect, frame, area);
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid motion position');
  return { x: imageRect.left + (area.x + clamp(x) * area.w) * imageRect.width / frame.w, y: imageRect.top + (area.y + clamp(y) * area.h) * imageRect.height / frame.h };
}

export async function mountMotionCanvas(el, { contentId, sceneId, draft, onCommand, current = () => true }) {
  // Lazy UI import keeps the coordinate helpers testable without a browser DOM.
  const { api, html, mount } = await import('../lib.js');
  let disposed = false, epoch = 0, view, image, active = null, point, saving = false;
  const alive = () => !disposed && current();
  const root = `/api/content/${encodeURIComponent(contentId)}/editor/motion/${encodeURIComponent(sceneId)}`;
  const url = (at) => `${root}?rev=${draft.rev}${at === undefined ? '' : `&at=${at}`}`;
  async function load(at) {
    const request = ++epoch;
    const data = await api('GET', url(at));
    if (!alive() || request !== epoch) return;
    view = data;
    mount(el, html`<section class="edit-motion-canvas" aria-label="Motion card canvas">
      <strong>Motion card canvas</strong><p class="help">This is the card's own frame. Drag its centre guide, then Apply to see it in the video. Your face and source label stay outside the move.</p>
      <canvas tabindex="0" width="${view.frame.w}" height="${view.frame.h}" aria-label="Motion card position; use arrow keys to move the centre"></canvas>
      <p class="help">${view.timing === 'measured' ? 'Scene duration measured from the applied video.' : 'Scene duration estimated until the video renders.'} Item reveal timing is estimated in this still.</p>
      <label>View time (seconds)<input data-motion-view-time type="range" min="0" max="${view.durationEstimate}" step="0.05" value="${view.at}"></label>
      <label>Card scale<input data-motion-canvas-scale type="number" min="0.5" max="1.5" step="0.05" value="${view.control.scale}"></label>
      <button class="btn sm" type="button" data-motion-canvas-scale-save ${view.control.keyframes.length ? 'disabled' : ''}>Save card size</button>
      ${view.control.keyframes.length ? html`<p class="help">This card has keyframes. Edit those in Motion card controls, or clear them before dragging a static position.</p>` : ''}
      <p class="help" data-motion-canvas-message role="status">${view.notes.join(' ')}</p>
    </section>`);
    const canvas = el.querySelector('canvas');
    canvas.style.width = '100%'; canvas.style.height = 'auto'; canvas.style.maxHeight = '520px'; canvas.style.objectFit = 'contain'; canvas.style.touchAction = 'none';
    // Keep the canvas CSS box at the image aspect. Max-height is converted into width to avoid letterbox coordinates.
    canvas.style.maxWidth = `${Math.min(1080, 520 * view.frame.w / view.frame.h)}px`;
    const context = canvas.getContext('2d');
    point = { x: view.control.x, y: view.control.y };
    function draw() {
      if (!image || !alive()) return;
      context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
      context.strokeStyle = '#0a8c67'; context.lineWidth = Math.max(2, canvas.width / 270); context.setLineDash([12, 8]);
      context.strokeRect(view.area.x, view.area.y, view.area.w, view.area.h); context.setLineDash([]);
      const x = view.area.x + point.x * view.area.w, y = view.area.y + point.y * view.area.h;
      context.fillStyle = '#ffffff'; context.strokeStyle = '#0a8c67'; context.beginPath(); context.arc(x, y, canvas.width / 55, 0, Math.PI * 2); context.fill(); context.stroke();
      context.beginPath(); context.moveTo(x - 30, y); context.lineTo(x + 30, y); context.moveTo(x, y - 30); context.lineTo(x, y + 30); context.stroke();
    }
    function message(text) { if (alive()) el.querySelector('[data-motion-canvas-message]').textContent = text; }
    async function save(command) {
      if (saving || !alive()) return;
      saving = true; message('Saving draft position…');
      try { await onCommand(command); if (alive()) message('Position saved to draft. Apply to update the video.'); }
      catch (err) { if (alive()) { point = { x: view.control.x, y: view.control.y }; draw(); message(err.message); } }
      finally { saving = false; }
    }
    image = new Image();
    image.onload = () => { if (alive() && request === epoch) draw(); };
    image.onerror = () => message('The motion still could not load. Reopen this point to retry.');
    image.src = view.imageUrl;
    const movable = () => !saving && view.control.keyframes.length === 0;
    canvas.addEventListener('pointerdown', (event) => {
      if (!movable()) return;
      active = event.pointerId; canvas.setPointerCapture(active); point = pointToMotionArea(event.clientX, event.clientY, canvas.getBoundingClientRect(), view.frame, view.area); draw(); event.preventDefault();
    });
    canvas.addEventListener('pointermove', (event) => { if (active === event.pointerId) { point = pointToMotionArea(event.clientX, event.clientY, canvas.getBoundingClientRect(), view.frame, view.area); draw(); } });
    canvas.addEventListener('pointerup', (event) => {
      if (active !== event.pointerId) return;
      active = null; point = pointToMotionArea(event.clientX, event.clientY, canvas.getBoundingClientRect(), view.frame, view.area); draw();
      save({ type: 'motion.control', sceneId, ...point });
    });
    canvas.addEventListener('pointercancel', () => { active = null; point = { x: view.control.x, y: view.control.y }; draw(); });
    canvas.addEventListener('keydown', (event) => {
      if (!movable() || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); const delta = event.shiftKey ? 0.05 : 0.01;
      point = { x: clamp(point.x + (event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0)), y: clamp(point.y + (event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0)) }; draw();
      save({ type: 'motion.control', sceneId, ...point });
    });
    el.querySelector('[data-motion-view-time]').addEventListener('change', (event) => load(Number(event.currentTarget.value)).catch((err) => message(err.message)));
    el.querySelector('[data-motion-canvas-scale-save]').addEventListener('click', () => {
      if (!movable()) return;
      const scale = Number(el.querySelector('[data-motion-canvas-scale]').value);
      if (!Number.isFinite(scale) || scale < 0.5 || scale > 1.5) return message('Choose a card size between 0.5 and 1.5.');
      save({ type: 'motion.control', sceneId, scale });
    });
  }
  await load();
  return () => { disposed = true; epoch += 1; if (image) { image.onload = null; image.onerror = null; } };
}
