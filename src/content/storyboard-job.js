// The storyboard job (AI Edit plan, stage 2) and its approval. The plan comes from
// src/scripting/storyboard.js (the AI's choice for each point, checked, or the rules). Here the
// engine captures the chosen source pages one at a time (each capture runs a browser), checks
// every line to highlight on the capture, and falls back to a quote card — the same line, word for
// word, its source named — when a page cannot be captured or the line is not on it. The storyboard
// is saved as a new version of the script without a render: he looks at it, changes any point with
// the usual pickers, looks over the captured pages (privacy) and approves it; the approval renders
// once his recording is there.
import { addVersion, currentVersion } from './store.js';
import { assertPlanSeen, planApproved, planHash, sceneMarks } from './plan-approval.js';
import { setBroll, withDisclosures } from './presenter.js';
import { editablePackage, saveAndRender } from './presenter-actions.js';
import { usesAiClips } from './line-facts.js';
import { validatePackage } from './package-schema.js';
import { evidenceByIds } from '../research/evidence.js';
import { quoteFits, sourceText } from '../research/source-words.js';
import { privateDetail } from '../core/pii.js';
import { capturePageAsset, isBotWall } from '../media/page-capture.js';
import { findPhrase } from '../media/page-text.js';
import { findTarget } from '../media/page-typing.js';
import { stockCredit } from '../media/stock.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { editPreferences, pointKind, recordDecision } from '../analytics/edit-learning.js';
import { keptChoices } from './storyboard-keep.js';
import { askedCheck, saidPackage, sameTakesCheck } from './his-words.js';
import { coldOpenOptions } from './cold-open.js';
import { getBrandMemory } from '../core/settings.js';
import { structuredCall } from '../ai/llm.js';
import { figureChoice, planStoryboard, QUOTE_MAX, QUOTE_SHARE } from '../scripting/storyboard.js';
import { conflict, invalid } from '../core/errors.js';
import { nowIso, parseJson, truncate } from '../core/util.js';

// A page this video captured in the last days is used again when every chosen line is on it.
const REUSE_DAYS = 3;
// Another capture (the Studio's) may be running: wait for it a few times before giving up on the page.
const BUSY_TRIES = 4;
const BUSY_WAIT_MS = 5000;
// The page clip schema numbers a typed-into field 0–199 (a page with more fields keeps its first 200).
const MAX_FIELD = 199;
// What he is told when a capture fails (the full error stays in the job log).
export const CAPTURE_REASON = { blocked_address: 'the site is on a local or blocked address', blocked_port: 'the site uses a port the capture does not open', timeout: 'the page took too long to load', busy: 'another capture was running', no_browser: 'no Edge or Chrome was found', capture_blocked: 'the site showed a bot check instead of the article', capture_login: 'the page opens only after a login' };

/** The capture of `url` to use again: this video's, recent, with every line on it; else null. */
function reusableCapture(db, contentId, url, lines) {
  const since = new Date(Date.now() - REUSE_DAYS * 86_400_000).toISOString();
  const rows = db.all("SELECT * FROM assets WHERE kind = 'page_still' AND content_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 10", contentId, since);
  return rows.find((a) => {
    const meta = parseJson(a.meta_json, null);
    return meta?.words && !isBotWall(meta) && (meta.url === url || meta.finalUrl === url) && lines.every((l) => findPhrase(meta.words, l.text));
  }) ?? null;
}

/** The form field to type into: the biggest text box, a multi-line one first; null when none. */
export function typingField(meta) {
  const boxes = (meta.fields ?? []).map((f, i) => ({ i, kind: f[4], area: f[2] * f[3] })).filter((f) => f.i <= MAX_FIELD && (f.kind === 'textarea' || f.kind === 'input'));
  const best = [...boxes].sort((a, b) => Number(b.kind === 'textarea') - Number(a.kind === 'textarea') || b.area - a.area)[0];
  return best ? best.i : null;
}

/**
 * For a point whose page and quote could not be used: the big card of the one sourced figure it says (`figure`,
 * from the rules), else his face.
 */
const plainInstead = (figure, choice, note) => (figure
  ? { ...figure, notes: [...choice.notes, ...(figure.notes ?? []), `${note}: the figure it says, big, instead`] }
  : { sceneId: choice.sceneId, kind: 'face', show: null, by: choice.by, why: 'Your face: the source could not be shown here.', notes: [...choice.notes, note] });

/**
 * A quote card of a page choice's first line, when the page cannot be shown — only when the line can
 * stand alone (most of one sentence, word for word) and names no private person's details.
 */
function quoteInstead(choice, reason, text, figure = null) {
  const line = choice.page.marks[0];
  if (!line || line.text.length > QUOTE_MAX) return plainInstead(figure, choice, `${reason}; the line is too long for a quote card`);
  const fits = quoteFits(text, line.text, { minShare: QUOTE_SHARE });
  if (!fits.ok) return plainInstead(figure, choice, `${reason}; the line cannot stand alone as a quote (${fits.reason})`);
  if (privateDetail(line.text)) return plainInstead(figure, choice, `${reason}; the line holds a ${privateDetail(line.text)}`);
  return {
    sceneId: choice.sceneId, kind: 'quote', show: choice.show, by: choice.by,
    why: truncate(`A quote card instead of the page: ${choice.why}`, 200),
    motion: { type: 'quote', text: line.text, sourceId: choice.page.sourceId, ...(line.word ? { word: line.word } : {}) },
    notes: [...choice.notes, `${reason}: a quote card shows the line instead`],
  };
}

async function captureWhenFree(capture, args) {
  for (let k = 1; ; k += 1) {
    try {
      return await capture(args);
    } catch (err) {
      if (err?.code !== 'busy' || k >= BUSY_TRIES) throw err;
      await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
    }
  }
}

/** A page choice with its capture: the lines on it kept, the typing field and the button found. */
export async function resolvePage({ db, pkg, contentId, capture, log, evidenceById, fresh = false, useAsset = null }, choice) {
  const source = pkg.sources.find((s) => s.id === choice.page.sourceId);
  const text = sourceText(evidenceById[source.evidenceId]);
  const point = pkg.scenes.findIndex((s) => s.id === choice.sceneId) + 1;
  const figure = () => figureChoice(pkg, evidenceById, choice.sceneId);
  // useAsset: a capture chosen by the caller (the page a shot showed); fresh: a shot made again captures anew
  let asset = useAsset ?? (fresh ? null : reusableCapture(db, contentId, source.url, choice.page.marks));
  if (!asset) {
    try {
      // The capture starts at the first line, so a line deep in an article is on the still.
      const top = truncate(choice.page.marks[0].text.split(/\s+/).slice(0, 8).join(' '), 200);
      asset = await captureWhenFree(capture, { db, url: source.url, contentId, publisher: source.publisher, top, log });
    } catch (err) {
      log(`point ${point}: ${source.publisher} could not be captured (${err.message})`, null, 'warn');
      return quoteInstead(choice, `the page could not be captured (${CAPTURE_REASON[err?.code] ?? 'the site did not let the capture through'})`, text, figure());
    }
  }
  const meta = parseJson(asset.meta_json, {});
  const marks = choice.page.marks.filter((m) => findPhrase(meta.words ?? [], m.text));
  const notes = choice.page.marks.filter((m) => !marks.includes(m)).map((m) => `"${truncate(m.text, 50)}" is not on the captured page`);
  if (!marks.length) return quoteInstead({ ...choice, notes: [...choice.notes, ...notes] }, 'its line is not on the captured page', text, figure());
  const field = choice.page.type ? typingField(meta) : null;
  if (choice.page.type && field === null) notes.push('the page has no text box: the typing is left out');
  const click = choice.page.click && findTarget(meta, choice.page.click.text) ? choice.page.click : null;
  if (choice.page.click && !click) notes.push(`"${choice.page.click.text}" is not on the page: the click is left out`);
  const page = { sourceId: source.id, marks, stamps: choice.page.stamps, ...(field !== null ? { type: { ...choice.page.type, field } } : {}), ...(click ? { click } : {}), blurImages: true, coverFields: true };
  return { ...choice, page, assetId: asset.id, notes: [...choice.notes, ...notes] };
}

/** The script with a point's choice on it: its clip and where it plays (half, full, or his face). */
export function applyChoice(pkg, choice) {
  if (choice.keep) return pkg;
  const broll = choice.kind === 'face' ? null : choice.kind === 'page' ? { kind: 'page', assetId: choice.assetId, page: choice.page } : { kind: 'motion', motion: choice.motion };
  const withClip = setBroll(pkg, choice.sceneId, broll);
  return { ...withClip, scenes: withClip.scenes.map((s) => {
    if (s.id !== choice.sceneId) return s;
    const { shot: _s, layout: _l, ...rest } = s;
    if (choice.kind === 'face') return { ...rest, layout: 'face' };
    // The half / full layout tail is presenter-actions withShow's rule too (putClip in src/looks/apply-looks.js uses it): change them together.
    return choice.show === 'full' ? { ...rest, layout: 'face', shot: 'cutaway' } : { ...rest, layout: 'split' };
  }) };
}

const countKinds = (choices) => Object.entries(choices.reduce((acc, c) => ({ ...acc, [c.kind]: (acc[c.kind] ?? 0) + 1 }), {})).map(([k, n]) => `${n} ${k}`).join(', ');

/**
 * Make the storyboard of a video (job 'content.storyboard'): plan, capture, check, save a version.
 * `capture` and `call` are the page capture and the AI call (tests pass their own).
 * Returns { versionNo, by, model, kinds, pagesToCheck, aiError }.
 */
export async function makeStoryboard({ db, secrets, settings, settingsNow = () => settings, contentId, asked = null, jobId = null, log = () => {}, capture = capturePageAsset, call = structuredCall, preferences = null }) {
  const pkg = editablePackage(db, contentId);
  const startVersion = currentVersion(db, contentId).id;
  const asAsked = askedCheck({ db, contentId, asked, settings, settingsNow, heard: true });
  asAsked();
  const evidence = evidenceByIds(db, pkg.sources.map((s) => s.evidenceId).filter(Boolean));
  const evidenceById = Object.fromEntries(evidence.map((e) => [e.id, e]));
  const ai = await editAiSettings({ settings, secrets });
  log(`storyboard by ${ai.source}${ai.model ? ` (${ai.model})` : ''}`);
  const learned = preferences ?? editPreferences(db, getBrandMemory(db));
  if (learned.length) log(`storyboard follows ${learned.length} standing preference(s) from his decisions and numbers`);
  // The half screen's order in this video (its own choice, else Setup's): with the clip on top, a scene for every point.
  const splitOrder = (pkg.presenter?.splitOrder ?? settings.presenter?.splitOrder) === 'clipTop' ? 'clipTop' : 'faceTop';
  const sameTakes = sameTakesCheck(db, contentId);
  let said = null; // what the video still says; not sure of it: no AI is asked, and the rules make the plan
  try { said = saidPackage(db, contentId, pkg); } catch (err) { if (err?.code !== 'words_unsure') throw err; log(err.message); }
  const check = () => { asAsked(); sameTakes(); };
  const plan = await planStoryboard({ pkg: said ?? pkg, evidence, settings: ai.settings, preferences: learned, splitOrder, log, call: ai.none || !said ? null : (a) => call({ db, secrets, settings: ai.settings, jobId, contentId, check, ...a }) });
  // Scenes he changed himself (by:'owner') are carried forward unchanged so "Make it again"
  // does not overwrite his deliberate picks.  A scene whose id is no longer in the script is
  // dropped by keptChoices — a script change that removed a scene must also re-plan it.
  const kept = keptChoices(pkg);
  const choices = [];
  for (const choice of plan.scenes) {
    const ownerEntry = kept.get(choice.sceneId);
    if (ownerEntry) {
      // Keep his choice exactly as it is: applyChoice with keep:true is a no-op on the package,
      // and by:'owner' is preserved in the new storyboard.scenes so the next run keeps it too.
      choices.push({ sceneId: ownerEntry.sceneId, kind: ownerEntry.kind, by: 'owner', why: ownerEntry.why ?? '', notes: ownerEntry.notes ?? [], keep: true });
    } else {
      choices.push(choice.kind === 'page' ? await resolvePage({ db, pkg, contentId, capture, log, evidenceById }, choice) : choice);
    }
  }
  const withChoices = choices.reduce(applyChoice, pkg);
  const withDisc = withDisclosures(withChoices, { stockFootage: stockCredit(db, withChoices), syntheticVideo: usesAiClips(db, withChoices) });
  // Cold-open carry-forward: keep the explicit choice if its scene is still eligible after the new
  // storyboard; drop to auto (remove the field) if the scene was removed or lost its real clip.
  const newIds = new Set((withDisc.scenes ?? []).map((s) => s.id));
  const eligibleIds = new Set(coldOpenOptions(withDisc).map((o) => o.sceneId));
  const keptColdOpen = pkg.coldOpen === undefined
    ? {}
    : pkg.coldOpen === null
      ? { coldOpen: null }
      : (newIds.has(pkg.coldOpen.sceneId) && eligibleIds.has(pkg.coldOpen.sceneId))
        ? { coldOpen: pkg.coldOpen }
        : {};
  const next = {
    ...withDisc,
    ...keptColdOpen,
    storyboard: { madeAt: nowIso(), by: truncate(plan.by, 120), approvedAt: null, scenes: choices.map((c) => ({ sceneId: c.sceneId, kind: c.kind, by: c.by, why: truncate(c.why, 200), notes: c.notes.slice(0, 8).map((n) => truncate(n, 300)) })) },
  };
  const checked = validatePackage(next);
  if (!checked.ok) throw invalid(`The storyboard does not fit the script: ${checked.issues.slice(0, 3).map((i) => `${i.path} ${i.message}`).join('; ')}`);
  // He may have changed the script (or approved the video) while the pages were captured: never undo that.
  editablePackage(db, contentId);
  if (currentVersion(db, contentId).id !== startVersion) throw conflict('The script changed while the storyboard was being made: make it again');
  const v = addVersion(db, contentId, next, { createdBy: 'storyboard', note: `Storyboard (${truncate(plan.by, 60)})`, actor: 'system' });
  const pagesToCheck = choices.filter((c) => c.kind === 'page').map((c) => c.assetId);
  log(`storyboard v${v.version_no}: ${countKinds(choices)}${kept.size ? `; ${kept.size} kept from his change${kept.size === 1 ? '' : 's'}` : ''}${pagesToCheck.length ? `; ${pagesToCheck.length} page(s) to look over before approving` : ''}`);
  return { versionNo: v.version_no, by: plan.by, model: ai.model, kinds: countKinds(choices), pagesToCheck, aiError: plan.aiError, retried: plan.retried ?? 0, kept: kept.size };
}

/**
 * He approves the storyboard: every captured page must have had his privacy look. The approval is
 * a new version; it renders now when his recording is there, else it waits for it.
 *
 * `versionId`: the version the screen showed (the older screen sends none); an older one is refused (409). An approval is
 * of the plan as it is now (`approvedHash`, AI-voice videos only: a video from his recording keeps its approval as before): when a
 * scene or the words changed after an earlier approval, this approves anew.
 *
 * `skipRender: true` saves the approved version without queueing a render — used by the full-AI
 * flow, where `onStoryboardApproved` (full-ai.js) decides whether to queue AI clips or a plain
 * render after this returns.
 */
export function approveStoryboard(db, settings, contentId, { skipRender = false, versionId = null } = {}) {
  const pkg = editablePackage(db, contentId);
  assertPlanSeen(currentVersion(db, contentId), versionId);
  if (!pkg.storyboard) throw invalid('There is no storyboard yet: make one first');
  if (planApproved(pkg)) return { already: true };
  const pages = [...new Set(pkg.scenes.filter((s) => s.broll?.kind === 'page').map((s) => s.broll.assetId))];
  const unchecked = pages.map((id) => db.get('SELECT id, original_name, privacy_checked FROM assets WHERE id = ?', id)).filter((a) => a && !a.privacy_checked);
  if (unchecked.length) throw invalid(`Look over the captured page${unchecked.length > 1 ? 's' : ''} first (no private person's name, email, phone number or face readable): ${unchecked.map((a) => a.original_name).join(', ')}`);
  const leaky = pkg.scenes.findIndex((s) => s.broll?.kind === 'motion' && privateDetail(JSON.stringify(s.broll.motion)));
  if (leaky >= 0) throw invalid(`Point ${leaky + 1}'s card shows a ${privateDetail(JSON.stringify(pkg.scenes[leaky].broll.motion))}: change it first`);
  recordDecision(db, contentId, 'storyboard.approve', { kinds: pkg.scenes.map(pointKind), changedByHim: pkg.storyboard.scenes.filter((s) => s.by === 'owner' || s.kind !== pointKind(pkg.scenes.find((x) => x.id === s.sceneId))).length });
  const { waiting, over, ...kept } = pkg.storyboard; // a new approval forgets the run an older one waited for, and that one ended
  const next = { ...pkg, storyboard: { ...kept, approvedAt: nowIso(), ...(pkg.fullAi ? { approvedHash: planHash(pkg), approvedScenes: sceneMarks(pkg) } : {}) } };
  if (skipRender) {
    const v = addVersion(db, contentId, next, { createdBy: 'owner', note: 'Storyboard approved', actor: 'owner' });
    return { versionNo: v.version_no };
  }
  return saveAndRender(db, settings, contentId, next, 'Storyboard approved');
}
