// Video B: create the app's content item "Ghar se panic call aaye, to pehle ye 3 checks" (avatar
// route). Advice only, no statistics. The one factual line (AI can copy a voice) and the call-back
// advice cite the US FTC consumer alert, read on 8 Oct 2026.
//   node create-voice-scam.mjs            (dry run: validates and prints)
//   node create-voice-scam.mjs --save     (creates the item; prints its id)
import { paths } from '../../../../src/config.js';
import { openDatabase } from '../../../../src/db/database.js';
import { createContentItem, addVersion } from '../../../../src/content/store.js';
import { validatePackage } from '../../../../src/content/package-schema.js';

const SAVE = process.argv.includes('--save');
const NOW = new Date().toISOString();
const FTC = 'https://consumer.ftc.gov/consumer-alerts/2023/03/scammers-use-ai-enhance-their-family-emergency-schemes';

const scenes = [
  { id: 'scene1', role: 'hook', narration: 'Raat ko bhai ka call aaye, paise bhejo, emergency hai? Aaj AI se kisi ki bhi awaaz copy ho sakti hai. Paise bhejne se pehle, ye teen checks karo.',
    visual: { type: 'title', kicker: 'AI Safety', headline: 'Panic call aaye? Pehle 3 checks', sub: 'AI se awaaz copy ho sakti hai' }, claimIds: ['c1'],
    delivery: { cue: 'Raat ko bhai ka call aaye, / paise bhejo, emergency hai? // Aaj AI se kisi ki bhi awaaz copy ho sakti hai. // Paise bhejne se pehle, / ye teen checks karo.', energy: 'high', pace: 'normal', tone: 'urgent' } },
  { id: 'scene2', role: 'explanation', narration: 'Pehla check: call kaato, aur saved number pe wapas call karo. Naye number se aaya call, sabse bada red flag hai.',
    visual: { type: 'bullets', heading: 'Check 1', items: ['Call kaato', 'Saved number pe wapas call karo', 'Naya number = red flag'] }, claimIds: ['c2'],
    delivery: { cue: 'Pehla check: / call kaato, aur saved number pe wapas call karo. // Naye number se aaya call, / sabse bada red flag hai.', energy: 'normal', pace: 'normal', tone: 'explaining' } },
  { id: 'scene3', role: 'explanation', narration: 'Doosra check: family ka ek secret code word rakho. Aisa word rakho jo social media pe kabhi nahi aaya.',
    visual: { type: 'bullets', heading: 'Check 2', items: ['Family ka secret code word', 'Social media pe kabhi nahi'] }, claimIds: ['c3'],
    delivery: { cue: 'Doosra check: / family ka ek secret code word rakho. // Aisa word rakho jo social media pe kabhi nahi aaya.', energy: 'normal', pace: 'normal', tone: 'explaining' } },
  { id: 'scene4', role: 'takeaway', narration: 'Teesra check: jaldi aur darr, scam ki pehchaan hai. Asli family ek minute rukne se naraz nahi hogi. Aur OTP ya UPI PIN, kisi ko bhi mat batao.',
    visual: { type: 'bullets', heading: 'Check 3', items: ['Jaldi + darr = scam', 'Ek minute ruko', 'OTP / UPI PIN kabhi nahi'] }, claimIds: ['c4'],
    delivery: { cue: 'Teesra check: / jaldi aur darr, scam ki pehchaan hai. // Asli family ek minute rukne se naraz nahi hogi. // Aur OTP ya UPI PIN, / kisi ko bhi mat batao.', energy: 'normal', pace: 'normal', tone: 'firm' } },
  { id: 'scene5', role: 'cta', narration: 'Aur haan, ye awaaz bhi meri AI copy hai. Tumhari family ka code word ready hai? Aaj hi decide karo, aur comment mein done likho.',
    visual: { type: 'cta', headline: 'Code word ready hai?', sub: 'Comment mein "done" likho' }, claimIds: [],
    delivery: { cue: 'Aur haan, / ye awaaz bhi meri AI copy hai. // Tumhari family ka code word ready hai? // Aaj hi decide karo, / aur comment mein done likho.', energy: 'normal', pace: 'normal', tone: 'warm' } },
];

const pkg = {
  schemaVersion: 1,
  topic: {
    title: 'Ghar se panic call aaye, to pehle ye 3 checks',
    pillar: 'tutorial',
    series: 'AI Safety: Bacho aur Bachao',
    audience: 'India: families, students and working professionals who get calls from relatives',
    problem: 'AI voice cloning lets a scammer sound like a family member asking for money in an emergency.',
    question: 'Panic call aaye to paise bhejne se pehle kya check karein?',
    takeaway: 'Saved number pe call back karo, family code word rakho, jaldi aur darr pe ruk jao; OTP/UPI PIN kabhi mat batao.',
  },
  language: 'hinglish',
  hooks: [
    { text: 'Raat ko bhai ka call aaye, paise bhejo, emergency hai?', angle: 'question', rationale: 'A familiar scene with money at stake, then the promise of three checks.' },
    { text: 'Aaj AI se kisi ki bhi awaaz copy ho sakti hai.', angle: 'myth', rationale: 'Breaks the belief that a familiar voice is proof.' },
    { text: 'Paise bhejne se pehle ye 3 checks karo.', angle: 'outcome', rationale: 'Direct payoff framing for a later A/B test.' },
  ],
  recommendedHook: 0,
  hookRationale: 'A real-life scene viewers recognise, with money at stake, and an open loop (three checks).',
  scenes,
  demo: { required: false, instructions: [], essential: false },
  cta: { text: 'CODE WORD READY? COMMENT "DONE"', action: 'comment' },
  cover: { text: 'PANIC CALL? PEHLE 3 CHECKS' },
  sources: [
    { id: 's1', url: FTC, publisher: 'US Federal Trade Commission', title: 'Scammers use AI to enhance their family emergency schemes | Consumer Advice', publishedAt: '2023-03-20', retrievedAt: NOW, evidenceId: null, verifiedAt: null, linkTrusted: true },
  ],
  claims: [
    { id: 'c1', text: 'A scammer can use AI to clone a loved one\'s voice from a short audio clip, for example one posted online, and call sounding like them (US FTC consumer alert).', type: 'confirmed_fact', sourceIds: ['s1'] },
    { id: 'c2', text: 'Before acting on an emergency call, call the person back on a phone number you know is theirs.', type: 'advice', sourceIds: ['s1'] },
    { id: 'c3', text: 'Agree a family code word that has never been shared online, and ask for it on an emergency call.', type: 'advice', sourceIds: [] },
    { id: 'c4', text: 'Urgency and fear are warning signs; never share an OTP or UPI PIN with a caller.', type: 'advice', sourceIds: [] },
  ],
  disclosures: {
    syntheticVoice: false, aiGeneratedVisuals: false, illustrativeVisuals: false, syntheticPresenter: false, aiTwin: false,
    syntheticVideo: false, virtualBackground: false, stockFootage: null, sponsorship: null,
    notes: ['Advice only, no statistics. The voice-cloning fact and the call-back advice are from the US FTC alert (20 Mar 2023), read on 8 Oct 2026.'],
  },
  platforms: {
    youtube: {
      title: 'Ghar se panic call aaye? Paise bhejne se pehle ye 3 checks | AI voice scam',
      description: 'Raat ko bhai ka call aaye, "paise bhejo, emergency hai"? Aaj AI se kisi ki bhi awaaz copy ho sakti hai.\n\nPaise bhejne se pehle ye 3 checks:\n1. Call kaato, aur saved number pe wapas call karo. Naye number se aaya call sabse bada red flag hai.\n2. Family ka ek secret code word rakho, jo social media pe kabhi nahi aaya.\n3. Jaldi aur darr, scam ki pehchaan hai. OTP ya UPI PIN kisi ko mat batao.\n\nSource: US FTC, Scammers use AI to enhance their family emergency schemes: ' + FTC + '\n\nIs video ki awaaz bhi meri AI copy hai (meri consent se). Tumhari family ka code word ready hai? Comment mein "done" likho.',
      tags: ['AI voice scam', 'voice cloning', 'scam call', 'UPI fraud', 'cyber safety Hindi', 'AI PopUp'],
      containsSyntheticMedia: true,
    },
    instagram: {
      caption: 'Panic call aaye to paise bhejne se pehle 3 checks: saved number pe call back, family code word, aur jaldi + darr = scam. OTP/UPI PIN kabhi mat batao. Is video ki awaaz bhi meri AI copy hai. Code word ready? Comment mein "done" likho.',
      hashtags: ['#AIScam', '#VoiceCloning', '#CyberSafety', '#AIPopUp', '#UPISafety'],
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
const item = createContentItem(db, { title: pkg.topic.title, series: 'ai-safety', pillar: 'tutorial', language: 'hinglish', state: 'scripted' });
const v = addVersion(db, item.id, pkg, { createdBy: 'claude', note: 'Video B (avatar route): script from SCRIPTS-3-VIDEOS.md; FTC alert read 8 Oct 2026', actor: 'claude' });
console.log(`created ${item.id} version ${v?.id ?? '(see app)'}`);
