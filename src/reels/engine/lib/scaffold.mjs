// scaffold.mjs - pure generation of a first-draft spec from a finished timeline.json (chapters = segs, beats = caption units, events, headlines, themes, poses).
// The draft LINTS CLEAN on purpose (changes/min, light share, 8 poses, headline runs that match the caps) and renders at once with the scene template, so a
// reel starts as a walking skeleton and every chapter author replaces the hero of their beats. Used by new-reel.mjs; unit-tested.
// plain poses rotate by beat; a count_N pose is used only on a beat whose voice says the digit N (count_1..count_3 exist in the rig)
const PLAIN = ['point_viewer', 'thumbs_up', 'open_palms', 'wave', 'hand_on_chin', 'stop', 'rest', 'both_hands_up', 'point_up_left', 'hands_on_head'];
const MAX_SPAN = 3.4, EVENT_STEP = 1.3;
const r3 = (x) => +x.toFixed(3);

/** words of a caption unit that are spoken inside [a, b) */
const wordsIn = (u, a, b) => (u.words || []).filter((w) => w.t >= a - 1e-6 && w.t < b - 1e-6);

/** beat windows: one per caption unit (from 0.2 s before its first word), long ones split at a spoken word, one-word remainders merged back */
export function beatWindows(tl) {
  const units = [...tl.caps].sort((x, y) => x.words[0].t - y.words[0].t);
  const starts = units.map((u, i) => (i === 0 ? 0 : r3(Math.max(0, u.words[0].t - 0.2))));
  for (let i = 1; i < starts.length; i++) starts[i] = Math.max(starts[i], starts[i - 1] + 0.4);
  const out = [];
  units.forEach((u, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : tl.dur;
    let a = starts[i];
    while (end - a > MAX_SPAN) {
      const ws = wordsIn(u, a, end), mid = a + (end - a) / 2;
      const cand = ws.slice(2, -2).map((w) => r3(w.t - 0.2)).filter((t) => t > a + 1.2 && t < end - 1.2);
      if (!cand.length) break;
      const cut = cand.reduce((p, q) => (Math.abs(q - mid) < Math.abs(p - mid) ? q : p));
      out.push({ unit: u, a, b: cut }); a = cut;
    }
    out.push({ unit: u, a, b: r3(end) });
  });
  const merged = [];                                              // a window with fewer than 2 spoken words cannot carry a headline: absorb it into the previous beat
  for (const w of out) {
    if (wordsIn(w.unit, w.a, w.b).length < 2 && merged.length) merged[merged.length - 1].b = w.b; else merged.push({ ...w });
  }
  merged[0].a = 0; merged[merged.length - 1].b = tl.dur;
  return merged;
}

export function headlineFor(unit, a, b) {
  const ws = wordsIn(unit, a, b).slice(0, 6);
  const keyIdx = (() => { const d = ws.findIndex((w) => /\d/.test(w.w)); if (d >= 0) return d; let best = ws.length - 1; ws.forEach((w, i) => { if (w.w.length >= ws[best].w.length) best = i; }); return best; })();
  return { words: ws.map((w, i) => ({ w: w.w, t: w.t, ...(i === keyIdx ? { key: true } : {}), ...(ws.length >= 5 && i === 2 && keyIdx !== 2 ? { br: true } : {}) })) };
}

export function chapterAt(tl, t) {
  const segs = Object.entries(tl.segs || { main: [0, tl.dur] });
  return (segs.find(([, [a, b]]) => t >= a - 1e-6 && t < b - 1e-6) || segs[segs.length - 1])[0];
}

export function buildBeats(tl) {
  const wins = beatWindows(tl), count = {}; let light = 0, total = 0, prevTheme = 'paper'; const flips = [];
  return wins.map((w, i) => {
    const chap = chapterAt(tl, (w.a + w.b) / 2); count[chap] = (count[chap] || 0) + 1;
    const len = w.b - w.a;
    let theme = i > 0 && light / Math.max(total, 1e-9) > 0.66 ? 'dark' : 'paper';
    if (i > 0 && theme !== prevTheme && flips.length >= 3 && w.a - flips[flips.length - 3] <= 12.05) theme = prevTheme;      // never 4 flips inside 12 s (lint FLIPDENSITY)
    if (theme === 'paper') light += len; total += len;
    const events = []; for (let t = w.a + 1.1; t < w.b - 0.25; t += EVENT_STEP) events.push(r3(t));
    const id = `${chap}-${String(count[chap]).padStart(2, '0')}`;
    const flip = i > 0 && theme !== prevTheme; if (flip) flips.push(w.a); prevTheme = theme;
    const said = [...new Set(wordsIn(w.unit, w.a, w.b).map((x) => String(x.w)).filter((x) => /^[1-3]$/.test(x)).map(Number))];
    const pose = said.length === 1 ? `count_${said[0]}` : PLAIN[i % PLAIN.length];
    return { id, a: r3(w.a), b: r3(w.b), theme, ...(flip ? { in: { type: 'crossfade', dur: 0.2 } } : {}), scene: id, headline: headlineFor(w.unit, w.a, w.b), pose, events, params: { title: w.unit.text.slice(0, 48) } };
  });
}

export function buildSpec(tl, { title = 'new reel', audio = null, mouthVo = null } = {}) {
  const beats = buildBeats(tl), segs = Object.entries(tl.segs || { main: [0, tl.dur] });
  const chapters = segs.map(([id, [a, b]], i) => ({ id, a, b, label: `// ${String(i + 1).padStart(2, '0')} - ${id}` }));
  return {
    version: 1, title, fps: tl.fps || 30, duration: tl.dur, size: [1080, 1920],
    timeline: 'stage/timeline.json', sources: 'research/sources.md', derived: [],
    ...(audio ? { audio } : {}), mouth: { ...(mouthVo ? { vo: mouthVo } : {}), schedule: 'out/mouth.json' },
    lint: { strict: true },
    scenes: Object.fromEntries(beats.map((b) => [b.id, `scenes/${b.id}.js`])),
    chapters, counter: chapters.map((c, i) => ({ t: c.a, text: `PART ${i + 1}` })),
    motion: { drift: 1, parallax: 1, float: 1, glint: 1, bloom: 1, grain: 1 }, transition: { type: 'cut', dur: 0 },
    beats,
  };
}

/** every number spoken in the timeline, for the sources stub (the lint wants each number on screen sourced) */
export const spokenNumbers = (tl) => [...new Set(tl.caps.flatMap((u) => u.words.flatMap((w) => (String(w.w).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, '')))))];

export function chapterBrief(template, spec, chapter) {
  const bs = spec.beats.filter((b) => b.a >= chapter.a - 1e-6 && b.a < chapter.b - 1e-6);
  const lines = bs.map((b) => `- \`${b.id}\` [${b.a}-${b.b} s, ${b.theme}, pose ${b.pose}] headline "${b.headline.words.map((w) => w.w).join(' ')}"; events ${b.events.join(', ') || 'none'}`);
  return template.replaceAll('{{chapter}}', chapter.id).replaceAll('{{range}}', `${chapter.a}:${chapter.b}`).replaceAll('{{from}}', String(chapter.a)).replaceAll('{{to}}', String(chapter.b))
    .replaceAll('{{title}}', spec.title).replaceAll('{{beats}}', lines.join('\n'));
}
