// R5 P3b (plan 3): the propose job body. It reads the draft and the database, asks the FREE AI for suggestions, checks every
// item with the P3a validators and returns the proposal to be stored in the job's result. It changes nothing: no version,
// no render, no draft, no approval. The AI call is injectable (`aiCall`) so tests never reach a network.
import { z } from 'zod';
import { editAiSettings } from '../../ai/edit-ai.js';
import { structuredCall } from '../../ai/llm.js';
import { conflict } from '../../core/errors.js';
import { sha256 } from '../../core/util.js';
import { draftAsIs, getEditorDraft } from '../edit-drafts.js';
import { askedNow, asksOfHisWords, assertSamePolicy, assertSameReader, sameAnswers } from '../his-words.js';
import { currentVersion } from '../store.js';
import { proposalContext } from './context.js';
import { buildInputs } from './inputs.js';
import { aiFailed, assertEnabled, filesChanged, fitResult, noKey, refused, stale } from './job.js';
import { refusalFor } from './policy.js';
import { buildPrompt } from './prompt.js';
import { validateProposal } from './validate.js';

// What structuredCall may check: a list of anything and a line of text. Each item is checked afterwards, one by one, by
// validateProposal, so one bad item keeps its own reason and never sinks the answer. Extra top-level keys are kept so that
// validateProposal can refuse them by name.
const envelope = z.object({ items: z.array(z.unknown()), reply: z.string().optional() }).passthrough();

const UNCLEAR = 'The free AI did not answer clearly. Try again.';
const LIMIT_CODES = new Set(['ai_quota', 'ai_rate_limited', 'ai_no_credit', 'budget_exceeded']);
const UNREACHABLE_CODES = new Set(['ai_unavailable', 'integration_error']);
// The app's own refusals: his words may not go, or this is no longer what he asked about. They say so themselves.
const OWN_CODES = new Set(['words_not_told', 'words_unsure', 'words_stay_here', 'reader_changed', 'conflict', 'suggest_stale', 'suggest_files_changed']);
const NETWORK = /abort|timeout|timed out|ETIMEDOUT|ECONN|ENOTFOUND|fetch failed|network/i;
const LIMIT_TEXT = /\b429\b|quota|rate.?limit|resource.?exhausted/i; // read only to tell the kind of failure; never shown

/** The failure of the AI call in plain words: never the provider's own text (that goes to the job log). */
function plainAiError(err) {
  if (LIMIT_CODES.has(err?.code) || err?.status === 429 || LIMIT_TEXT.test(String(err?.message))) return aiFailed('The free AI has reached its limit for now. You can still edit by hand.');
  if (UNREACHABLE_CODES.has(err?.code) || err?.name === 'AbortError' || NETWORK.test(String(err?.message))) return aiFailed('The free AI could not be reached right now. Try again in a few minutes.');
  return aiFailed(UNCLEAR);
}

async function ask(aiCall, args, log) {
  try {
    return await aiCall(args);
  } catch (err) {
    log(`The free AI call failed (${err?.code ?? err?.name ?? 'error'}): ${String(err?.message ?? err).slice(0, 300)}`, null, 'warn');
    throw OWN_CODES.has(err?.code) ? err : plainAiError(err);
  }
}

const MODEL_MAX = 60; // characters of a model id kept in a stored proposal (accept.js allows 120 for `by`)
const PROVIDER_MAX = 30;
/** A provider or model id as safe characters only, cut to `max`; 'unknown' when nothing is left. */
const safeName = (value, max) => String(value ?? '').replace(/[^\w.:/@+-]/g, '').slice(0, max) || 'unknown';

/** The proposal as stored: what was accepted (with the model's own form, so accepting can check it again) and what was skipped. */
function resultOf({ draft, inputs, raw, verdict, res }) {
  return {
    baseVersionId: draft.baseVersionId,
    draftRev: draft.rev,
    request: inputs.request,
    items: verdict.accepted.map((a) => ({ index: a.index, command: a.command, ask: raw.items[a.index].cmd, why: a.why, flags: a.flags, ...(a.said === undefined ? {} : { said: sha256(a.said) }) })),
    skipped: verdict.rejected,
    reply: verdict.reply,
    by: `ai:${safeName(res.provider, PROVIDER_MAX)}/${safeName(res.model, MODEL_MAX)}`,
    model: safeName(res.model, MODEL_MAX),
    truncated: inputs.truncated,
  };
}

/**
 * Is this still what he asked about (`about`, requestProposal): the draft, who reads his words, the files with his answers, the heard words and the
 * parts he marked? A request of an older app names nothing: it goes on only when none of his words are in the video.
 */
function assertAsAsked(db, settings, contentId, about) {
  if (!about) {
    if (asksOfHisWords(db, contentId, true)) throw stale();
    return;
  }
  const draft = draftAsIs(db, contentId);
  if (draft?.rev !== about.draftRev || draft.baseVersionId !== about.baseVersionId || currentVersion(db, contentId)?.id !== about.baseVersionId) throw stale();
  assertSameReader(settings, about.reader);
  const now = askedNow(db, settings, contentId);
  if (!sameAnswers(about.files, now.files) || about.takes !== now.takes) throw filesChanged();
}

/**
 * Job 'content.edit_propose': suggestions for the open draft of one video, from the free AI (or the local one).
 * `about`: what the press was about, asked again right before every request to an AI, with the settings as they are then (settingsNow).
 * Returns the proposal { baseVersionId, draftRev, request, items, skipped, reply, by, model, truncated }, at most 64 KB.
 * Throws plain errors: switch off, a baked reel, the billed route, no key, a draft older than the saved version, a request
 * outside 3-400 letters, a failed or unclear AI answer.
 */
export async function proposeEdits({ db, secrets, settings, settingsNow = () => settings, contentId, request, attempt = 1, about = null, jobId = null, log = () => {}, aiCall = structuredCall }) {
  assertEnabled(settings);
  const draft = getEditorDraft(db, contentId);
  if (draft.stale) throw conflict('A newer saved version is available', 'Reset the draft to the newest version, then ask again.');
  const check = () => { assertAsAsked(db, settingsNow(), contentId, about); assertSamePolicy(settings, settingsNow()); };
  check();
  const ctx = proposalContext(db, settings, contentId, draft.project);
  const why = refusalFor(ctx);
  if (why) throw refused(why);
  const inputs = buildInputs(draft.project, ctx, request);
  const ai = await editAiSettings({ settings, secrets });
  if (ai.none) throw noKey();
  const { system, user } = buildPrompt(inputs, { attempt });
  const res = await ask(aiCall, { db, secrets, settings: ai.settings, task: 'edit_propose', system, user, schema: envelope, schemaName: 'edit-propose.v1', jobId, contentId, toldNow: about?.told ? about.files : [], check }, log);
  const raw = envelope.safeParse(res?.data);
  if (!raw.success) throw aiFailed(UNCLEAR);
  return fitResult(resultOf({ draft, inputs, raw: raw.data, verdict: validateProposal(raw.data, draft.project, ctx), res }));
}
