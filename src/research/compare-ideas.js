// "AI muqabla" on one idea draft (Ideas → Idea inbox → AI muqabla): the refill's own prompt (the same stored evidence,
// titles not to repeat, viewers' questions) asks each AI for ONE idea; each draft is verified the way the inbox verifies
// drafts (quotes against the stored evidence and the live page, then the build + QC checks), and his pick goes into the
// Idea inbox as a draft, waiting for his approval like any other.
import { conflict } from '../core/errors.js';
import { resolvePrivacyClass } from '../ai/egress-guard.js';
import { fetchPage } from './fetch.js';
import { IDEA_DRAFTS_SCHEMA, IDEA_SCHEMA_NAME, ideaDraftInputs, ideaPrompts, saveVerifiedDraft, verifyDraft } from './idea-refill.js';

const noEvidence = () => conflict('Abhi koi stored evidence nahi hai: pehle Research chalao (Ideas → Sources)', 'Idea drafts sirf research ke stored evidence se bante hain.');

function prompt(db, settings) {
  const inputs = ideaDraftInputs(db);
  if (!inputs.evidence.length) throw noEvidence();
  return { ...inputs, ...ideaPrompts({ settings, ...inputs, count: 1 }) };
}

/** Before the plan: the class of the prompt the compare will really send (viewers' questions in it make it private). */
export function ideaPlanInputs({ db, settings }) {
  const { system, user } = prompt(db, settings);
  return { privacyClass: resolvePrivacyClass({ task: 'ideas', privacyClass: 'public', system, user }), extraCalls: 0 };
}

export function ideaCompareInputs({ db, settings }) {
  const { system, user, evidenceById } = prompt(db, settings);
  return { system, user, schema: IDEA_DRAFTS_SCHEMA, schemaName: IDEA_SCHEMA_NAME, privacyClass: 'public', evidenceById };
}

/** One AI's idea, verified as the inbox does: findings = claims that failed + build/QC problems. */
export async function ideaCandidate({ settings, inputs, data, model, fetcher = fetchPage }) {
  const draft = data.ideas[0];
  const v = await verifyDraft(draft, inputs.evidenceById, settings, { fetcher });
  const checks = [
    ...v.claims.filter((c) => !c.ok).map((c) => `${c.id}: ${c.note}`),
    ...v.problems,
  ];
  return {
    findings: checks.length, factProblems: null, checks,
    output: {
      preview: { title: draft.title, hook: draft.hooks[draft.recommendedHook]?.text ?? '', hooks: draft.hooks.map((h) => h.text), question: draft.question, takeaway: draft.takeaway, lines: draft.scenes.map((s) => s.narration), cover: draft.cover },
      payload: { verification: { idea: v.idea, claims: v.claims, problems: v.problems, ok: v.ok }, model },
    },
  };
}

/** His pick: the draft goes into the Idea inbox (pending if it passed, needs_fix otherwise), as a refill's would. */
export function applyIdeaPick({ db, entry }) {
  const draftId = saveVerifiedDraft(db, entry.output.payload.verification, entry.output.payload.model ?? entry.model);
  return { ref: draftId, draftId };
}
