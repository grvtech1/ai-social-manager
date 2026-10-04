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
