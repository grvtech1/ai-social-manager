// hero3d.js - beat-0 HOOK template (v1.3): a lit 3D object fills the hero band (y 330-1200) and is already on screen in frame 0, the camera is moving by 0.3 s.
// Uses only what the page already has (engine/kit3d.js createInsert + lightRig + contactShadow + textGeo, engine/util.js): no page change, not in the cache key.
// The object lands in a 0.6 s PRE-ROLL before the beat starts (so frame 0 shows it settled), then the camera keeps a slow dolly + orbit (never a still 2 s),
// and every declared event gives the object ONE bounded pop (softPunch). Mark the beat `hero: true` and use theme "dark" (the 3D look; lint-v2 HOOK-HERO).
// params: { hero: "10x" (the extruded word / number: it must be in research/sources.md like any number on screen), color: "#FF6B35" }
// Rules: every pixel is a pure function of t (no Date, Math.random, timers, CSS animation); mark() the canvas; text on screen comes from the spec only.
import { THREE, createInsert, lightRig, contactShadow, loadFont, textGeo } from 'engine/kit3d.js';
import { el, mark, clamp, lerp, settle, easeInOut, softPunch } from 'engine/util.js';

const BAND = { x: 90, y: 330, w: 900, h: 870 };     // the hero band of BAR.heroBand [330, 1200], 90 px side margins
const PREROLL = 0.6;                                // s the landing runs before frame 0 (Stage HOOK_PREROLL)

export default {
  id: 'hero3d', theme: 'dark',
  async build(stage, ctx) {
    const events = (ctx.beat.events || []).map((e) => e - ctx.a);
    const word = String(ctx.params.hero || (ctx.beat.headline?.words || []).find((w) => w.key)?.w || 'AI').slice(0, 8);
    const cv = el('canvas', 'ins', `left:${BAND.x}px;top:${BAND.y}px;`, stage);
    mark(cv, 'hero3d', 'free');
    const ins = createInsert(cv, BAND.w, BAND.h, { envIntensity: 0.6, exposure: 1.05 });
    const cam = new THREE.PerspectiveCamera(30, BAND.w / BAND.h, 5, 8000);
    lightRig(ins.scene, { dark: ctx.theme === 'dark', key: 2.2 });
    await loadFont();
    // the hero: an extruded, bevelled word on a rounded plinth (kit builders, never a flat slab)
    const g = textGeo(word, 150, 60, 7);
    const mat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(String(ctx.params.color || '#FF6B35')), metalness: 0.15, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.25 });
    const text = new THREE.Mesh(g.geo, mat);
    text.position.set(-g.w / 2, 0, 0);
    const hero = new THREE.Group();
    hero.add(text);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(g.w * 0.62, g.w * 0.66, 34, 96, 1), new THREE.MeshPhysicalMaterial({ color: 0x1d1f27, metalness: 0.4, roughness: 0.45, clearcoat: 0.6 }));
    plinth.position.y = -24;
    hero.add(plinth);
    const shadow = contactShadow(g.w * 1.7, g.w * 0.7, 0.4);
    shadow.position.y = -42;
    hero.add(shadow);
    ins.scene.add(hero);
    // camera distance from the object's width: the hero spans ~60-70 % of the frame width at rest (aipop-3d section 5), whatever the word length
    const fit = Math.max(g.w * 1.3, g.capH * 2.4);
    const dist = fit / (2 * Math.tan((30 * Math.PI) / 360));
    return {
      layers: 1,
      update(t) {
        const tp = t + PREROLL;                                            // pre-rolled time: the landing is over before frame 0
        const land = settle(tp, 0, 0.5);
        const k = events.findIndex((e, i) => t >= e && (i === events.length - 1 || t < events[i + 1]));
        const p = softPunch(t, k >= 0 ? events[k] : -9);
        hero.position.y = lerp(-220, g.capH * -0.35, land) - p.dy * 2;
        hero.scale.setScalar(lerp(0.82, 1, land) * p.s);
        // camera: a dolly + orbit that is already moving at frame 0 and never stops (ends slower), always looking at the origin (keeps the kit drift consistent)
        const u = easeInOut(clamp(tp / (PREROLL + 2.4)));
        const az = lerp(-0.42, 0.18, u) + 0.05 * Math.sin(0.6 * t);
        const elev = lerp(0.30, 0.16, u);
        const d = lerp(dist * 1.18, dist, u);
        cam.position.set(Math.sin(az) * Math.cos(elev) * d, Math.sin(elev) * d, Math.cos(az) * Math.cos(elev) * d);
        cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
        ins.render(cam);
      },
    };
  },
};
