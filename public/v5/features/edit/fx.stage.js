// The live picture: a canvas exactly over the player, drawn by the render's compositor from his take. Browser only.
// The canvas shows only while a part of the plan is on screen; outside it the plain video is seen.
//   createStage({ host(), video(), engine, onTrouble(kind), signal }) -> { show(plan, pages), loop(part), stopLoop(),
//     still(part, id, him), say(text, id), quiet(), current(token), looping(), trouble(), aim(point | null, onMove), close() }
// What goes behind him is drawn only on a still, from the picture of him that still() is given (him: behindFrames and image).
// kind: 'graphics' (no usable chip, or it was lost), 'slow' (an effect playing round and round gives way to a still; while
// he plays normally the plain video is left alone until he pauses). trouble() is 'graphics' for as long as that is so.
import { FX } from '../../strings/en.effects.js';
import { FPS } from './fx.plan.model.js';
import { AS_FILMED, createWall, drawHis } from './his.stage.js';

const WIDTH = 540;
const HEIGHT = 960;
const MOMENTS = 6; // blur steps of the preview (the video takes up to 64)
const SLOW_MS = 40; // a frame that takes longer than this ...
const SLOW_FOR = 1000; // ... for this long: show a still instead
const BEFORE = 1.0; // s of video shown before a part when it is played again and again
const AFTER = 0.8;
const NEAR = 0.05; // s: the second video stands where it was sent

/** The still of what goes behind him: the picture it is made of, and the middle of its own time, which is shown. */
export function behindFrames({ startFrame, scene: { behind, print } }) {
  const own = print ?? behind;
  const shown = startFrame + own.at + Math.floor(own.frames / 2);
  return { picture: print ? startFrame + print.still : shown, shown };
}

const canvasOf = (doc) => Object.assign(doc.createElement('canvas'), { width: WIDTH, height: HEIGHT });
const holds = (range, frame) => frame >= range.startFrame && frame < range.startFrame + range.frames;

export function createStage({ host, video, engine, onTrouble = () => {}, signal, win = globalThis }) {
  const doc = win.document;
  let plan = null;
  let pages = {};
  let canvas = null;
  let note = null; // the sentence over the picture: what "Play it" is doing with him
  let saidFor = null; // the effect that sentence is about
  let compositor = null;
  let dead = false; // this computer cannot draw it at all
  let lost = false; // the graphics context went: the next show() makes a new one
  let skipping = false; // too slow for his normal playing: nothing is drawn until he pauses
  let loaded = null; // the key of the part the compositor holds
  let loadingKey = null;
  let failedKey = null; // a part that did not load is not asked for again until the next show()
  let pending = Promise.resolve();
  let stilled = null; // { id, key, time }: a still is up, and stays until he plays or seeks
  let raf = 0;
  let looped = null; // { part, from, to } in seconds of the video
  let drawn = 0;
  let slowSince = 0;
  let askedAt = 0;
  let onAim = () => {};
  let second = null; // a muted copy of the take, for the other side of a whip and for stills
  let font = null;
  const pictures = { a: null, b: null, aFrame: -1 };
  let wall = null; // over him, from the first picture that he is moved down in

  const listening = new AbortController();
  const stop = () => { if (raf) win.cancelAnimationFrame(raf); raf = 0; };
  let wanted = 0; // the newest wish for a picture: Stop, a loop or another still drops an older still
  const closed = () => listening.signal.aborted;

  function drop() {
    canvas?.remove();
    note?.remove();
    try { compositor?.close(); } catch { /* its context is gone already */ }
    canvas = null;
    compositor = null;
    loaded = null;
    lost = true;
    api.stopLoop(); // nothing to see: his plain video is not played round
    onTrouble('graphics');
  }

  function mount() {
    const box = host();
    if (!box || lost) return false;
    if (canvas?.parentNode !== box) {
      canvas?.remove();
      compositor?.close();
      compositor = null;
      loaded = null;
      canvas = canvasOf(doc);
      canvas.className = 'fx-canvas';
      canvas.hidden = true;
      canvas.setAttribute('aria-hidden', 'true');
      note?.remove();
      note = Object.assign(doc.createElement('p'), { className: 'fx-say', hidden: true });
      note.setAttribute('role', 'status');
      box.querySelector('video')?.after(canvas, note);
    }
    if (compositor || dead) return Boolean(compositor);
    try {
      compositor = engine.createCompositor(canvas, { width: WIDTH, height: HEIGHT });
      canvas.addEventListener('webglcontextlost', drop, { signal: listening.signal });
    } catch {
      dead = true;
      onTrouble('graphics');
    }
    return Boolean(compositor);
  }

  const frameNow = () => Math.floor(plan.map.outputAt(video().currentTime) * FPS + 0.01);
  const partAt = (frame) => plan.parts.find((p) => p.hook === 'over' && holds(p, frame)) ?? plan.parts.find((p) => holds(p, frame)) ?? null;

  /** The picture of `source` as the video has it on `frame`: filled into 9:16, in his place, with the app's own zoom. No wall is above his cut-out. */
  function picture(key, source, frame) {
    pictures[key] ??= canvasOf(doc);
    const zoom = plan.clip.zooms.find((z) => holds(z, frame))?.scale;
    const place = plan.place ?? AS_FILMED;
    if (place.shift) wall ??= createWall(doc);
    drawHis(pictures[key].getContext('2d'), source, place, { zoom, wall: key === 'him' ? null : wall });
    return pictures[key];
  }

  /** His cut-out of one picture as the compositor reads him: a byte a pixel, filled and zoomed like the take. */
  function matteOf(image, frame) {
    const { data } = picture('him', image, frame).getContext('2d').getImageData(0, 0, WIDTH, HEIGHT);
    return { data: Uint8Array.from({ length: WIDTH * HEIGHT }, (_, i) => data[i * 4]) };
  }

  const ready = (v) => v && v.readyState >= 2 && !v.seeking && v.videoWidth > 0;

  function other() {
    const main = video();
    if (!second || second.dataset.src !== main.currentSrc) {
      second = doc.createElement('video');
      Object.assign(second, { muted: true, preload: 'auto', playsInline: true, src: main.currentSrc });
      second.dataset.src = main.currentSrc;
      second = main.twin?.(second) ?? second; // a video of several takes: the second one speaks screen time too
      second.addEventListener('seeked', () => paint(), { signal: listening.signal });
    }
    return second;
  }

  /** The second video standing on video frame `frame`, or null while it gets there (it asks for a new paint itself). */
  function standingAt(frame) {
    const v = other();
    const at = plan.map.takeAt((frame + 0.5) / FPS);
    if (Math.abs(v.currentTime - at) > NEAR) { if (!v.seeking) v.currentTime = at; return null; }
    return ready(v) ? v : null;
  }

  const keyOf = (part) => `${part.id}|${part.startFrame}|${part.frames}|${JSON.stringify(part.scene)}`;

  async function load(part, key) {
    loadingKey = key;
    try {
      const page = part.inputs.page ? pages[part.inputs.page.ref]?.image : undefined;
      // a stamp, a number tag and a word on the wall are printed
      const lettered = Boolean(part.scene.stamps || part.scene.tags || part.scene.behind?.letters);
      if (lettered) font ??= await win.fetch('/fonts/Inter_800ExtraBold.ttf').then((r) => { if (!r.ok) throw new Error('font'); return r.arrayBuffer(); });
      await compositor.load(part, { page, font: lettered ? font : undefined });
      loaded = key;
    } catch {
      loaded = null;
      failedKey = key;
      if (canvas) canvas.hidden = true;
    } finally {
      loadingKey = null;
    }
    paint();
  }

  /** The pictures a part needs on frame k, or null while one is not there yet (then the plain video stays: a hard cut). */
  function sourcesFor(part, frame) {
    const main = video();
    if (part.hook === 'under') return ready(main) ? { a: picture('a', main, frame) } : null;
    const change = part.inputs.b.first;
    if (frame < change) {
      const next = standingAt(change);
      if (!ready(main) || !next) return null;
      pictures.aFrame = frame;
      return { a: picture('a', main, frame), b: picture('b', next, change) };
    }
    if (pictures.aFrame < part.startFrame || pictures.aFrame >= change) { // he came here without playing up to the cut
      const before = standingAt(change - 1);
      if (!before) return null;
      picture('a', before, change - 1);
      pictures.aFrame = change - 1;
    }
    return ready(main) ? { a: pictures.a, b: picture('b', main, frame) } : null;
  }

  function show1(part, frame, sources) {
    const began = win.performance.now();
    compositor.draw(frame - part.startFrame, sources, { moments: Math.min(part.moments, MOMENTS) });
    canvas.hidden = false;
    drawn += 1;
    canvas.dataset.drawn = String(drawn);
    canvas.dataset.part = part.id;
    canvas.dataset.frame = String(frame);
    if (askedAt) { canvas.dataset.firstMs = String(Math.round(win.performance.now() - askedAt)); askedAt = 0; }
    return win.performance.now() - began;
  }

  /** Draws the frame he stands on; hides the canvas outside every part. */
  function paint() {
    if (closed() || !plan || !video()) return;
    // the app's own zoom on every other shot: the plain player has it too, or the picture jumps where a part begins and ends
    video().classList.toggle('fx-zoom', plan.parts.length > 0 && plan.clip.zooms.some((z) => holds(z, frameNow())));
    if (skipping) {
      if (!video().paused) return;
      skipping = false;
    }
    if (stilled) {
      if (video().paused && video().currentTime === stilled.time) return;
      stilled = null;
    }
    if (!plan.parts.length) { if (canvas) canvas.hidden = true; return; }
    if (!mount()) return;
    const frame = frameNow();
    const part = partAt(frame);
    if (!part) { canvas.hidden = true; return; }
    const key = keyOf(part);
    // one load at a time: when it is done, paint() takes the part that is on screen then
    if (loaded !== key) { canvas.hidden = true; if (!loadingKey && failedKey !== key) pending = load(part, key); return; }
    const sources = sourcesFor(part, frame);
    if (!sources) { if (part.hook === 'over' || !video().seeking) canvas.hidden = true; return; }
    let took = 0;
    try { took = show1(part, frame, sources); } catch { canvas.hidden = true; return; }
    if (video().paused || took <= SLOW_MS) { slowSince = 0; return; }
    slowSince ||= win.performance.now();
    if (win.performance.now() - slowSince <= SLOW_FOR) return;
    slowSince = 0;
    if (!looped) { skipping = true; canvas.hidden = true; return; } // his own playing is never stopped
    api.stopLoop();
    video().pause();
    api.still(part);
    onTrouble('slow');
  }

  function tick() {
    raf = 0;
    const v = video();
    if (!v || !plan) return;
    const at = plan.map.outputAt(v.currentTime);
    if (looped && (at >= looped.to || v.ended || (v.paused && at >= looped.to - 0.3))) {
      v.currentTime = plan.map.takeAt(looped.from);
      v.play().catch(() => {});
    }
    paint();
    if (!v.paused || looped) raf = win.requestAnimationFrame(tick);
  }
  const run = () => { if (!raf) raf = win.requestAnimationFrame(tick); };

  let wired = null;
  function wire() {
    const v = video();
    if (!v || wired === v) return;
    wired = v;
    for (const type of ['play', 'seeked', 'loadeddata']) v.addEventListener(type, run, { signal: listening.signal });
    for (const type of ['play', 'seeking']) v.addEventListener(type, () => api.quiet(), { signal: listening.signal });
    v.addEventListener('pause', () => paint(), { signal: listening.signal });
    // the file under an effect playing round is swapped (the take's light copy came): the browser stops it at its start
    v.addEventListener('loadedmetadata', () => { if (!looped) return; v.currentTime = plan.map.takeAt(looped.from); v.play().catch(() => {}); run(); }, { signal: listening.signal });
  }

  const api = {
    show(next, nextPages = {}) {
      plan = next;
      pages = nextPages;
      failedKey = null;
      lost = false;
      wire();
      if (saidFor && !plan.parts.some((p) => p.id.split('+').includes(saidFor))) api.quiet();
      if (stilled) { // his change is drawn on the still too
        const part = plan.parts.find((p) => p.id.split('+').includes(stilled.id));
        const him = part && stilled.him ? { image: stilled.him.image, ...behindFrames(part) } : null;
        // another picture of him would be needed: the still goes, and "Play it" asks again
        if (!part || (stilled.him && him.picture !== stilled.him.picture)) stilled = null;
        else if (keyOf(part) !== stilled.key) api.still(part, stilled.id, him);
      }
      if (looped) {
        const part = plan?.parts.find((p) => p.id.split('+').includes(looped.id));
        if (part) Object.assign(looped, spanOf(part)); else api.stopLoop();
      }
      run();
      paint();
    },
    /** Plays the part that holds effect `id` again and again, until stopLoop(). */
    loop(id) {
      const part = plan?.parts.find((p) => p.id.split('+').includes(id));
      const v = video();
      if (!part || !v) return false;
      wire();
      api.quiet();
      wanted += 1;
      stilled = null;
      skipping = false;
      looped = { id, ...spanOf(part) };
      askedAt = win.performance.now();
      v.currentTime = plan.map.takeAt(looped.from);
      v.play().catch(() => {});
      run();
      return true;
    },
    stopLoop({ pause = true } = {}) {
      api.quiet();
      wanted += 1;
      if (stilled) { stilled = null; paint(); }
      if (!looped) return;
      looped = null;
      if (pause) video()?.pause();
    },
    looping: () => looped?.id ?? null,
    trouble: () => (dead || lost ? 'graphics' : ''),
    /** A sentence over the picture about effect `id`. -> a token: current(token) until something else is asked for. */
    say(text, id) {
      api.stopLoop();
      if (mount()) {
        Object.assign(note, { textContent: text, hidden: false });
        saidFor = id;
      }
      return wanted;
    },
    quiet() {
      if (note) note.hidden = true;
      saidFor = null;
    },
    current: (token) => !closed() && token === wanted,
    /** One frame of the part's main moment, without moving the player. -> true drawn, false it could not, null dropped. */
    async still(part, id = part.id.split('+')[0], him = null) {
      if (!mount()) return false;
      const key = keyOf(part);
      const mine = (wanted += 1);
      const dropped = () => closed() || mine !== wanted;
      await pending;
      if (dropped() || !compositor) return null;
      if (loaded !== key) await (pending = load(part, key));
      if (dropped()) return null;
      if (loaded !== key) return false;
      const change = part.inputs.b?.first;
      const frame = him?.picture ?? change ?? part.startFrame + Math.floor(part.frames / 2);
      const seeked = async (at) => {
        for (let n = 0; n < 40 && !dropped(); n += 1) {
          const v = standingAt(at);
          if (v) return v;
          await new Promise((done) => win.setTimeout(done, 100));
        }
        return null;
      };
      const before = await seeked(change ? change - 1 : frame);
      if (!before) return dropped() ? null : false;
      const a = picture('a', before, change ? change - 1 : frame);
      const after = change ? await seeked(change) : null;
      if (dropped() || !compositor) return null;
      if (change && !after) return false;
      try {
        const sources = change ? { a, b: picture('b', after, change) } : { a, ...(him ? { him: matteOf(him.image, frame) } : {}) };
        show1(part, frame, sources);
        if (him && him.shown !== frame) show1(part, him.shown, sources); // a print is made on its first frame
      } catch {
        return false;
      }
      stilled = { id, key, him, time: video().currentTime };
      api.quiet();
      return true;
    },
    /** The ring he drags to aim a zoom: point { x, y } as fractions, or null to take it away. */
    aim(point, onMove) {
      onAim = onMove ?? onAim;
      const box = host();
      let ring = box?.querySelector('.fx-aim');
      if (!point || !box) { ring?.remove(); return; }
      if (!ring) {
        box.insertAdjacentHTML('beforeend', '<svg class="fx-aim"><circle r="16" tabindex="0" role="img"></circle></svg>');
        ring = box.querySelector('.fx-aim');
        let held = false;
        const at = (ev) => {
          const r = ring.getBoundingClientRect();
          const part1 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
          return { x: part1((ev.clientX - r.left) / r.width), y: part1((ev.clientY - r.top) / r.height) };
        };
        ring.addEventListener('pointerdown', (ev) => { held = true; ring.setPointerCapture?.(ev.pointerId); onAim(at(ev), false); ev.preventDefault(); }, { signal: listening.signal });
        ring.addEventListener('pointermove', (ev) => { if (held) onAim(at(ev), false); }, { signal: listening.signal });
        ring.addEventListener('pointerup', (ev) => { if (held) { held = false; onAim(at(ev), true); } }, { signal: listening.signal });
      }
      const dot = ring.querySelector('circle');
      dot.setAttribute('cx', `${Math.round(point.x * 1000) / 10}%`);
      dot.setAttribute('cy', `${Math.round(point.y * 1000) / 10}%`);
      dot.setAttribute('aria-label', point.label ?? '');
    },
    close() {
      stop();
      listening.abort();
      wired?.classList.remove('fx-zoom');
      looped = null;
      compositor?.close();
      compositor = null;
      canvas?.remove();
      note?.remove();
      host()?.querySelector('.fx-aim')?.remove();
      if (second) { second.removeAttribute('src'); second.load(); second = null; }
    },
  };
  // the player stops at his last kept word, so a loop must turn back before it
  const spanOf = (part) => ({
    from: Math.max(0, part.startFrame / FPS - BEFORE),
    to: Math.min((part.startFrame + part.frames) / FPS + AFTER, plan.words.at(-1)?.end ?? Infinity),
  });
  signal?.addEventListener('abort', () => api.close(), { once: true });
  return Object.freeze(api);
}
