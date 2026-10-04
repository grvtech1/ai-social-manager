// Writing rules for anything the AI drafts: it should sound like one person talking to one
// viewer, not like generated content. Shared by script drafting, idea drafts and rewrites.
import { AI_TELLS } from '../qc/human-writing.js';
import { HOOK_MAX_WORDS } from '../qc/hook.js';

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
  'HOOK (the first three seconds decide whether anyone watches)',
  '- The first sentence talks to the viewer ("you" / "aap") and puts something of theirs at stake: money, time, privacy, their job, a mistake they are making.',
  '- A question they want answered works best ("AI ko credit card doge?"). Never open with a company or a person\'s name, or with "news" or "update"; that reads like a bulletin.',
  '- Open a loop in the first two points and pay it off at the end ("end mein 3 checks bataunga"; "the third one is the one nobody does"). Never promise what the video does not deliver.',
  `- The hook scene's on-screen headline is ${HOOK_MAX_WORDS} words or fewer: it is shown in a white box over the creator's face.`,
  '- No drama, gossip or rage bait: the stake must be real and sourced.',
  '',
  'STORYTELLING AND DELIVERY (performed on camera in Hinglish; the teleprompter shows the delivery)',
  '- Shape: a jolt (a warning, a surprise or a question about the viewer) → an open loop the end pays off → the steps, told as a story the creator will really do on camera → the reveal (the moment it clicks) → the payoff, said firmly → a warm question.',
  '- One breath per sentence: 4–10 words. A long line is two lines.',
  '- Spoken Hinglish, the way friends talk: dekho, ruko, socho, bas, seedha, asli, yahi, pakka, "hai na?". Tool and tech words stay English (prompt, install, error). No textbook Hindi (kripya, prayog karein, uprokt, atah, vartaman) and no whole English sentences. One form of address per video ("tum").',
  '- For every scene write delivery: cue = the narration word for word, adding " / " for a short pause, " // " for a long pause (before a reveal, after a question) and *one stressed word* per sentence (the contrast, the warning or the number: *mat*, *sirf*, *pehle*, *isi*); energy = intense (hook, the rule), high (setup, reveal), normal (steps), calm (a reassuring line); pace = fast (hook), slow (steps, the rule), else normal; tone in 1–3 words (warning, curious, step by step, reveal, relief, firm, smile).',
  '- The energy curve: start intense, a calm clear middle for the steps, rise at the reveal, land the rule slowly, end warm. Pause before the payoff word, not after it ("aur error // *gayab*").',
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
