// model3d.js - E1 SHOT template: ONE real CC0 model (assets/models-cc0, served at /models/<id>/<id>_1k.gltf) in studio light on a clean ground, for a short 3D insert
// (3-8 s) inside a desk video. params: { object: "classic_laptop" (a folder of assets/models-cc0; lib/object-pick.mjs chooses it from the spoken line), bg: "paper" | "white" }.
// bg "white" is for a desk that multiplies the clip over its paper (white vanishes, the shadow stays); "paper" is the engine's paper colour for a clip used as it is.
// bg "none" is a see-through cut-out (object-cutout.mjs): no background, floor or blob, seen from above with the desk's light from the upper left and a small calm turn.
// Light: the studio HDRI (vendor hdri/studio_small_09) for reflections, a soft-shadow key from the upper left, a warm rim from behind, a cool fill; the ground only catches the shadow.
// Camera: a slow orbit of the whole beat (never still), distance fitted so the object's box fills about 84 % of the frame width (or 62 % of its height) at the worst point of the orbit.
// Rules: every pixel is a pure function of t (no Date, Math.random, timers, CSS animation); the models are data, never code; text on screen: none.
import { THREE, createInsert, contactShadow } from 'engine/kit3d.js';
import { el, mark, clamp, lerp, settle, easeInOut, softPunch } from 'engine/util.js';

export const FRAME = { w: 1080, h: 1920 };
export const FOV = 28, SIZE = 400, PREROLL = 0.5;                       // degrees (vertical), the longest side of the object in scene units, s the landing runs before frame 0
export const FILL = { x: 0.84, y: 0.62 };                               // the box's largest share of the half-frame in x and y
export const SWING = { az: [-0.5, 0.3], elev: [0.36, 0.2] };            // orbit start and end (radians); the pop of an event adds at most 4 % scale
export const BG = { paper: 0xece8df, white: 0xffffff };
// the cut-out: the desk is seen from above, so a thing that lies flat on it (a compass, a mousetrap) is looked at from higher than a thing that stands
export const CUT = { az: [-0.18, 0.12], elev: 0.45, flatElev: 0.95, flat: 0.25 };   // flat = height under this share of the longer side on the ground
export const CUT_KEY = { x: -600, y: 1100, z: 500 };                                 // upper left, like the light of the desk
export const swingFor = (bg, size) => {
  if (bg !== 'none') return SWING;
  const elev = size[1] < CUT.flat * Math.max(size[0], size[2]) ? CUT.flatElev : CUT.elev;
  return { az: CUT.az, elev: [elev, elev] };
};
export const WALL = ['security_camera_01', 'fire_alarm'];                // things that hang on a wall: no floor and no blob under them
const SPARE = { binder_notebook: 'binder_notebook_closed' };             // the file holds the binder twice, open and closed: one is drawn
// the key light: high and a little in front, so the shadow is short (it falls mostly behind the object and reaches sideways by 8 % of the object's height): it stays inside the frame, as on compare3d and gauge3d
export const KEY = { x: -100, y: 1300, z: 650 };
export const shadowPad = (height) => (height * Math.abs(KEY.x)) / KEY.y;
const ID = /^[A-Za-z0-9_]{1,40}$/;

/** largest |x| and |y| (1 = the frame edge) and the signed range (x0..x1, y0..y1; y up) of the 8 corners of a box (x, z centred at 0, y from 0 to size[1]) seen from az / elev / dist, looking at (0, ty, 0) */
export function extent(size, az, elev, dist, ty, { fov = FOV, aspect = FRAME.w / FRAME.h, pad = 0 } = {}) {
  const [sx, sy, sz] = size, th = Math.tan((fov * Math.PI) / 360);
  const p = [Math.sin(az) * Math.cos(elev) * dist, ty + Math.sin(elev) * dist, Math.cos(az) * Math.cos(elev) * dist];
  const f = [-p[0], ty - p[1], -p[2]], fl = Math.hypot(...f); f[0] /= fl; f[1] /= fl; f[2] /= fl;
  const r = [-f[2], 0, f[0]], rl = Math.hypot(r[0], r[2]); r[0] /= rl; r[2] /= rl;                  // right = f x up, up = (0, 1, 0)
  const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
  let mx = 0, my = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const cx of [-sx / 2, sx / 2 + pad]) for (const cy of [0, sy]) for (const cz of [-sz / 2, sz / 2]) {
    const v = [cx - p[0], cy - p[1], cz - p[2]], z = v[0] * f[0] + v[1] * f[1] + v[2] * f[2];
    const sx2 = (v[0] * r[0] + v[1] * r[1] + v[2] * r[2]) / (z * th * aspect), sy2 = (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / (z * th);
    mx = Math.max(mx, Math.abs(sx2)); my = Math.max(my, Math.abs(sy2));
    x0 = Math.min(x0, sx2); x1 = Math.max(x1, sx2); y0 = Math.min(y0, sy2); y1 = Math.max(y1, sy2);
  }
  return { x: mx, y: my, x0, x1, y0, y1 };
}

/** the smallest camera distance at which the box fits FILL on every point of the orbit (bisection on the worst case of 25 samples; the boxes are small, so this is exact enough) */
export function fitDistance(size, { fill = FILL, fov = FOV, swing = SWING } = {}) {
  const ty = size[1] * 0.45, worst = (d) => Math.max(...Array.from({ length: 25 }, (_, i) => {
    const u = i / 24, e = extent(size, lerp(swing.az[0], swing.az[1], u), lerp(swing.elev[0], swing.elev[1], u), d, ty, { fov });
    return Math.max(e.x / fill.x, e.y / fill.y);
  }));
  let lo = SIZE * 0.5, hi = SIZE * 60;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (worst(mid) > 1) lo = mid; else hi = mid; }
  return hi;
}

/** the pixel rectangle {x, y, w, h} of the 1080x1920 frame that holds the object on every point of the orbit, with 8 % margin for the landing and the event pop: what a desk crops the clip to */
export function cropRect(size, dist, swing = SWING) {
  const ty = size[1] * 0.45;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i <= 40; i++) {
    const u = i / 40, e = extent(size, lerp(swing.az[0], swing.az[1], u), lerp(swing.elev[0], swing.elev[1], u), dist, ty);
    x0 = Math.min(x0, e.x0); x1 = Math.max(x1, e.x1); y0 = Math.min(y0, e.y0); y1 = Math.max(y1, e.y1);
  }
  const px = (v) => ((v + 1) / 2) * FRAME.w, py = (v) => ((1 - v) / 2) * FRAME.h, mx = (x1 - x0) * 0.04, my = (y1 - y0) * 0.04;
  const L = Math.max(0, Math.floor(px(x0 - mx))), R = Math.min(FRAME.w, Math.ceil(px(x1 + mx))), T = Math.max(0, Math.floor(py(y1 + my))), B = Math.min(FRAME.h, Math.ceil(py(y0 - my)));
  return { x: L, y: T, w: R - L, h: B - T };
}

/** the camera and the object at time t of a beat of `dur` s: pure, the orbit runs over the whole beat, soft at both ends but never at rest; the landing is over before frame 0 */
export function pose(t, dur, events = [], swing = SWING) {
  const x = clamp((t + PREROLL) / (dur + PREROLL)), u = 0.5 * x + 0.5 * easeInOut(x);          // half linear, half eased: soft at both ends and never standing still
  const land = settle(t + PREROLL, 0, 0.5);
  const k = events.findIndex((e, i) => t >= e && (i === events.length - 1 || t < events[i + 1]));
  const p = softPunch(t, k >= 0 ? events[k] : -9);
  return { az: lerp(swing.az[0], swing.az[1], u), elev: lerp(swing.elev[0], swing.elev[1], u), drop: lerp(60, 0, land) - p.dy * 2, scale: lerp(0.9, 1, land) * p.s };
}

export default {
  id: 'model3d', theme: 'paper',
  async build(stage, ctx) {
    const object = String(ctx.params.object || '');
    if (!ID.test(object)) throw new Error(`model3d: params.object must be a model folder name, got ${JSON.stringify(ctx.params.object)}`);
    const events = (ctx.beat.events || []).map((e) => e - ctx.a);
    const cv = el('canvas', 'ins', 'left:0px;top:0px;', stage);
    mark(cv, 'model3d', 'free');
    const ins = createInsert(cv, FRAME.w, FRAME.h, { envIntensity: 0.9, exposure: 1.0 });
    const { renderer, scene } = ins;
    const cut = ctx.params.bg === 'none';
    if (!cut) scene.background = new THREE.Color(BG[ctx.params.bg] ?? BG.paper);
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
    // studio light: HDRI for the reflections, then three lamps; no flat room light
    const [{ GLTFLoader }, { RGBELoader }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/RGBELoader.js')]);
    const hdr = await new RGBELoader().loadAsync('/vendor/hdri/studio_small_09_1k.hdr');
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromEquirectangular(hdr).texture; scene.environmentIntensity = 0.9;
    hdr.dispose(); pm.dispose();
    scene.add(new THREE.HemisphereLight(0xffffff, 0xd9cfc0, 0.35));
    const key = new THREE.DirectionalLight(0xfff3e4, 2.4); key.position.set(KEY.x, KEY.y, KEY.z); key.castShadow = true;
    if (cut) key.position.set(CUT_KEY.x, CUT_KEY.y, CUT_KEY.z);
    key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 1.5; key.shadow.radius = 8; key.shadow.blurSamples = 16;       // the soft shadow of compare3d and gauge3d
    Object.assign(key.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 100, far: 2400 });
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffd9b0, 1.3); rim.position.set(700, 380, -620); scene.add(rim);
    const fill = new THREE.DirectionalLight(0xdbe8ff, 0.5); fill.position.set(500, 200, 900); scene.add(fill);
    // the model, scaled so its longest side is SIZE, centred on x and z, standing on y = 0
    const gltf = await new GLTFLoader().loadAsync(`/models/${object}/${object}_1k.gltf`);
    const model = gltf.scene;
    model.getObjectByName(SPARE[object])?.removeFromParent();
    const box = new THREE.Box3().setFromObject(model), dims = box.getSize(new THREE.Vector3()), k0 = SIZE / Math.max(dims.x, dims.y, dims.z);
    model.scale.multiplyScalar(k0);
    box.setFromObject(model);
    const mid = box.getCenter(new THREE.Vector3());
    model.position.set(-mid.x, -box.min.y, -mid.z);
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      for (const m of [].concat(o.material)) if (/glass/i.test(m.name || '')) {                // the glTF glass has a JPG colour map without alpha: left as it is it is a black disc. Clear glass instead
        m.map = null; m.color.set(0xffffff); m.metalness = 0; m.roughness = 0.04; m.transparent = true; m.opacity = 0.12; m.depthWrite = false; m.needsUpdate = true;
        o.castShadow = false;
      }
    });
    const hero = new THREE.Group(); hero.add(model); scene.add(hero);
    const size = box.getSize(new THREE.Vector3()).toArray(), ty = size[1] * 0.45;     // the object's middle sits at the origin: the camera (and the kit's drift) look at (0, 0, 0)
    if (!cut && !WALL.includes(object)) {
      const contact = contactShadow(size[0] * 1.1, size[2] * 1.1, 0.55); contact.position.y = 0.5; hero.add(contact);      // the dark line where the object touches the ground, moves with it
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: 0.3 }));
      ground.rotation.x = -Math.PI / 2; ground.position.y = -ty; ground.receiveShadow = true; scene.add(ground);
    }
    const cam = new THREE.PerspectiveCamera(FOV, FRAME.w / FRAME.h, 20, 9000);
    const swing = swingFor(ctx.params.bg, size), dist = fitDistance(size, { swing });
    return {
      layers: 1,
      report: () => ({ object, size, dist, crop: cropRect(size, dist, swing) }),
      update(t) {
        const P = pose(t, ctx.dur, events, swing);
        hero.position.y = P.drop - ty; hero.scale.setScalar(P.scale);
        cam.position.set(Math.sin(P.az) * Math.cos(P.elev) * dist, Math.sin(P.elev) * dist, Math.cos(P.az) * Math.cos(P.elev) * dist);
        cam.lookAt(0, 0, 0); cam.updateMatrixWorld();          // (0, 0, 0) is the object's middle: hero stands ty below it, as extent() and cropRect() have it
        ins.render(cam);
      },
    };
  },
};
