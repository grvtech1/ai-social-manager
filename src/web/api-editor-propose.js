// R5 P3b: "Suggest edits" routes of the editor. Four routes, all behind settings.aiEdit.proposals (off = 404 "not enabled",
// before the body is even read). The client sends only its request, or the id of a proposal and the numbers it ticked: the
// context the checks run on is built from the database (src/content/edit-propose/context.js). The central router gives
// these routes the same CSRF and laptop-only checks as the other editor routes; phone.js blocks the three writes.
import { ok, readJson } from './http.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { baseFacts } from '../content/edit-propose/context.js';
import { REFUSAL, refusalFor } from '../content/edit-propose/policy.js';
import { acceptBody, acceptProposal, proposalView, skipBody, skipProposal } from '../content/edit-propose/accept.js';
import { assertEnabled, parseBody, proposeBody, requestProposal } from '../content/edit-propose/job.js';
import { askedNow, readerNow } from '../content/his-words.js';
import { draftAsIs } from '../content/edit-drafts.js';
import { currentVersion } from '../content/store.js';
import { forScreen } from '../content/caption-anchor-context.js';

const BODY_LIMIT = 8192;

/**
 * Who would read his words: 'google' (free Gemini) or 'here' (the AI on this PC); or why nobody can: 'baked' (made in Stage or
 * 3D), 'unknown' (it is not known how it was made), 'main' (the main AI may cost money), 'billed' (his Gemini key has billing on) or 'noKey'.
 */
async function readerOf(db, settings, secrets, id) {
  const why = refusalFor(baseFacts(db, settings, id));
  if (why) return why === REFUSAL.paid ? 'main' : why === REFUSAL.unknown ? 'unknown' : 'baked';
  const ai = await editAiSettings({ settings, secrets });
  if (ai.none) return secrets?.has?.('gemini_api_key') ? 'billed' : 'noKey';
  return readerNow(settings);
}

export function registerEditorPropose(router, { db, secrets, getSettings }) {
  const base = '/api/content/:id/editor';

  // Ask: queues one job (a running one is handed back; at most 20 an hour). Answers 202 { jobId, status, alreadyRunning }.
  router.post(`${base}/propose`, async (req, res, { id }) => {
    assertEnabled(getSettings());
    const { request, attempt, ...seen } = parseBody(proposeBody, await readJson(req, BODY_LIMIT));
    ok(res, requestProposal(db, getSettings(), id, { request, attempt, seen, told: true }), 202);
  });

  // Read the latest proposal of the video (see proposalView for its shape), who would read his words, in which files, and whether this device may ask.
  router.get(`${base}/proposal`, async (req, res, { id }) => {
    const settings = getSettings();
    assertEnabled(settings);
    const reader = await readerOf(db, settings, secrets, id); // first: the rest is read in one go
    const { baseVersionId, rev: draftRev } = draftAsIs(db, id) ?? { baseVersionId: currentVersion(db, id)?.id, rev: 0 }; // not opened yet: as it begins
    const { files, takes } = askedNow(db, settings, id);
    ok(res, { ...proposalView(db, id, settings), reader, files, takes, draft: { baseVersionId, draftRev }, canWrite: !req.viaPhone });
  });

  // Use the ticked items: { proposalId, pick: [item numbers] }. Answers the new draft plus { proposal: { id, picked } }.
  router.post(`${base}/proposal/accept`, async (req, res, { id }) => {
    const settings = getSettings();
    assertEnabled(settings);
    const body = parseBody(acceptBody, await readJson(req, BODY_LIMIT));
    ok(res, forScreen(db, id, acceptProposal({ db, settings, contentId: id, ...body })));
  });

  // Skip all: { proposalId }. Answers { proposal: { id, state: 'skipped' } }.
  router.post(`${base}/proposal/skip`, async (req, res, { id }) => {
    const settings = getSettings();
    assertEnabled(settings);
    const body = parseBody(skipBody, await readJson(req, BODY_LIMIT));
    ok(res, skipProposal({ db, settings, contentId: id, ...body }));
  });
}
