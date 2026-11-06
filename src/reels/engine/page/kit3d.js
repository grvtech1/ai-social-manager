// kit3d.js - small three r186 helpers for the 3D inserts that sit INSIDE the prop cards (racks, digits, city).
// Engine additions: every insert is registered with the beat that built it (disposed when the beat leaves) and its camera takes the
// motion floor's drift (a few degrees of parallax) unless the spec turns drift off. lightRig / contactShadow give a new scene real lighting for free.
import * as THREE from 'three';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export { THREE };

// gl.current: array the engine sets while a beat builds (inserts push their renderer into it); gl.floor: {x,y} camera drift, -1..1, set per frame
export const gl = { current: null, floor: null };
const DRIFT_UNITS = 70;

let FONT = null;
export async function loadFont() {
  if (FONT) return FONT;
  const j = await (await fetch('assets/inter800.typeface.json')).json();
  FONT = new FontLoader().parse(j);
  return FONT;
}

// One renderer per insert. Transparent background so the card shows through. Output sRGB, Neutral tone map.
export function createInsert(canvas, w, h, { envIntensity = 0.5, tone = THREE.NeutralToneMapping, exposure = 1.0 } = {}) {
  canvas.width = w; canvas.height = h;
  canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = tone;
  renderer.toneMappingExposure = exposure;
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = envIntensity;
  if (gl.current) gl.current.push(renderer);
  const render = (cam) => {
    const f = gl.floor;
    if (!f || (!f.x && !f.y)) { renderer.render(scene, cam); return; }
    const p = cam.position.clone(), q = cam.quaternion.clone();
    cam.position.x += f.x * DRIFT_UNITS; cam.position.y += f.y * DRIFT_UNITS * 0.6;
    cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
    renderer.render(scene, cam);
    cam.position.copy(p); cam.quaternion.copy(q); cam.updateMatrixWorld();
  };
  return { renderer, scene, w, h, render };
}

// Extruded text with its origin at (left edge, baseline) and z centred. size = em size in px.
export function textGeo(str, size, depth, bevel) {
  const g = new TextGeometry(str, {
    font: FONT, size, depth, curveSegments: 10,
    bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.85, bevelOffset: 0, bevelSegments: 4,
  });
  g.computeBoundingBox();
  const b = g.boundingBox;
  g.translate(-b.min.x, 0, -(b.min.z + b.max.z) / 2);
  g.computeBoundingBox();
  return { geo: g, w: g.boundingBox.max.x, capH: g.boundingBox.max.y };
}

// soft round sprite texture for glows / bokeh / particles
export function dotTexture(soft = 0.55) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(soft, 'rgba(255,255,255,0.65)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function glowSprite(color, size, opacity, tex) {
  const m = new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const s = new THREE.Sprite(m);
  s.scale.set(size, size, 1);
  return s;
}

export function disposeRenderers(list) {
  for (const r of list) { try { r.dispose(); r.forceContextLoss(); } catch { /* already lost */ } }
}

// default 3-point light for a 3D insert (hemisphere + warm key + orange rim + soft fill). dark = a little less ambient.
export function lightRig(scene, { dark = false, key = 2.0 } = {}) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x7a5a4a, dark ? 0.32 : 0.40));
  const k = new THREE.DirectionalLight(0xfff0e0, key); k.position.set(-600, 800, 1000); scene.add(k);
  const rim = new THREE.DirectionalLight(0xffb98f, 1.5); rim.position.set(900, 250, -400); scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffffff, 0.42); fill.position.set(200, -300, 1200); scene.add(fill);
  return { key: k, rim, fill };
}

// soft contact shadow under a prop: a blurred dark ellipse on a plane facing the camera's floor (w x d in scene units)
export function contactShadow(w, d, opacity = 0.35) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.55, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, toneMapped: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

// idle float for a mesh/group: pure function of t (seconds) and a phase seed
export const bobY = (t, seed = 0, amp = 6, period = 3.2) => amp * Math.sin((2 * Math.PI * t) / period + seed * 1.7);
