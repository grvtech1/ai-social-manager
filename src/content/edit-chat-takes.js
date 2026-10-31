// AI Edit chat for a video joined from his takes (editor plan Phase 4.4): his pace, the pauses kept between his
// sentences (over his face and over B-roll alike, or each on its own), and his lines — a line no take holds (leave it
// out, or wait for a take of it) and a line a take holds (leave it out, put it back), named by its point and number,
// by "pehli"/"aakhri", or by its words in quotes — understood without any AI. A request that could go either way
// ("speed off", "point 2 ki line" when it has two) is asked back, never guessed: "tez lag raha hai" (it feels fast)
// slows him down, "tez karo" (make it fast) speeds him up. Trimming is done by lines here, and said so. Every change
// is a new version, joined again from his takes.
import { decideLine, isLeftOut, LINES_ENGINE } from './story-plan.js';
import { romaniseText } from '../media/romanise.js';
import { tokensOf } from '../edit/tokens.js';

export const TAKE_PACE = Object.freeze({ min: 1, max: 1.05, step: 0.02 });
export const TAKE_PAUSES = Object.freeze({ min: 0.6, max: 1.4, step: 0.1 });

const has = (re, t) => re.test(t);
// Asked: make him faster / slower. Told: it feels too fast (so slower) / too slow (so faster).
const FASTER = /\b((speed|pace)\s*(up|badha\w*|increase|zyada\s*kar\w*)|faster|tez\s*(kar\w*|kijiye)|jaldi\s*(kar\w*|bol\w*))\b/;
const SLOWER = /\b((speed|pace)\s*(down|kam\s*kar\w*|ghata\w*)|slow\s*(down|kar\w*)|slower|dheem[aei]\s*(kar\w*|kijiye)|dheere\s*(kar\w*|bol\w*)|aaram\s*se)\b/;
const TOO_FAST = /\b(too\s*fast|bahut\s*(tez|fast)|(tez|fast)\s*(lag\w*|hai|ho\s*gay\w*)|rushed|jaldi\s*jaldi)\b/;
const TOO_SLOW = /\b(too\s*slow|bahut\s*(slow|dheem[aei])|(slow|dheem[aei])\s*(lag\w*|hai)|drag\w*)\b/;
const PACE_UNSURE = /\b(speed|pace)\b.*\b(off|theek\s*nahi|sahi\s*nahi|kharab|ajeeb|weird)\b/; // hinglish-ok: Hinglish speed-quality detection pattern
const PACE_VALUE = /\b(1(?:\.\d{1,2})?)\s*x\b/;
const PAUSE = /\b(pause\w*|gap\w*|ruk\w*|saans)\b/;
const PACE_WORD = /\b(tez|fast\w*|speed|pace|dheem[aei]|dheere|slow\w*|jaldi)\b/;
// The pauses: asked longer / shorter, or told they are too short (so longer) / too long (so shorter).
const PAUSE_LONGER = /\b((lamb[ae]|lambi|bad[ae]|longer)\s*(kar\w*|kijiye)|badha\w*|zyada\s*kar\w*|longer|more\s*pause\w*)\b/;
const PAUSE_SHORTER = /\b((chhot[ae]|chot[ae]|shorter)\s*(kar\w*|kijiye)|kam\s*kar\w*|ghata\w*|shorter|less\s*pause\w*|tight\w*)\b/;
const PAUSE_TOO_LONG = /\b((bahut|too)\s*(lamb\w*|long)|lamb[ae]\s*(hai|hain|lag\w*)|(zyada|bahut)\s*(hai|hain))\b/; // hinglish-ok: Hinglish "pauses too long" detection pattern
const PAUSE_TOO_SHORT = /\b((bahut|too)\s*(chhot\w*|chot\w*|short)|(chhot[ae]|chot[ae])\s*(hai|hain|lag\w*)|kam\s*(hai|hain))\b/; // hinglish-ok: Hinglish "pauses too short" detection pattern
// The way said bare, one verb for two clauses ("face pe lambe aur b-roll pe chhote karo"): read only when a clause
// about pauses says no way of its own ("kam"/"zyada" are left out: "pause kam hai" is told, not asked).
const LONGER_BARE = /\b(lamb[aei]|longer)\b/;
const SHORTER_BARE = /\b(chhot[aei]|chot[aei]|shorter)\b/;
// Which pauses: over his face, or over B-roll (a half screen or a cutaway); neither or both named = all of them.
const FACE_WORD = /\b(face|chehr\w*|camera)\b/;
const BROLL_WORD = /\b(b[\s-]?roll\w*|broll\w*|cutaway\w*|half\s*screen|split)\b/;
const LEAVE = /\b(chhod\s*d[oe]|chhodo|leave(\s*it)?\s*out|skip|hata\s*d[oe]|hatao|nikaa?l\s*d[oe]|nikaalo|remove|delete|drop|kaat\s*d[oe]|cut\s*kar\w*)\b/; // hinglish-ok: Hinglish "leave out" command detection pattern
const WAIT = /\b(wapas|vapas|back|record\s*kar\w*|wait|baad\s*mein|daal\s*d[oe]|daalo|rakh\s*d[oe]|rakho|restore|include)\b/; // hinglish-ok: Hinglish "put back" command detection pattern
// A line request names a line ("drop the B-roll on point 3" is the layout parser's).
const LINE_WORD = /\b(line|lines|laain|sentence)\b/;
// "Don't": nahi, mat, "na karo" (not the polite "karo na"), don't, not, no. A request with one is asked back: reading
// "tez karo nahi" as "tez karo" would make the very change he said not to.
const NEGATION = /\b(nahi|nahin|mat|don'?t|do\s+not|not|no|never)\b|\bna\s+(kar\w*|badha\w*|ghata\w*|chhod\w*|hata\w*)\b/; // hinglish-ok: Hinglish negation command detection pattern
const TRIM = /\b(trim|shuru\s*(se|ka)\s*kaat\w*|end\s*(se\s*)?kaat\w*)\b/;
const POINT = /(?:\bpoint\s*#?\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*point\b)/;
// Which line of the point: "line 2", "2nd line", "doosri line", "aakhri line".
const LINE_N = /\b(?:line|laain|sentence)\s*(?:no\.?|number|#)?\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:line|laain|sentence)\b/;
const ORDINALS = { pehli: 1, pahli: 1, first: 1, doosri: 2, dusri: 2, second: 2, teesri: 3, tisri: 3, third: 3, chauthi: 4, fourth: 4, paanchvi: 5, panchvi: 5, fifth: 5 };
const ORDINAL = /\b(pehli|pahli|first|doosri|dusri|second|teesri|tisri|third|chauthi|fourth|paanchvi|panchvi|fifth)\s+(?:line|laain|sentence)\b/;
const LAST = /\b(aakhri|akhri|last|antim)\s+(?:line|laain|sentence)\b/;
const ALL_WORD = /\b(sab|saari|saare|all|dono|both)\b/;
// His words of a line, in double or curly quotes (a single quote is too often an apostrophe).
const QUOTED = /["“”]([^"“”]{4,240})["“”]/;
const QUOTE_MATCH = 0.75; // of the quoted words in the line

const round = (x) => Math.round(x * 100) / 100;
const clampPauses = (x) => round(Math.min(TAKE_PAUSES.max, Math.max(TAKE_PAUSES.min, x)));
const LAYOUT_WORDS = { all: '', face: ' over your face', broll: ' over B-roll' };
const layoutOf = (c) => (has(FACE_WORD, c) && !has(BROLL_WORD, c) ? 'face' : has(BROLL_WORD, c) && !has(FACE_WORD, c) ? 'broll' : 'all');
const listOf = (ns) => (ns.length < 2 ? String(ns[0]) : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);

/** The pauses he asks about: [{ layout, longer, shorter }], clause by clause. */
function pauseAsks(clauses) {
  const asks = [];
  let topic = false;
  for (const c of clauses) {
    const said = has(PAUSE_LONGER, c) || has(PAUSE_TOO_SHORT, c) || has(PAUSE_SHORTER, c) || has(PAUSE_TOO_LONG, c);
    const longer = said ? has(PAUSE_LONGER, c) || has(PAUSE_TOO_SHORT, c) : has(LONGER_BARE, c);
    const shorter = said ? has(PAUSE_SHORTER, c) || has(PAUSE_TOO_LONG, c) : has(SHORTER_BARE, c);
    // "face pe pause lambe karo aur b-roll pe chhote karo": the second clause names a layout and a way, not pauses.
    const about = has(PAUSE, c) || (topic && layoutOf(c) !== 'all' && (longer || shorter) && !has(PACE_WORD, c));
    topic = about;
    if (about && (longer || shorter)) asks.push({ layout: layoutOf(c), longer, shorter });
  }
  return asks;
}

/** The pause ops, or { ask } / { refuse }. now: { pauseScale, pauseScales: { face, broll } }. */
function pauseOps(asks, now) {
  const ops = [];
  for (const layout of ['all', 'face', 'broll']) {
    const mine = asks.filter((a) => a.layout === layout);
    if (!mine.length) continue;
    const longer = mine.some((a) => a.longer);
    const shorter = mine.some((a) => a.shorter);
    if (longer === shorter) return { ask: `Lambe ya chhote${LAYOUT_WORDS[layout]}? Say "pause thode lambe karo" or "pause thode chhote karo"${layout === 'all' ? ' (or "face pe ..." / "b-roll pe ..." for one of them)' : ''}.` }; // hinglish-ok: Hinglish command examples in ask guidance
    const was = layout === 'all' ? now.pauseScale : now.pauseScales?.[layout] ?? now.pauseScale;
    const pauseScale = clampPauses(was + (longer ? TAKE_PAUSES.step : -TAKE_PAUSES.step));
    if (pauseScale === was) return { refuse: `The pauses${LAYOUT_WORDS[layout]} are already as ${longer ? 'long' : 'short'} as they go (x${pauseScale}).` };
    ops.push(layout === 'all' ? { op: 'pauses', layout, pauseScale, was } : { op: 'pauses', layout, pauseScale });
  }
  return { ops };
}

/** The line his quoted words are (the best match in `lines`, clearly ahead of the rest), or null. */
function lineByWords(quote, lines) {
  const q = tokensOf(quote);
  if (!q.length) return null;
  const scored = lines.map((l) => {
    const own = new Set(tokensOf(l.text));
    return { l, share: q.filter((w) => own.has(w)).length / q.length };
  }).sort((a, b) => b.share - a.share);
  const [best, next] = scored;
  if (!best || best.share < QUOTE_MATCH || (next && next.share > best.share - 0.15)) return null;
  return best.l;
}

/** A line op: { op: 'line', lineIds, decision, what, label }. */
const lineOp = (n, lines, picked, what) => ({
  op: 'line',
  lineIds: picked.map((l) => l.id),
  decision: what === 'leave' ? 'leave' : what === 'drop' ? 'drop' : null,
  what,
  label: `Point ${n}, line${picked.length > 1 ? 's' : ''} ${listOf(picked.map((l) => lines.indexOf(l) + 1))}`,
});

/** What he asks of a line (or lines) of his takes: [ops] or { ask } / { refuse }. t: his words without the quote. */
function lineRequest(t, quote, pkg, plan) {
  const point = POINT.exec(t);
  const leave = has(LEAVE, t);
  const wait = has(WAIT, t);
  if (leave && wait) return { ask: 'Leave the line out, or put it back? Say "... hata do" or "... wapas daalo".' }; // hinglish-ok: Hinglish command examples in ask guidance
  if (plan.engine !== LINES_ENGINE) return { refuse: 'This video\'s takes are planned point by point: choose them again (AI Edit → Takes) to plan them line by line.' };
  const all = plan.lines ?? [];
  let n = point ? Number(point[1] ?? point[2]) : null;
  // "point 0" names no point (they start at 1): refused like any number the script does not have.
  let scene = point ? pkg.scenes[n - 1] ?? null : null;
  if (point && !scene) return { refuse: `There is no point ${n} in this script.` };
  // The one line he names, if he names one.
  let target = null;
  if (quote) {
    target = lineByWords(quote, scene ? all.filter((l) => l.sceneId === scene.id) : all);
    if (!target) return { refuse: `No line of the script says "${quote.slice(0, 80)}"${scene ? ` in point ${n}` : ''}: AI Edit → Takes lists every line.` };
    scene = pkg.scenes.find((s) => s.id === target.sceneId);
    n = pkg.scenes.indexOf(scene) + 1;
  }
  const lines = all.filter((l) => l.sceneId === scene.id);
  if (!target) {
    const rest = t.replace(POINT, ' ');
    const k = LAST.test(rest) ? lines.length : ORDINAL.test(rest) ? ORDINALS[ORDINAL.exec(rest)[1]] : Number(LINE_N.exec(rest)?.[1] ?? LINE_N.exec(rest)?.[2] ?? 0) || null;
    if (k) {
      target = lines[k - 1];
      if (!target) return { refuse: `Point ${n} has ${lines.length} line${lines.length > 1 ? 's' : ''}: say one of ${listOf(lines.map((_, i) => i + 1))}.` };
    }
  }
  if (has(NEGATION, t)) return { ask: `Point ${n}${target ? `, line ${lines.indexOf(target) + 1}` : '\'s line'}: leave it out, or keep it? Say it without "nahi"/"mat": "point ${n} ki line ... hata do" or "... wapas daalo".` }; // hinglish-ok: Hinglish command examples in ask guidance
  const kept = lines.filter((l) => l.status === 'kept');
  const onlyLine = `That is the only line of point ${n} in your takes: to take the point out, remove it from the script (AI Edit → Storyboard).`;
  const numbered = (ls) => ls.map((l) => `${lines.indexOf(l) + 1}) "${l.text.slice(0, 70)}"`).join(' ');
  if (leave) {
    if (target) {
      const label = `Point ${n}, line ${lines.indexOf(target) + 1}`;
      if (target.status === 'dropped' || (target.status === 'missing' && target.decision)) return { refuse: `${label} is already left out.` };
      if (target.status === 'missing') return [lineOp(n, lines, [target], 'leave')];
      if (kept.length <= 1) return { refuse: onlyLine };
      return [lineOp(n, lines, [target], 'drop')];
    }
    const waiting = lines.filter((l) => l.status === 'missing' && !l.decision);
    if (waiting.length) return [lineOp(n, lines, waiting, 'leave')];
    if (!kept.length) return { refuse: lines.some((l) => l.status === 'missing') ? `Point ${n}'s missing line is already left out.` : `Point ${n}'s lines are already left out.` };
    if (kept.length === 1) return { refuse: onlyLine };
    return { ask: `Point ${n} has ${kept.length} lines in your takes: ${numbered(kept)} Which one? Say "point ${n} ki line ${lines.indexOf(kept.at(-1)) + 1} hata do".` };
  }
  // Back: a dropped line into the video again, a line no take holds waiting for a take again.
  const back = (ls) => {
    const out = [];
    const dropped = ls.filter((l) => l.status === 'dropped');
    const missing = ls.filter((l) => l.status === 'missing');
    if (dropped.length) out.push(lineOp(n, lines, dropped, 'back'));
    if (missing.length) out.push(lineOp(n, lines, missing, 'wait'));
    return out;
  };
  if (target) return isLeftOut(target.decision) ? back([target]) : { refuse: `Point ${n}, line ${lines.indexOf(target) + 1} is not left out.` };
  const decided = lines.filter((l) => isLeftOut(l.decision));
  if (!decided.length) return { refuse: `No line of point ${n} is left out.` };
  if (decided.length > 1 && !has(ALL_WORD, t)) return { ask: `Point ${n} has ${decided.length} lines left out: ${numbered(decided)} Which one? Say "point ${n} ki line ${lines.indexOf(decided[0]) + 1} wapas daalo", or "point ${n} ki saari lines wapas daalo".` }; // hinglish-ok: Hinglish command examples in ask guidance
  return back(decided);
}

/**
 * What a request asks of his joined takes: { ops: [{ op: 'pace', speed } | { op: 'pauses', layout: 'all' | 'face' |
 * 'broll', pauseScale, was? } | { op: 'line', lineIds, decision, what, label }] }, { ask } (it could go either way),
 * { refuse } (chat cannot do it here), or null (not about his takes: the layout parser and the AI Edit model answer
 * it). `now`: { speed, pauseScale, pauseScales: { face, broll } } as the video has them.
 */
export function parseTakesRequest(text, pkg, now) {
  const said = romaniseText(String(text ?? '')).toLowerCase();
  // A line's own words in quotes are matched, never read as his request ("kisi ko pata nahi chala" is not a "don't").
  const quote = QUOTED.exec(said)?.[1] ?? null;
  const t = quote ? said.replace(QUOTED, ' ') : said;
  const plan = pkg.takePlan ?? null;
  const out = [];
  const needsTakes = () => ({ refuse: 'Pace, pauses and lines are for a video joined from your takes (AI Edit → Takes): this one is not.' });
  if (has(TRIM, t)) {
    return plan
      ? { refuse: 'Trimming works by lines here: say which line to leave out, e.g. "point 1 ki line 2 hata do" (AI Edit → Takes lists every line).' }
      : { refuse: 'Chat cannot trim a single recording: record it as takes (AI Edit → Takes) so the app can cut it line by line.' };
  }
  // Clause by clause ("pause badhao aur speed kam karo"): each verb is read with its own noun.
  const clauses = t.split(/\s*(?:[,;]|\baur\b|\band\b|\bphir\b|\bthen\b|\bplus\b)\s*/).filter(Boolean);
  const any = (test) => clauses.some(test);
  const negated = has(NEGATION, t);
  // His pace.
  const faster = any((c) => !has(PAUSE, c) && (has(FASTER, c) || has(TOO_SLOW, c)));
  const slower = any((c) => !has(PAUSE, c) && (has(SLOWER, c) || has(TOO_FAST, c)));
  const value = PACE_VALUE.exec(t);
  if (value || faster || slower || has(PACE_UNSURE, t) || (negated && has(PACE_WORD, t) && !has(PAUSE, t))) {
    if (!plan) return needsTakes();
    if (negated && !value) return { ask: 'Tez ya dheema, or leave it as it is? Say it without "nahi"/"mat": "thoda tez karo" or "thoda dheema karo".' }; // hinglish-ok: Hinglish command examples in ask guidance
    if (value) {
      const speed = round(Number(value[1]));
      if (speed < TAKE_PACE.min || speed > TAKE_PACE.max) return { refuse: `Your pace goes from ${TAKE_PACE.min}x (as recorded) to ${TAKE_PACE.max}x.` };
      out.push({ op: 'pace', speed });
    } else if (faster === slower) {
      return { ask: 'Tez ya dheema? Say "thoda tez karo" (faster) or "thoda dheema karo" (slower).' }; // hinglish-ok: Hinglish command examples in ask guidance
    } else {
      const speed = round(Math.min(TAKE_PACE.max, Math.max(TAKE_PACE.min, now.speed + (faster ? TAKE_PACE.step : -TAKE_PACE.step))));
      if (speed === now.speed) return { refuse: faster ? `Already as fast as it goes (${TAKE_PACE.max}x).` : 'Already as recorded (1x): it does not go slower than that. For more room between sentences, say "pause thode lambe karo".' }; // hinglish-ok: Hinglish command example in refuse guidance
      out.push({ op: 'pace', speed });
    }
  }
  // The pauses kept between his sentences, read in the clauses that are about them.
  const asks = pauseAsks(clauses);
  if (asks.length || (negated && has(PAUSE, t))) {
    if (!plan) return needsTakes();
    if (negated) return { ask: 'Lambe ya chhote? Say "pause thode lambe karo" or "pause thode chhote karo".' }; // hinglish-ok: Hinglish command examples in ask guidance
    const p = pauseOps(asks, now);
    if (!p.ops) return p;
    out.push(...p.ops);
  }
  // His lines: named by point (and number), or by their words in quotes.
  if (has(LINE_WORD, t) && (has(LEAVE, t) || has(WAIT, t)) && (POINT.test(t) || quote)) {
    if (!plan) return needsTakes();
    const r = lineRequest(t, quote, pkg, plan);
    if (!Array.isArray(r)) return r;
    out.push(...r);
  }
  return out.length ? { ops: out } : null;
}

/** The video's take plan with the ops done (decideLine checks each line). */
export function withTakesOps(plan, ops) {
  return ops.reduce((p, o) => {
    if (o.op === 'pace') return { ...p, speed: o.speed };
    if (o.op === 'pauses') {
      if (o.layout === 'face' || o.layout === 'broll') return { ...p, pauseScales: { ...p.pauseScales, [o.layout]: o.pauseScale } };
      // All of them: the base moves, and each layout's own scale moves as much (its difference kept, within limits).
      const delta = Number.isFinite(o.was) ? o.pauseScale - o.was : 0;
      const shifted = p.pauseScales ? { pauseScales: Object.fromEntries(Object.entries(p.pauseScales).map(([k, v]) => [k, clampPauses(v + delta)])) } : {};
      return { ...p, pauseScale: o.pauseScale, ...shifted };
    }
    return o.lineIds.reduce((q, id) => decideLine(q, id, o.decision), p);
  }, plan);
}

/** An op as a value for his decisions (never his words): 'pace', 'pauses', 'pauses.face', 'line.drop', ... */
export const opValue = (o) => (o.op === 'pauses' && (o.layout === 'face' || o.layout === 'broll') ? `pauses.${o.layout}` : o.op === 'line' && o.what ? `line.${o.what}` : o.op);

/** What was done, in a sentence. */
export function takesReply(ops) {
  return ops.map((o) => {
    if (o.op === 'pace') return `Pace ${o.speed}x`;
    if (o.op === 'pauses') return `Pauses${LAYOUT_WORDS[o.layout] ?? ''} x${o.pauseScale}`;
    return `${o.label} ${o.what === 'back' ? 'put back' : o.what === 'wait' ? 'waits for a take' : 'left out'}`;
  }).join(', ');
}
