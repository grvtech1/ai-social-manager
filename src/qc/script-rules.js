// His rules for a spoken Hinglish script (AI-PopUp PLAYBOOK; "script must connect first", 25 Oct 2026): the first line
// names the viewer's own situation and problem; the first useful detail comes within ~5 seconds; the chapters
// show on screen as a thread; every line ends on a verb; line lengths vary; he says "aap", never "tum"; and none of
// the set formulas ("X nahi hai, Y hai", "sirf X nahi", "twist ye hai", "ko … kehte hain"). The verb, rhythm and
// formula checks are the app's own (src/qc/spoken.js, src/qc/human-writing.js).
import { aiTells } from './human-writing.js';
import { rhythm, unfinishedLines } from './spoken.js';
import { openingValueCheck } from './hook.js';

const AAP = /\baap(?:ka|ki|ke|ko|ne|se)?\b/gi;
const TUM = /\b(?:tum|tumhara|tumhari|tumhare|tumko|tumhe|tumhein|tujhe|tera|teri|tere)\b/i;
// What a viewer is stuck with or at risk of, in the words he uses.
const PROBLEM = /\b(?:khatra|khatre|khatarnaak|chhed|hack\w*|leak\w*|chori|chura\w*|scam|fraud|dikkat|pareshan\w*|problem|risk|bug|flaw|band|nuksaan|phans\w*|atak\w*|galti|error|attack|hamla|hamle|darr|slow|fail\w*|offline|loot|kharab|toot\w*|bach(?:na|o|ne))\b/i;
const MIN_CHAPTERS = 3;

const sentences = (text) => String(text ?? '').split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter((s) => /[a-z]/i.test(s));
const chapterOf = (scene) => scene.chapter ?? scene.visual?.kicker ?? scene.visual?.heading ?? scene.visual?.title ?? null;

function firstLine(lines) {
  const first = lines[0] ?? '';
  if (!/\baap/i.test(first)) return `Line 1 does not talk to the viewer ("aap…"): "${first}"`;
  if (!PROBLEM.test(first)) return `Line 1 names no problem of his (khatra, chhed, dikkat, scam…): "${first}"`;
  return null;
}

function chapters(scenes) {
  const body = scenes.filter((s) => s.role !== 'hook' && s.role !== 'cta');
  const labels = body.map(chapterOf);
  if (body.length < MIN_CHAPTERS) return `Only ${body.length} chapter(s) between the hook and the call to action: give it ${MIN_CHAPTERS} or more`;
  const missing = body.filter((s, i) => !labels[i]).map((s) => s.id);
  if (missing.length) return `No chapter label on screen for ${missing.join(', ')} (a kicker or heading such as "2. Kitna bada")`;
  if (new Set(labels.map((l) => l.toLowerCase())).size < labels.length) return 'Two chapters share one label: the thread does not move on';
  return null;
}

/** The rules a script breaks: [{ rule, detail }] (empty when it follows them all). */
export function scriptRules(pkg, { wordsPerSecond = 2.5 } = {}) {
  const scenes = pkg.scenes ?? [];
  const spoken = { ...pkg, language: 'hinglish' };
  const lines = scenes.flatMap((s) => sentences(s.narration));
  const all = lines.join(' ');
  const findings = [];
  const add = (rule, detail) => detail && findings.push({ rule, detail });
  add('first-line', firstLine(lines));
  const value = openingValueCheck(pkg, { wordsPerSecond });
  add('payoff', value.status === 'warn' ? value.detail : null);
  add('chapters', chapters(scenes));
  const unfinished = unfinishedLines(spoken);
  add('verb-endings', unfinished.length ? unfinished.slice(0, 3).map((u) => `"${u.sentence}" ${u.reason}`).join('; ') : null);
  const r = rhythm(spoken);
  add('rhythm', r.n >= 8 && r.cv < 0.3 ? `Every line is ${r.min}–${r.max} words (spread ${r.cv.toFixed(2)}, his own speech 0.48+): mix short and long lines` : null);
  add('aap', TUM.test(all) ? `Says "${all.match(TUM)[0]}": he says "aap"` : (all.match(AAP) ?? []).length < 2 ? 'Says "aap" less than twice: talk to the viewer' : null);
  const tells = aiTells([...scenes.map((s) => ['narration', s.narration]), ...(pkg.hooks ?? []).map((h) => ['hook', h.text])], [], { hinglish: true });
  add('formulas', tells.length ? tells.slice(0, 3).map((t) => `"${t.phrase}" → ${t.instead}`).join('; ') : null);
  return findings;
}
