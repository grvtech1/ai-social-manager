// "AI muqabla" on one scene (Studio → Script tab → "AI muqabla…" beside "Rewrite with AI…"): his rewrite instruction
// goes through the one scene-rewrite prompt (src/scripting/variants.js scenePrompt, the same text "Rewrite with AI"
// sends), each AI's scene is checked with the app's own line checks, and his pick becomes the video's new version and
// render exactly as a rewrite's result (applySceneRewrite). A scene rewrite is private work (his request is in it).
import { conflict, invalid } from '../core/errors.js';
import { truncate } from '../core/util.js';
import { validatePackage } from '../content/package-schema.js';
import { withDelivery } from '../content/delivery.js';
import { checkScriptQuality } from '../qc/script-quality.js';
import { lineChanges } from './line-guard.js';
import { applySceneRewrite, rewritableScene, sceneAsk, scenePrompt, sceneSchema, SCENE_SCHEMA_NAME, withRewrittenScene } from './variants.js';

const SUBJECT_MAX = 300;

function sceneOf(db, contentId, sceneId) {
  if (!sceneId) throw invalid('Choose a line of the script first.');
  return rewritableScene(db, contentId, sceneId);
}

/** Before the plan: the scene must be one a rewrite may change. */
export function scenePlanInputs({ db, contentId, target }) {
  sceneOf(db, contentId, target);
  return { privacyClass: 'private', extraCalls: 0 };
}

/** What the run keeps: the scene, his instruction (the rewrite's own input), the version it is about, for the window. */
export function sceneContext({ db, contentId, target, instructions }) {
  const { version, idx, scene } = sceneOf(db, contentId, target);
  const ask = sceneAsk(instructions).slice(0, 500);
  return { target, ask, versionId: version.id, subject: { kind: 'scene', sceneNo: idx + 1, before: truncate(scene.narration, SUBJECT_MAX), ask: truncate(ask, SUBJECT_MAX) } };
}

const changed = () => conflict('The script changed after these answers were written: they fit the older script', 'Ask again for the script as it is now, or choose none of these.');

/** The scene still on the version the compare is about: { version, pkg, idx }. */
function sameScene(db, run) {
  const found = sceneOf(db, run.content_id, run.context.target);
  if (found.version.id !== run.context.versionId) throw changed();
  return found;
}

/** The prompt both AIs get: the rewrite's own. */
export function sceneCompareInputs({ db, settings, contentId, context }) {
  const { pkg, idx } = sameScene(db, { content_id: contentId, context });
  const { system, user } = scenePrompt({ settings, pkg, idx, ask: context.ask });
  return { system, user, schema: sceneSchema, schemaName: SCENE_SCHEMA_NAME, privacyClass: 'private', pkg, idx };
}

/** What the video says: its lines, hooks and claims. Not its titles: there every word may have a capital. */
const saidIn = (pkg) => [...pkg.scenes.map((s) => s.narration), ...(pkg.hooks ?? []).map((h) => h.text), ...pkg.claims.map((c) => c.text)].join('\n');

const visualText = (v) => v.headline ?? v.heading ?? v.value ?? v.label ?? '';

/**
 * One AI's scene as a checked result: the package it would make must be valid; findings = first what the new narration
 * changed in figures, names and "nahi" (lineChanges; their number is factProblems), then the app's line checks on it
 * (AI-sounding words, unfinished Hinglish lines: checkScriptQuality) and the claim ids it gave that the video does not
 * have (a rewrite drops those).
 */
export function sceneCandidate({ inputs, data }) {
  const { pkg, idx } = inputs;
  const next = withRewrittenScene(pkg, idx, data);
  const check = validatePackage(withDelivery(next));
  if (!check.ok) throw new Error(`the new script is not complete: ${check.issues.slice(0, 2).map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  const scene = next.scenes[idx];
  const known = new Set(pkg.claims.map((c) => c.id));
  const report = checkScriptQuality({ hooks: [], scenes: [scene] }, { hinglish: pkg.language === 'hinglish' });
  const facts = lineChanges(pkg.scenes[idx].narration, scene.narration, saidIn(pkg));
  const checks = [
    ...facts,
    ...report.warnings.map((w) => `${w.line} → ${w.fix}`),
    ...data.claimIds.filter((id) => !known.has(id)).map((id) => `claim ${id} is not in this video: it is left out`),
  ];
  return {
    findings: checks.length, factProblems: facts.length, checks,
    output: {
      preview: { narration: scene.narration, visualType: scene.visual.type, visualText: visualText(scene.visual), bullets: scene.visual.items ?? [], why: data.why },
      payload: { scene: { narration: scene.narration, visual: scene.visual, claimIds: scene.claimIds } },
    },
  };
}

/** His pick: the chosen scene on the same version, then the new version and render, as "Rewrite with AI" does. */
export function applyScenePick({ db, run, entry }) {
  const { pkg, idx } = sameScene(db, run);
  const others = run.entries.filter((e) => e.label !== entry.label && e.outcome === 'ok').map((e) => e.label);
  const v = applySceneRewrite(db, run.content_id, withRewrittenScene(pkg, idx, entry.output.payload.scene), {
    createdBy: `ai-scene:${entry.provider}/${entry.model}`,
    note: `Scene ${idx + 1} rewritten (AI compare: ${entry.label} picked without seeing the names${others.length ? `, not ${others.join(', ')}` : ''}): ${truncate(run.context.ask, 100)}`,
  });
  return { ref: v.id, versionId: v.id, versionNo: v.version_no };
}
