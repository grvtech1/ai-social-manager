// gauge3d.js - E1 signed gauge template: a 3D dial whose needle goes from zero (or a sourced start) to a signed value and stays there.
// Two halves, as repair3d.js. The PURE half (angleOf, scaleMarks, pose, stopFrame, stopLocal, camAt, rows, texts) has no THREE: a pure function of t and the params, so a frame is seek-safe.
// The SCENE (default export) only draws it with the page helpers: no page change, not in the cache key.
// Look (E1 pass 2): a graphite housing with a steel rim that has thickness, an ivory face, dark ticks (major and minor) and the SCALE NUMBERS at the major ticks, a glass disc with a soft
// highlight, a needle that throws its own shadow on the face, a foot, and a real soft shadow plus a contact shadow on the paper. One key light from the upper left.
// Numbers on the dial: only the graduations of params.range (scaleMarks: multiples of a round step inside the range, a real minus sign, "0" at zero), never anything else. They are a scale, not
// a claim: the claims on screen are the value and a sourced start, each with its unit and the source line (lib/object-stop.mjs). The value is not shown before the stop; a sourced start
// ("from −5 °C") is on screen from the first frame, because that is where the needle stands.
// params: { stopT: 4 (absolute reel seconds: the needle arrives and the value appears), value: -18, text, unit: "°C", label: "Freezer", source: "FSSAI guide, page 4", range: [-30, 30] (scale only,
//   holds zero, the start and the value), start: { value, text } (left out = zero), sourceId, color: "#E8590C" (the needle) }. Checks: lib/object-stop.mjs.
import { THREE, createInsert, contactShadow, loadFont, textGeo } from 'engine/kit3d.js';
import { el, mark, clamp, lerp, smooth } from 'engine/util.js';

const FPS = 30;
export const MOVE_S = 1.1;                           // s the needle travels, ending at stopT (exported: lib/object-stop.mjs reads this line)
export const HOLD_S = 1;                             // s the finished gauge must stay on screen after the stop (exported: lib/object-stop.mjs reads this line)
const SWEEP = 1.9;                                   // rad from straight up to each end of the scale
const PREFIX = ['₹', '$', '€', '£'];                 // units written before the number

function need(v, name) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`gauge3d needs ${name} as a finite number, got ${String(v)}`);
  return v;
}
function word(v, name) {
  if (typeof v !== 'string' || !v.trim()) throw new TypeError(`gauge3d needs ${name} as text, got ${String(v)}`);
  return v.trim();
}
const startOf = (params) => (params?.start === undefined ? 0 : need(params.start?.value, 'start.value'));

/** a value as it is shown: a real minus sign, thousands commas, always with its unit (lib/object-stop.mjs has the same function: a template is copied alone) */
export function shown(value, unit) {
  const [int, frac] = String(Math.abs(value)).split('.');
  const n = int.replace(/\B(?=(\d{3})+$)/g, ',') + (frac ? `.${frac}` : ''), sign = value < 0 ? '−' : '';
  return PREFIX.includes(unit) ? `${sign}${unit}${n}` : `${sign}${n}${unit === '%' ? '' : ' '}${unit}`;
}

/** every text the scene shows; throws when a number has no unit or no source */
export function texts(params) {
  const unit = word(params?.unit, 'unit');
  return { value: shown(need(params.value, 'value'), unit), label: word(params.label, 'label'),
    start: params.start === undefined ? null : `from ${shown(startOf(params), unit)}`, source: `Source: ${word(params.source, 'source')}` };
}

/** the needle's angle for a value: 0 = straight up, negative = left; linear over the range */
export const angleOf = (v, [min, max]) => lerp(-SWEEP, SWEEP, (v - min) / (max - min));

/** the graduations of a range, nothing else: major marks at the multiples of a round step (1, 2 or 5 x 10^k, the smallest with at most MAX_MAJOR marks inside the range), each with its value,
 *  its angle (the same angleOf the needle uses) and its text (digits, a real minus sign, "0" at zero); minor marks between them (5 per step, 4 for a 2 x 10^k step) with value and angle only */
export const MAX_MAJOR = 7;

/** the dial, from the middle outwards: the needle and the ticks end at DIAL.needle, the numbers stand OUTSIDE the ticks (their outer edge at DIAL.numberMax, inside the rim), so the needle can never lie over a number,
 *  whatever the value. NUM: estimates of the glyph box, on the wide side (the scene sets the real glyphs inside it). */
export const DIAL = { R: 350, needle: 224, numberMax: 338, numSize: 48, gapMin: 8 };
export const NUM = { digitW: 0.64, capH: 0.76, sign: 22, gap: 6, minSize: 30 };
/** the size of a number's glyphs at a mark: DIAL.numSize, or smaller (down to NUM.minSize) while the box would come closer to the middle than the needle's end plus DIAL.gapMin */
export function numberSize(text, angle) {
  let size = DIAL.numSize;
  while (size > NUM.minSize && numberBox(text, angle, size).inner < DIAL.needle + DIAL.gapMin) size -= 1;
  return size;
}
/** the upright box of a number at a mark: its size, the radius of its middle on the mark's ray, and a lower bound (inner) and the upper bound (outer) of its distance from the middle of the dial */
export function numberBox(text, angle, size = DIAL.numSize) {
  const chars = text.replace('−', '').length, neg = text.startsWith('−'), u = size / DIAL.numSize;
  const w = chars * size * NUM.digitW + (neg ? (NUM.sign + NUM.gap) * u : 0), h = size * NUM.capH;
  const support = (w / 2) * Math.abs(Math.sin(angle)) + (h / 2) * Math.abs(Math.cos(angle));
  return { w, h, r: DIAL.numberMax - support, inner: DIAL.numberMax - 2 * support, outer: DIAL.numberMax };
}
export function scaleMarks(range) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || !(range[0] < range[1])) throw new TypeError(`gauge3d needs range as [min, max], got ${JSON.stringify(range)}`);
  const [min, max] = range, clean = (v) => +v.toFixed(9), span = max - min;
  let step = 0, mant = 1;
  for (let k = Math.floor(Math.log10(span)) - 2; !step; k++) for (const m of [1, 2, 5]) {
    const s = m * 10 ** k, n = Math.floor(clean(max / s)) - Math.ceil(clean(min / s)) + 1;
    if (!step && n <= MAX_MAJOR) { step = clean(s); mant = m; }
  }
  const at = (v) => ({ value: v, angle: angleOf(v, range) });
  const majors = [], minors = [], per = mant === 2 ? 4 : 5, sub = clean(step / per);
  for (let i = Math.ceil(clean(min / sub)); i * sub <= max + 1e-9; i++) {
    const v = clean(i * sub) + 0;                                            // + 0: no negative zero
    if (i % per === 0) majors.push({ ...at(v), text: `${v < 0 ? '−' : ''}${String(Math.abs(v))}` }); else minors.push(at(v));
  }
  return { step, majors, minors };
}

/** the state at time t: the needle's value and angle (exactly the value from stopT on, never beyond it), and whether the number is shown */
export function pose(t, params) {
  const s = t - need(params?.stopT, 'stopT'), to = need(params.value, 'value'), from = startOf(params), r = params.range;
  if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isFinite) || !(r[0] < r[1]) || Math.min(0, from, to) < r[0] || Math.max(0, from, to) > r[1]) {
    throw new TypeError(`gauge3d needs range as [min, max] that holds zero, the start and the value, got ${JSON.stringify(r)}`);
  }
  const reveal = s >= -1e-6, u = clamp((s + MOVE_S) / MOVE_S);
  let value = to;
  if (!reveal) value = from + (to - from) * (0.6 * smooth(0, 1, u) + 0.4 * u);                              // arrives at the value on the stop frame and never goes past it (the number on screen is the real one)
  return { value, angle: angleOf(value, r), reveal };
}

/** the first frame (at 30 fps) that shows the value: at or after stopT, float-safe */
export const stopFrame = (stopT) => Math.ceil(need(stopT, 'stopT') * FPS - 1e-6);

/** the stop in the beat's own seconds (stopT is absolute, like spec events) */
export const stopLocal = (params, a = 0) => need(params?.stopT, 'stopT') - a;

/** the camera path: one steady move over the whole beat (dur s, never a still); the dial is turned a little so the rim has depth, and always readable */
export function camAt(t, dur) {
  const u = clamp(t / need(dur, 'dur'));
  return { az: lerp(-0.32, -0.12, u), elev: lerp(0.22, 0.14, u), zoom: lerp(1.08, 1, u) };
}

// where everything sits in the 1080 x 1920 frame (px). A shot has no presenter, headline or captions, so the free space is the safe zone of lib/gate.mjs (x 24-1056, text above y 1632):
// the 3D canvas first, then the value, the label, an optional start row and the source row, with at least GAP_MIN px between the last row above and the source.
export const GAP_MIN = 28;
export const FRAME = { canvas: { x: 0, y: 150, w: 1080, h: 960 } };
export const rows = (hasStart) => {
  const value = { y: 1140, font: 92, line: 108 }, label = { y: 1262, font: 44, line: 52 }, start = hasStart ? { y: 1326, font: 44, line: 52 } : null;
  const last = start || label;
  return { value, label, start, source: { y: last.y + last.line + 30, font: 30, line: 40 } };
};

const R = DIAL.R;                                    // radius of the face; the rim adds 34, the whole dial is 768 px wide (71 % of the frame)
const COLOR = '#E8590C';

/** a bevelled box (kit rule: never a flat slab), centred on its own origin */
function bevelBox(w, h, d, b) {
  const x = (w - 2 * b) / 2, y = (h - 2 * b) / 2, shape = new THREE.Shape();
  shape.moveTo(-x, -y); shape.lineTo(x, -y); shape.lineTo(x, y); shape.lineTo(-x, y); shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 1 });
  g.center();
  return g;
}

/** a soft white crescent on transparent (the light on the glass): drawn once, the same on every frame */
function glassLight() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'), g = x.createLinearGradient(40, 20, 200, 200);
  g.addColorStop(0, 'rgba(255,255,255,0.85)'); g.addColorStop(0.45, 'rgba(255,255,255,0.18)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.beginPath(); x.ellipse(128, 128, 120, 74, -0.62, 0, Math.PI * 2); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export default {
  id: 'gauge3d', theme: 'paper',
  async build(stage, ctx) {
    const say = texts(ctx.params), P = { ...ctx.params, stopT: stopLocal(ctx.params, ctx.a) }, color = String(ctx.params.color || COLOR);
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error(`gauge3d: params.color must be a #RRGGBB colour, got "${color}"`);
    const from = angleOf(startOf(P), P.range), marks = scaleMarks(P.range), K = FRAME.canvas;
    const { RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js');
    const cv = el('canvas', 'ins', `left:${K.x}px;top:${K.y}px;`, stage);
    mark(cv, 'gauge3d', 'free');
    const ins = createInsert(cv, K.w, K.h, { envIntensity: 0.35, exposure: 1.0 });
    const { renderer, scene } = ins;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
    const cam = new THREE.PerspectiveCamera(30, K.w / K.h, 5, 9000);
    // one clear light side: a strong key from the upper left in front (the needle's shadow falls down and right on the face), a weak cool rim, a little sky
    scene.add(new THREE.HemisphereLight(0xffffff, 0xcbbfae, 0.3));
    const key = new THREE.DirectionalLight(0xfff2e0, 2.6); key.position.set(-520, 900, 900); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0006; key.shadow.normalBias = 1.2; key.shadow.radius = 6; key.shadow.blurSamples = 16;
    Object.assign(key.shadow.camera, { left: -620, right: 620, top: 620, bottom: -620, near: 300, far: 3500 });
    scene.add(key);
    const rimLight = new THREE.DirectionalLight(0xdde6ff, 0.5); rimLight.position.set(700, 300, -400); scene.add(rimLight);
    await loadFont();
    const dial = new THREE.Group();
    scene.add(dial);
    const std = (c, roughness, metalness = 0) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), roughness, metalness });
    const graphite = std('#2b2f38', 0.5, 0.3), steel = std('#c9ced6', 0.28, 0.9), ivory = std('#f1ece0', 0.85), ink = std('#23262e', 0.6), mid = std('#4a4f5a', 0.6);
    const hot = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color), roughness: 0.3, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    const put = (m, shadow = true) => { m.castShadow = shadow; m.receiveShadow = true; dial.add(m); return m; };
    const body = put(new THREE.Mesh(new THREE.CylinderGeometry(R + 14, R + 14, 60, 128, 1), graphite)); body.rotation.x = Math.PI / 2; body.position.z = -30;
    const face = put(new THREE.Mesh(new THREE.CircleGeometry(R, 128), ivory), false); face.position.z = 1;
    const rim = put(new THREE.Mesh(new THREE.TorusGeometry(R + 12, 20, 24, 160), steel)); rim.scale.z = 1.7; rim.position.z = 2;
    const onDial = (m, angle, r, z, shadow = false) => { m.position.set(Math.sin(angle) * r, Math.cos(angle) * r, z); m.rotation.z = -angle; return put(m, shadow); };
    const major = bevelBox(10, 46, 10, 2), minor = bevelBox(5, 24, 8, 1.5), zeroTick = bevelBox(14, 60, 12, 3);
    const ticks = [
      ...marks.minors.map((k) => ({ angle: k.angle, base: mid, m: onDial(new THREE.Mesh(minor, mid), k.angle, DIAL.needle - 12, 4) })),
      ...marks.majors.map((k) => ({ angle: k.angle, base: ink, m: onDial(new THREE.Mesh(k.value === 0 ? zeroTick : major, ink), k.angle, DIAL.needle - (k.value === 0 ? 30 : 23), 5) })),
    ];
    // the numbers at the major ticks: upright, dark, from scaleMarks only. A minus is drawn as a bar (the font has no U+2212)
    for (const k of marks.majors) {
      const size = numberSize(k.text, k.angle);
      const digits = textGeo(k.text.replace('−', ''), size, 5, 1), neg = k.text.startsWith('−'), sign = NUM.sign * size / DIAL.numSize, gap = NUM.gap * size / DIAL.numSize, total = digits.w + (neg ? sign + gap : 0), r = numberBox(k.text, k.angle, size).r;
      const g = new THREE.Group(), d = new THREE.Mesh(digits.geo, ink); d.position.set((neg ? sign + gap : 0) - total / 2, -digits.capH / 2, 0); g.add(d);
      if (neg) { const s = new THREE.Mesh(bevelBox(sign, 8, 6, 1.5), ink); s.position.set(-total / 2 + sign / 2, 0, 0); g.add(s); }
      g.position.set(Math.sin(k.angle) * r, Math.cos(k.angle) * r, 5); dial.add(g);
    }
    // the needle: raised above the face, so it throws its own shadow on the dial
    const needle = new THREE.Group(), arm = new THREE.Mesh(bevelBox(14, DIAL.needle, 12, 3), hot), tail = new THREE.Mesh(bevelBox(14, 70, 12, 3), hot), hub = new THREE.Mesh(new THREE.CylinderGeometry(30, 34, 30, 48, 1), hot);
    arm.position.set(0, DIAL.needle / 2, 26); tail.position.set(0, -35, 26); hub.rotation.x = Math.PI / 2; hub.position.z = 26;
    for (const m of [arm, tail, hub]) { m.castShadow = true; m.receiveShadow = true; needle.add(m); }
    dial.add(needle);
    // the glass: a faint disc over everything, a soft light on it
    const glass = new THREE.Mesh(new THREE.CircleGeometry(R + 6, 128), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, roughness: 0.05, clearcoat: 1, depthWrite: false }));
    glass.position.z = 40; dial.add(glass);
    const shine = new THREE.Mesh(new THREE.PlaneGeometry(R * 1.5, R * 1.5), new THREE.MeshBasicMaterial({ map: glassLight(), transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }));
    shine.position.set(-R * 0.25, R * 0.3, 42); dial.add(shine);
    // the foot, and the paper under it
    const footY = -(R + 14) - 21, foot = new THREE.Mesh(new RoundedBoxGeometry(330, 58, 170, 5, 12), graphite);
    foot.position.set(0, footY, -30); foot.castShadow = true; foot.receiveShadow = true; dial.add(foot);
    const groundY = footY - 29;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: 0.3, depthWrite: false }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = groundY; ground.receiveShadow = true; dial.add(ground);
    const contact = contactShadow(480, 250, 0.4); contact.position.set(0, groundY + 0.5, -30); dial.add(contact);
    dial.position.y = -((R + 34) + groundY) / 2;                              // the whole dial (rim top to the paper) is centred in the canvas
    const dist = (2 * R + 200) / (2 * Math.tan((30 * Math.PI) / 360)) * 1.12;
    // the words, as page text (textContent: spec strings are never HTML)
    const Q = rows(Boolean(say.start)), text = (box, row, css, s) => { const e = el('div', '', `position:absolute;left:90px;top:${row.y}px;width:900px;text-align:center;white-space:nowrap;font-size:${row.font}px;line-height:${row.line}px;${css}`, stage); e.textContent = s; return mark(e, box, 'text'); };
    const value = text('gauge-value', Q.value, 'font-weight:800;', say.value);
    text('gauge-label', Q.label, 'font-weight:700;', say.label);
    if (say.start) text('gauge-start', Q.start, 'font-weight:600;', say.start);
    text('gauge-source', Q.source, 'font-weight:600;color:var(--mute);', say.source);
    return {
      layers: 1,
      update(t) {
        const p = pose(t, P), lo = Math.min(from, p.angle) - 1e-6, hi = Math.max(from, p.angle) + 1e-6;
        needle.rotation.z = -p.angle;
        for (const { angle, base, m } of ticks) m.material = hi - lo > 1e-3 && angle >= lo && angle <= hi ? hot : base;   // the way from the start to the needle
        value.style.visibility = p.reveal ? 'visible' : 'hidden';
        const c = camAt(t, ctx.dur), d = dist * c.zoom;
        cam.position.set(Math.sin(c.az) * Math.cos(c.elev) * d, Math.sin(c.elev) * d, Math.cos(c.az) * Math.cos(c.elev) * d);
        cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
        ins.render(cam);
      },
    };
  },
};
