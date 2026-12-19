// Hook templates for the AI script writer, and the step that files a hook the app's own QC passes.
// Every template's example passes src/qc/hook.js and src/qc/human-writing.js (test/hook-writer.test.js), so the writer is
// never shown an opener that QC then warns about. The rules below are the ones QC measures, from his 17–21 Oct reels
// (review 136): show the result or talk to the viewer, no name first, no advice first, ≤ 8 spoken words,
// and a short on-screen line. The writer uses the angle and then gives a useful detail rather than copying a formula.
import { truncate } from '../core/util.js';
import { hookCheck, hookLengthCheck, hookOpenerStyleCheck, DEFER_VALUE } from '../qc/hook.js';
import { chooseHook, opensWithChosenHook } from '../content/hook-choice.js';
import { isOwnerChoice } from '../content/hook-answer.js';

/**
 * Hook templates. Each entry has:
 *   id        – stored on the hook ("template") so results can later be compared per template
 *   angle     – the hook angle it creates (the package's angle enum)
 *   structure – the formula shown to the AI writer
 *   example   – a filled example: spoken hook, loop line (by ~5 s), on-screen line, context, re-hook (8–12 s)
 */
export const HOOK_TEMPLATES = [
  { id: 'result-first', angle: 'outcome', structure: 'Ye [RESULT] maine [TIME] mein banaya → "kaise, [N] steps mein dikhaunga"', example: { hook: 'Ye poori website maine 2 minute mein banayi.', loop: 'Kaise banayi, 3 steps mein dikhaunga.', onScreen: '2 minute, poori website', context: 'Koi coding nahi aati thi mujhe, bas ek prompt likha.', rehook: 'Ab asli kaam ki cheez dekho.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'you-are-wrong', angle: 'mistake', structure: 'Aap [TOOL] galat use kar rahe ho → "[N] galtiyan, teesri sabse common hai"', example: { hook: 'Aap ChatGPT galat use kar rahe ho.', loop: 'Teen galtiyan, teesri sabse common hai.', onScreen: 'Aap bhi yahi galti?', context: 'Pehli galti, aap ek line ka sawaal poochte ho.', rehook: 'Lekin ek problem aur hai.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'situation', angle: 'question', structure: '[THEIR SITUATION] karte ho? → "ek galti [RESULT] bigaadti hai, end mein fix dunga"', example: { hook: 'PDF deke AI se sawaal poochte ho?', loop: 'Ek galti jawab bigaadti hai, end mein fix dunga.', onScreen: 'AI ka PDF jawab galat?', context: 'AI poori file ek saath yaad nahi rakhta.', rehook: 'Ab dekho galti kahan hoti hai.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'benefit', angle: 'outcome', structure: 'Ye ₹[PRICE] wala kaam ab free → "[N] tareeke dikhaunga"', example: { hook: 'Ye ₹1700 wala kaam ab free.', loop: 'Kaise, 2 tareeke dikhaunga, doosra zyada aasaan.', onScreen: '₹1700 ka kaam free', context: 'Pehla tareeka seedha browser mein chalta hai.', rehook: 'Par ek cheez dhyan se dekhna.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'story', angle: 'news', structure: 'Ek [AI/PERSON] ne [SURPRISING ACTION] → "aapke saath bhi ho sakta hai, end mein bataunga"', example: { hook: 'Ek AI ne police ko jhoothi tip bheji.', loop: 'Aapke saath bhi ho sakta hai, end mein bataunga kaise.', onScreen: 'AI ki jhoothi tip', context: 'Police ne us tip pe ek ghar mein raid daali.', rehook: 'Lekin ek dikkat thi jo kisi ne nahi dekhi.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'list', angle: 'outcome', structure: '[N] [tools/prompts] jo aapka [KAAM] [RESULT] → "teesra wala sabse kaam ka hai"', example: { hook: '3 AI tools jo aapka kaam aadha karein.', loop: 'Teesra wala sabse kaam ka hai.', onScreen: '3 tools, aadha kaam', context: 'Pehla tool aapki meeting ke notes khud likhta hai.', rehook: 'Ab teesra, ye asli kaam ki cheez hai.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'hidden-feature', angle: 'myth', structure: 'Aapke [PHONE/APP] mein ek chhupa [FEATURE] hai → "kahan hai aur kaise chalega, dikhaunga"', example: { hook: 'Aapke phone mein ek chhupa AI button hai.', loop: 'Kahan hai aur kaise chalega, dikhaunga.', onScreen: 'Chhupa AI button', context: 'Zyada log ise kabhi khol ke nahi dekhte.', rehook: 'Ruko, asli maza ab aata hai.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'tested', angle: 'contrast', structure: 'Aap [PAID THING] pe paisa de rahe ho? → "dono test kiye, result end mein"', example: { hook: 'Aap paid AI pe paisa de rahe ho?', loop: 'Maine dono test kiye, result end mein.', onScreen: 'Free vs Paid AI', context: 'Ek hi sawaal, dono ko, ek hi time pe.', rehook: 'Lekin ek baat chaunkane wali thi.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'news-for-you', angle: 'news', structure: 'Aapka [APP] ab [NEW ABILITY] karega → "kaise on karna hai, end tak dikhaunga" (company and version after 3 s)', example: { hook: 'Aapka WhatsApp ab AI se reply karega.', loop: 'Kaise on karna hai, end tak dikhaunga.', onScreen: 'WhatsApp ka naya AI', context: 'Ye feature India mein abhi aa raha hai.', rehook: 'Par ek dikkat bhi hai.' } }, // hinglish-ok: Hinglish hook template for the AI writer
  { id: 'comparison', angle: 'contrast', structure: '[N] AI ko ek hi kaam diya → "aur dekho kya hua [last wale] ke saath"', example: { hook: 'Teen AI ko ek hi kaam diya.', loop: 'Aur dekho kya hua teesre ke saath.', onScreen: 'Teen AI, ek kaam', context: 'Kaam simple tha, ek poster ka design.', rehook: 'Ab asli farak dekho.' } }, // hinglish-ok: Hinglish hook template for the AI writer
];

export const HOOK_TEMPLATE_IDS = HOOK_TEMPLATES.map((t) => t.id);

const HOOK_RULES = [
  'HOOK RULES (the app checks every hook against these; a hook that breaks one warns in QC):',
  '- The spoken hook is at most 8 words. It talks to the viewer (aap/tum, or a verb like "…karte ho?") or shows the result ("Ye…", "Ek…", "Teen…", "Dekho…").', // hinglish-ok: Hinglish opener words in the AI writer prompt
  '- Never open with a company, product or person\'s name; say what it means for the viewer first, the name after.',
  '- Never open with advice or a warning ("don\'t", "stop", "never", a "mat …" line, "…se bachao", "dhyan rakho").', // hinglish-ok: Hinglish warning words the writer must avoid
  '- No tool version number (like "GPT-6" or "Gemini 3.8") in the first 4 words or on screen; at most 2 numbers in the first 10 seconds.',
  '- By about five seconds, show the result, reveal the first meaningful fact or start the first step. Keep any open question specific to what the next shot actually shows. Do not make the main payoff conditional on staying to the end.',
  '- An open loop (a promise that a later part pays off) is allowed only AFTER the viewer already got one useful detail in the first five seconds; never as the opening\'s only value.',
  '- Around 8–12 seconds, advance the demo, show a relevant contrast or add a sourced consequence. Skip filler transitions.',
  '- The hook scene\'s headline and the cover text are 3–5 words: no name first, no version number, at most 2 numbers.',
].join('\n');

/** One template for the writer: its hook shape, a filled example hook, the on-screen line, and the loop only when it does not defer to the end. */
export function templateLine(t) {
  const shape = String(t.structure ?? '').split('→')[0].trim();
  const ex = t.example ?? {};
  const loop = ex.loop && !DEFER_VALUE.test(ex.loop) ? ` ${ex.loop}` : '';
  return `- ${t.id} (${t.angle}): ${shape}${ex.hook ? ` | e.g. "${ex.hook}${loop}"` : ''}${ex.onScreen ? ` | on screen "${ex.onScreen}"` : ''}`;
}

/** The hook rules and templates for the AI script writer's system prompt. */
export function hookTemplateHint() {
  // The swipe-file shapes and example hooks stay (they are curated from the reference reels); a loop line that only defers
  // the payoff to the end ("end mein fix dunga") is left out, a specific one ("teesra wala sabse kaam ka hai") is kept (22 Nov).
  const lines = HOOK_TEMPLATES.map((t) => templateLine(t)).join('\n');
  return `${HOOK_RULES}\nHOOK TEMPLATES (pick three different approaches. Give each a distinct first sentence and keep the same topic, supported claims and immediate continuation):\n${lines}\nA tutorial can open with the failed result, then show the first action. News can open with a confirmed event and its immediate consequence. A comparison can open with the specific difference the available evidence shows. Use first-person results only when the creator actually supplied them.`;
}

// The checks that depend on the hook itself (the on-screen line and the re-hook are the same for every hook option).
const warnedChecks = (pkg) => [hookLengthCheck(pkg), hookCheck(pkg), hookOpenerStyleCheck(pkg)].filter((c) => c.status !== 'pass').map((c) => c.id);

/**
 * When the AI's recommended hook warns in the hook checks QC runs on scene 1, recommend a sibling hook that passes them
 * instead, and open scene 1 with it. No extra AI call. Returns { data, swap } with swap = { from, to, warned } or null;
 * the input is never mutated, and the same object comes back when nothing changes. Left alone when the owner chose the hook
 * (hookChoice.chosenBy 'owner'), when scene 1 does not
 * start with the whole recommended hook (a switch could not keep hook.matches), when no sibling passes, during a
 * hook-style experiment (a switch would change the arm), and during a hook-angle experiment when no sibling of the same
 * angle passes. Same-angle siblings are tried first.
 */
export function pickPassingHook(data, { experiment = null } = {}) {
  const current = data.hooks?.[data.recommendedHook];
  if (!current || !data.scenes?.[0] || experiment?.variable === 'hook_style') return { data, swap: null };
  // A hook he chose himself stays, however QC rates it (src/content/hook-answer.js).
  if (isOwnerChoice(data)) return { data, swap: null };
  if (!opensWithChosenHook(data)) return { data, swap: null };
  const warned = warnedChecks(data);
  if (!warned.length) return { data, swap: null };
  const sameAngle = (i) => data.hooks[i].angle === current.angle;
  const candidates = data.hooks
    .map((_, i) => i)
    .filter((i) => i !== data.recommendedHook && (experiment?.variable !== 'hook_angle' || sameAngle(i)))
    .sort((a, b) => Number(sameAngle(b)) - Number(sameAngle(a)));
  for (const i of candidates) {
    const candidate = chooseHook(data, i).pkg;
    if (warnedChecks(candidate).length) continue;
    const note = `App picked hook ${i + 1}: in scene 1 it passes the QC hook checks (hook ${data.recommendedHook + 1} warned on ${warned.join(', ')}). ${data.hookRationale ?? ''}`;
    return { data: { ...candidate, hookRationale: truncate(note.trim(), 300) }, swap: { from: data.recommendedHook, to: i, warned } };
  }
  return { data, swap: null };
}
