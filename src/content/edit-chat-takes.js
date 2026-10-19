// AI Edit chat for a video joined from his takes (editor plan Phase 4.4): his pace, the pauses kept between his
// sentences, and a line no take holds (leave it out, or wait for a take of it), understood without any AI. A request
// that could go either way ("speed off") is asked back, never guessed: "tez lag raha hai" (it feels fast) slows him
// down, "tez karo" (make it fast) speeds him up. What chat cannot do yet (drop a line that is in a take, trim) is said
// plainly. Every change is a new version, joined again from his takes.
import { decideLine, LINE_DECISIONS } from './story-plan.js';
import { romaniseText } from '../media/romanise.js';

export const TAKE_PACE = Object.freeze({ min: 1, max: 1.05, step: 0.02 });
export const TAKE_PAUSES = Object.freeze({ min: 0.6, max: 1.4, step: 0.1 });

const has = (re, t) => re.test(t);
// Asked: make him faster / slower. Told: it feels too fast (so slower) / too slow (so faster).
const FASTER = /\b((speed|pace)\s*(up|badha\w*|increase|zyada\s*kar\w*)|faster|tez\s*(kar\w*|kijiye)|jaldi\s*(kar\w*|bol\w*))\b/;
const SLOWER = /\b((speed|pace)\s*(down|kam\s*kar\w*|ghata\w*)|slow\s*(down|kar\w*)|slower|dheem[aei]\s*(kar\w*|kijiye)|dheere\s*(kar\w*|bol\w*)|aaram\s*se)\b/;
const TOO_FAST = /\b(too\s*fast|bahut\s*(tez|fast)|(tez|fast)\s*(lag\w*|hai|ho\s*gay\w*)|rushed|jaldi\s*jaldi)\b/;
const TOO_SLOW = /\b(too\s*slow|bahut\s*(slow|dheem[aei])|(slow|dheem[aei])\s*(lag\w*|hai)|drag\w*)\b/;
const PACE_UNSURE = /\b(speed|pace)\b.*\b(off|theek\s*nahi|sahi\s*nahi|kharab|ajeeb|weird)\b/;
const PACE_VALUE = /\b(1(?:\.\d{1,2})?)\s*x\b/;
const PAUSE = /\b(pause\w*|gap\w*|ruk\w*|saans)\b/;
const PACE_WORD = /\b(tez|fast\w*|speed|pace|dheem[aei]|dheere|slow\w*|jaldi)\b/;
// The pauses: asked longer / shorter, or told they are too short (so longer) / too long (so shorter).
const PAUSE_LONGER = /\b((lamb[ae]|lambi|bad[ae]|longer)\s*(kar\w*|kijiye)|badha\w*|zyada\s*kar\w*|longer|more\s*pause\w*)\b/;
const PAUSE_SHORTER = /\b((chhot[ae]|chot[ae]|shorter)\s*(kar\w*|kijiye)|kam\s*kar\w*|ghata\w*|shorter|less\s*pause\w*|tight\w*)\b/;
const PAUSE_TOO_LONG = /\b((bahut|too)\s*(lamb\w*|long)|lamb[ae]\s*(hai|hain|lag\w*)|(zyada|bahut)\s*(hai|hain))\b/;
const PAUSE_TOO_SHORT = /\b((bahut|too)\s*(chhot\w*|chot\w*|short)|(chhot[ae]|chot[ae])\s*(hai|hain|lag\w*)|kam\s*(hai|hain))\b/;
const LEAVE = /\b(chhod\s*d[oe]|chhodo|leave(\s*it)?\s*out|skip|hata\s*d[oe]|nikaal\s*d[oe]|drop)\b/;
const WAIT = /\b(wapas|back|record\s*kar\w*|wait|baad\s*mein)\b/;
// A line request names a line ("drop the B-roll on point 3" is the layout parser's).
const LINE_WORD = /\b(line|lines|laain|sentence)\b/;
// "Don't": nahi, mat, "na karo" (not the polite "karo na"), don't, not, no. A request with one is asked back: reading
// "tez karo nahi" as "tez karo" would make the very change he said not to.
const NEGATION = /\b(nahi|nahin|mat|don'?t|do\s+not|not|no|never)\b|\bna\s+(kar\w*|badha\w*|ghata\w*|chhod\w*|hata\w*)\b/;
const TRIM = /\b(trim|shuru\s*(se|ka)\s*kaat\w*|end\s*(se\s*)?kaat\w*)\b/;
const POINT = /(?:\bpoint\s*#?\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*point\b)/;

const round = (x) => Math.round(x * 100) / 100;

/**
 * What a request asks of his joined takes: { ops: [{ op: 'pace', speed } | { op: 'pauses', pauseScale } | { op: 'line',
 * lineIds, decision }] }, { ask } (it could go either way), { refuse } (chat cannot do it here), or null (not about
 * his takes: the layout parser and the AI Edit model answer it). `now`: { speed, pauseScale } as the video has them.
 */
export function parseTakesRequest(text, pkg, now) {
  const t = romaniseText(String(text ?? '')).toLowerCase();
  const plan = pkg.takePlan ?? null;
  const out = [];
  const needsTakes = () => ({ refuse: 'Pace, pauses and lines are for a video joined from your takes (AI Edit → Takes): this one is not.' });
  if (has(TRIM, t)) return { refuse: 'Trimming the start or the end is not something chat can do yet: leave the extra out of your takes (AI Edit → Takes) and join again.' };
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
    if (negated && !value) return { ask: 'Tez ya dheema, or leave it as it is? Say it without "nahi"/"mat": "thoda tez karo" or "thoda dheema karo".' };
    if (value) {
      const speed = round(Number(value[1]));
      if (speed < TAKE_PACE.min || speed > TAKE_PACE.max) return { refuse: `Your pace goes from ${TAKE_PACE.min}x (as recorded) to ${TAKE_PACE.max}x.` };
      out.push({ op: 'pace', speed });
    } else if (faster === slower) {
      return { ask: 'Tez ya dheema? Say "thoda tez karo" (faster) or "thoda dheema karo" (slower).' };
    } else {
      const speed = round(Math.min(TAKE_PACE.max, Math.max(TAKE_PACE.min, now.speed + (faster ? TAKE_PACE.step : -TAKE_PACE.step))));
      if (speed === now.speed) return { refuse: faster ? `Already as fast as it goes (${TAKE_PACE.max}x).` : 'Already as recorded (1x): it does not go slower than that. For more room between sentences, say "pause thode lambe karo".' };
      out.push({ op: 'pace', speed });
    }
  }
  // The pauses kept between his sentences (over his face and over B-roll alike), read in the clauses that name them.
  const longer = any((c) => has(PAUSE, c) && (has(PAUSE_LONGER, c) || has(PAUSE_TOO_SHORT, c)));
  const shorter = any((c) => has(PAUSE, c) && (has(PAUSE_SHORTER, c) || has(PAUSE_TOO_LONG, c)));
  if (longer || shorter || (negated && has(PAUSE, t))) {
    if (!plan) return needsTakes();
    if (longer === shorter || negated) return { ask: 'Lambe ya chhote? Say "pause thode lambe karo" or "pause thode chhote karo".' };
    const pauseScale = round(Math.min(TAKE_PAUSES.max, Math.max(TAKE_PAUSES.min, now.pauseScale + (longer ? TAKE_PAUSES.step : -TAKE_PAUSES.step))));
    if (pauseScale === now.pauseScale) return { refuse: `The pauses are already as ${longer ? 'long' : 'short'} as they go (x${pauseScale}).` };
    out.push({ op: 'pauses', pauseScale });
  }
  // A line no take holds, in the point he names.
  const point = POINT.exec(t);
  if (point && has(LINE_WORD, t) && (has(LEAVE, t) || has(WAIT, t))) {
    if (!plan) return needsTakes();
    if (negated) return { ask: `Point ${point[1] ?? point[2]}'s line: leave it out, or wait for a take of it? Say "point ${point[1] ?? point[2]} ki line chhod do" or "point ${point[1] ?? point[2]} ki line record karunga".` };
    const scene = pkg.scenes[Number(point[1] ?? point[2]) - 1];
    if (!scene) return { refuse: `There is no point ${point[1] ?? point[2]} in this script.` };
    const lines = (plan.lines ?? []).filter((l) => l.sceneId === scene.id);
    const leave = has(LEAVE, t);
    const missing = lines.filter((l) => l.status === 'missing' && (leave ? !l.decision : LINE_DECISIONS.includes(l.decision)));
    if (!missing.length) {
      return { refuse: leave && lines.some((l) => l.status === 'missing')
        ? `Point ${point[1] ?? point[2]}'s missing line is already left out.`
        : leave ? `Every line of point ${point[1] ?? point[2]} is in your takes: a line in a take cannot be left out from chat yet.` : `No line of point ${point[1] ?? point[2]} is waiting to be left out or recorded.` };
    }
    out.push({ op: 'line', lineIds: missing.map((l) => l.id), decision: leave ? 'leave' : null });
  }
  return out.length ? { ops: out } : null;
}

/** The video's take plan with the ops done (decideLine checks each line). */
export function withTakesOps(plan, ops) {
  return ops.reduce((p, o) => {
    if (o.op === 'pace') return { ...p, speed: o.speed };
    if (o.op === 'pauses') return { ...p, pauseScale: o.pauseScale };
    return o.lineIds.reduce((q, id) => decideLine(q, id, o.decision), p);
  }, plan);
}

/** What was done, in a sentence. */
export function takesReply(ops) {
  return ops.map((o) => (o.op === 'pace' ? `Pace ${o.speed}x` : o.op === 'pauses' ? `Pauses x${o.pauseScale}` : o.decision === 'leave' ? `${o.lineIds.length} line(s) left out` : `${o.lineIds.length} line(s) waiting for a take`)).join(', ');
}
