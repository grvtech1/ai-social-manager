// Video C: create the app's content item "Lambi chat mein AI bhool kyun jaata hai?" (avatar route,
// 544 footage). Evergreen explainer; the fix is shown as a flow card (no claimed test). Sources read
// on 8 Oct 2026: Anthropic's "Context windows" docs and the "Lost in the Middle" paper.
//   node create-context-window.mjs [--save]
import { paths } from '../../../../src/config.js';
import { openDatabase } from '../../../../src/db/database.js';
import { createContentItem, addVersion } from '../../../../src/content/store.js';
import { validatePackage } from '../../../../src/content/package-schema.js';

const SAVE = process.argv.includes('--save');
const NOW = new Date().toISOString();
const DOCS = 'https://platform.claude.com/docs/en/build-with-claude/context-windows';
const PAPER = 'https://arxiv.org/abs/2307.03172';

const scenes = [
  { id: 'scene1', role: 'hook', narration: 'Lambi chat mein AI pichhli baatein bhool jaata hai? Ye bug nahi hai, iski memory ki limit hai. Wajah aur ek simple fix, abhi samjhata hoon.',
    visual: { type: 'title', kicker: 'AI Explained', headline: 'AI bhool kyun jaata hai?', sub: 'Wajah + ek simple fix' }, claimIds: [],
    delivery: { cue: 'Lambi chat mein AI pichhli baatein bhool jaata hai? // Ye bug nahi hai, / iski memory ki limit hai. // Wajah aur ek simple fix, / abhi samjhata hoon.', energy: 'high', pace: 'normal', tone: 'curious' } },
  { id: 'scene2', role: 'explanation', narration: 'AI ek baar mein limited text hi padh sakta hai. Is limit ko context window kehte hain. Chat lambi hui, to purani baatein peeche chhoot jaati hain. Aur limit ke andar bhi, beech ki details pe aksar dhyan kam jaata hai.',
    visual: { type: 'bullets', heading: 'Context window', items: ['Ek baar mein limited text', 'Lambi chat: purani baatein chhootein', 'Beech ki details: aksar kam dhyan'] }, claimIds: ['c1', 'c2'],
    delivery: { cue: 'AI ek baar mein limited text hi padh sakta hai. // Is limit ko *context window* kehte hain. // Chat lambi hui, / to purani baatein peeche chhoot jaati hain. // Aur limit ke andar bhi, / beech ki details pe aksar dhyan kam jaata hai.', energy: 'normal', pace: 'normal', tone: 'explaining' } },
  { id: 'scene3', role: 'takeaway', narration: 'Fix simple hai: AI se poori chat ka summary maango. Phir nayi chat kholo, aur wo summary paste karo. Ab AI fresh hai, aur zaroori baatein bhi yaad hain.',
    visual: { type: 'flow', heading: 'Simple fix', steps: ['Summary maango', 'Nayi chat kholo', 'Summary paste karo'] }, claimIds: ['c3'],
    delivery: { cue: 'Fix simple hai: / AI se poori chat ka summary maango. // Phir nayi chat kholo, / aur wo summary paste karo. // Ab AI fresh hai, / aur zaroori baatein bhi yaad hain.', energy: 'normal', pace: 'normal', tone: 'helpful' } },
  { id: 'scene4', role: 'cta', narration: 'Tumhari sabse lambi AI chat kitne messages ki hai? Comment mein apna number likho, dekhte hain.',
    visual: { type: 'cta', headline: 'Sabse lambi chat?', sub: 'Messages ka number comment karo' }, claimIds: [],
    delivery: { cue: 'Tumhari sabse lambi AI chat kitne messages ki hai? // Comment mein apna number likho, / dekhte hain.', energy: 'normal', pace: 'normal', tone: 'warm' } },
];

const pkg = {
  schemaVersion: 1,
  topic: {
    title: 'Lambi chat mein AI bhool kyun jaata hai?',
    pillar: 'tutorial',
    series: 'AI Explained',
    audience: 'India: students and working professionals who use ChatGPT, Gemini or Claude for long chats',
    problem: 'In a long chat the AI seems to forget earlier details, and people think it is a bug.',
    question: 'Lambi chat mein AI pichhli baatein kyun bhoolta hai, aur kya karein?',
    takeaway: 'It is the context window limit; ask for a summary, open a new chat and paste it.',
  },
  language: 'hinglish',
  hooks: [
    { text: 'Lambi chat mein AI pichhli baatein bhool jaata hai?', angle: 'question', rationale: 'A frustration every heavy user knows, as a question, then a promised fix.' },
    { text: 'Ye bug nahi hai, iski memory ki limit hai.', angle: 'myth', rationale: 'Corrects the belief that forgetting is a bug.' },
    { text: 'Lambi AI chat ka ek simple fix.', angle: 'outcome', rationale: 'Payoff-first framing for a later A/B test.' },
  ],
  recommendedHook: 0,
  hookRationale: 'A common frustration as a question, with the cause and a fix promised.',
  scenes,
  demo: { required: false, instructions: [], essential: false },
  cta: { text: 'SABSE LAMBI CHAT KITNE MESSAGES?', action: 'comment' },
  cover: { text: 'AI BHOOL KYUN JAATA HAI?' },
  sources: [
    { id: 's1', url: DOCS, publisher: 'Anthropic', title: 'Context windows - Claude Platform Docs', publishedAt: null, retrievedAt: NOW, evidenceId: null, verifiedAt: null, linkTrusted: true },
    { id: 's2', url: PAPER, publisher: 'arXiv (Liu et al.)', title: 'Lost in the Middle: How Language Models Use Long Contexts', publishedAt: '2023-07-06', retrievedAt: NOW, evidenceId: null, verifiedAt: null, linkTrusted: true },
  ],
  claims: [
    { id: 'c1', text: 'A language model reads a limited amount of text at a time; this limit is called the context window.', type: 'confirmed_fact', sourceIds: ['s1'] },
    { id: 'c2', text: 'Research found that models often use information in the middle of a long input less well than information at the start or end.', type: 'confirmed_fact', sourceIds: ['s2'] },
    { id: 'c3', text: 'Ask the AI to summarise the long chat, open a new chat and paste the summary to continue.', type: 'advice', sourceIds: [] },
  ],
  disclosures: {
    syntheticVoice: false, aiGeneratedVisuals: false, illustrativeVisuals: true, syntheticPresenter: false, aiTwin: false,
    syntheticVideo: false, virtualBackground: false, stockFootage: null, sponsorship: null,
    notes: ['The fix is shown as an illustrative flow card, not a recorded test. Sources read on 8 Oct 2026.'],
  },
  platforms: {
    youtube: {
      title: 'Lambi chat mein AI bhool kyun jaata hai? Context window + simple fix | AI Explained',
      description: 'Lambi chat mein AI pichhli baatein bhool jaata hai? Ye bug nahi hai, iski memory ki limit hai: context window.\n\nAI ek baar mein limited text hi padh sakta hai. Chat lambi hui, to purani baatein peeche chhoot jaati hain. Aur research ke hisaab se, beech ki details pe aksar dhyan kam jaata hai.\n\nFix: AI se poori chat ka summary maango, nayi chat kholo, aur summary paste karo.\n\nSources:\n- Anthropic, Context windows: ' + DOCS + '\n- Liu et al., Lost in the Middle (2023): ' + PAPER + '\n\nTumhari sabse lambi AI chat kitne messages ki hai? Comment karo.',
      tags: ['context window', 'ChatGPT memory', 'AI explained Hindi', 'Lost in the Middle', 'AI tips', 'AI PopUp'],
      containsSyntheticMedia: true,
    },
    instagram: {
      caption: 'Lambi chat mein AI bhool kyun jaata hai? Context window ki limit. Fix: summary maango, nayi chat kholo, summary paste karo. Tumhari sabse lambi chat kitne messages ki hai? Comment karo.',
      hashtags: ['#AIExplained', '#ChatGPT', '#ContextWindow', '#AIPopUp', '#TechHindi'],
      isAiGenerated: true,
    },
  },
  timeSensitive: false,
  experiment: null,
  generation: { method: 'manual', provider: 'manual-editor', model: null, at: NOW },
};

const check = validatePackage(pkg);
if (!check.ok) {
  console.error(JSON.stringify(check.issues, null, 1));
  process.exit(1);
}
console.log(`package valid: ${pkg.scenes.length} scenes, ${pkg.claims.length} claims, ${pkg.sources.length} sources`);
if (!SAVE) process.exit(0);
const db = openDatabase(paths.db);
const existing = db.get('SELECT id FROM content_items WHERE title = ?', pkg.topic.title);
if (existing) {
  console.log(`already exists: ${existing.id} (nothing created)`);
  process.exit(0);
}
const item = createContentItem(db, { title: pkg.topic.title, series: 'ai-explained', pillar: 'tutorial', language: 'hinglish', state: 'scripted' });
const v = addVersion(db, item.id, pkg, { createdBy: 'claude', note: 'Video C (avatar route, 544 footage): script from SCRIPTS-3-VIDEOS.md; sources read 8 Oct 2026', actor: 'claude' });
console.log(`created ${item.id} version ${v?.id ?? '(see app)'}`);
