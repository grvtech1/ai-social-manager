// How each line is said: pauses, the stressed word, energy, pace and tone. Shown in the
// teleprompter while you record, never on screen. A script that arrives without it (a template,
// your edit, an older draft) gets a first version from the script itself:
//   pauses   / after a comma, // after a sentence that is followed by another (the beat before
//            the next point lands);
//   stress   one word a sentence, the one carrying its point (a negation or warning first, then
//            a limit or "this one", then a count, then the softer cues), else none;
//   energy   by the scene's job: an intense hook, a curious setup, calm clear steps, a firm
//            rule said slowly, a warm question at the end.
// A cue you wrote is kept as long as it still says the narration; once the line changes it is
// written again (a stale cue would make the teleprompter disagree with the captions).
import { cueWords } from './package-schema.js';

export const ROLE_DELIVERY = Object.freeze({
  hook: { energy: 'intense', pace: 'fast', tone: 'jolt' },
  context: { energy: 'high', pace: 'normal', tone: 'curious' },
  demo: { energy: 'normal', pace: 'slow', tone: 'step by step' },
  explanation: { energy: 'normal', pace: 'normal', tone: 'explaining' },
  takeaway: { energy: 'intense', pace: 'slow', tone: 'firm' },
  cta: { energy: 'normal', pace: 'normal', tone: 'smile, warm' },
});

// Strongest first. English "not" is left out: it sits inside error names ("module not found"),
// where it is not the point of the sentence.
export const STRESS_TIERS = [
  ['mat', 'nahi', 'nahin', 'kabhi', 'galat', 'never', 'wrong', 'stop'],
  ['sirf', 'bas', 'only', 'pehle', 'first', 'isi', 'usi', 'yahi', 'wahi', 'khud', 'asli', 'sahi', 'right', 'zaroor', 'pakka', 'bilkul', 'gayab', 'free', 'before'],
  ['ek', 'do', 'teen', 'chaar', 'paanch', 'dus'],
  ['ruko', 'dekho', 'socho', 'seedha', 'kyun', 'why', 'lekin', 'magar', 'poora', 'aadha'],
];
const COUNT_TIER = 2;

function tierOf(word) {
  const w = word.toLowerCase();
  const t = STRESS_TIERS.findIndex((tier) => tier.includes(w));
  if (t >= 0) return t;
  return /\d/.test(w) ? COUNT_TIER : Infinity;
}

const core = (token) => token.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}][\s\S]*?)([^\p{L}\p{N}]*)$/u);
const ends = (token) => /[.!?।]["”']?$/.test(token);

/** A first delivery cue for a narration: its words, with pause marks and one stressed word a sentence. */
export function autoCue(narration) {
  const tokens = String(narration).trim().split(/\s+/).filter(Boolean);
  const out = [];
  let sentence = [];
  const flush = (last) => {
    // The strongest word of the sentence (the first of equals), or none.
    const tiers = sentence.map((t) => (core(t) ? tierOf(core(t)[2]) : Infinity));
    const best = Math.min(...tiers);
    const stressAt = Number.isFinite(best) ? tiers.indexOf(best) : -1;
    sentence.forEach((t, i) => {
      const m = core(t);
      out.push(i === stressAt && m ? `${m[1]}*${m[2]}*${m[3]}` : t);
      if (/,$/.test(t)) out.push('/');
    });
    if (!last && sentence.length) out.push('//');
    sentence = [];
  };
  tokens.forEach((t, i) => {
    sentence.push(t);
    if (ends(t)) flush(i === tokens.length - 1);
  });
  if (sentence.length) flush(true);
  return out.join(' ');
}

/** Every scene with a delivery that says its narration: yours where it still fits, else a first version. */
export function withDelivery(pkg) {
  return {
    ...pkg,
    scenes: pkg.scenes.map((s) => {
      const role = ROLE_DELIVERY[s.role] ?? ROLE_DELIVERY.explanation;
      const d = s.delivery ?? {};
      const fits = typeof d.cue === 'string' && d.cue.trim() && cueWords(d.cue) === cueWords(s.narration);
      return { ...s, delivery: { cue: fits ? d.cue : autoCue(s.narration), energy: d.energy ?? role.energy, pace: d.pace ?? role.pace, tone: d.tone ?? role.tone } };
    }),
  };
}
