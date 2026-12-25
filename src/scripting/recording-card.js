// The recording card (AI Edit plan, stage 3), made from the script and its storyboard: the checklist
// from what went wrong on earlier shoots, then shot by shot — how to say it, the line with its pauses
// (/ short, // long) and stressed words, whether it must be said exactly (★: it carries a fact found
// in its source, whose own sentence is shown under it; a fact not found there is named, to check
// before saying it), and what the screen shows meanwhile. Each shot is recorded on its own, twice. The Facebook
// cut (Reels ≤ 90 s) is marked, so the points it keeps are said so that they stand on their own.
import { cueWords } from '../content/package-schema.js';
import { planApproved } from '../content/plan-approval.js';
import { autoCue, ROLE_DELIVERY } from '../content/delivery.js';
import { truncate } from '../core/util.js';
import { datesIn, numbersIn } from './fact-proof.js';
import { planFbCut, pointSeconds } from './fb-cut.js';

// The 15 Oct shoot's lessons (PLAYBOOK §14–15), in the order they are set up.
export const CHECKLIST = Object.freeze([
  { id: 'phone', text: 'Phone upright on a stand at eye height, main camera, 1080p at 30 or 60 fps, HDR video off, lens wiped.' },
  { id: 'prompter', text: 'The teleprompter on the laptop right under the phone (Studio → AI Edit → Teleprompter, shot by shot): your eyes stay near the lens.' },
  { id: 'light', text: 'Light in front of you (a window or a lamp), never behind you.' },
  { id: 'quiet', text: 'Fan and AC off, door shut: your voice must be far above the room (on 15 Oct the fan was only 18 dB under it).' },
  { id: 'shirt', text: 'A shirt that stands out from the wall behind you: no grey shirt on a grey wall (the background change cannot tell them apart).' },
  { id: 'test', text: 'A 10-second test take first (Studio → Record → Check a test take); fix what it says.' },
  { id: 'takes', text: 'Each shot on its own, two takes each, with a breath of silence before and after.' },
  { id: 'exact', text: 'Lines marked ★ exactly as written (their fact is in the source, quoted under them); say the others in your own words.' },
]);

const SHOW = (scene) => (scene.shot === 'cutaway' ? 'full screen' : scene.layout === 'split' ? 'half screen, you on top' : null);
const publisher = (pkg, id) => pkg.sources.find((s) => s.id === id)?.publisher ?? 'the source';
const MOTION_LINE = {
  big: (m) => `Big: ${m.value}`,
  rules: (m) => `Rules list: ${m.title}`,
  timeline: (m) => `Timeline: ${m.events.map((e) => e.date).join(' → ')}`,
  access: (m) => `What it can reach: ${m.title}`,
  end: (m) => `Closing question: ${m.question.replace(/\*/g, '')}`,
  quote: (m, pkg) => `Quote (${publisher(pkg, m.sourceId)}): "${truncate(m.text, 90)}"`,
};

/** What the screen shows while he says a point, in words (from its clip, or his face / the card). */
export function screenOf(scene, pkg) {
  const b = scene.broll;
  const where = SHOW(scene);
  const at = where ? ` (${where})` : '';
  if (scene.visual?.type === 'media' || b?.kind === 'recording') return 'Your own screen recording';
  if (b?.kind === 'page') {
    const p = b.page;
    const extras = [p.stamps?.length ? `stamp "${p.stamps[0].text}"` : null, p.type ? 'the typing re-created' : null, p.click ? `"${p.click.text}" pressed` : null].filter(Boolean);
    return `${publisher(pkg, p.sourceId)} page: "${truncate(p.marks[0]?.text ?? '', 90)}" highlighted${extras.length ? `, ${extras.join(', ')}` : ''}${at}`;
  }
  if (b?.kind === 'motion') return `${MOTION_LINE[b.motion.type]?.(b.motion, pkg) ?? 'A motion card'}${at}`;
  if (b?.kind === 'stock' || b?.kind === 'ai') return `${b.kind === 'ai' ? 'An AI clip' : 'A stock clip'}${at}`;
  if (['camera', 'avatar'].includes(pkg.presenter?.mode)) return 'Your face';
  const v = scene.visual;
  return `Card: ${v.headline ?? v.heading ?? v.value ?? v.label ?? v.type}`;
}

/**
 * The card: { title, language, seconds, checklist, shots: [{ n, sceneId, role, energy, pace, tone,
 * cue, exact, facts, quote, unproven, screen, seconds, inFbCut }], fbCut: { needed, seconds, dropped:
 * [shot n] }, storyboardApproved }. durations: { [sceneId]: seconds } from a render, else estimated
 * from words. proof: claimProof() of the script — with it, ★ needs a fact found in the source (its
 * sentence is `quote`, `unproven` the facts not found); without it, any sourced claim is ★.
 */
export function recordingCard(pkg, { durations = null, proof = null } = {}) {
  const proofOf = Object.fromEntries((proof ?? []).map((p) => [p.claimId, p]));
  const fb = planFbCut(pkg, { durations });
  const shots = pkg.scenes.map((s, i) => {
    const d = s.delivery ?? {};
    const role = ROLE_DELIVERY[s.role] ?? ROLE_DELIVERY.explanation;
    const claims = pkg.claims.filter((c) => s.claimIds.includes(c.id) && c.type !== 'advice');
    const proofs = claims.map((c) => proofOf[c.id]).filter(Boolean);
    const quoted = proofs.find((p) => p.quote);
    const exact = proof ? Boolean(quoted) : claims.length > 0;
    const unproven = proof ? [...new Set(proofs.flatMap((p) => [...p.missing, ...(p.unchecked ?? []).map((u) => u.text), ...(p.review ?? []).map((r) => r.text)]))].slice(0, 6) : [];
    return {
      n: i + 1,
      sceneId: s.id,
      role: s.role,
      energy: d.energy ?? role.energy,
      pace: d.pace ?? role.pace,
      tone: d.tone ?? role.tone,
      cue: d.cue && cueWords(d.cue) === cueWords(s.narration) ? d.cue : autoCue(s.narration),
      exact,
      quote: quoted ? { text: truncate(quoted.quote, 200), publisher: publisher(pkg, quoted.sourceId) } : null,
      unproven,
      facts: [...numbersIn(s.narration).map((x) => x.text), ...datesIn(s.narration).map((x) => x.text)],
      screen: screenOf(s, pkg),
      seconds: Math.round(pointSeconds(s, durations) * 10) / 10,
      inFbCut: fb.sceneIds.includes(s.id),
    };
  });
  return {
    title: pkg.topic.title,
    language: pkg.language,
    seconds: Math.round(shots.reduce((t, s) => t + s.seconds, 0)),
    checklist: CHECKLIST,
    shots,
    fbCut: { needed: fb.needed, seconds: fb.seconds, dropped: fb.dropped.map((id) => pkg.scenes.findIndex((s) => s.id === id) + 1) },
    storyboardApproved: planApproved(pkg),
  };
}

/** The card as Markdown for the phone (86-style): *stress* in bold, the pause marks kept. */
export function recordingCardMarkdown(card) {
  const bold = (cue) => cue.replace(/\*([^*]+)\*/g, '**$1**');
  const lines = [
    `# Recording card: ${card.title}`,
    '',
    `About ${card.seconds} s · ${card.shots.length} shots · \`/\` short pause · \`//\` long pause · **bold** = stress · ★ = say it exactly${card.storyboardApproved ? '' : ' · storyboard not approved yet: the screen notes may change'}`,
    '',
    '## Before you record',
    ...card.checklist.map((c) => `- [ ] ${c.text}`),
    ...(card.fbCut.needed ? ['', `**Facebook cut (≤ 90 s, ~${card.fbCut.seconds} s):** shots ${card.fbCut.dropped.join(', ')} are left out there, so the others must make sense without them.`] : []),
    '',
    '## Shots',
  ];
  for (const s of card.shots) {
    lines.push('', `### Shot ${s.n} · ${s.role}${s.exact ? ' ★' : ''} · ~${s.seconds} s`, `*${[s.energy, s.pace, s.tone].filter(Boolean).join(' · ')}*${s.inFbCut ? '' : ' · not in the Facebook cut'}`, '', `> ${bold(s.cue)}`, '');
    if (s.exact && s.facts.length) lines.push(`★ Say exactly: ${s.facts.join(', ')}`);
    if (s.quote) lines.push(`Source (${s.quote.publisher}): "${s.quote.text}"`);
    if (s.unproven?.length) lines.push(`⚠ Not found in the source: ${s.unproven.join(', ')} — check it before you say it.`);
    lines.push(`Screen: ${s.screen}`);
  }
  return `${lines.join('\n')}\n`;
}
