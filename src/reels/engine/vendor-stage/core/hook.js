// core/hook.js - the HOOK lint (R3-A), checked from the config before any frame renders. Pure (browser + node).
// Why: our IG skip rate decides views (skip < 50% -> median 1,255 views; >= 65% never above 295) and the first 1.5 s
// decides the skip. The bar (DEEP-ANALYSIS A6 + change 11): the object is on screen in frame 0 and moving by 0.3 s,
// the first stage event by 0.4 s, an on-screen hook of <= 5 readable words, the promise/payoff said by 1.5 s, and no
// title card or empty paper anywhere in 0-3 s. qc/hook.py measures the frame side on the rendered video.
// config.hook = {promise: '<word anchor>'} marks the word that states the payoff; hook: false opts a NON-reel demo out.

// s the first shot's move runs before frame 0 (config.hook.preroll overrides; 0 = off)
export const HOOK_PREROLL = 0.6;

export const HOOK_BAR = Object.freeze({
  firstWord: 0.3,       // s: speech (and the first shot) starts by then, so frame 0 is the first shot
  firstEvent: 0.4,      // s: first stage event (a move moment), DEEP-ANALYSIS change 1
  hookWords: 5,         // words on the first headline screen
  readS: 0.22,          // s per word the first screen stays up (about 4.5 words/s reading), so it is readable
  promise: 1.5,         // s: the payoff word is said by then
  clean: 3,             // s: no chapter wipe, CTA or empty frame before then
});

// ctx: {words (normalized), shots (built: t0, t1, move, enterMode), chapters [{t}], phrases [{t0, words}], events
// [{t, stage}], promiseT (resolved t of config.hook.promise or null), hookOff (config.hook === false)}
// returns {ok, skipped, rows: [{name, ok, value, bar, fix}]}
export function lintHook({ words, shots, chapters, phrases, events, promiseT, hookOff }) {
  if (hookOff) return { ok: true, skipped: true, rows: [] };
  const rows = [];
  const add = (name, ok, value, bar, fix) => rows.push({ name, ok, value, bar, fix: ok ? '' : fix });
  const w0 = words[0];
  add('first word', !!w0 && w0.t <= HOOK_BAR.firstWord, w0 ? `${w0.t.toFixed(2)} s` : 'none', `<= ${HOOK_BAR.firstWord} s`,
    'start the voice at once (trim the lead-in silence) so frame 0 already shows the first shot');
  const s0 = shots[0];
  add('frame 0 = first shot', !!s0 && s0.t0 <= 0.05 && s0.move !== 'cta', s0 ? `${s0.move} @ ${s0.t0.toFixed(2)} s` : 'none', 'shot 0 at 0 s, not the CTA',
    'anchor the first shot on the first word and make it the hero object (a stack, terminal, screenshot...)');
  const e0 = events.filter((e) => e.stage).reduce((m, e) => Math.min(m, e.t), Infinity);
  add('first stage event', e0 <= HOOK_BAR.firstEvent, Number.isFinite(e0) ? `${e0.toFixed(2)} s` : 'none', `<= ${HOOK_BAR.firstEvent} s`,
    `lower the first move's start/gap params so its first card/tick/type lands by ${HOOK_BAR.firstEvent} s`);
  const p0 = phrases[0];
  const n0 = p0 ? p0.words.length : 0;
  const screen = p0 ? (phrases[1] ? phrases[1].t0 : p0.t1 + 0.4) - p0.t0 : 0;
  add('hook words', n0 > 0 && n0 <= HOOK_BAR.hookWords, `${n0} w`, `<= ${HOOK_BAR.hookWords} words`,
    'end the first phrase after <= 5 words (a comma or full stop there splits the screen)');
  add('hook readable', n0 > 0 && screen / n0 >= HOOK_BAR.readS, p0 ? `${screen.toFixed(2)} s / ${n0} w` : 'none', `>= ${HOOK_BAR.readS} s per word on screen`,
    'say the first phrase a little slower, or use fewer words on the first screen');
  add('promise by 1.5 s', promiseT != null && promiseT <= HOOK_BAR.promise, promiseT == null ? 'not marked' : `${promiseT.toFixed(2)} s`, `<= ${HOOK_BAR.promise} s`,
    promiseT == null ? "mark the payoff word: hook: { promise: '<word>' } in reel.config.js" : 'rewrite the first line so the payoff word comes in the first 1.5 s (object + claim + promise in one line)');
  const early = [
    ...chapters.filter((c) => c.t > 0 && c.t < HOOK_BAR.clean).map((c) => `chapter wipe @ ${c.t.toFixed(2)} s`),
    ...shots.filter((s) => s.move === 'cta' && s.t0 < HOOK_BAR.clean).map((s) => `CTA @ ${s.t0.toFixed(2)} s`),
  ];
  add('no title/empty 0-3 s', early.length === 0, early.length ? early.join(', ') : 'clean', `no wipe / CTA before ${HOOK_BAR.clean} s`,
    'move the first chapter flip and any end card after 3 s; keep the hero object on screen');
  return { ok: rows.every((r) => r.ok), skipped: false, rows };
}

export function printLint(title, lint) {
  if (!lint || lint.skipped) return [`${title}: skipped (config opts out)`];
  return [`${title}: ${lint.ok ? 'PASS' : 'FAIL'}`, ...lint.rows.map((r) => `  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name.padEnd(22)} ${String(r.value).padEnd(16)} (bar ${r.bar})${r.fix ? `  FIX: ${r.fix}` : ''}`)];
}
