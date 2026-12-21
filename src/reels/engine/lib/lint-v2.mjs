// lint-v2.mjs - the v1.3 spec rules (pre-render, seconds, no browser): HOOK, RETENTION and SPEC PACE, ported from Stage (vendor-stage/core/hook.js lintHook,
// core/beats.js lintRetention + lintEvents) onto the R3 spec model (absolute beats, events, poseEvents, tracker slots, timeline.json caps).
//   lintV2(S, { mode }) -> { mode, rows: [{group, code, ok, sev, value, bar, fix, beat?}], errors, warnings }
// mode 'v2'   (spec lint.profile "v2"): HOOK rows that fail are errors; RETENTION and SPEC PACE rows stay warnings (plan P1.3 verify line, decision D4).
// mode 'warn' (lint-spec --v2 without the profile): every failing row is a warning.
// A beat may waive a rule with lintOk: ["HOOK-WORDS", ...]. Beat flags read here: hero, proof, rehook, payoff, reveal, cta (booleans, lib/sanitize-v13.mjs).
// The promise word is spec.lint.promise, else the first spec.payoffWords entry said in the reel.
import { BAR_V2 } from '../bar-v2.mjs';
import { resolveSlots, specDuration } from './spec.mjs';

const H = BAR_V2.hook, R = BAR_V2.retention;
export const clean = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// re-hook lines (Stage core/beats.js REHOOK_PHRASES, snapshot 18 Nov 2026)
export const REHOOK_PHRASES = Object.freeze(['dekho kaise', 'lekin asli baat', 'asli baat', 'ab dekho', 'par ruko', 'ruko',
  'but here', 'heres how', 'here is how', 'let me show', 'watch this', 'now how', 'how does it', 'suno']);
const tc = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const f2 = (x) => `${x.toFixed(2)} s`;

/** every spoken word of the timeline, in time order: [{t, w, c}] */
export function spokenWords(timeline) {
  const out = [];
  for (const u of timeline?.caps || []) for (const w of u.words || []) if (typeof w.t === 'number') out.push({ t: w.t, w: String(w.w), c: clean(w.w) });
  return out.sort((x, y) => x.t - y.t);
}

/** first time a phrase (a clean word sequence) is said inside [a, b]: {t, phrase} or null */
export function findPhrase(words, list, a = 0, b = Infinity) {
  const seqs = list.map((p) => p.split(/\s+/).map(clean).filter(Boolean));
  for (let i = 0; i < words.length; i++) {
    if (words[i].t < a || words[i].t > b) continue;
    for (const s of seqs) if (s.length && s.every((w, k) => words[i + k] && words[i + k].c === w)) return { t: words[i].t, phrase: s.join(' ') };
  }
  return null;
}

/** visible change times the spec lists (beat starts incl. 0, events, pose events, tracker landings), sorted, no duplicates */
export function listedChanges(S) {
  const t = [];
  (S.raw.beats || []).forEach((b) => { t.push(b.a); (b.events || []).forEach((e) => t.push(e)); (b.poseEvents || []).forEach((e) => t.push(e[0])); });
  resolveSlots(S).forEach((s) => { if (typeof s.t === 'number') t.push(s.t); });
  return [...new Set(t.filter((x) => typeof x === 'number' && Number.isFinite(x)).map((x) => +x.toFixed(4)))].sort((x, y) => x - y);
}

/** the spans between listed changes that are longer than maxGap: {worst, at, over: [{a, b, gap}]} */
export function specPaceGaps(changes, dur, maxGap = BAR_V2.specPace.maxGapS) {
  const pts = [...changes.filter((t) => t >= 0 && t <= dur), dur].sort((x, y) => x - y);
  let prev = 0, worst = { gap: 0, a: 0, b: 0 };
  const over = [];
  for (const p of pts) {
    const g = p - prev;
    if (g > worst.gap) worst = { gap: g, a: prev, b: p };
    if (g > maxGap + 1e-6) over.push({ a: +prev.toFixed(3), b: +p.toFixed(3), gap: +g.toFixed(3) });
    prev = Math.max(prev, p);
  }
  return { worst: +worst.gap.toFixed(3), at: [+worst.a.toFixed(3), +worst.b.toFixed(3)], over };
}

/** theme flip times (a beat whose theme differs from the previous beat's) */
const themeFlips = (beats) => beats.slice(1).filter((b, i) => b.theme !== beats[i].theme).map((b) => b.a);

export function lintHook(S, words) {
  const beats = S.raw.beats || [], b0 = beats[0], rows = [];
  const add = (code, ok, value, bar, fix, beat) => rows.push({ group: 'hook', code, ok, value, bar, fix: ok ? '' : fix, ...(beat ? { beat } : {}) });
  if (!b0) return rows;
  add('HOOK-START', Math.abs(b0.a) <= 1e-6, f2(b0.a), 'beat 0 starts at 0 s', 'the first beat must start at 0 s (frame 0 is the first shot)', b0.id);
  const w0 = words[0];
  add('HOOK-FIRSTWORD', !!w0 && w0.t <= H.firstWordS, w0 ? f2(w0.t) : 'none', `<= ${H.firstWordS} s`, 'start the voice at once (trim the lead-in silence) so frame 0 already belongs to the first line');
  const ev = Math.min(...listedChanges(S).filter((t) => t > 1e-6), Infinity);
  add('HOOK-EVENT', ev <= H.firstEventS, Number.isFinite(ev) ? f2(ev) : 'none', `first listed change <= ${H.firstEventS} s`, `add an event (or a pose event) to beat ${b0.id} at or before ${H.firstEventS} s`, b0.id);
  const hw = b0.headline?.words || [];
  add('HOOK-WORDS', hw.length > 0 && hw.length <= H.hookWords, `${hw.length} words`, `<= ${H.hookWords} words on the first headline`, `cut the beat-0 headline to ${H.hookWords} words or fewer (split the beat at a spoken word)`, b0.id);
  const screen = b0.b - b0.a;
  add('HOOK-READ', hw.length > 0 && screen / hw.length >= H.readS, hw.length ? `${(screen / hw.length).toFixed(2)} s/word` : 'none', `>= ${H.readS} s per word on screen`, 'fewer words on the first screen, or keep beat 0 up longer', b0.id);
  const promise = S.raw.lint?.promise ?? null, payoff = (S.raw.payoffWords || []).map(clean);
  const target = promise ? clean(promise) : null;
  const hit = target ? words.find((w) => w.c === target) : words.find((w) => payoff.includes(w.c));
  const marked = !!(target || payoff.length);
  add('HOOK-PROMISE', !!hit && hit.t <= H.promiseS, !marked ? 'not marked' : hit ? `"${hit.w}" @ ${f2(hit.t)}` : `"${promise ?? payoff.join('|')}" never said`, `the promise word is said <= ${H.promiseS} s`,
    !marked ? 'mark the payoff word: lint: { promise: "<word>" } (or spec.payoffWords)' : 'rewrite the first line so the payoff word comes in the first 1.5 s');
  const early = [
    ...themeFlips(beats).filter((t) => t > 0 && t < H.cleanS).map((t) => `theme flip @ ${f2(t)}`),
    ...(S.raw.chapters || []).filter((c) => c.a > 0 && c.a < H.cleanS).map((c) => `chapter ${c.id} @ ${f2(c.a)}`),
    ...beats.filter((b) => b.cta === true && b.a < H.cleanS).map((b) => `CTA beat ${b.id} @ ${f2(b.a)}`),
  ];
  add('HOOK-CLEAN', early.length === 0, early.length ? early.join(', ') : 'clean', `no theme flip, chapter or CTA before ${H.cleanS} s`, 'move the first flip, chapter change and any end card after 3 s');
  add('HOOK-HERO', b0.hero === true || typeof b0.hero === 'string', b0.hero ? 'hero' : 'not marked', 'beat 0 is the hero (hero: true, a lit object in frame 0)', `build beat ${b0.id} from templates/hero3d.js and mark it hero: true`, b0.id);
  return rows;
}

export function lintRetention(S, words, dur) {
  const beats = S.raw.beats || [], rows = [];
  const add = (code, ok, value, bar, fix) => rows.push({ group: 'retention', code, ok, value, bar, fix: ok ? '' : fix });
  const body = beats.filter((b) => b.cta !== true);
  // A4 (20 Dec 2026): only a beat flagged proof: true is proof; a hero shot is a look, so its timing is its own row
  const proof = body.find((b) => b.proof === true);
  add('RET-PROOF', !!proof && proof.a <= R.proofS, proof ? `beat ${proof.id} @ ${tc(proof.a)}` : 'none', `a proof beat (proof: true) starts <= ${tc(R.proofS)}`, 'flag the beat that shows the real result proof: true (a hero shot is not proof) and start it before 0:05.00');
  const hero = body.find((b) => b.hero === true || typeof b.hero === 'string');
  // a reel with no hero beat has nothing to time (HOOK-HERO is the rule that asks for one)
  add('RET-HERO-TIME', !hero || hero.a <= R.proofS, hero ? `beat ${hero.id} @ ${tc(hero.a)}` : 'no hero beat', `a hero beat starts <= ${tc(R.proofS)}`, 'start the hero shot (hero: true) before 0:05.00');
  const said = findPhrase(words, REHOOK_PHRASES, R.rehookFromS, R.rehookToS);
  const step = resolveSlots(S).find((s) => s.t >= R.rehookFromS && s.t <= R.rehookToS);
  const flagged = beats.find((b) => b.rehook === true && b.a >= R.rehookFromS && b.a <= R.rehookToS);
  add('RET-REHOOK', !!(said || step || flagged), said ? `"${said.phrase}" @ ${tc(said.t)}` : step ? `tracker slot @ ${tc(step.t)}` : flagged ? `beat ${flagged.id} @ ${tc(flagged.a)}` : 'none',
    `a re-hook (line, tracker landing or rehook: true beat) in ${tc(R.rehookFromS)}-${tc(R.rehookToS)}`, 'say a re-hook line ("dekho kaise", "lekin asli baat") or land a tracker slot between 0:06 and 0:10');
  const pay = beats.find((b) => b.payoff === true || b.reveal === true), half = dur * R.payoffShare;
  add('RET-PAYOFF', !!pay && pay.a < half, pay ? `beat ${pay.id} @ ${tc(pay.a)}` : 'none', `a payoff / reveal beat starts < ${tc(half)} (50 %)`, `flag the beat that delivers the promise payoff: true (or reveal: true) and place it before ${tc(half)}`);
  const pts = [0, ...themeFlips(beats), dur];
  const long = pts.slice(1).map((t, i) => [pts[i], t]).filter(([x, y]) => y - x > R.flipEveryS);
  add('RET-FLIP', long.length === 0, long.length ? long.map(([x, y]) => `${tc(x)}-${tc(y)} (${(y - x).toFixed(1)} s)`).join(', ') : `max ${Math.max(...pts.slice(1).map((t, i) => t - pts[i])).toFixed(1)} s`,
    `a paper/dark flip at least every ${R.flipEveryS} s`, 'add a theme flip (crossfade) inside the long stretch');
  const ctaAt = dur * R.ctaShare;
  const early = [
    ...beats.filter((b) => b.cta === true && b.a < ctaAt).map((b) => `CTA beat ${b.id} @ ${tc(b.a)}`),
    ...(S.raw.chapters || []).filter((c) => c.id === 'cta' && c.a < ctaAt).map((c) => `chapter cta @ ${tc(c.a)}`),
  ];
  const ask = words.find((w) => w.t < ctaAt && /^(comment|subscribe)$/.test(w.c));
  if (ask) early.push(`"${ask.w}" said @ ${tc(ask.t)}`);
  add('RET-CTA', early.length === 0, early.length ? early.join(', ') : 'ok', `CTA starts >= ${tc(ctaAt)} (85 %)`, `start the CTA (and the word "comment") at or after ${tc(ctaAt)}`);
  return rows;
}

export function lintSpecPace(S, dur) {
  const g = specPaceGaps(listedChanges(S), dur);
  const list = g.over.slice(0, 5).map((o) => `${o.a}-${o.b}`).join(', ');
  return [{ group: 'pace', code: 'PACE-SPAN', ok: g.over.length === 0, value: g.over.length ? `${g.over.length} span(s) over ${BAR_V2.specPace.maxGapS} s, worst ${g.worst} s @ ${g.at[0]}-${g.at[1]}` : `max ${g.worst} s`,
    bar: `<= ${BAR_V2.specPace.maxGapS} s between listed changes`, fix: g.over.length ? `add sub-events in ${list}${g.over.length > 5 ? ', ...' : ''}` : '', over: g.over }];
}

/** the whole v2 block. mode 'v2' | 'warn' */
export function lintV2(S, { mode = 'warn' } = {}) {
  const dur = specDuration(S), words = spokenWords(S.timeline);
  const rows = [...lintHook(S, words), ...lintRetention(S, words, dur), ...lintSpecPace(S, dur)];
  const waived = (r) => r.beat && ((S.raw.beats || []).find((b) => b.id === r.beat)?.lintOk || []).includes(r.code);
  const errors = [], warnings = [];
  rows.forEach((r) => {
    if (r.ok || waived(r)) { r.sev = r.ok ? 'ok' : 'waived'; return; }
    r.sev = mode === 'v2' && r.group === 'hook' ? 'error' : 'warn';
    (r.sev === 'error' ? errors : warnings).push({ code: r.code, msg: `${r.value} (bar ${r.bar})${r.fix ? `: ${r.fix}` : ''}`, ...(r.beat ? { beat: r.beat } : {}) });
  });
  return { mode, rows, errors, warnings };
}

/** the printed block (after the v1 summary line, so the v1 text above it never changes) */
export function formatV2(v2) {
  const out = [`lint-v2 (${v2.mode === 'v2' ? 'profile v2: hook rules fail' : 'preview: warnings only'}): ${v2.rows.filter((r) => r.ok).length}/${v2.rows.length} rules ok`];
  v2.rows.forEach((r) => out.push(`  ${r.sev === 'ok' ? 'ok   ' : r.sev === 'error' ? 'FAIL ' : r.sev === 'waived' ? 'waive' : 'warn '} ${r.code.padEnd(15)} ${r.value} (bar ${r.bar})${r.fix ? `  FIX: ${r.fix}` : ''}`));
  out.push(v2.errors.length ? `LINT-V2 FAIL: ${v2.errors.length} error(s)` : `LINT-V2 OK${v2.warnings.length ? ` (${v2.warnings.length} warning(s))` : ''}`);
  return out.join('\n');
}
