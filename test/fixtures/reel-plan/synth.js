// Shared helpers for the reel-plan tests: a synthetic script, its word timeline and sources (no audio, no files).
import { checkPlan } from '../../../src/content/reel-plan-rules.js';

const STEP = 0.33; // seconds per spoken word
const GAP = 0.4; // pause between two lines

function synthTimeline(lines, step = STEP) {
  let t = 0;
  const caps = lines.map((l, i) => {
    const words = l.text.replace(/[`*]/g, '').split(/\s+/).filter(Boolean).map((w) => { const x = { t: Math.round(t * 1000) / 1000, w }; t += step; return x; });
    const cap = { a: words[0].t, b: Math.round(t * 1000) / 1000, text: l.text, unit: `u${String(i).padStart(2, '0')}`, words };
    t += GAP;
    return cap;
  });
  const segs = {};
  for (const [i, l] of lines.entries()) {
    const seg = segs[l.seg] ?? [caps[i].a, caps[i].b];
    segs[l.seg] = [seg[0], caps[i].b];
  }
  const dur = Math.round((caps.at(-1).b + 0.5) * 1000) / 1000;
  const ids = Object.keys(segs);
  ids.forEach((id, k) => { segs[id] = [k === 0 ? 0 : segs[id][0], k === ids.length - 1 ? dur : segs[ids[k + 1]][0]]; });
  return { fps: 30, dur, vo_end: dur - 0.5, segs, caps };
}
const scriptOf = (title, lines) => {
  let seg = null; let n = 0;
  return `## ${title}\n\n${lines.map((l) => { const head = l.seg !== seg ? `### unit ${(seg = l.seg)} - ${l.seg}\n\n` : ''; return `${head}${++n}. ${l.text}`; }).join('\n')}\n`;
};
const src = (id, label, lines, numbers, names = [], origin = 'real') => ({ id, label, lines, numbers, names, origin });

const STAT_LINES = [
  { seg: 'hook', text: 'Ek AI sawaal kitni bijli khata hai, kabhi socha hai tumne?' },
  { seg: 'hook', text: 'Google ke mutabiq ek sawaal sirf 0.24 watt-hour leta hai.' },
  { seg: 'data', text: 'Sam Altman ne ChatGPT ke liye 0.34 watt-hour bataya.' },
  { seg: 'data', text: 'Data centers ne 2024 mein 415 terawatt-hour bijli kha li.' },
  { seg: 'data', text: 'Ye 2030 tak lagbhag doguni ho sakti hai, aur sabse bada kaaran AI hai.' },
  { seg: 'data', text: 'India mein 375 megawatt se 1,500 megawatt tak ye chaar guna ho gaya.' },
  { seg: 'data', text: 'Sam Altman ne ye bhi kaha ki ye number badal sakta hai, dhyan rakhna.' },
  { seg: 'data', text: 'Toh phir problem ek sawaal nahi, roz ke arabon sawaal hain, yaad rakhna.' },
  { seg: 'end', text: 'Tumhe kya lagta hai, ye bijli AI ke laayak hai?' },
  { seg: 'end', text: 'Comment mein BIJLI likho, saare sources DM mein mil jayenge.' },
];
const STAT_SOURCES = [
  src('google-2025', 'Google, Aug 2025', [2], [{ n: '0.24', unit: 'Wh' }]),
  src('altman-2025', 'Sam Altman, Jun 2025', [3, 7], [{ n: '0.34', unit: 'Wh' }], ['Sam Altman']),
  src('iea-2025', 'IEA, Energy and AI, 2025', [4, 5], [{ n: '2024' }, { n: '415', unit: 'TWh' }, { n: '2030' }, { n: '945', unit: 'TWh', say: 'doguni' }]),
  src('meity-2026', 'IT Ministry (MeitY), 2026', [6], [{ n: '375', unit: 'MW' }, { n: '1,500', unit: 'MW' }]),
];
const LAUNCH_LINES = [
  { seg: 'hook', text: 'Ek naya AI tool aaya hai jo tumhara kaam aasaan karega, dekho kaise.' },
  { seg: 'how', text: 'Pehle tum cursor.com khol ke click karo, aur account banao.' },
  { seg: 'how', text: 'Phir project folder chuno, aur settings mein jaao, bas itna.' },
  { seg: 'how', text: 'Ye tool 50 percent kam time leta hai, ye maine khud naapa.' },
  { seg: 'how', text: 'Dekho result kitna saaf aur kitna tez hai, bilkul alag hai.' },
  { seg: 'how', text: 'Isme `npm install cursor-cli` chalao, bas ek line chahiye.' },
  { seg: 'end', text: 'Comment mein TOOL likho, link DM mein mil jayega.' },
];
const LAUNCH_SOURCES = [src('vendor-2026', 'Vendor docs, 2026', [4], [{ n: '50', unit: '%' }])];
const HACK_LINES = [
  { seg: 'hook', text: 'Ye ek chhota hack hai jo tumhara git ka time bachayega, dhyan se suno.' },
  { seg: 'steps', text: 'Pehle apna branch naam sahi rakho, taaki sab samjhein.' },
  { seg: 'steps', text: 'Phir har kaam ke baad chhota commit karo, bina ruke.' },
  { seg: 'steps', text: 'Aakhir mein push karo aur pull request kholo, bas.' },
  { seg: 'fix', text: 'Ek line chalao `git commit --amend` aur galti theek ho jayegi.' },
  { seg: 'fix', text: 'Ye din mein kitni baar kaam aata hai, tum khud dekhna.' },
  { seg: 'end', text: 'Comment mein GIT likho, cheat sheet DM mein mil jayegi.' },
];

const inputOf = (type, title, lines, sources, data = {}, step = STEP) => ({ type, script: scriptOf(title, lines), timeline: synthTimeline(lines, step), sources, data });
const STAT = inputOf('stat', 'Stat reel', STAT_LINES, STAT_SOURCES);
const NEWS = inputOf('news', 'News reel', STAT_LINES, STAT_SOURCES);
const LAUNCH = inputOf('launch', 'Launch reel', LAUNCH_LINES, LAUNCH_SOURCES);
const HACK = inputOf('hack', 'Hack reel', HACK_LINES, []);
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const rulesOf = (res) => res.issues.filter((i) => i.severity === 'error').map((i) => i.rule);
const verify = (plan, input = STAT, sources = input.sources) => checkPlan(plan, { timeline: input.timeline, sources });
const withBeat = (plan, id, patch) => ({ ...plan, beats: plan.beats.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
const mapBeats = (plan, f) => ({ ...plan, beats: plan.beats.map(f) });

// Two neighbouring beats joined into one long beat with no events (a quiet span).
const merged = (plan, i) => ({ ...plan, beats: plan.beats.flatMap((b, k) => (k === i ? [{ ...b, to: plan.beats[i + 1].to, events: [], eventWords: [], eventKinds: [] }] : k === i + 1 ? [] : [b])) });
const quietPair = (plan) => plan.beats.findIndex((b, i) => i + 1 < plan.beats.length && plan.beats[i + 1].to - b.from > 3.4);

export { merged, quietPair, STEP, GAP, synthTimeline, scriptOf, src, STAT_LINES, STAT_SOURCES, LAUNCH_LINES, LAUNCH_SOURCES, HACK_LINES, inputOf, STAT, NEWS, LAUNCH, HACK, deepFreeze, rulesOf, verify, withBeat, mapBeats };
