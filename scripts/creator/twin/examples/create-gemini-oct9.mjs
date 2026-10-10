// Video A: create the app's content item "Free Gemini mein 9 October se kya badlega?" with its
// script package (the avatar clip and screens are added afterwards by apply-gemini-oct9.mjs).
//   node create-gemini-oct9.mjs            (dry run: validates and prints the package)
//   node create-gemini-oct9.mjs --save     (creates the item; prints its id)
// Facts: Google's own help page, read on 8 Oct 2026 (table: without a plan = Flash-Lite;
// AI Plus = Flash-Lite + Flash; AI Pro / Ultra = Flash-Lite + Flash + Pro; the change starts
// 9 Oct for users without a subscription; AI Plus users get an email with their date).
// verifiedAt stays null: confirming the cited wording on the live page is the creator's check.
import { paths } from '../../../../src/config.js';
import { openDatabase } from '../../../../src/db/database.js';
import { createContentItem, addVersion } from '../../../../src/content/store.js';
import { validatePackage } from '../../../../src/content/package-schema.js';

const SAVE = process.argv.includes('--save');
const NOW = new Date().toISOString();
const GOOGLE = 'https://support.google.com/gemini/answer/17004136';

const scenes = [
  { id: 'scene1', role: 'hook', narration: 'Kya tum free mein Gemini use karte ho? Nau October se tumhara model badalne wala hai. Kya bachega aur kya jayega, abhi dikhata hoon.',
    visual: { type: 'title', kicker: 'AI & Tech News', headline: 'Free Gemini: 9 October se badlav', sub: 'Kaun-sa model bachega?' }, claimIds: ['c1'],
    delivery: { cue: 'Kya tum free mein Gemini use karte ho? // Nau October se tumhara model badalne wala hai. // Kya bachega aur kya jayega, / abhi dikhata hoon.', energy: 'high', pace: 'normal', tone: 'news' } },
  { id: 'scene2', role: 'context', narration: 'Google ne apna support page update kiya hai. Free plan mein ab sirf Flash-Lite model milega. Flash aur Pro, dono free users se hat jayenge.',
    visual: { type: 'bullets', heading: 'Bina AI plan (9 Oct se)', items: ['Flash-Lite: milega', 'Flash: nahi', 'Pro: nahi'] }, claimIds: ['c1'],
    delivery: { cue: 'Google ne apna support page update kiya hai. // Free plan mein ab sirf *Flash-Lite* model milega. // Flash aur Pro, / dono free users se hat jayenge.', energy: 'normal', pace: 'normal', tone: 'explaining' } },
  { id: 'scene3', role: 'explanation', narration: 'Flash chahiye, to AI Plus plan lena padega. Pro model sirf AI Pro aur Ultra mein milega. Aur AI Plus walon se bhi Pro hat raha hai.',
    visual: { type: 'bullets', heading: 'Google AI plans', items: ['AI Plus: Flash-Lite, Flash', 'AI Pro: Flash-Lite, Flash, Pro', 'AI Ultra: Flash-Lite, Flash, Pro'] }, claimIds: ['c2', 'c3', 'c4'],
    delivery: { cue: 'Flash chahiye, / to AI Plus plan lena padega. // Pro model sirf AI Pro aur Ultra mein milega. // Aur AI Plus walon se bhi Pro hat raha hai.', energy: 'normal', pace: 'normal', tone: 'explaining' } },
  { id: 'scene4', role: 'takeaway', narration: 'Pehle socho, tum Gemini se kaun-sa kaam karwate ho. Roz ke sawaal aur chhote summary, Flash-Lite se ho sakte hain. Lambi coding ya mushkil reasoning ke liye, paid plan ya doosra tool dekho.',
    visual: { type: 'bullets', heading: 'Ab kya karein?', items: ['Roz ke sawaal: Flash-Lite', 'Chhote summary: Flash-Lite', 'Lambi coding: paid plan / doosra tool'] }, claimIds: ['c5'],
    delivery: { cue: 'Pehle socho, / tum Gemini se kaun-sa kaam karwate ho. // Roz ke sawaal aur chhote summary, / Flash-Lite se ho sakte hain. // Lambi coding ya mushkil reasoning ke liye, / paid plan ya doosra tool dekho.', energy: 'normal', pace: 'normal', tone: 'advice' } },
  { id: 'scene5', role: 'cta', narration: 'Tum Gemini ka kaun-sa model sabse zyada use karte ho? Comment mein batao, main reply karunga.',
    visual: { type: 'cta', headline: 'Kaun-sa model use karte ho?', sub: 'Comment mein batao' }, claimIds: [],
    delivery: { cue: 'Tum Gemini ka kaun-sa model sabse zyada use karte ho? // Comment mein batao, / main reply karunga.', energy: 'normal', pace: 'normal', tone: 'warm' } },
];

const pkg = {
  schemaVersion: 1,
  topic: {
    title: 'Free Gemini mein 9 October se kya badlega?',
    pillar: 'news',
    series: 'AI & Tech News: What Changed?',
    audience: 'India: students, working professionals and developers who use Gemini free',
    problem: 'From 9 October 2026, Gemini on a personal account without an AI plan keeps only the Flash-Lite model.',
    question: 'Free Gemini mein 9 October se kaun-sa model bachega, aur kya karein?',
    takeaway: 'Roz ke chhote kaam Flash-Lite se; lambi coding ya mushkil reasoning ke liye paid plan ya doosra tool.',
  },
  language: 'hinglish',
  hooks: [
    { text: 'Kya tum free mein Gemini use karte ho?', angle: 'question', rationale: 'Direct you-question to free users, then the 9 October date as the stake.' },
    { text: '9 October se free Gemini mein sirf Flash-Lite.', angle: 'news', rationale: 'The change itself, dated, for a later A/B test.' },
    { text: 'Free Gemini se Flash aur Pro hat rahe hain.', angle: 'contrast', rationale: 'Loss framing: what free users lose.' },
  ],
  recommendedHook: 0,
  hookRationale: 'A question free users answer yes to, then a dated change that affects them.',
  scenes,
  demo: { required: false, instructions: [], essential: false },
  cta: { text: 'KAUN-SA MODEL USE KARTE HO?', action: 'comment' },
  cover: { text: 'FREE GEMINI: 9 OCT SE BADLAV' },
  sources: [
    { id: 's1', url: GOOGLE, publisher: 'Google', title: 'Changes to Gemini model access and limits - Gemini Apps Help', publishedAt: null, retrievedAt: NOW, evidenceId: null, verifiedAt: null, linkTrusted: true },
    { id: 's2', url: 'https://www.androidauthority.com/google-gemini-free-ai-plus-usage-limits-3719012/', publisher: 'Android Authority', title: 'Google Gemini free and AI Plus usage limits', publishedAt: '2026-10-05', retrievedAt: '2026-10-07', evidenceId: null, verifiedAt: null, linkTrusted: true },
  ],
  claims: [
    { id: 'c1', text: 'From 9 October 2026, Gemini Apps on a personal account without a Google AI plan offer only the Flash-Lite model (Google help page, model availability table).', type: 'confirmed_fact', sourceIds: ['s1', 's2'] },
    { id: 'c2', text: 'After these changes, Google AI Plus includes Flash-Lite and Flash, but not Pro.', type: 'confirmed_fact', sourceIds: ['s1'] },
    { id: 'c3', text: 'After these changes, the Pro model is available with Google AI Pro and AI Ultra.', type: 'confirmed_fact', sourceIds: ['s1'] },
    { id: 'c4', text: 'AI Plus subscribers receive an email saying when the changes take effect for them.', type: 'confirmed_fact', sourceIds: ['s1'] },
    { id: 'c5', text: 'Everyday questions and short summaries can work on Flash-Lite; long coding or hard reasoning may need a paid plan or another tool.', type: 'advice', sourceIds: [] },
  ],
  disclosures: {
    syntheticVoice: false, aiGeneratedVisuals: false, illustrativeVisuals: false, syntheticPresenter: false, aiTwin: false,
    syntheticVideo: false, virtualBackground: false, stockFootage: null, sponsorship: null,
    notes: ['Facts read on Google\'s Gemini help page on 8 Oct 2026; the page names no countries, so the video does not claim India.'],
  },
  platforms: {
    youtube: {
      title: 'Free Gemini mein 9 October se kya badlega? Flash-Lite, Flash, Pro | AI & Tech News',
      description: 'Free mein Gemini use karte ho? 9 October 2026 se, bina AI plan wale personal account par sirf Flash-Lite model milega.\n\nGoogle ke help page ke hisaab se:\n- Bina plan: Flash-Lite\n- AI Plus: Flash-Lite, Flash\n- AI Pro aur AI Ultra: Flash-Lite, Flash, Pro\n\nRoz ke sawaal aur chhote summary Flash-Lite se ho sakte hain. Lambi coding ya mushkil reasoning ke liye paid plan ya doosra tool dekho.\n\nSource: Google, Changes to Gemini model access and limits: ' + GOOGLE + '\n\nTum Gemini ka kaun-sa model sabse zyada use karte ho? Comment mein batao.',
      tags: ['Gemini', 'Google Gemini', 'Gemini Flash-Lite', 'Gemini Pro', 'Google AI Plus', 'AI news Hindi', 'AI PopUp'],
      containsSyntheticMedia: true,
    },
    instagram: {
      caption: 'Free Gemini mein 9 October se kya badlega? Bina AI plan sirf Flash-Lite. AI Plus mein Flash, aur Pro sirf AI Pro / Ultra mein. Source: Google help page. Tum kaun-sa model use karte ho? Comment mein batao.',
      hashtags: ['#Gemini', '#GoogleGemini', '#AINews', '#AIPopUp', '#TechHindi'],
      isAiGenerated: true,
    },
  },
  timeSensitive: true,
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
const item = createContentItem(db, { title: pkg.topic.title, series: 'ai-news', pillar: 'news', language: 'hinglish', state: 'scripted' });
const v = addVersion(db, item.id, pkg, { createdBy: 'claude', note: 'Video A (avatar route): script from SCRIPTS-3-VIDEOS.md, facts re-read on Google help page 8 Oct 2026', actor: 'claude' });
console.log(`created ${item.id} version ${v?.id ?? '(see app)'}`);
