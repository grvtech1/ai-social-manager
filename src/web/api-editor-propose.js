// R5 P3b: "Suggest edits" routes of the editor. Four routes, all behind settings.aiEdit.proposals (off = 404 "not enabled",
// before the body is even read). The client sends only its request, or the id of a proposal and the numbers it ticked: the
// context the checks run on is built from the database (src/content/edit-propose/context.js). The central router gives
// these routes the same CSRF and laptop-only checks as the other editor routes; phone.js blocks the three writes.
import { ok, readJson } from './http.js';
import { acceptBody, acceptProposal, proposalView, skipBody, skipProposal } from '../content/edit-propose/accept.js';
import { assertEnabled, parseBody, proposeBody, requestProposal } from '../content/edit-propose/job.js';
import { forScreen } from '../content/caption-anchor-context.js';

const BODY_LIMIT = 8192;

export function registerEditorPropose(router, { db, getSettings }) {
  const base = '/api/content/:id/editor';

  // Ask: queues one job (a running one is handed back; at most 20 an hour). Answers 202 { jobId, status, alreadyRunning }.
  router.post(`${base}/propose`, async (req, res, { id }) => {
    assertEnabled(getSettings());
    const body = parseBody(proposeBody, await readJson(req, BODY_LIMIT));
    ok(res, requestProposal(db, getSettings(), id, body), 202);
  });

  // Read the latest proposal of the video (see proposalView for its shape).
  router.get(`${base}/proposal`, (req, res, { id }) => {
    assertEnabled(getSettings());
    ok(res, proposalView(db, id, getSettings()));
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
