// lint-v11.mjs - authoring-quality rules found by the jury on a finished 81 s reel (4 Nov 2026). Pre-render, seconds, no browser.
//   lintV11(S, { range, strict }) -> { errors, warnings }
// Every rule is a WARNING by default (they are judgement calls and the jury's list had false positives); with strict (spec.lint.strict or --strict) they are
// errors. A beat can waive a rule it has a reason for: beat.lintOk = ["PAYOFF", ...]. Codes:
//   PAYOFF      the beat says numbers / units but its headline carries none of them (the payoff word must be on the screen headline)
//   STALEHEAD   the headline stays up on words said > 1.8 s before the beat's last spoken word
//   NAMEDSRC    a source named in spec.namedSources is spoken in the beat but missing from its headline
//   CHIPSPOIL   a fact chip shows a number before it is spoken (give the chip `at`, the time the number is said)
//   THEMEFLIP   paper <-> dark on a hard cut (one-frame luma flip) without `hard: true`; FLIPDENSITY: >= 4 theme flips inside 12 s
//   POSECOUNT   a count_N pose where the beat shows or says other numbers 1-5 (or declares count != N)
//   RAMP        a counter ramp > 0.6 s: its intermediate numbers are readable and unsourced
// The probe rules (HEROEMPTY, PROPREV) need the browser: lib/probe.mjs.
const UNITS = new Set(['guna', 'doguni', 'teguni', 'gigawatt', 'megawatt', 'terawatt', 'kilowatt', 'watt-hour', 'watt', 'crore', 'lakh', 'hazaar', 'million', 'billion', 'trillion', 'percent', 'prashat']);
const norm = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}.,-]/gu, '').replace(/^[.,-]+|[.,-]+$/g, '');
const digits = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((t) => t.replace(/,/g, ''));
const isNum = (w) => /\d/.test(w);

function spokenIn(timeline, a, b) {
  const out = [];
  for (const u of timeline?.caps || []) for (const w of u.words || []) if (w.t >= a - 0.02 && w.t < b) out.push({ w: norm(w.w), t: w.t, raw: w.w });
  return out;
}

export function lintV11(S, { range = null, strict = false } = {}) {
  const res = { errors: [], warnings: [] };
  const sev = strict || S.raw.lint?.strict ? res.errors : res.warnings;
  const beatsAll = S.raw.beats || [], timeline = S.timeline;
  const [r0, r1] = range || [0, Infinity];
  const add = (code, msg, b) => { if (!(b?.lintOk || []).includes(code)) sev.push({ code, msg, ...(b ? { beat: b.id } : {}) }); };
  const inRange = (b) => b.b > r0 + 1e-9 && b.a < r1 - 1e-9;
  const defTrans = S.raw.transition?.type || 'cut';

  beatsAll.forEach((b, i) => {
    if (!inRange(b)) return;
    const spoken = spokenIn(timeline, b.a, b.b), hw = b.headline?.words || [], hwNorm = hw.map((x) => norm(x.w));
    // PAYOFF
    const payoff = spoken.filter((x) => isNum(x.w) || UNITS.has(x.w) || (S.raw.payoffWords || []).includes(x.w));
    const declared = new Set((b.spokenOnly || []).map(norm));
    const hasPay = hwNorm.some((h) => isNum(h) || UNITS.has(h) || (S.raw.payoffWords || []).includes(h) || payoff.some((p) => p.w === h));
    const open = payoff.filter((p) => !declared.has(p.w));
    if (open.length && !hasPay) add('PAYOFF', `beat ${b.id}: says ${[...new Set(open.map((p) => p.raw))].slice(0, 4).join(', ')} but its headline ("${hw.map((x) => x.w).join(' ')}") has none of them: put the payoff word in the headline (or list it in beat.spokenOnly)`, b);
    // STALEHEAD
    if (b.b - b.a >= 2.5 && spoken.length && hw.length) {
      const gap = spoken[spoken.length - 1].t - hw[hw.length - 1].t;
      if (gap > 1.8) add('STALEHEAD', `beat ${b.id}: the headline's last word is said at ${hw[hw.length - 1].t.toFixed(2)} s but the voice goes on until ${spoken[spoken.length - 1].t.toFixed(2)} s (${gap.toFixed(1)} s on a stale headline): split the beat or move the headline`, b);
    }
    // NAMEDSRC
    const said = spoken.map((x) => x.w).join(' '), headText = hwNorm.join(' ');
    (S.raw.namedSources || []).forEach((name) => {
      const n = String(name).split(/\s+/).map(norm).join(' ');
      if (said.includes(n) && !headText.includes(n)) add('NAMEDSRC', `beat ${b.id}: "${name}" is spoken but never appears in the headline`, b);
    });
    // CHIPSPOIL
    (b.chips || []).forEach((c, k) => {
      const shown = typeof c.at === 'number' ? c.at : b.a;
      for (const n of digits(c.v || '').filter((d) => d.length > 1 || d.includes('.'))) {
        const hit = (timeline?.caps || []).flatMap((u) => u.words || []).find((w) => w.t >= b.a - 0.5 && w.t <= b.b + 4 && digits(w.w).includes(n));
        if (hit && shown < hit.t - 0.3 - 1e-6) { add('CHIPSPOIL', `beat ${b.id}: chip ${k} shows "${c.v}" ${(hit.t - shown).toFixed(1)} s before "${n}" is spoken (${hit.t.toFixed(2)} s): add chip.at = ${hit.t.toFixed(2)}`, b); break; }
      }
    });
    // THEMEFLIP
    if (i > 0 && beatsAll[i - 1].theme !== b.theme && (b.in?.type ?? defTrans) === 'cut' && !b.hard) {
      add('THEMEFLIP', `beat ${b.id}: ${beatsAll[i - 1].theme} -> ${b.theme} on a hard cut flips the whole frame's luma in one frame: use in {type:"crossfade", dur:0.2} or declare hard:true`, b);
    }
    // POSECOUNT
    const m = /^count_(\d)$/.exec(b.pose || '');
    if (m) {
      const N = +m[1];
      if (b.count !== undefined && b.count !== N) add('POSECOUNT', `beat ${b.id}: pose ${b.pose} shows ${N} fingers but beat.count is ${b.count}`, b);
      else if (b.count === undefined) {
        const seen = [...new Set([...spoken.map((x) => x.w), ...(b.chips || []).map((c) => c.v || '')].flatMap((x) => digits(x)).filter((d) => /^[1-5]$/.test(d)).map(Number))];
        if (seen.length && !seen.includes(N)) add('POSECOUNT', `beat ${b.id}: pose ${b.pose} (${N} fingers) but the beat says/shows ${seen.join(', ')}: pick the matching count pose or declare count:${N}`, b);
      }
    }
  });
  // FLIPDENSITY
  const flips = beatsAll.filter((b, i) => i > 0 && beatsAll[i - 1].theme !== b.theme).map((b) => b.a);
  for (let i = 0; i + 3 < flips.length; i++) {
    if (flips[i + 3] - flips[i] <= 12 && flips[i + 3] > r0 && flips[i] < r1) { add('FLIPDENSITY', `4 paper/dark flips within ${(flips[i + 3] - flips[i]).toFixed(1)} s from ${flips[i].toFixed(1)} s: merge or lengthen beats`, null); break; }
  }
  // RAMP
  (S.raw.counter || []).forEach((c) => {
    if (c.t1 !== undefined && c.t1 - c.t > 0.6 && c.ramp !== 'ok' && c.t < r1 && c.t1 > r0) add('RAMP', `counter ramp ${c.from} -> ${c.to} lasts ${(c.t1 - c.t).toFixed(2)} s: the intermediate numbers are readable and not in the sources; shorten to <= 0.5 s or set ramp:"ok"`, null);
  });
  return res;
}
