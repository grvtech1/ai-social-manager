// core/beats.js - word times + chapters -> headline phrases + a shot (beat) list; plus the event-gap lint.
// Pure (browser + node). Words: [{w, t, d?, key?}] (t = spoken start in seconds, key = the accent word).

const PUNCT_END = /[.!?,;:]["')\]]?$/;
export const clean = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// add duration (to the next word, capped), index and a clean form; never mutates the input
export function normalizeWords(words, dur = Infinity) {
  const sorted = [...words].sort((a, b) => a.t - b.t);
  return sorted.map((w, i) => {
    const next = i + 1 < sorted.length ? sorted[i + 1].t : Math.min(dur, w.t + 0.6);
    const d = w.d != null ? w.d : Math.max(0.12, Math.min(0.6, next - w.t - 0.02));
    return { ...w, i, d, c: clean(w.w) };
  });
}

// headline phrases: split on sentence/clause punctuation, a pause > gapS, a chapter start, or maxWords
// (DEEP-ANALYSIS change 8: screens of <= 6 words, a new screen every 1.2-1.8 s -> maxDur splits long screens)
export function phrases(words, chapters = [], { maxWords = 6, gapS = 0.45, maxDur = 1.8 } = {}) {
  const cuts = new Set(chapters.map((c) => c.t));
  const out = [];
  let cur = [];
  const flush = () => { if (cur.length) out.push(cur); cur = []; };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const chapterStart = prev && [...cuts].some((ct) => prev.t < ct && w.t >= ct);
    const pause = prev && w.t - (prev.t + prev.d) > gapS;
    // a screen that runs long splits, unless this word ends the sentence (no one-word orphan screen like "list.")
    const long = cur.length && w.t + w.d - cur[0].t > maxDur && !(PUNCT_END.test(w.w) && cur.length < maxWords);
    if (cur.length && (chapterStart || pause || long || cur.length >= maxWords)) flush();
    cur.push(w);
    if (PUNCT_END.test(w.w)) flush();
  });
  flush();
  return out.map((ws, k) => ({
    k, words: ws, t0: ws[0].t, t1: ws[ws.length - 1].t + ws[ws.length - 1].d,
  }));
}

// caption stats for the gate: words per screen, interval between screens, share of screens with an accent word
export function captionStats(ph) {
  const iv = ph.slice(1).map((p, i) => p.t0 - ph[i].t0).sort((a, b) => a - b);
  const q = (k) => (iv.length ? iv[Math.min(iv.length - 1, Math.floor(k * iv.length))] : 0);
  const accent = ph.filter((p) => p.words.some((w) => w.key)).length;
  return {
    screens: ph.length, maxWords: Math.max(...ph.map((p) => p.words.length)),
    meanWords: +(ph.reduce((s, p) => s + p.words.length, 0) / ph.length).toFixed(2),
    medianInterval: +q(0.5).toFixed(2), p90Interval: +q(0.9).toFixed(2), accentShare: +(accent / ph.length).toFixed(2),
  };
}

// anti-sameness / effort (P2.5): no move twice in a row, no move more than maxUses times, a per-reel accent colour,
// and at least one hero shot (hero:true on a cursor demo or a shot with a custom prop: custom:true)
export const HERO_MOVES = Object.freeze(['cursordemo']);
export function effort(shots, accent, { maxUses = 3 } = {}) {
  const moves = shots.map((s) => s.move).filter((m) => m !== 'cta');
  const backToBack = moves.filter((m, i) => i > 0 && m === moves[i - 1]);
  const uses = moves.reduce((acc, m) => ({ ...acc, [m]: (acc[m] || 0) + 1 }), {});
  const overused = Object.entries(uses).filter(([, n]) => n > maxUses).map(([m, n]) => `${m} x${n}`);
  const heroes = shots.filter((s) => s.hero && (HERO_MOVES.includes(s.move) || s.custom)).map((s) => s.move);
  const accentOk = typeof accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(accent);
  const problems = [
    ...backToBack.map((m) => `${m} used back to back`), ...overused.map((x) => `${x} (max ${maxUses})`),
    ...(accentOk ? [] : ['no accent colour (config.accent "#rrggbb")']), ...(heroes.length ? [] : ['no hero shot (hero:true on a cursordemo or custom:true shot)']),
  ];
  return { ok: problems.length === 0, problems, uses, heroes, accent: accentOk ? accent : null, distinctMoves: Object.keys(uses).length };
}

// resolve an anchor: number = seconds; "word" = next literal match at/after fromIndex; "word#2" = 2nd match from there
export function resolveAnchor(words, anchor, fromIndex = 0) {
  if (typeof anchor === 'number') return { i: fromIndex, t: anchor, word: null };
  const [raw, nth] = String(anchor).split('#');
  const want = clean(raw);
  let left = nth ? Number(nth) : 1;
  for (let i = fromIndex; i < words.length; i++) {
    if (words[i].c === want && --left === 0) return { i, t: words[i].t, word: words[i].w };
  }
  throw new Error(`anchor word "${anchor}" not found after word ${fromIndex}`);
}

// shots from the config: each shot.at is a literal word anchor (or seconds); a shot runs until the next one starts
export function buildShots(shots, words, dur) {
  let from = 0;
  const resolved = shots.map((s) => {
    const r = resolveAnchor(words, s.at, from);
    if (typeof s.at !== 'number') from = r.i + 1;
    return { ...s, t0: Math.max(0, r.t + (s.lead != null ? -s.lead : -0.06)), anchorWord: r.word };
  });
  return resolved.map((s, i) => ({ ...s, t1: i + 1 < resolved.length ? resolved[i + 1].t0 : dur, idx: i }));
}

// chapter at time t (chapters sorted by t)
export function chapterAt(chapters, t) {
  let c = chapters[0];
  for (const ch of chapters) if (t >= ch.t) c = ch;
  return c;
}

// ── retention lint (R3-B) ──
// The story beats that keep people past 3 s (DEEP-ANALYSIS A6: claim 0-1.5 s, proof 2-5 s, re-hook ~5.3 s, numbered
// items with a theme flip every ~8-10 s, CTA only at the end). WARNINGS (never block a render): each row carries the
// exact timecode and the fix. Shots may be flagged proof:true / payoff:true / rehook:true; hero:true counts as proof,
// reveal:true as payoff; tracker steps count as re-hooks (the numbered tracker).
export const RETENTION_BAR = Object.freeze({ proof: 5, rehookFrom: 6, rehookTo: 10, payoffShare: 0.5, flipEvery: 12, ctaShare: 0.85 });
export const PROOF_MOVES = Object.freeze(['cursordemo', 'pushin', 'swipe']);
export const REHOOK_PHRASES = Object.freeze(['dekho kaise', 'lekin asli baat', 'asli baat', 'ab dekho', 'par ruko', 'ruko',
  'but here', 'heres how', 'here is how', 'let me show', 'watch this', 'now how', 'how does it', 'suno']);
const tc = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

// first time a phrase (clean word sequence) is said inside [a, b]: {t, phrase} or null
export function findPhrase(words, list, a = 0, b = Infinity) {
  const seqs = list.map((p) => p.split(/\s+/).map(clean).filter(Boolean));
  for (let i = 0; i < words.length; i++) {
    if (words[i].t < a || words[i].t > b) continue;
    for (const s of seqs) if (s.every((w, k) => words[i + k] && words[i + k].c === w)) return { t: words[i].t, phrase: s.join(' ') };
  }
  return null;
}

// ctx: {words (normalized), shots (t0, move, flags), chapters [{t}], dur, steps [t] (tracker step times), rehooks [extra phrases]}
export function lintRetention({ words, shots, chapters, dur, steps = [], rehooks = [] }) {
  const B = RETENTION_BAR, rows = [];
  const add = (name, ok, value, bar, fix) => rows.push({ name, ok, value, bar, fix: ok ? '' : fix });
  const body = shots.filter((s) => s.move !== 'cta');
  const proof = body.find((s) => s.proof || s.hero || PROOF_MOVES.includes(s.move));
  add('proof by 5 s', !!proof && proof.t0 <= B.proof, proof ? `${proof.move} @ ${tc(proof.t0)}` : 'none', `a proof/example shot starts <= ${tc(B.proof)}`,
    proof ? `move the ${proof.move} shot (or flag an earlier shot proof:true and show a real result) to start before ${tc(B.proof)}; say the example right after the hook`
      : 'add a proof/example shot (cursordemo / pushin on a real screenshot, or proof:true on a shot showing the result) before 0:05.00');
  const said = findPhrase(words, [...REHOOK_PHRASES, ...rehooks], B.rehookFrom, B.rehookTo);
  const step = steps.find((t) => t >= B.rehookFrom && t <= B.rehookTo);
  const flagged = shots.find((s) => s.rehook && s.t0 >= B.rehookFrom && s.t0 <= B.rehookTo);
  const re = said ? `"${said.phrase}" @ ${tc(said.t)}` : step != null ? `tracker step @ ${tc(step)}` : flagged ? `rehook shot @ ${tc(flagged.t0)}` : 'none';
  add('re-hook 6-10 s', !!(said || step != null || flagged), re, `a re-hook ("dekho kaise", "lekin asli baat", a tracker step) in ${tc(B.rehookFrom)}-${tc(B.rehookTo)}`,
    `say a re-hook line ("dekho kaise", "lekin asli baat") between ${tc(B.rehookFrom)} and ${tc(B.rehookTo)}, or start the numbered tracker there (step:true on a shot)`);
  const payoff = shots.find((s) => s.payoff || s.reveal);
  const half = dur * B.payoffShare;
  add('payoff before 50%', !!payoff && payoff.t0 < half, payoff ? `${payoff.move} @ ${tc(payoff.t0)}` : 'none', `payoff/reveal shot starts < ${tc(half)} (50%)`,
    payoff ? `bring the payoff forward: start the ${payoff.move} shot before ${tc(half)} and use the second half for the steps/detail`
      : `flag the shot that delivers the promise payoff:true (or reveal:true) and place it before ${tc(half)}`);
  const starts = [...chapters.map((c) => c.t), dur].sort((x, y) => x - y);
  const long = starts.slice(1).map((t, i) => [starts[i], t]).filter(([x, y]) => y - x > B.flipEvery);
  add('theme flip every 12 s', long.length === 0, long.length ? long.map(([x, y]) => `${tc(x)}-${tc(y)} (${(y - x).toFixed(1)} s)`).join(', ') : `max ${Math.max(...starts.slice(1).map((t, i) => t - starts[i])).toFixed(1)} s`,
    `a chapter/theme flip at least every ${B.flipEvery} s`, long.length ? `add a chapter (chapter: {theme, kicker} on a shot) inside ${long.map(([x, y]) => `${tc(x)}-${tc(y)}`).join(', ')}` : '');
  const ctaAt = dur * B.ctaShare;
  const earlyCta = shots.filter((s) => s.move === 'cta' && s.t0 < ctaAt).map((s) => `CTA shot @ ${tc(s.t0)}`);
  const ask = words.find((w) => w.t < ctaAt && /^(comment|subscribe)$/.test(w.c));
  if (ask) earlyCta.push(`"${ask.w}" said @ ${tc(ask.t)}`);
  add('CTA only in last 15%', earlyCta.length === 0, earlyCta.length ? earlyCta.join(', ') : 'ok', `CTA starts >= ${tc(ctaAt)} (85%)`,
    `start the CTA (and the word "comment") at or after ${tc(ctaAt)}: shorten the CTA line or end the reel sooner (dur)`);
  return { ok: rows.every((r) => r.ok), warnOnly: true, rows };
}

// stage pace lint (DEEP-ANALYSIS change 1): the largest stretch of [0, dur] with no stage event and no continuous move
// (spans = [a, b] windows where a move visibly runs: typing, filling, flipping, a transition). Camera drift never counts.
export const MAX_STAGE_GAP = 0.6;
export function lintEvents(events, dur, maxGap = MAX_STAGE_GAP, spans = []) {
  const iv = [
    ...events.map((e) => [e.t, e.t]),
    ...spans.map(([a, b]) => [Math.max(0, a), Math.min(dur, b)]),
  ].filter(([a, b]) => b >= 0 && a <= dur && b >= a).sort((x, y) => x[0] - y[0]);
  let reach = 0, worst = { gap: 0, a: 0, b: 0 };
  const over = [];
  const gapTo = (a) => {
    const g = a - reach;
    if (g > worst.gap) worst = { gap: g, a: reach, b: a };
    if (g > maxGap + 1e-6) over.push({ a: +reach.toFixed(3), b: +a.toFixed(3), gap: +g.toFixed(3) });
  };
  for (const [a, b] of iv) { if (a > reach) gapTo(a); reach = Math.max(reach, b); }
  if (dur > reach) gapTo(dur);
  return { ok: over.length === 0, maxGap: +worst.gap.toFixed(3), at: [+worst.a.toFixed(3), +worst.b.toFixed(3)], over, n: events.length, bar: maxGap };
}
