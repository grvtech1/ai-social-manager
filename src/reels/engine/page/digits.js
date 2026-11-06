// digits.js - extruded hero number inside a card (stills B and D). Ortho camera, hard offset shadow, bevelled orange face.
import { THREE, createInsert, textGeo, dotTexture, glowSprite } from './kit3d.js';
import { mulberry32 } from './util.js';

export function createDigits(canvas, o) {
  const { w, h, mode = 'inline', dark = false, mainSize = 250, unitSize = 150, depth = 64, bevel = 5,
    glow = false, particles = 0, seed = 5, shadowOff = [11, -11], unitDrop = 0 } = o;
  const ins = createInsert(canvas, w, h, { envIntensity: dark ? 0.22 : 0.25, exposure: 1.0 });
  const { scene } = ins;
  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 10, 4000);
  cam.position.set(0, 0, 1800); cam.lookAt(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x7a5a4a, 0.40));
  const key = new THREE.DirectionalLight(0xfff0e0, 2.0); key.position.set(-600, 800, 1000); scene.add(key);
  const rim = new THREE.DirectionalLight(0xffb98f, 1.5); rim.position.set(900, 250, -400); scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffffff, 0.42); fill.position.set(200, -300, 1200); scene.add(fill);

  const faceMat = new THREE.MeshPhysicalMaterial({ color: 0xFF6B35, roughness: 0.62, metalness: 0.0, specularIntensity: 0.18 });
  const sideMat = new THREE.MeshPhysicalMaterial({ color: 0xC9481A, roughness: 0.42, metalness: 0.25, specularIntensity: 0.5 });
  const shadowMat = new THREE.MeshBasicMaterial({ color: dark ? 0x05060a : 0x15131A, toneMapped: false });

  const grp = new THREE.Group(); scene.add(grp);
  const dyn = new THREE.Group(); grp.add(dyn);
  let cur = '';
  const dispose = () => { dyn.traverse((m) => { if (m.geometry) m.geometry.dispose(); }); dyn.clear(); };

  const tex = dotTexture();
  const glows = [];
  if (glow) {
    const g = glowSprite(0xFF6B35, 900, 0.22, tex); g.position.set(0, 10, -300); scene.add(g); glows.push([g, 0.22]);
    const g2 = glowSprite(0xFF8A50, 520, 0.18, tex); g2.position.set(0, 20, -250); scene.add(g2); glows.push([g2, 0.18]);
  }
  let pts = null, pdata = [];
  if (particles > 0) {
    const r = mulberry32(seed);
    for (let i = 0; i < particles; i++) pdata.push({ a: r() * 6.283, rad: 0.28 + r() * 0.62, sp: 0.25 + r() * 0.6, ph: r() * 6.283, z: -150 + r() * 420, s: 4 + r() * 8 });
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(particles * 3), 3));
    pts = new THREE.Points(geom, new THREE.PointsMaterial({ map: tex, color: 0xFF6B35, size: 11, sizeAttenuation: false, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
    scene.add(pts);
  }

  function build(mainStr, unitStr) {
    dispose();
    const m = textGeo(mainStr, mainSize, depth, bevel);
    const u = textGeo(unitStr, unitSize, depth * 0.8, bevel * 0.8);
    let mx, my, ux, uy;
    if (mode === 'inline') {
      const gap = 76; const tot = m.w + gap + u.w;
      mx = -tot / 2; ux = mx + m.w + gap; my = -m.capH / 2; uy = my - unitDrop;
    } else {
      const gap = 40; const totH = m.capH + gap + u.capH;
      my = totH / 2 - m.capH; mx = -m.w / 2; uy = -totH / 2; ux = -u.w / 2;
    }
    for (const [g, x, y, mm] of [[m, mx, my, 1], [u, ux, uy, 0.8]]) {
      const mesh = new THREE.Mesh(g.geo, [faceMat, sideMat]); mesh.position.set(x, y, 0); dyn.add(mesh);
      const sh = new THREE.Mesh(g.geo, shadowMat); sh.position.set(x + shadowOff[0], y + shadowOff[1], -depth * 0.6 * mm); dyn.add(sh);
    }
    cur = mainStr + '|' + unitStr;
    return { main: { x: mx, y: my, w: m.w, h: m.capH }, unit: { x: ux, y: uy, w: u.w, h: u.capH } };
  }

  let layout = null;
  return {
    ins, cam,
    // returns layout boxes in insert-local px (origin top-left, y down) for the frame report
    setText(mainStr, unitStr) {
      if (mainStr + '|' + unitStr !== cur) layout = build(mainStr, unitStr);
      const toBox = (b) => ({ x: w / 2 + b.x, y: h / 2 - (b.y + b.h), w: b.w, h: b.h });
      return { main: toBox(layout.main), unit: toBox(layout.unit) };
    },
    render(t) {
      glows.forEach(([g, base]) => { g.material.opacity = base * (0.80 + 0.20 * Math.sin(2 * Math.PI * 2 * t)); });   // 2 Hz glow pulse
      grp.rotation.set(0.10 + 0.012 * Math.sin(t * 2.1), -0.22 + 0.055 * Math.sin(t * 1.9), 0);
      if (pts) {
        const p = pts.geometry.attributes.position;
        pdata.forEach((d, i) => {
          const a = d.a + t * d.sp;
          p.setXYZ(i, Math.cos(a) * d.rad * w * 0.52, Math.sin(a * 1.3 + d.ph) * d.rad * h * 0.52, d.z);
        });
        p.needsUpdate = true;
      }
      ins.render(cam);
    },
  };
}
