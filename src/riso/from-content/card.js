// The shot card of a script-made Riso reel. The AI picks, shot by shot and from closed lists, a template, a drawing and words of the line
// (its answer is untrusted: it never reaches the card, only a checked choice does). What the checks and the engine refuse goes back to it, at most
// twice; a shot that still fails is drawn plain.
import { z } from 'zod';
import { AppError } from '../../core/errors.js';
import { untrusted, UNTRUSTED_RULE } from '../../ai/untrusted.js';
import { shotPlan, screenWords } from './shots.js';
import { TEMPLATES, templatesFor, cardOf } from './templates.js';
import { drawingsFor, meaningOf } from './drawings.js';
import { hangs } from './phrases.js';

const RETRIES = 2;
const thingSchema = z.object({ kind: z.string().max(60), words: z.string().max(300), at: z.string().max(80) });
const pickSchema = z.object({ id: z.string().max(8), template: z.string().max(30), things: z.array(thingSchema).max(6) });
export const CARD_SCHEMA = z.object({ shots: z.array(pickSchema).max(250) });

const SYSTEM = `You pick simple drawings and short on-screen words for an explainer reel. Return only valid JSON. ${UNTRUSTED_RULE}`;

function prompt(shots, kinds, refused, time) {
  const used = [...new Set(shots.flatMap(templatesFor))];
  const list = shots.map((s) => `${s.id} [${templatesFor(s).join('|')}] ${s.words.map((w) => w.w).join(' ')}`).join('\n');
  const again = time === 0 ? '' : `\n\nTry ${time + 1}. Your last answer was refused:\n${refused}`;
  return `For every shot below, pick one of the templates in its [ ] and fill its things, in order.
A thing is { "kind": a drawing name or "", "words": what is written on screen or "", "at": the spoken word of that shot it appears on }.

Templates:
${used.map((t) => `- ${t}: ${TEMPLATES[t].say}`).join('\n')}

Drawings ("kind"), only these: ${kinds.join(', ')}
${kinds.map((k) => `- ${k}: ${meaningOf(k)}`).join('\n')}

Rules:
- "words": copy 1 to 5 words IN A ROW from the shot, exactly as written. Never add a word or a number. Never drop a word that means "not": the meaning must stay true.
- "words" must make sense to someone who reads only them: a thing or a short thought ("sahi jawab", "tax kaise bachayein?"). Never start or stop on a joining word (ka, ke, mein, se, jo, aur, kaunse), never go across a colon, and past a comma only to the end of that part.
- "at": one word of the shot, an early one.
- Pick the drawing that shows what the shot is about; when none does, pick a template with no drawing in it, else "chat". Use different templates in shots that follow each other.
- Give every shot id once.

Shots (id [templates] what the voice says):
${untrusted('script', {}, list)}${again}`;
}

/** One thing of a pick, checked: { thing } to draw, or { problem } to tell the AI. */
function checkedThing({ kind, words, at }, want, shot, kinds) {
  if (want.kind && !kinds.includes(kind)) return { problem: `"${kind.slice(0, 20)}" is not a drawing (use one of: ${kinds.join(', ')})` };
  const blank = words.trim() === '';
  if (blank && want.need) return { problem: 'its words are missing' };
  const spoken = shot.words.map((w) => w.w).join(' '); // the line says it, and this shot of the line does
  const text = blank ? '' : screenWords(spoken, words) && screenWords(shot.text, words);
  if (text === null) return { problem: `"${words.slice(0, 40)}" is not words in a row of this line, or it runs on past a comma or a colon, or it leaves out a "not"` };
  if (hangs(text)) return { problem: `"${words.slice(0, 40)}" does not make sense alone` };
  if (text.length > want.max) return { problem: `"${words.slice(0, 40)}" is too long (at most ${want.max} letters)` };
  if (want.one && (/\s/.test(text) || text.length < 2)) return { problem: 'it must be one word of 2 to 16 letters' };
  return { thing: { kind: want.kind ? kind : '', text, at } };
}

/** One shot's pick, checked: { fill } or { problem }. */
function checkedPick(shot, pick, kinds) {
  if (!pick) return { problem: 'no answer for this shot' };
  const allowed = templatesFor(shot);
  if (!allowed.includes(pick.template)) return { problem: `"${pick.template.slice(0, 20)}" is not a template of this shot (use one of: ${allowed.join(', ')})` };
  const { things } = TEMPLATES[pick.template];
  const least = things.filter((t) => !t.optional).length;
  if (pick.things.length < least) return { problem: `${pick.template} needs ${least} things` };
  const checked = things.slice(0, pick.things.length).map((want, i) => checkedThing(pick.things[i], want, shot, kinds));
  const bad = checked.find((c) => c.problem);
  return bad ?? { fill: { template: pick.template, things: checked.map((c) => c.thing) } };
}

/** The shot an engine message is about ("scene 4", "scene 104" and "scene 4, split" = the line's second shot), or null. */
function shotOfMessage(message) {
  const m = /scene (\d+)(, split)?/.exec(message);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 100 ? `${n - 100}b` : `${n}${m[2] ? 'b' : 'a'}`;
}

/** What the engine refuses, shot by shot: Map id -> message. A message that names no shot counts for all of them. */
const byShot = (errors, ids) => new Map(errors.flatMap((e) => {
  const id = shotOfMessage(e);
  return (id ? [id] : ids).filter((x) => ids.includes(x)).map((x) => [x, e]);
}));

/** One question to the AI: the picks of `shots` as Map id -> pick; null when it could not answer. */
async function askAi(shots, { kinds, call, problems, time, log }) {
  const refused = shots.map((s) => `${s.id}: ${problems.get(s.id)}`).join('\n').slice(0, 4000);
  try {
    const { data } = await call({ system: SYSTEM, user: prompt(shots, kinds, refused, time), schema: CARD_SCHEMA, schemaName: 'riso_card_picks_v1' });
    return new Map(data.shots.map((p) => [p.id, p]));
  } catch (err) {
    log(`the AI did not pick the drawings: ${String(err.message).slice(0, 200)}`);
    return null;
  }
}

/** A fill as the AI would have picked it, to be checked again on another timing. */
const asPick = ([id, { template, things }]) => ({ id, template, things: things.map(({ kind, text, at }) => ({ kind, words: text, at })) });

/**
 * The reel's card and the picks it is made of: { card, picks, answered } (answered = did the AI answer at all).
 * call = the AI (structuredCall, bound); check(card) = what the engine says of a card: { refused, warned } messages;
 * kinds = the drawings the engine pack has; picks = what an earlier card was made of: the AI is asked only about the shots they do not fit.
 */
export async function makeCard({ timeline, kinds: all, call, check, series, picks: earlier = [], signal, log = () => {} }) {
  const kinds = drawingsFor(all, timeline.lines.map((l) => l.text).join(' '));
  const shots = shotPlan(timeline);
  const build = (fills) => cardOf(shots, fills, { kinds, series });
  let answered = false;
  let fills = new Map();
  let problems = new Map(shots.map((s) => [s.id, '']));
  const take = async (open, picks) => {
    const checked = open.map((s) => [s.id, checkedPick(s, picks.get(s.id), kinds)]);
    const tried = new Map([...fills, ...checked.filter(([, c]) => c.fill).map(([id, c]) => [id, c.fill])]);
    const said = tried.size > 0 ? await check(build(tried)) : { refused: [], warned: [] };
    const refused = byShot([...said.warned, ...said.refused], [...tried.keys()]);
    fills = new Map([...tried].filter(([id]) => !refused.has(id)));
    problems = new Map([...checked.filter(([, c]) => c.problem).map(([id, c]) => [id, c.problem]), ...refused]);
  };
  if (earlier.length > 0) await take(shots, new Map(earlier.map((p) => [p.id, p])));
  for (let time = 0; time <= RETRIES && problems.size > 0; time += 1) {
    signal?.throwIfAborted();
    const open = shots.filter((s) => problems.has(s.id));
    const picks = await askAi(open, { kinds, call, problems, time, log });
    if (!picks) break; // one ask tries every free AI, for minutes
    answered = true;
    await take(open, picks);
  }
  const done = async (use) => ({ card: build(use), picks: [...use].map(asPick), errors: (await check(build(use))).refused });
  let use = fills;
  let result = await done(use);
  while (result.errors.length > 0 && use.size > 0) { // the engine may name one bad shot at a time
    const bad = byShot(result.errors, [...use.keys()]);
    use = bad.size > 0 ? new Map([...use].filter(([id]) => !bad.has(id))) : new Map();
    result = await done(use);
  }
  if (result.errors.length > 0) throw new AppError('riso_card_failed', `The Riso engine did not accept the pictures: ${result.errors.join(' | ').slice(0, 300)}`);
  return { card: result.card, picks: result.picks, answered };
}
