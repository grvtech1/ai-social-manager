// repair3d.js - C2 repair template: one part slides down a pair of rails onto a support and latches (a neutral fixture: no brand, no face, no claim).
// Two halves. The PURE half (pose, solids, contactFrame, seatLocal, camAt) has no THREE: every value is a pure function of t and seatT (same unit: seconds,
// same time base), so a frame is seek-safe: forward order == reverse order. Units are scene units; gap = the part's underside minus the support's top (>= 0, 0 = contact).
// The SCENE (default export, S5) only places kit meshes from that pure half, with the page helpers (engine/kit3d.js, engine/util.js): no page change, not in the cache key.
// Theme paper (light cream, never a dark frame). params: { color: "#E8590C" (the sliding part), seatT: 8.3 (absolute reel seconds, like events; else the beat's first event) }.
import { THREE, createInsert, lightRig, contactShadow } from 'engine/kit3d.js';
import { el, mark, clamp, lerp, settle, easeInOut } from 'engine/util.js';

const FPS = 30;
const SLIDE_S = 1.1;                                 // s the guided slide lasts, ending at seatT
const START_GAP = 240;                               // gap at the top of the guide
const REBOUND = { h: 3.3, s: 0.3 };                  // one gentle bounce after contact: 3 % of the part height, over 0.3 s
export const LATCH_S = 0.2;                          // s the latch takes to close after contact (exported: lib/repair-seat.mjs reads this line to know how many frames the latch needs)

const PART = { w: 180, h: 110, d: 120 };             // the sliding part, centred on x and z
const SUPPORT = { w: 260, h: 40, minZ: -80, maxZ: 100 };   // top face at y = 0; wider than the part, with a front lip on the +z (camera) side
const RAIL = { gap: 6, w: 14, h: 360, d: 140 };      // two fixed rails hugging the part, standing on the support

const box = (min, max) => ({ min: [...min], max: [...max] });

function need(seatT) {
  if (typeof seatT !== 'number' || !Number.isFinite(seatT)) throw new TypeError(`seatT must be a finite number of seconds, got ${String(seatT)}`);
  return seatT;
}

/** the part's state at time t for a contact at seatT: gap to the support, latch 0..1, contact-shadow strength 0..1 */
export function pose(t, params) {
  const s = t - need(params?.seatT);
  const u = clamp((s + SLIDE_S) / SLIDE_S);
  const gap = s < 0 ? START_GAP * (1 - u * u) : s < REBOUND.s ? REBOUND.h * Math.sin((Math.PI * s) / REBOUND.s) : 0;
  return { gap, latch: settle(s, 0, LATCH_S), shadow: clamp(1 - gap / START_GAP) };
}

/** the boxes at time t: the part (moves), the support and the two rails (fixed); a fresh object each call */
export function solids(t, params) {
  const { gap } = pose(t, params);
  const hw = PART.w / 2, hd = PART.d / 2, rx = hw + RAIL.gap;
  return {
    slider: box([-hw, gap, -hd], [hw, gap + PART.h, hd]),
    support: box([-SUPPORT.w / 2, -SUPPORT.h, SUPPORT.minZ], [SUPPORT.w / 2, 0, SUPPORT.maxZ]),
    rails: [box([-rx - RAIL.w, 0, -RAIL.d / 2], [-rx, RAIL.h, RAIL.d / 2]), box([rx, 0, -RAIL.d / 2], [rx + RAIL.w, RAIL.h, RAIL.d / 2])],
  };
}

/** the frame (at 30 fps) where the part touches: the first frame at or after seatT, with a tolerance so 8.3 s is frame 249 and not 250 */
export const contactFrame = (seatT) => Math.ceil(need(seatT) * FPS - 1e-6);

/** the contact time in the beat's own seconds: seatT is absolute (like spec events), so the beat start is subtracted; params.seatT wins, else the beat's first event */
export function seatLocal(params, events, a = 0) {
  const abs = params?.seatT ?? events?.[0];
  if (typeof abs !== 'number' || !Number.isFinite(abs)) throw new TypeError(`repair3d needs params.seatT (or one event, the contact time in seconds), got ${String(abs)}`);
  return abs - a;
}

/** the camera path at time t: already moving at 0 and easing out a little after the contact (never a still); az / elev in radians, zoom = distance factor */
export function camAt(t, seatT) {
  const u = easeInOut(clamp(t / Math.max(need(seatT) + 2.5, 1)));
  return { az: lerp(-0.55, -0.32, u), elev: lerp(0.3, 0.22, u), zoom: lerp(1.1, 1, u) };
}

const BAND = { x: 90, y: 330, w: 900, h: 870 };     // the hero band of BAR.heroBand [330, 1200], 90 px side margins
const COLOR = '#E8590C';                             // the sliding part: a glossy, saturated coat against the matte support and the bare metal rails
const BEVEL = 6;
const LATCH_OPEN = 1.25;                             // rad the latch leans toward the camera before it closes

const span = (b, i) => b.max[i] - b.min[i];
const mid = (b) => b.min.map((v, i) => (v + b.max[i]) / 2);

/** a bevelled box (kit rule: never a flat slab), centred on its own origin */
function bevelBox(w, h, d, b = BEVEL) {
  const x = (w - 2 * b) / 2, y = (h - 2 * b) / 2, shape = new THREE.Shape();
  shape.moveTo(-x, -y); shape.lineTo(x, -y); shape.lineTo(x, y); shape.lineTo(-x, y); shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 1 });
  g.center();
  return g;
}
const part = (box, mat, bevel) => new THREE.Mesh(bevelBox(span(box, 0), span(box, 1), span(box, 2), bevel), mat);

export default {
  id: 'repair3d', theme: 'paper',
  async build(stage, ctx) {
    const color = String(ctx.params.color || COLOR);
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error(`repair3d: params.color must be a #RRGGBB colour, got "${color}"`);
    const P = { seatT: seatLocal(ctx.params, ctx.beat.events, ctx.a) };
    const cv = el('canvas', 'ins', `left:${BAND.x}px;top:${BAND.y}px;`, stage);
    mark(cv, 'repair3d', 'free');
    const ins = createInsert(cv, BAND.w, BAND.h, { envIntensity: 0.7, exposure: 1.0 });
    const cam = new THREE.PerspectiveCamera(30, BAND.w / BAND.h, 5, 8000);
    lightRig(ins.scene, { dark: false, key: 1.9 });
    // the fixed parts and the first pose, from the pure half: the picture and the pose tests tell one story
    const rest = solids(P.seatT + 10, P), all = [rest.support, ...rest.rails];
    const lo = Math.min(...all.map((b) => b.min[1])), hi = Math.max(...all.map((b) => b.max[1])), wide = span(rest.support, 0);
    const rig = new THREE.Group();                                           // centred on the origin, so the kit's camera drift (look at 0,0,0) keeps the part framed
    rig.position.y = -(lo + hi) / 2;
    ins.scene.add(rig);
    const steel = new THREE.MeshPhysicalMaterial({ color: 0xc9ced6, metalness: 0.85, roughness: 0.32 });
    const matte = new THREE.MeshPhysicalMaterial({ color: 0x4b525e, metalness: 0.1, roughness: 0.72 });
    const gloss = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color), metalness: 0.1, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.2 });
    const amber = new THREE.MeshPhysicalMaterial({ color: 0xf2c14e, metalness: 0.6, roughness: 0.35 });
    for (const b of [rest.support, ...rest.rails]) {
      const m = part(b, b === rest.support ? matte : steel, b === rest.support ? 8 : 3);
      m.position.set(...mid(b)); rig.add(m);
    }
    const slider = part(rest.slider, gloss, 8);
    rig.add(slider);
    // the latch: a bar on the support's front lip that leans out of the way while the part comes down, then swings shut over the part's lower edge (pose().latch 0 -> 1)
    const latch = new THREE.Group(), bar = part({ min: [0, 0, 0], max: [span(rest.slider, 0) * 0.65, 26, 8] }, amber, 3);
    latch.position.set(0, 2, rest.slider.max[2] + 10);
    bar.position.y = 13;
    latch.add(bar); rig.add(latch);
    // shadows: a soft one under the whole support, and the contact shadow on its top that closes in as the part lands
    const ground = contactShadow(wide * 1.6, span(rest.support, 2) * 1.7, 0.3);
    ground.position.set(0, rest.support.min[1] - 1, mid(rest.support)[2]); rig.add(ground);
    const contact = contactShadow(span(rest.slider, 0) * 1.3, span(rest.slider, 2) * 1.3, 1);
    contact.position.set(0, rest.support.max[1] + 0.6, 0); rig.add(contact);
    const fit = Math.max((hi - lo) * 1.25, wide * 1.7), dist = fit / (2 * Math.tan((30 * Math.PI) / 360));
    return {
      layers: 1,
      update(t) {
        const p = pose(t, P);
        slider.position.set(...mid(solids(t, P).slider));
        latch.rotation.x = (1 - p.latch) * LATCH_OPEN;
        contact.material.opacity = 0.55 * p.shadow;
        contact.scale.setScalar(lerp(1.6, 1, p.shadow));
        const c = camAt(t, P.seatT), d = dist * c.zoom;
        cam.position.set(Math.sin(c.az) * Math.cos(c.elev) * d, Math.sin(c.elev) * d, Math.cos(c.az) * Math.cos(c.elev) * d);
        cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
        ins.render(cam);
      },
    };
  },
};
