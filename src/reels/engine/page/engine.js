// engine.js - the scheduler. Boots the spec, builds one layer per beat on demand, and exposes
//   window.__seek(t)    async; puts the whole page in the state of time t (a pure function of t and the spec, any call order)
//   window.__report()   boxes / headline lines / presenter plan / tracker of the front beat at the last seek (gate input)
// Scene module contract (see README): export default { id, theme?, async build(stage, ctx) -> { update(tLocal, f), report?(), layers?, dispose? } }.
import { el, clamp, popIn } from './util.js';
import { roughFilter, factChip } from './props.js';
import { buildStrip, buildHeadline, chapterAt, counterAt } from './overlay.js';
import { buildTracker } from './tracker.js';
import { mountPresenter } from './presenter.js';
import { mountReactProps } from './reactprops.js';
import { attachFloor, applyFloor, grainFrames, grainIndex } from './motion.js';
import { loadFont, gl, disposeRenderers } from './kit3d.js';
import placeholder from './placeholder.js';

const q = new URLSearchParams(location.search);
const HIDE = (q.get('hide') || '').split(',').filter(Boolean);
const HIDE_CSS = { pres: '#presenter', head: '.headline', trk: '#tracker', strip: '#strip', grain: '.grain', stage: '.stage,.chips' };
const root = document.getElementById('root');

const fetchJson = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.json(); };
const expandMouth = (m) => { const a = new Array(m.frames).fill(0); for (const [f0, n, idx] of m.runs) a.fill(idx, f0, Math.min(f0 + n, m.frames)); return a; };

function beatIndexAt(beats, t) {
  for (let i = 0; i < beats.length; i++) if (t >= beats[i].a - 1e-9 && (t < beats[i].b - 1e-9 || (i === beats.length - 1 && t <= beats[i].b + 1e-9))) return i;
  return beats.length - 1;
}

// smallest font size among the element and its descendants that carry text (a chip's text lives in child spans)
function minFont(e) {
  let m = Infinity;
  const walk = (n) => {
    if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) m = Math.min(m, parseFloat(getComputedStyle(n).fontSize));
    [...n.children].forEach(walk);
  };
  walk(e);
  return Number.isFinite(m) ? m : parseFloat(getComputedStyle(e).fontSize);
}

async function boot() {
  const spec = await fetchJson('/spec.json');
  const mouthJson = await fetch('/mouth.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (HIDE.length) { const st = document.createElement('style'); st.textContent = HIDE.map((h) => `${HIDE_CSS[h]}{visibility:hidden !important}`).join('\n'); document.head.appendChild(st); }
  await Promise.all(['700 80px "Inter"', '800 60px "Inter"', '600 30px "Inter"', '400 24px "Inter"', 'italic 98px "Serif"', '400 24px "Mono"', '700 24px "Mono"'].map((f) => document.fonts.load(f)));
  await loadFont();
  // font warm-up. NOTE: document.fonts.load('... Serif') with the family UNQUOTED means the generic serif and loads nothing (that blanked the key word
  // on the first frame of a beat), so every family is quoted. The warm-up paints each face once as a safety net.
  // session.mjs paints this once (throw-away screenshot) and then removes it.
  const warm = el('div', '', 'position:absolute;left:0;top:0;opacity:0.02;font-size:20px;white-space:nowrap;pointer-events:none;', root,
    ['400 Inter', '600 Inter', '700 Inter', '800 Inter', 'italic 400 Serif', '400 Mono', '700 Mono'].map((f) => `<span style="font:${f.replace(/ (Inter|Serif|Mono)$/, ' 20px &quot;$1&quot;')}">Aa Gg 0123 // ? ~ % . ,</span>`).join(' '));
  window.__fontwarm = warm;
  roughFilter(root);
  const { fps } = spec;
  const stripSet = buildStrip();
  const trkHost = document.getElementById('tracker');
  const trk = spec.tracker ? buildTracker(root, trkHost, spec.tracker) : null;
  if (!trk) trkHost.style.display = 'none';

  const mouth = mouthJson ? expandMouth(mouthJson) : new Array(Math.ceil(spec.duration * fps) + 30).fill(0);
  spec.beats.forEach((b) => { if (b.mouth !== 'schedule') mouth.fill(b.mouth === 'small' ? 2 : 0, Math.floor(b.a * fps), Math.ceil(b.b * fps)); });
  window.__poseFade = spec.poseFade ?? 0;                                  // read by the served rig (lib/rigpatch.mjs)
  if (spec.idle != null) window.__idle = spec.idle;                         // v1.3b opt-in presenter.idle: breathing + sway scale, read by the served rig
  const pres = await mountPresenter({ poses: spec.poses, mouth, blinks: spec.blinks, fps });
  const rprops = spec.props ? mountReactProps(root, spec.props) : null;    // v1.3b opt-in presenter.props: reaction props (page/reactprops.js)
  const springPop = !!spec.motion && spec.motion.chipPop === 'spring';     // v1.3b opt-in motion.chipPop: "spring" (at-chips pop on popIn)

  const sceneCache = new Map();
  const sceneModule = async (id) => {
    if (id === '_placeholder') return placeholder;
    if (!sceneCache.has(id)) {
      if (!spec.scenes[id]) throw new Error(`unknown scene "${id}"`);
      sceneCache.set(id, (await import(spec.scenes[id])).default);
    }
    return sceneCache.get(id);
  };
  const motionCfg = (b) => {
    if (q.get('motion') === 'off' || spec.motion === false) return null;
    const { chipPop, ...m } = { ...spec.motion, ...(b.motion || {}) };      // chipPop is not a floor part (v1.3b): it must not switch the floor on
    return Object.values(m).some(Boolean) ? { drift: !!m.drift, parallax: !!m.parallax, float: !!m.float, glint: !!m.glint, bloom: !!m.bloom, grain: !!m.grain } : null;
  };

  const built = new Map();
  async function ensure(i) {
    if (built.has(i)) return built.get(i);
    const b = spec.beats[i], mod = await sceneModule(b.scene);
    const layer = el('div', `beat ${b.theme}`, 'z-index:5;', root);
    layer.dataset.beat = b.id;
    const grain = el('canvas', 'grain', '', layer); grain.width = 540; grain.height = 960;
    const stage = el('div', 'stage', '', layer);
    const chipsHost = el('div', 'chips', 'position:absolute;left:0;top:0;width:1080px;height:1920px;z-index:12;pointer-events:none;', layer);
    const headEl = el('div', 'headline', '', layer);
    gl.current = [];
    let sc, renderers;
    try {
      const ctx = { beat: b, params: b.params || {}, ev: spec.events, a: b.a, b: b.b, dur: b.b - b.a, theme: b.theme, fps, plan: pres.plan(b.pose), presenter: pres };
      sc = await mod.build(stage, ctx);
    } finally { renderers = gl.current; gl.current = null; }
    if (mod.theme && mod.theme !== b.theme) console.warn(`beat ${b.id}: scene ${b.scene} was designed for ${mod.theme}, the spec says ${b.theme}`);
    const chips = b.chips || [];
    // a chip with `at` (absolute seconds) stays hidden until that time and pops in (so a number is not on screen before it is spoken); no `at` = from the beat start
    const chipEls = chips.map((c, k) => ({ e: factChip(chipsHost, { x: 36, y: 1372 - (chips.length - k) * 80 - (c.tall ? 24 : 0), v: c.v, s: c.s, gold: c.gold, name: `fact-${k}` }), at: typeof c.at === 'number' ? c.at : null }));
    const head = buildHeadline(headEl, b.headline.words);
    const cfg = motionCfg(b);
    const o = { i, b, layer, chipEls, grainCtx: grain.getContext('2d'), gi: -1, stage, head, sc, upd: (sc && sc.update) || mod.update, cfg, renderers,
      floor: cfg ? attachFloor(layer, stage, b.theme, cfg) : null };
    built.set(i, o);
    return o;
  }
  function dispose(i) {
    const o = built.get(i);
    try { if (o.sc && o.sc.dispose) o.sc.dispose(); } finally { disposeRenderers(o.renderers); o.layer.remove(); built.delete(i); }
  }

  let lastT = 0, front = 0;
  async function seek(t) {
    t = clamp(t, 0, spec.duration);
    const i = beatIndexAt(spec.beats, t), b = spec.beats[i], tr = b.in, tin = t - b.a;
    const blend = i > 0 && tr.type !== 'cut' && tr.dur > 0 && tin < tr.dur;
    const need = blend ? [i - 1, i] : [i];
    for (const k of need) await ensure(k);
    for (const k of [...built.keys()]) if (!need.includes(k)) dispose(k);
    need.forEach((k) => { const l = built.get(k).layer; l.style.zIndex = k === i ? 6 : 5; l.style.opacity = ''; l.style.clipPath = ''; });
    if (blend) {
      const u = clamp(tin / tr.dur), e = u * u * (3 - 2 * u), l = built.get(i).layer;
      if (tr.type === 'crossfade') l.style.opacity = e.toFixed(3); else l.style.clipPath = `inset(0 ${((1 - e) * 100).toFixed(2)}% 0 0)`;
    }
    if (root.className !== b.theme) root.className = b.theme;
    stripSet(chapterAt(spec.chapters, t).label, counterAt(spec.counter, t));
    for (const k of need) {
      const o = built.get(k), dur = o.b.b - o.b.a, tl = t - o.b.a;
      gl.floor = o.floor ? applyFloor(o.floor, tl, dur, t) : null;
      o.head(t);
      o.chipEls.forEach((c) => { if (c.at === null) return;
        if (springPop) { const s = t - c.at; c.e.style.opacity = clamp(s / 0.1).toFixed(3); c.e.style.transform = `scale(${popIn(s).toFixed(3)})`; c.e.style.transformOrigin = '0 50%'; return; }
        const u = clamp((t - c.at) / 0.18); c.e.style.opacity = u.toFixed(3); c.e.style.transform = `scale(${(0.9 + 0.1 * u).toFixed(3)})`; c.e.style.transformOrigin = '0 50%'; });
      if (o.upd) o.upd(tl, { t, dur, a: o.b.a, b: o.b.b, u: clamp(tl / dur), ev: spec.events });
      const gi = grainIndex(t, o.cfg && o.cfg.grain);
      if (gi !== o.gi) { o.grainCtx.putImageData(grainFrames(o.b.theme === 'dark')[gi], 0, 0); o.gi = gi; }
    }
    gl.floor = null;
    if (trk) { trk(t); trkHost.style.display = b.tracker === false ? 'none' : ''; }
    pres.render(t);
    if (rprops) rprops.render(t);
    lastT = t; front = i;
    return b.id;
  }

  window.__seek = seek;
  window.__engine = { spec, built, pres };
  window.__report = () => {
    const o = built.get(front), b = o.b, t = lastT, boxes = [];
    document.querySelectorAll('[data-box]').forEach((e) => {
      const lay = e.closest('.beat');
      if (lay && lay !== o.layer) return;
      const r = e.getBoundingClientRect(), cs = getComputedStyle(e), kind = e.dataset.kind;
      boxes.push({ name: e.dataset.box, kind, x: r.left, y: r.top, w: r.width, h: r.height, font: minFont(e), text: (e.textContent || '').slice(0, 48),
        vis: cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0,
        ovf: kind === 'text' && e.dataset.box !== 'headline' && (e.scrollWidth > e.clientWidth + 6 || e.scrollHeight > e.clientHeight + 6) });
    });
    return { id: b.id, scene: b.scene, time: t, theme: b.theme, headline: b.headline.words.map((w) => w.w).join(' '), headlineLines: o.head.lines(),
      presenter: pres.planAt(t), tracker: trk ? trk.state(t) : null, pose: pres.poseAt(t), mouth: mouth[Math.min(mouth.length - 1, Math.round(t * fps))],
      chips: (b.chips || []).map((c) => c.v), boxes, extra: o.sc && o.sc.report ? o.sc.report() : [], layers: (o.sc && o.sc.layers) || 0 };
  };
  window.__ready = true;
}

boot().catch((e) => {
  window.__error = String((e && e.stack) || e);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:absolute;left:20px;top:300px;z-index:999;background:#fff;color:#900;font:20px monospace;white-space:pre-wrap;width:1000px">${window.__error}</pre>`);
  window.__ready = true;
});
