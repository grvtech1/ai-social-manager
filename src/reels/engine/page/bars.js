// bars.js - ratio-true 3D bars (still E): Three.js rounded boxes (6 px bevel), 2 directional lights, ortho camera so heights stay linear.
import { THREE, createInsert } from './kit3d.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// o: { w, h, X0, Y0 (frame px of the canvas top-left), baseY (frame px of the baseline), bars:[{x (frame px centre), wid, dep, hPx}] }
export function createBars(canvas, o) {
  const { w, h, X0, Y0, baseY, bars, yaw = -0.5 } = o;
  const ins = createInsert(canvas, w, h, { envIntensity: 0.22 });
  const { scene } = ins;
  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 10, 4000);
  cam.position.set(0, 40, 1200); cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(); cam.updateProjectionMatrix();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a6a5a, 0.30));
  const key = new THREE.DirectionalLight(0xfff0e0, 2.1); key.position.set(-500, 800, 900); scene.add(key);
  const fill = new THREE.DirectionalLight(0xffd8c4, 0.95); fill.position.set(900, 150, 500); scene.add(fill);

  const worldX = (fx) => fx - (X0 + w / 2);
  const worldY = (fy) => (Y0 + h / 2) - fy;
  const items = bars.map((b) => {
    const geo = new RoundedBoxGeometry(b.wid, b.hPx, b.dep, 4, 6);
    geo.translate(0, b.hPx / 2, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xFF6B35, roughness: 0.55, metalness: 0.0, emissive: 0xFF6B35, emissiveIntensity: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(worldX(b.x), worldY(baseY), 0);
    scene.add(mesh);
    const sh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x15131A, toneMapped: false }));
    sh.position.set(worldX(b.x) + 13, worldY(baseY) - 13, -80);
    scene.add(sh);
    return { b, mesh, sh, mat };
  });

  const toFrame = (v) => { const p = v.clone().project(cam); return { x: X0 + (p.x + 1) / 2 * w, y: Y0 + (1 - p.y) / 2 * h }; };
  // front face (+z) of bar i after the current transform: bbox + top-centre in frame px
  function front(i) {
    const { b, mesh } = items[i];
    mesh.updateMatrixWorld(true);
    const pts = [[-b.wid / 2, 0], [b.wid / 2, 0], [b.wid / 2, b.hPx], [-b.wid / 2, b.hPx]].map(([x, y]) => toFrame(new THREE.Vector3(x, y, b.dep / 2).applyMatrix4(mesh.matrixWorld)));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const top = { x: (pts[2].x + pts[3].x) / 2, y: (pts[2].y + pts[3].y) / 2 }, bot = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    // h = height along the centre line of the front face (exactly linear in TWh); x/w = its projected width
    return { x: Math.min(...xs), y: top.y, w: Math.max(...xs) - Math.min(...xs), h: bot.y - top.y, topMid: { x: top.x, y: Math.min(pts[2].y, pts[3].y) }, bot };
  }

  return {
    ins, cam, front,
    base: () => toFrame(new THREE.Vector3(0, worldY(baseY), 0)).y,
    // grow = [0..1 per bar]; pulse = 0..1 emissive on the last bar
    render(t, grow, pulse = 0, kick = 1) {
      items.forEach((it, i) => {
        const g = Math.max(0.0001, grow[i]);
        const ry = yaw + 0.035 * Math.sin(t * 1.1 + i);
        it.mesh.rotation.y = ry; it.sh.rotation.y = ry;
        it.mesh.scale.y = g * kick; it.sh.scale.y = g * kick;
        it.mesh.visible = it.sh.visible = grow[i] > 0.002;
        it.mat.emissiveIntensity = i === items.length - 1 ? pulse * 0.38 : pulse * 0.10;
      });
      ins.render(cam);
    },
  };
}
