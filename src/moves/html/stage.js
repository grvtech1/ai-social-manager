// Browser side of the HTML move engine: draws one scene description to a transparent canvas and hands back a PNG.
// Runs inside the app's own headless browser, on a private page that can load only the allow-listed files
// (src/moves/html/assets.js). Seek-safe: a picture is a pure function of the description it is given. No clocks,
// no randomness, no animation loop, no network, no markup from strings. The label is drawn as extruded glyph shapes.
//
// Scene "number-slab": a dark rounded slab with the label extruded on its front face, lit by a studio environment
// (PMREM of the RoomEnvironment), a warm key light and a coloured rim light from behind. The camera distance is fitted
// to the slab (Box3 of the final label), so the slab fills about 82 % of the frame whatever the number.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';

const FILL = 0.82;          // share of the frame the slab fills
const PAD_X = 0.55;         // slab padding around the label, in label-height units (font size 1)
const PAD_Y = 0.5;
const SLAB_DEPTH = 0.5;
const FOV = 26;

const glyphGeometries = new Map();
let renderer = null;
let scene = null;
let camera = null;
let font = null;
let pivot = null;
let textGroup = null;
let slab = null;
let slabMaterial = null;
let textMaterial = null;
let rim = null;
let canvas = null;
let fit = null;

function glyphGeometry(ch) {
  let g = glyphGeometries.get(ch);
  if (!g) {
    g = new TextGeometry(ch, { font, size: 1, depth: 0.28, curveSegments: 10, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 4 });
    g.computeBoundingBox();
    glyphGeometries.set(ch, g);
  }
  return g;
}

const advance = (ch) => (font.data.glyphs[ch] ?? font.data.glyphs['?']).ha / font.data.resolution;

/** Glyph geometries and their x offsets for `label`, plus the Box3 around them. */
function layout(label) {
  const items = [];
  const box = new THREE.Box3();
  let x = 0;
  for (const ch of label) {
    if (ch !== ' ') {
      const g = glyphGeometry(ch);
      items.push({ g, x });
      const b = g.boundingBox.clone();
      b.min.x += x;
      b.max.x += x;
      box.union(b);
    }
    x += advance(ch);
  }
  return { items, box };
}

/** Slab size and camera distance for the final label; rebuilt only when that label changes. */
function fitFor(fitLabel) {
  if (fit?.label === fitLabel) return fit;
  const { box } = layout(fitLabel);
  const w = box.max.x - box.min.x + PAD_X * 2;
  const h = box.max.y - box.min.y + PAD_Y * 2;
  if (slab) {
    pivot.remove(slab);
    slab.geometry.dispose();
  }
  slab = new THREE.Mesh(new RoundedBoxGeometry(w, h, SLAB_DEPTH, 6, 0.16), slabMaterial);
  pivot.add(slab);
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const distW = (w / FILL) / (2 * tan * camera.aspect);
  const distH = (h / FILL) / (2 * tan);
  fit = { label: fitLabel, box, dist: Math.max(distW, distH) + SLAB_DEPTH / 2 };
  return fit;
}

/** Create the renderer, environment, lights and materials. `fontJson` is the typeface as data. */
function init({ width, height, fontJson }) {
  canvas = document.getElementById('c');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 200);
  const key = new THREE.DirectionalLight(0xfff1de, 2.4);
  key.position.set(-3, 4, 6);
  rim = new THREE.DirectionalLight(0x22d3ee, 4);
  rim.position.set(5, 2, -4);
  scene.add(key, rim);
  font = new FontLoader().parse(fontJson);
  slabMaterial = new THREE.MeshPhysicalMaterial({ color: 0x0b1226, metalness: 0.25, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.18 });
  textMaterial = new THREE.MeshStandardMaterial({ color: 0xf5f7ff, metalness: 0.15, roughness: 0.26 });
  pivot = new THREE.Group();
  textGroup = new THREE.Group();
  pivot.add(textGroup);
  scene.add(pivot);
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    three: THREE.REVISION,
    glVersion: gl.getParameter(gl.VERSION),
    vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  };
}

const SCENES = {
  'number-slab'(desc) {
    const f = fitFor(desc.fitLabel);
    camera.position.set(0, 0, f.dist);
    camera.lookAt(0, 0, 0);
    slabMaterial.color.set(desc.colors.slab);
    textMaterial.color.set(desc.colors.text);
    rim.color.set(desc.colors.rim);
    const { items, box } = layout(desc.label);
    // centre the current label on the slab's front face (horizontally on itself, vertically on the final label)
    const cx = (box.min.x + box.max.x) / 2;
    const cy = (f.box.min.y + f.box.max.y) / 2;
    textGroup.clear();
    for (const it of items) {
      const mesh = new THREE.Mesh(it.g, textMaterial);
      mesh.position.set(it.x - cx, -cy, SLAB_DEPTH / 2);
      textGroup.add(mesh);
    }
    pivot.rotation.set(desc.pose.rotX, desc.pose.rotY, desc.pose.rotZ);
    pivot.scale.setScalar(Math.max(1e-4, desc.pose.scale));
    pivot.position.set(0, desc.pose.y, 0);
    pivot.visible = desc.pose.scale > 0.002;
  },
};

/** Draw `desc` and return the canvas as a base64 PNG (no data-URL prefix). */
function frame(desc) {
  const draw = SCENES[desc.scene];
  if (!draw) throw new Error('unknown scene');
  draw(desc);
  renderer.render(scene, camera);
  return canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);
}

window.__stage = { init, frame };
