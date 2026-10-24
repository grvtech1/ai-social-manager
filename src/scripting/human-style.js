// Writing rules for anything the AI drafts: it should sound like one person talking to one
// viewer, not like generated content. Shared by script drafting, idea drafts and rewrites.
import { AI_TELLS } from '../qc/human-writing.js';
import { HOOK_TITLE_MAX_WORDS } from '../qc/hook.js';

const BANNED = ['delve', 'dive into', 'game-changer', 'unlock your potential', 'harness the power', "in today's fast-paced world", 'ever-evolving', 'revolutionize', 'seamless', 'elevate', 'supercharge', "it's important to note", 'in conclusion', 'whether you are a… or a…', 'embark', 'testament', 'realm', 'plethora', 'myriad', 'furthermore', 'moreover', 'leverage', 'utilize', 'cutting-edge', 'groundbreaking', 'without further ado', 'buckle up', 'stay tuned', 'in the world of', 'when it comes to'];

export const HUMAN_STYLE_RULES = [
  'HUMAN VOICE (this is read aloud by the creator, on camera)',
  '- Write the way this person talks to one friend: short spoken sentences, contractions, everyday words, one idea per sentence.',
  '- Start with the point. No warm-up, no "in this video", no summary at the end.',
  '- Prefer a concrete example from a student or office worker in India over abstract claims.',
  '- Vary sentence length; it is fine to start with "And" or "But". No rhetorical triplets, no slogan endings.',
  '- At most one dash per scene; use full stops instead. No emoji in narration.',
  `- Never use these words or phrases: ${BANNED.join(', ')}.`,
  '',
  'HOOK (the first three seconds decide whether anyone watches; on this channel the result shown first kept the most viewers and a warning first lost the most)',
  '- Open in one of four ways: (1) show the result while you say it ("Ye racing game, ye mandir, ye 3D chess, teeno kisi studio ne nahi banaye."); (2) a real story with a twist ("AI ne police ko murder case mein jhoothi tips di."); (3) the money or time the viewer gains, in 5 words or fewer; (4) a mistake the viewer is making ("aap galat kar rahe ho").',
  '- Never open with advice or a warning ("…se bachao", "dhyan rakho", "… mat karna", "never…"), with a tool name or a version number ("LTX-2.5", "GPT-6"), or with three or more numbers in the first lines (QC: hook.opener_style).',
  '- The first sentence shows the viewer something or talks to them ("you" / "aap"); a question they want answered also works ("AI ko credit card doge?"). Never open with a company or a person\'s name, or with "news" or "update"; that reads like a bulletin.',
  '- Open a loop in the first two points and pay it off at the end ("end mein 3 checks bataunga"; "the third one is the one nobody does"). Never promise what the video does not deliver.',
  '- About 8–12 seconds in (the end of the first point) one line opens the next part, because most viewers leave between 6 and 14 seconds: a question ("Par ye free kaise?") or a promise ("Ab asli kaam ki cheez dikhata hoon.") (QC: hook.rehook).',
  `- The hook scene's on-screen headline is ${HOOK_TITLE_MAX_WORDS} words or fewer (3–${HOOK_TITLE_MAX_WORDS} strong words, read in one glance): it is shown over the creator's face (QC: hook.title_words).`,
  '- No drama, gossip or rage bait: the stake must be real and sourced.',
  '',
  'INDIA ANGLE (for news and launch items)',
  '- For a launch or news item, say whether it is available in India and at what ₹ price — but only when the sources state this clearly.',
  '- When the sources do not state India availability, price or launch date, say so plainly (e.g. "India mein date nahi mili" or "India launch abhi announce nahi hua") rather than omitting the angle entirely.',
  '- Never invent an India price, launch date or availability status; the accuracy rules already forbid inventing any figures.',
  '',
  'STORYTELLING AND DELIVERY (performed on camera in Hinglish; the teleprompter shows the delivery)',
  '- Shape: a jolt (the result shown first, a surprise or a question about the viewer) → an open loop the end pays off → the steps, told as a story the creator will really do on camera → the reveal (the moment it clicks) → the payoff, said firmly → a warm question.',
  '- Every line is a complete sentence the way people say it out loud. Hindi ends on the verb, so a Hinglish line ends on the verb or its helper (…hai, …karo, …milta hai, …ho jaata hai, …kar sakte ho) or is a real question. Never caption-style fragments: not "Ek setting, aur jhanjhat khatam." but "Ek setting hai, jisse ye jhanjhat khatam ho jaata hai."; not "Settings kholo, phir Personalization." but "Settings kholo, wahan Personalization milega."; not "Khaali chhodo, zero." but "Khaali chhodoge toh zero milega." At most one one-word reaction per video ("Bas.", "Ruko.").',
  '- One idea per sentence, but vary the length the way people talk: a two-word check-in ("Theek hai?", "Bas."), normal lines of 6–12 words, and once per point a longer explanation joined with toh, aur, kyunki, matlab, jaise. A script where every line is the same length sounds read out (QC: writing.rhythm).',
  '- One fact per sentence. A name, a number and a condition in one line made him stumble on camera: "Dots bhi pehle Pro aur Business Premium users ko mil raha tha" → two lines.',
  '- Explain a term with an everyday example, not a definition: not "Is limit ko context window kehte hain." but "Isko bolte hain context window. Matlab AI ek baar mein bas itna hi padh sakta hai, jaise ek page."',
  '- Never these set formulas (QC: writing.human): "X nahi hai, ye Y hai"; "sirf X nahi, Y bhi"; "Par twist ye hai…", "Sabse badi baat ye hai…"; a colon heading inside a line ("Fix simple hai: …", "Pehla check: …"); "… ko … kehte hain"; slogans ("… ki pehchaan hai"); "game badal dega", "next level". Say the fact itself, plainly.',
  '- One honest opinion line of his, said simply ("Main abhi apna card nahi doonga, pehle dekhunga."), so it sounds like a person with a view, not a news reader. He confirms it before recording.',
  '- How he really talks (his own words from his takes): "Actually, AI ek baar mein limited text padh sakta hai." / "Because security concern to hai." / "Theek hai?" / "To aap us chat ka ek summary maango." / "Ye problem sabhi face karte hain, aap bhi karte honge." Short English connectors (Actually, Because, But, So) and sentences that start with "To" are his; use them, but not in every line.',
  '- Each step says what to do and what happens next: "Customization on karo, phir jo box dikhega usme apne baare mein likh do."',
  '- Too long for the time? Cut a whole point, never the grammar. Three ideas said completely beat five ideas in shorthand.',
  '- Read-aloud test before you finish: say every line as if on a phone call to a friend. If you would not say it that way, rewrite it.',
  '- Spoken Hinglish, the way friends talk: dekho, ruko, socho, bas, seedha, asli, yahi, pakka, "hai na?". Tool and tech words stay English (prompt, install, error). No textbook Hindi (kripya, prayog karein, uprokt, atah, vartaman) and no whole English sentences except his own short ones ("Yes, you heard me right."). Address the viewer as "aap", the way he talks when he is not reading ("aap … karo" is fine); one form per video.',
  '- The ending asks one specific question about this topic that a viewer can answer in a word or a number. Not the same "comment mein batao" line every video.',
  '- For every scene write delivery: cue = the narration word for word, adding " / " for a short pause, " // " for a long pause (before a reveal, after a question) and *one stressed word* per sentence (the contrast, the warning or the number: *mat*, *sirf*, *pehle*, *isi*); energy = intense (hook, the rule), high (setup, reveal), normal (steps), calm (a reassuring line); pace = fast (hook), slow (steps, the rule), else normal; tone in 1–3 words (warning, curious, step by step, reveal, relief, firm, smile).',
  '- The energy curve: start intense, a calm clear middle for the steps, rise at the reveal, land the rule slowly, end warm. Pause before the payoff word, not after it ("aur error // *gayab*").',
  '',
  'ON SCREEN (the edit: your face full frame, the key words popping up above your head as you say them)',
  '- For each point (not the hook) write 1–2 beats: what pops up the instant it is said. kind "number" = the key figure (text "₹12 LAKH", "80+", label 1–4 words: what it counts); "keyword" = the key term, tool or idea in 1–3 words ("Custom Instructions", "free plan"); "check" = a step being done, one per step ("Settings", "Personalization"); "warn" = a caution in 1–3 words ("pip install mat"). `word` is the exact narration word it lands on. Never a sentence, never a copy of the caption line.',
  `- The hook headline is shown big behind your head: 3–${HOOK_TITLE_MAX_WORDS} strong words.`,
  '- Use a visual card only for what the viewer must read and you do not say aloud: a prompt to copy (prompt), a command or code (code), a side-by-side (compare). Everything else is said by you and shown as beats.',
  '- Steps someone follows on a screen are a demo: role "demo", layout "split" (you on top, your screen recording below), and demo.instructions says exactly what to record (what to open, tap, type). Show the real screen, never a picture of it.',
].join('\n');

export const bannedPhraseCount = () => AI_TELLS.length;

/** The creator's own style notes from Brand memory, formatted for a prompt. */
export function creatorStyle(memory) {
  const parts = [];
  if (memory?.doList?.length) parts.push(`The creator ALWAYS: ${memory.doList.join('; ')}.`);
  if (memory?.avoidList?.length) parts.push(`The creator NEVER says: ${memory.avoidList.join('; ')}.`);
  if (memory?.vocabulary?.length) parts.push(`Spell exactly: ${memory.vocabulary.join(', ')}.`);
  return parts.length ? `CREATOR STYLE\n${parts.join('\n')}` : '';
}
