// compare3d.js - E1 comparison template: two 3D bars, A and B, grow from ONE shared zero at their true ratio, under a crop of the real page the two numbers come from.
// Two halves, as repair3d.js. The PURE half (layout, pose, solids, stopFrame, stopLocal, fitCrop, markBox, camAt, aim, project, footprint, rows, texts) has no THREE: a pure function of t and the
// params, so a frame is seek-safe. The SCENE (default export) only draws it with the page helpers: no page change, not in the cache key. Heights are signed scene units: 0 = the shared zero,
// > 0 up, < 0 down; the scene draws every unit as S = 2 px.
// Look (E1 pass 2): an ORTHOGRAPHIC camera above the bars (elevation VIEW.elev) and each bar turned VIEW.turn about its own vertical axis, so the top and one side face show. The two bars stand
// at the same depth, so on screen their feet are level and the edge of each is its true height x cos(elevation) x zoom: the ratio of the values is the ratio of the drawn edges on every
// frame (orthographic: no perspective, no depth bias). One key light from the upper left throws a real soft shadow onto the paper, a contact shadow sits under each bar, the bars are
// rounded boxes with a roughness map. The camera only zooms, slides and lowers a little over the beat, which keeps ratios. No number is shown before the stop.
// params: { stopT: 4 (absolute reel seconds: the bars are full and the values appear), unit: "kWh", source: "IEA report, page 12", a: { label, value, text }, b: { label, value, text },
//   shot: "crops/p12.png" (a key of spec.assets: the crop of the page), marks: { a: [x, y, w, h], b: [...] } (parts of the crop, 0..1), sourceId, color: "#E8590C" (B) }. Checks: lib/object-stop.mjs.
import { THREE, createInsert, contactShadow } from 'engine/kit3d.js';
import { el, mark, clamp, lerp, easeInOut, mulberry32 } from 'engine/util.js';

const FPS = 30;
export const MOVE_S = 1.1;                           // s the bars grow, ending at stopT (exported: lib/object-stop.mjs reads this line)
export const HOLD_S = 1;                             // s the finished comparison must stay on screen after the stop (exported: lib/object-stop.mjs reads this line)
export const S = 2;                                  // screen px per scene unit at zoom 1
export const BAR3 = { x: 112, w: 132, d: 96 };              // units: each bar's centre is x left / right of the middle
const PLOT_H = 300;                                  // units between the highest and the lowest bar end (zero included): 600 px on screen
const HAIRLINE = 4;                                  // units: the least a drawn bar may be. A bar is never drawn taller than its true height, so a value that would come out lower is refused
export const MAX_RATIO = PLOT_H / HAIRLINE;          // so the two values may differ by at most 75 : 1 on one side of zero (exported: lib/object-stop.mjs has the same limit, a test compares them)
const CROP = { w: 900, h: 250 };                     // the box of the page crop

const PREFIX = ['₹', '$', '€', '£'];                 // units written before the number

function need(v, name) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`compare3d needs ${name} as a finite number, got ${String(v)}`);
  return v;
}
function word(v, name) {
  if (typeof v !== 'string' || !v.trim()) throw new TypeError(`compare3d needs ${name} as text, got ${String(v)}`);
  return v.trim();
}

/** a value as it is shown: a real minus sign, thousands commas, always with its unit (lib/object-stop.mjs has the same function: a template is copied alone) */
export function shown(value, unit) {
  const [int, frac] = String(Math.abs(value)).split('.');
  const n = int.replace(/\B(?=(\d{3})+$)/g, ',') + (frac ? `.${frac}` : ''), sign = value < 0 ? '−' : '';
  return PREFIX.includes(unit) ? `${sign}${unit}${n}` : `${sign}${n}${unit === '%' ? '' : ' '}${unit}`;
}

/** every text the scene shows; throws when a number has no unit or no source */
export function texts(params) {
  const unit = word(params?.unit, 'unit'), side = (k) => ({ label: word(params[k]?.label, `${k}.label`), value: shown(need(params[k]?.value, `${k}.value`), unit) });
  return { a: side('a'), b: side('b'), source: `Source: ${word(params.source, 'source')}` };
}

/** the full heights (signed px from the shared zero) and the ends of the plot */
export function layout(params) {
  const a = need(params?.a?.value, 'a.value'), b = need(params?.b?.value, 'b.value');
  const top = Math.max(0, a, b), low = Math.min(0, a, b);
  if (top === low) throw new TypeError('compare3d: a.value and b.value are both 0, there is nothing to compare');
  const k = PLOT_H / (top - low);
  for (const v of [a, b]) if (v !== 0 && Math.abs(v) * k < HAIRLINE - 1e-9) throw new TypeError(`compare3d: a value of ${v} against ${a === v ? b : a} is too small to draw at its true height (under ${HAIRLINE} px; the limit is ${MAX_RATIO} : 1): the bars are refused, use another object`);
  return { a: a * k, b: b * k, top: top * k, low: low * k };
}

/** the state at time t: grow 0..1 (exactly 1 from the stop on), the two heights, and whether the values are shown */
export function pose(t, params) {
  const s = t - need(params?.stopT, 'stopT'), l = layout(params), reveal = s >= -1e-6;
  const grow = reveal ? 1 : easeInOut(clamp((s + MOVE_S) / MOVE_S));
  return { grow, a: l.a * grow, b: l.b * grow, reveal };
}

/** the first frame (at 30 fps) that shows the values: at or after stopT, float-safe */
export const stopFrame = (stopT) => Math.ceil(need(stopT, 'stopT') * FPS - 1e-6);

/** the stop in the beat's own seconds (stopT is absolute, like spec events) */
export const stopLocal = (params, a = 0) => need(params?.stopT, 'stopT') - a;

/** the box of a w x h picture inside CROP: whole, centred, never stretched */
export function fitCrop(w, h) {
  const k = Math.min(CROP.w / w, CROP.h / h);
  return { x: (CROP.w - w * k) / 2, y: (CROP.h - h * k) / 2, w: w * k, h: h * k };
}

/** the box of a mark [x, y, w, h] (parts 0..1 of the crop) on the fitted crop, swept in from the left by grow 0..1 */
export const markBox = ([x, y, w, h], crop, grow) => ({ x: crop.x + x * crop.w, y: crop.y + y * crop.h, w: w * crop.w * grow, h: h * crop.h });

/** the two bars at time t as boxes { min, max } from the shared zero (y = 0); the scene draws these */
export function solids(t, params) {
  const p = pose(t, params), box = (x, v) => {
    return { min: [x - BAR3.w / 2, Math.min(0, v), -BAR3.d / 2], max: [x + BAR3.w / 2, Math.max(0, v), BAR3.d / 2] };
  };
  return { a: box(-BAR3.x, p.a), b: box(BAR3.x, p.b) };
}

/** the slow push-in over the whole beat (dur s, never a still): a uniform zoom, a sideways slide of the plot in px and a slightly lower view; all three keep the ratio of the bars */
export function camAt(t, dur) {
  const u = clamp(t / need(dur, 'dur'));
  return { zoom: lerp(1, 1.08, u), x: lerp(-14, 14, u), elev: lerp(VIEW.elev[0], VIEW.elev[1], u) };
}

/** the orthographic camera at time t: far away on the line of its elevation (the kit's camera drift is not used here: see update()), looking at the middle */
export function aim(cam, t, dur) {
  const { zoom, elev } = camAt(t, dur);
  cam.position.set(0, Math.sin(elev) * 7000, Math.cos(elev) * 7000); cam.lookAt(0, 0, 0);
  cam.zoom = zoom;
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
}

export const VIEW = { elev: [0.42, 0.36], turn: -0.5 };          // camera elevation at the start and the end (rad, above the bars), turn of each bar about its own vertical axis (rad)

/** a scene point (units, x right, y up, z towards the camera) as seen from above at elevation elev: screen px from the middle, y up (orthographic) */
export const project = ([x, y, z], elev, zoom = 1) => ({ x: x * S * zoom, y: (y * Math.cos(elev) - z * Math.sin(elev)) * S * zoom });

/** the zero ledge: a stone slab LEDGE.t thick whose TOP is the zero line. Positive bars stand on it; a negative bar hangs through a slot cut for it (the slab is solid everywhere else, nothing is see-through).
 *  It reaches LEDGE.margin past the turned footprint of the bars on every side. */
export const LEDGE = { t: 8, bevel: 2, margin: 18, slot: 3 };
export function ledgeHalf() {
  const c = Math.abs(Math.cos(VIEW.turn)), n = Math.abs(Math.sin(VIEW.turn));
  return { x: BAR3.x + (BAR3.w / 2) * c + (BAR3.d / 2) * n + LEDGE.margin, z: (BAR3.w / 2) * n + (BAR3.d / 2) * c + LEDGE.margin };
}
/** the x (px of the frame) of the middle of bar i (0 = A, 1 = B) at time t: the canvas middle plus the zoomed plot offset and slide. The label and value of that bar are centred on it every frame. */
export function labelX(i, t, dur, canvasW = 1080) {
  const c = camAt(t, dur);
  return canvasW / 2 + c.zoom * (c.x + S * (i ? 1 : -1) * BAR3.x);
}

/** the screen box (px from the middle, y up) of both bars at their full heights, turned by VIEW.turn, and of the ledge under them: what the picture must hold */
export function footprint(params, elev = VIEW.elev[0], zoom = 1) {
  const l = layout(params), pts = [], L = ledgeHalf();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0, -LEDGE.t]) pts.push(project([sx * L.x, y, sz * L.z], elev, zoom));
  for (const [cx, h] of [[-BAR3.x, l.a], [BAR3.x, l.b]]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0, h]) {
    const lx = sx * BAR3.w / 2, lz = sz * BAR3.d / 2;
    pts.push(project([cx + lx * Math.cos(VIEW.turn) + lz * Math.sin(VIEW.turn), y, -lx * Math.sin(VIEW.turn) + lz * Math.cos(VIEW.turn)], elev, zoom));
  }
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

// where everything sits in the 1080 x 1920 frame (px). A shot has no presenter, headline or captions, so the free space is the safe zone of lib/gate.mjs (x 24-1056, text above y 1632):
// the page crop first, the 3D canvas under it, then label, value and source rows with at least GAP_MIN px between value and source.
export const GAP_MIN = 28;
export const FRAME = {
  crop: { x: 90, y: 150, w: CROP.w, h: CROP.h },
  canvas: { x: 0, y: 430, w: 1080, h: 880 },
  rows: { label: { y: 1330, font: 44, line: 50 }, value: { y: 1384, font: 52, line: 62 }, source: { y: 1476, font: 30, line: 40 } },
};

/** the world offset (px) that puts the middle of the footprint in the middle of the canvas at the start of the beat */
export const centerShift = (params) => { const f = footprint(params); return -(f.y0 + f.y1) / 2; };

const COLOR = { a: '#5B6472', b: '#E8590C' };

/** a deterministic grey speckle (a roughness map): seeded, so every frame and every render has the same surface */
function surface(seed) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), img = x.createImageData(128, 128), rnd = mulberry32(seed);
  for (let i = 0; i < 128 * 128; i++) { const v = 150 + Math.round((rnd() - 0.5) * 70); img.data.set([v, v, v, 255], i * 4); }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2);
  return t;
}

export default {
  id: 'compare3d', theme: 'paper',
  async build(stage, ctx) {
    const say = texts(ctx.params), P = { ...ctx.params, stopT: stopLocal(ctx.params, ctx.a) }, full = layout(P);
    const color = { a: COLOR.a, b: String(ctx.params.color || COLOR.b) };
    if (!/^#[0-9a-fA-F]{6}$/.test(color.b)) throw new Error(`compare3d: params.color must be a #RRGGBB colour, got "${color.b}"`);
    const { RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js');
    // the real page: the crop and one mark per number
    const C = FRAME.crop, page = el('div', '', `position:absolute;left:${C.x}px;top:${C.y}px;width:${C.w}px;height:${C.h}px;`, stage);
    const img = el('img', '', 'position:absolute;display:block;box-shadow:0 0 0 2px var(--ink);', page);
    img.src = `assets/${word(ctx.params.shot, 'shot')}`;
    await img.decode();
    mark(img, 'compare-page', 'free');
    const crop = fitCrop(img.naturalWidth, img.naturalHeight), put = (e, b) => { e.style.left = `${b.x}px`; e.style.top = `${b.y}px`; e.style.width = `${b.w}px`; e.style.height = `${b.h}px`; };
    put(img, crop);
    const marks = ['a', 'b'].map((k) => ({ box: ctx.params.marks[k], e: el('div', '', `position:absolute;border-radius:6px;background:${color[k]};opacity:0.35;`, page) }));
    // the bars
    const K = FRAME.canvas, cv = el('canvas', 'ins', `left:${K.x}px;top:${K.y}px;`, stage);
    mark(cv, 'compare3d', 'free');
    const ins = createInsert(cv, K.w, K.h, { envIntensity: 0.35, exposure: 1.0 });
    const { renderer, scene } = ins;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
    const cam = new THREE.OrthographicCamera(-K.w / 2, K.w / 2, K.h / 2, -K.h / 2, 5, 14000);
    // one clear light side: a strong key from the upper left (the shadow falls right and back), a weak cool rim from the right, a little sky; the paper takes the shadow
    scene.add(new THREE.HemisphereLight(0xffffff, 0xcbbfae, 0.3));
    const key = new THREE.DirectionalLight(0xfff2e0, 2.7); key.position.set(-220, 1900, 420); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0005; key.shadow.normalBias = 1.2; key.shadow.radius = 7; key.shadow.blurSamples = 16;
    Object.assign(key.shadow.camera, { left: -800, right: 800, top: 800, bottom: -800, near: 200, far: 4000 });
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xdde6ff, 0.5); rim.position.set(900, 400, -500); scene.add(rim);
    const rig = new THREE.Group();                                           // scaled to px; centred on the middle of the footprint, so the kit's camera drift (look at 0,0,0) keeps the plot framed
    rig.scale.setScalar(S); rig.position.y = centerShift(P);
    scene.add(rig);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: 0.3, depthWrite: false }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -LEDGE.t; ground.receiveShadow = true; rig.add(ground);                    // the paper under the bars: it shows nothing but the shadow
    // the zero ledge: an opaque slab, top at zero, soft edge; a slot (a little bigger than the bar, turned like it) for each bar that goes down
    const rr = (hw, hd, r, path) => { path.moveTo(-hw + r, -hd); path.lineTo(hw - r, -hd); path.quadraticCurveTo(hw, -hd, hw, -hd + r); path.lineTo(hw, hd - r); path.quadraticCurveTo(hw, hd, hw - r, hd); path.lineTo(-hw + r, hd); path.quadraticCurveTo(-hw, hd, -hw, hd - r); path.lineTo(-hw, -hd + r); path.quadraticCurveTo(-hw, -hd, -hw + r, -hd); return path; };
    const LH = ledgeHalf(), plate = rr(LH.x, LH.z, 16, new THREE.Shape()), sw = (BAR3.w + LEDGE.slot * 2 + LEDGE.bevel * 2) / 2, sd = (BAR3.d + LEDGE.slot * 2 + LEDGE.bevel * 2) / 2;
    ['a', 'b'].forEach((k, i) => {
      if (!(full[k] < 0)) return;
      const hole = new THREE.Path(), at = (lx, lz) => [(i ? 1 : -1) * BAR3.x + lx * Math.cos(VIEW.turn) + lz * Math.sin(VIEW.turn), -(-lx * Math.sin(VIEW.turn) + lz * Math.cos(VIEW.turn))];
      [[-sw, -sd], [sw, -sd], [sw, sd], [-sw, sd]].forEach(([lx, lz], j) => { const [px, py] = at(lx, lz); if (j) hole.lineTo(px, py); else hole.moveTo(px, py); });
      plate.holes.push(hole);
    });
    const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(plate, { depth: LEDGE.t - 2 * LEDGE.bevel, bevelEnabled: true, bevelThickness: LEDGE.bevel, bevelSize: LEDGE.bevel, bevelSegments: 3, curveSegments: 10 }),
      new THREE.MeshStandardMaterial({ color: 0xb9b3a7, roughness: 0.78, metalness: 0 }));
    slab.rotation.x = -Math.PI / 2; slab.position.y = -(LEDGE.t - LEDGE.bevel); slab.castShadow = true; slab.receiveShadow = true; rig.add(slab);
    const rough = surface(7), bars = ['a', 'b'].map((k, i) => {
      const h = Math.max(Math.abs(full[k]), HAIRLINE), m = new THREE.Mesh(new RoundedBoxGeometry(BAR3.w, h, BAR3.d, 5, Math.min(7, h / 2.5)),
        new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color[k]), metalness: 0, roughness: 0.6, roughnessMap: rough, bumpMap: rough, bumpScale: 0.35, clearcoat: 0, envMapIntensity: 0.6 }));
      m.castShadow = true; m.receiveShadow = true; m.rotation.y = VIEW.turn;
      m.position.x = (i ? 1 : -1) * BAR3.x; rig.add(m);
      const foot = contactShadow(BAR3.w * 1.2, BAR3.d * 1.2, 0.55);        // the dark line where the bar meets the paper (a bar that goes down has none)
      foot.position.set(m.position.x, 0.4, 0); foot.rotation.z = VIEW.turn; rig.add(foot);
      return { k, h, m, foot };
    });
    // the words, as page text (textContent: spec strings are never HTML)
    const R = FRAME.rows, text = (name, x, row, w, css, s) => { const e = el('div', '', `position:absolute;left:${x}px;top:${row.y}px;width:${w}px;text-align:center;white-space:nowrap;font-size:${row.font}px;line-height:${row.line}px;${css}`, stage); e.textContent = s; return mark(e, name, 'text'); };
    const places = ['a', 'b'].map((k, i) => {
      const x = labelX(i, 0, ctx.dur, K.w) - 215;
      return { label: text(`compare-label-${k}`, x, R.label, 430, 'font-weight:700;', say[k].label), value: text(`compare-value-${k}`, x, R.value, 430, 'font-weight:800;', say[k].value) };
    });
    const values = places.map((p) => p.value);
    text('compare-source', 90, R.source, 900, 'font-weight:600;color:var(--mute);', say.source);
    return {
      layers: 2,
      update(t) {
        const p = pose(t, P), boxes = solids(t, P);
        for (const { k, h, m, foot } of bars) { const { min: [, lo], max: [, hi] } = boxes[k]; m.visible = hi > lo; m.scale.y = (hi - lo) / h || 1e-4; m.position.y = (lo + hi) / 2; foot.visible = hi > lo && hi > 0; }
        for (const { box, e } of marks) put(e, markBox(box, crop, p.grow));
        for (const e of values) e.style.visibility = p.reveal ? 'visible' : 'hidden';
        places.forEach((q, i) => { const x = `${labelX(i, t, ctx.dur, K.w) - 215}px`; q.label.style.left = x; q.value.style.left = x; });          // each pair of words stays centred under its bar
        rig.position.x = camAt(t, ctx.dur).x;
        aim(cam, t, ctx.dur);
        renderer.render(scene, cam);                                         // not ins.render: the kit's camera drift would shear a measured chart (the feet would differ by a pixel or two); the beat's own slow zoom / slide / lowering is the motion
      },
    };
  },
};
