// His takes (AI Edit plan, stage 4) in the Studio: the takes with their transcripts, transcribing
// them, the plan of which part of which take each point uses — he can switch a point to another
// attempt, leave out or keep what he added, and leave out a part of a take (a call, a mistake) —
// and the join into the video's camera clip. The jobs are in src/content/takes-job.js. With the lines engine
// (src/content/story-plan.js) he decides about each line no take holds (leave it out, or record it) and may
// set this video's pace (1 to 1.05).
import path from 'node:path';
import { takeIdsShape } from '../content/asked-shape.js';
import { askedNow, sameFiles, takesWithWords } from '../content/his-words.js';
import { aiNotAsked, keepReader, nextReaderOf, readerOf, readerSaid } from '../content/words-reader.js';
import { mediaUrl, ok, readJson, serveFile } from './http.js';
import { takeFrame } from '../media/take-frames.js';
import { proxyFile, proxyReady, requestProxy } from '../media/take-proxy.js';
import { requestRoll } from '../media/take-roll.js';
import { paths } from '../config.js';
import { addVersion, currentVersion, getItem, latestRender } from '../content/store.js';
import { editablePackage } from '../content/presenter-actions.js';
import { MAX_TAKES, TAKE_KIND, takeCount, takesOf, takesToHear } from '../content/takes-job.js';
import { filesWithoutWords } from '../content/takes-heard.js';
import { faceState } from '../content/his-face.js';
import { getEditorDraft } from '../content/edit-drafts.js';
import { withoutEmptyPoints } from '../content/empty-points.js';
import { hearProgress } from '../content/hear-progress.js';
import { firstEditOffer } from '../content/recording-start.js';
import { isRecordingOrigin, waitsForFirstEdit } from '../content/recording-package.js';
import { startUploadChain } from '../content/recording-route.js';
import { takeWords } from '../content/take-words.js';
import { decideLine, pauseScalesOf } from '../content/story-plan.js';
import { pauseRuleOf } from '../content/pause-rule.js';
import { forgetTake } from '../content/files-missing.js';
import { savedTranscript } from '../media/transcript.js';
import { enqueue } from '../jobs/queue.js';
import { cloudConfigured } from '../cloud/batches.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { recordDecision } from '../analytics/edit-learning.js';
import { aiEditResume } from '../qc/checks.js';

const MAX_EXCLUDE = 10;
const SPEEDS = Object.freeze({ min: 1, max: 1.05 });
const PAUSES = Object.freeze({ min: 0.6, max: 1.4 });
const sameRun = (a, b) => Math.abs(a.start - b.start) < 1e-3 && Math.abs(a.end - b.end) < 1e-3;

/** A take as the Studio shows it: no path on this PC. */
const takeView = (t) => {
  const tr = savedTranscript(t);
  return {
    id: t.id, name: t.original_name, url: mediaUrl(paths.data, t.path), createdAt: t.created_at,
    // The light copy the Edit screen plays (src/media/take-proxy.js), once made; the video is always made from `url`.
    proxyUrl: proxyReady(t.id) ? mediaUrl(paths.data, proxyFile(t.id)) : null,
    seconds: t.meta.takeLook?.seconds ?? null, clipped: Boolean(t.meta.takeLook?.clipped), measured: Boolean(t.meta.takeLook),
    heardAt: t.meta.heardAt ?? null, // when these words were written down (none for a take heard before 28 Dec 2026)
    transcript: tr ? { words: tr.words.length, source: tr.provenance.source, text: tr.text.slice(0, 400) } : null,
    exclude: t.meta.exclude ?? [],
    // His speech the transcript has no words for (src/edit/unheard.js): worth transcribing again.
    unheard: tr && t.meta.unheard?.seconds ? { seconds: t.meta.unheard.seconds, stretches: (t.meta.unheard.stretches ?? []).slice(0, 8) } : null,
  };
};

/** The takes the lines of a video come from, in its saved plan and in his open draft (a line may have moved there). */
function takesUsed(db, contentId, plan) {
  const row = db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', contentId);
  const drafted = parseJson(row?.project_json, null)?.package?.takePlan;
  return new Set([plan, drafted].flatMap((p) => p?.lines ?? []).map((l) => l.takeId).filter(Boolean));
}

/** `roll`: the takes as one file for the Edit screen (src/media/take-roll.js), only when the lines come from more than one. */
function rollField(db, contentId, plan, takes) {
  if (takesUsed(db, contentId, plan).size < 2) return {};
  const got = requestRoll(contentId, takes.map((t) => ({ id: t.id, path: t.path, seconds: t.meta.takeLook?.seconds ?? null })));
  if (got.state !== 'ready') return { roll: { state: got.state, takes: [] } };
  return { roll: { state: 'ready', url: mediaUrl(paths.data, got.file), key: got.key, takes: got.takes } };
}

/** The takes named in a request's `again` that are this video's takes (others are refused). */
export function againIds(body, takes) {
  const asked = body?.again;
  if (asked === undefined) return [];
  if (!Array.isArray(asked) || asked.length > 30 || asked.some((x, i) => typeof x !== 'string' || asked.indexOf(x) !== i || !takes.some((t) => t.id === x))) throw invalid('Name takes of this video to transcribe again, each once');
  return asked;
}

/** A point of the plan with one of its attempts (the chosen one or an alternative) made the chosen one. */
export function switchAttempt(point, use) {
  const all = [{ takeId: point.takeId, start: point.start, end: point.end, score: point.score, added: [...point.added, ...point.drop], ...(point.said ? { said: point.said } : {}) }, ...point.alternatives];
  const chosen = all.find((a) => a.takeId === use.takeId && Math.abs(a.start - use.start) < 1e-3 && Math.abs(a.end - use.end) < 1e-3);
  if (!chosen) throw invalid('That attempt is not one of this point\'s');
  const { said: _old, ...rest } = point;
  return { ...rest, takeId: chosen.takeId, start: chosen.start, end: chosen.end, score: chosen.score, why: 'Chosen by you.', added: chosen.added, drop: [], alternatives: all.filter((a) => a !== chosen), ...(chosen.said ? { said: chosen.said } : {}) };
}

/**
 * The parts of a take to leave out, checked: [{ from, to }] seconds on the take's clock, each a real
 * time to a later one inside the take (`length`: its seconds, Infinity before it is measured).
 */
export function excludeRanges(body, length = Infinity) {
  const ranges = (Array.isArray(body?.ranges) ? body.ranges : []).map((r) => ({ from: Number(r?.from), to: Number(r?.to) }));
  if (ranges.length > MAX_EXCLUDE) throw invalid(`At most ${MAX_EXCLUDE} parts to leave out`);
  if (ranges.some((r) => !Number.isFinite(r.from) || !Number.isFinite(r.to) || r.from < 0 || !(r.to > r.from) || r.to > length + 0.5)) throw invalid('A part to leave out runs from a time to a later one, inside the take');
  return ranges;
}

// His decision on a line lives with the story plan (the AI Edit chat makes it too).
export { decideLine };

/** His pauses for this video over his face and over B-roll, checked: x0.6 to x1.4 each (null: back to the video's own). */
export function pausesOf(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Name the pauses to change: face or B-roll');
  const out = {};
  for (const layout of ['face', 'broll']) {
    if (!Object.hasOwn(body, layout)) continue;
    if (body[layout] === null) {
      out[layout] = null;
      continue;
    }
    const scale = Number(body[layout]);
    if (!Number.isFinite(scale) || scale < PAUSES.min || scale > PAUSES.max) throw invalid(`Pauses go from x${PAUSES.min} to x${PAUSES.max}`);
    out[layout] = Math.round(scale * 100) / 100;
  }
  if (!Object.keys(out).length) throw invalid('Name the pauses to change: face or B-roll');
  return out;
}

/** His pace for this video, checked: 1 (as recorded) to 1.05, two decimals. */
export function paceOf(body) {
  const speed = Number(body?.speed);
  if (!Number.isFinite(speed) || speed < SPEEDS.min || speed > SPEEDS.max) throw invalid(`The pace is from ${SPEEDS.min} (as recorded) to ${SPEEDS.max}`);
  return Math.round(speed * 100) / 100;
}

/** A point with the runs he added split into the ones to leave out (`drop`) and the ones kept. */
export function dropRuns(point, drop) {
  const runs = [...point.added, ...point.drop];
  if (drop.some((d) => !runs.some((r) => sameRun(r, d)))) throw invalid('That is not a part he added on this point');
  return { ...point, added: runs.filter((r) => !drop.some((d) => sameRun(r, d))), drop: runs.filter((r) => drop.some((d) => sameRun(r, d))) };
}

/**
 * The aiEdit record from the video's latest succeeded render's timings_json, or null when the
 * render has none. The Studio AI Edit tab reads this to show a banner when AI Edit was skipped.
 * Shape: { ran: boolean, reason?: string, step?: string, at?: string, resume?: string } | null; `resume` (when it did
 * not run) is the same "where to pick it up" text as QC edit.ai_skipped.
 */
export function aiEditOf(db, version) {
  const render = latestRender(db, version.id);
  const aiEdit = render ? (parseJson(render.timings_json, {}).aiEdit ?? null) : null;
  return aiEdit?.ran === false ? { ...aiEdit, resume: aiEditResume(aiEdit) } : aiEdit;
}

export function registerTakes(router, ctx) {
  const { db, secrets, getSettings } = ctx;
  const jobOf = (type, id) => db.get('SELECT id, status, last_error, result_json, finished_at, created_at, run_after, payload_json FROM jobs WHERE type = ? AND json_extract(payload_json, \'$.contentId\') = ? ORDER BY (status = \'running\') DESC, created_at DESC LIMIT 1', type, id);

  /**
   * A video made from his files: which of them have no words and why (null: every file has words), who reads the words when they are found,
   * `aiNotAsked` when Google's AI was left out of the edit because he was told otherwise (words-reader.js),
   * and `firstEdit` while it has none (null: it is there): { ready: it can be made of the words now, takeIds: the takes with words, making: the job he asked it with }.
   */
  async function fromHisFiles(id, version, takes) {
    const pkg = version.package;
    if (!isRecordingOrigin(pkg)) return {};
    const job = jobOf('editor.first-edit', id);
    const firstEdit = waitsForFirstEdit(pkg) ? { ready: Boolean(firstEditOffer(db, id)), takeIds: takesWithWords(db, id), making: job ? { status: job.status, error: job.last_error } : null } : null;
    return { withoutWords: filesWithoutWords(takes), reader: firstEdit?.ready ? await readerOf(ctx) : await nextReaderOf(ctx, id), aiNotAsked: await aiNotAsked(ctx, version), firstEdit };
  }

  router.get('/api/content/:id/takes', async (req, res, { id }) => {
    const version = currentVersion(db, id);
    if (!version) throw conflict('There is no script yet');
    const pkg = version.package;
    const presenter = pkg.presenter?.assetId ? db.get('SELECT id, meta_json FROM assets WHERE id = ?', pkg.presenter.assetId) : null;
    const joined = presenter ? parseJson(presenter.meta_json, {}).joinedFrom ?? null : null;
    const jobs = Object.fromEntries(['takes.from_recording', 'takes.transcribe', 'takes.plan', 'takes.join', 'takes.face'].map((t) => {
      const j = jobOf(t, id);
      // A transcription AI Edit queued by itself (takes added on the laptop) says when it starts, so he can stop it first.
      const waits = j?.status === 'queued' && parseJson(j.payload_json, {}).chain === true;
      return [t.slice(6), j ? { status: j.status, error: j.last_error, result: parseJson(j.result_json, null), at: j.finished_at ?? j.created_at, ...(waits ? { id: j.id, startsAt: j.run_after } : {}), ...(t === 'takes.transcribe' && j.status === 'running' ? { progress: hearProgress(db, j.id) } : {}) } : null];
    }));
    const takes = takesOf(db, id);
    ok(res, {
      takes: takes.map(takeView),
      toHear: takesToHear(db, id, pkg, new Set()).map((t) => t.id), // what "Find my words" listens to: the page sends it back with the press
      ...await fromHisFiles(id, version, takes),
      ...rollField(db, id, pkg.takePlan, takes),
      total: takeCount(db, id),
      maxTakes: MAX_TAKES,
      plan: waitsForFirstEdit(pkg) ? null : pkg.takePlan ?? null,
      speed: pkg.takePlan?.speed ?? getSettings().aiEdit?.speed ?? 1,
      pauses: pauseScalesOf(pkg.takePlan, getSettings()),
      pauseRule: pauseRuleOf(db, pkg, version),
      lines: pkg.scenes.map((s, i) => ({ n: i + 1, sceneId: s.id, role: s.role, narration: s.narration })),
      joined: joined ? { assetId: presenter.id, madeAt: joined.madeAt, parts: joined.segments.length, engine: joined.engine ?? 'points', speed: joined.speed ?? 1, pieces: (joined.pieces ?? []).map((p) => ({ lineIds: p.lineIds, parts: p.parts, pauses: p.pauses, hesitations: p.hesitations, cuts: p.cuts, gapAfter: p.gapAfter })), matched: (joined.matched ?? []).map((m) => String(m.what ?? '')).filter(Boolean).slice(0, 30) } : null,
      jobs,
      kaggle: getSettings().production.timing.method !== 'faster-whisper' && cloudConfigured(getSettings(), secrets, 'transcribe'),
      offlineSpeech: getSettings().production.timing.method === 'faster-whisper',
      // The latest render's AI Edit outcome: { ran, reason, step, at } or null.
      // The Studio AI Edit tab reads this to show a banner when AI Edit was skipped.
      aiEdit: aiEditOf(db, version),
    });
  });

  // The words of each take with their times, and the script lines each take says (the Takes screen of ?ui=3). Read only.
  router.get('/api/content/:id/takes/words', async (req, res, { id }) => ok(res, await takeWords(db, id)));

  /**
   * The press speaks of the takes that the page named: the ones to hear again, and those it showed without words. A page that names none (an older
   * one) speaks of no take. A take with words that is heard again without that gets new words he was told nothing about: his earlier answer about
   * it ends. (A spelling put right keeps it.)
   */
  function keepAnswer(id, { heard, named, reader }) {
    const said = reader ? named : [];
    keepReader(db, id, null, heard.filter((t) => savedTranscript(t) && !said.includes(t.id)).map((t) => t.id));
    if (reader) keepReader(db, id, reader, said);
  }

  /** The takes the page named: the ones to hear again and those it showed as not heard yet (`takeIds`), when they are the ones to hear now; null when it names none. */
  function shownToHear(id, pkg, body, again) {
    if (body?.takeIds === undefined) return again.length ? again : null;
    const shown = takeIdsShape.safeParse(body.takeIds);
    if (!shown.success) throw invalid('Name each take to listen to once');
    if (!sameFiles(shown.data, takesToHear(db, id, pkg, new Set()).map((t) => t.id))) throw conflict('Your takes changed since this page was opened. Nothing was sent.', 'Open this video again: it says which takes have no words yet.');
    return [...new Set([...again, ...shown.data])];
  }

  // One job of each kind at a time per video: a second click while one runs returns the same job.
  for (const [route, type] of [['transcribe', 'takes.transcribe'], ['plan', 'takes.plan'], ['join', 'takes.join']]) {
    router.post(`/api/content/:id/takes/${route}`, async (req, res, { id }) => {
      const pkg = editablePackage(db, id, { asStored: true });
      const takes = takesOf(db, id);
      if (type !== 'takes.join' && !takes.length) throw invalid('Upload your takes first');
      // His recording has no lines of his yet: the app would look for its own placeholder lines in what he said.
      if (type !== 'takes.transcribe' && waitsForFirstEdit(pkg)) throw conflict('Your first edit comes first.', 'Open this video in Edit: it is made there from what you said.');
      // "Transcribe again": named takes of this video get a new transcript (an older one missed some of his speech).
      const body = type === 'takes.transcribe' ? await readJson(req, 16 * 1024) : {};
      const again = againIds(body, takes);
      const reader = readerSaid(body?.reader);
      ok(res, db.tx(() => {
        const only = type === 'takes.transcribe' ? shownToHear(id, pkg, body, again) : null; // these and no other: a take added meanwhile waits for its own press
        if (type === 'takes.transcribe') keepAnswer(id, { heard: takesToHear(db, id, pkg, new Set(again)).filter((t) => !only || only.includes(t.id)), named: only ?? [], reader });
        return enqueue(db, { type, payload: { contentId: id, ...(again.length ? { again } : {}), ...(only ? { only } : {}), ...(type === 'takes.plan' ? { asked: askedNow(db, getSettings(), id) } : {}) }, idempotencyKey: `${type}:${id}`, allowRepeat: true, maxAttempts: 1 });
      }), 202);
    });
  }

  // His face was never looked for in his takes: the same job as after a transcription (handlers.js), never a second one.
  router.post('/api/content/:id/takes/face', (req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    const face = faceState(db, id, withoutEmptyPoints(getEditorDraft(db, id).project.package)); // the draft: what the page shows (caption-anchor-context.js)
    if (face.state === 'looking') return ok(res, { id: face.job });
    if (face.state !== 'can') throw conflict(face.why ?? 'The app knows your face in this video already.');
    return ok(res, { id: enqueue(db, { type: 'takes.face', payload: { contentId: id }, idempotencyKey: `takes.face:${id}`, allowRepeat: true, maxAttempts: 1 }).id }, 202);
  });

  // "Start now": he has added every take, so the run that waits two minutes for more starts at once. The same run, never a second one.
  router.post('/api/content/:id/takes/start', (req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    ok(res, { started: startUploadChain(db, id) });
  });

  // He changes one point: another attempt, or which of the words he added stay.
  router.put('/api/content/:id/takes/plan/:sceneId', async (req, res, { id, sceneId }) => {
    const b = await readJson(req);
    const pkg = editablePackage(db, id, { asStored: true });
    if (!pkg.takePlan) throw invalid('Plan the takes first');
    const point = pkg.takePlan.points.find((p) => p.sceneId === sceneId);
    if (!point) throw notFound('Point');
    let next = point;
    if (b.use) next = switchAttempt(next, { takeId: String(b.use.takeId ?? ''), start: Number(b.use.start), end: Number(b.use.end) });
    if (Array.isArray(b.drop)) next = dropRuns(next, b.drop.slice(0, 10).map((d) => ({ start: Number(d.start), end: Number(d.end) })));
    const plan = { ...pkg.takePlan, points: pkg.takePlan.points.map((p) => (p.sceneId === sceneId ? next : p)) };
    const v = addVersion(db, id, { ...pkg, takePlan: plan }, { createdBy: 'owner', note: `Takes: point ${pkg.scenes.findIndex((s) => s.id === sceneId) + 1} changed`, actor: 'owner' });
    if (b.use) recordDecision(db, id, 'takes.switch', { fromScore: point.score, toScore: next.score, sameTake: point.takeId === next.takeId });
    if (Array.isArray(b.drop)) recordDecision(db, id, 'takes.drop', { dropped: next.drop.length, kept: next.added.length });
    ok(res, { versionNo: v.version_no, point: next });
  });

  // He decides about a line (lines engine): a line no take holds left out, or waiting for a take of it again; a line
  // a take holds left out of the video, or put back. Deciding what is already so makes no new version.
  router.put('/api/content/:id/takes/lines/:lineId', async (req, res, { id, lineId }) => {
    const b = await readJson(req);
    const pkg = editablePackage(db, id, { asStored: true });
    if (!pkg.takePlan) throw invalid('Plan the takes first');
    const decision = b.decision === null || b.decision === undefined ? null : String(b.decision);
    const lid = String(lineId).slice(0, 60);
    const plan = decideLine(pkg.takePlan, lid, decision);
    const line = plan.lines.find((l) => l.id === lid);
    if (plan === pkg.takePlan) return ok(res, { versionNo: currentVersion(db, id).version_no, line, unchanged: true });
    const was = pkg.takePlan.lines.find((l) => l.id === lid);
    // As a value for his decisions: a line no take holds counts as left out ('leave') whichever word left it out.
    const what = line.status === 'dropped' ? 'drop' : was.status === 'dropped' ? 'back' : line.decision ? 'leave' : 'wait';
    const at = pkg.scenes.findIndex((s) => s.id === line.sceneId);
    const k = plan.lines.filter((l) => l.sceneId === line.sceneId).indexOf(line) + 1;
    const words = { drop: 'left out', leave: 'left out', back: 'put back', wait: 'waits for a take' };
    const v = addVersion(db, id, { ...pkg, takePlan: plan }, { createdBy: 'owner', note: `Takes: point ${at + 1}, line ${k} ${words[what]}`, actor: 'owner' });
    recordDecision(db, id, 'takes.line', { decision: what, inTake: line.status !== 'missing', role: pkg.scenes[at]?.role ?? null });
    ok(res, { versionNo: v.version_no, line });
  });

  // His pauses for this video's join, over his face and over B-roll (lines engine): x0.6 to x1.4 each, or back to the
  // video's own (null).
  router.put('/api/content/:id/takes/pauses', async (req, res, { id }) => {
    const b = await readJson(req);
    const pkg = editablePackage(db, id, { asStored: true });
    if (!pkg.takePlan) throw invalid('Plan the takes first');
    const asked = pausesOf(b);
    const merged = { ...pkg.takePlan.pauseScales, ...asked };
    const pauseScales = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== null));
    const { pauseScales: _old, ...rest } = pkg.takePlan;
    const takePlan = Object.keys(pauseScales).length ? { ...rest, pauseScales } : rest;
    const said = Object.entries(asked).map(([layout, scale]) => `${layout === 'face' ? 'over your face' : 'over B-roll'} ${scale === null ? 'as the video\'s own' : `x${scale}`}`).join(', ');
    const v = addVersion(db, id, { ...pkg, takePlan }, { createdBy: 'owner', note: `Takes: pauses ${said}`, actor: 'owner' });
    for (const [layout, scale] of Object.entries(asked)) recordDecision(db, id, 'takes.pauses', { layout, scale });
    ok(res, { versionNo: v.version_no, pauses: pauseScalesOf(takePlan, getSettings()) });
  });

  // His pace for this video's join (lines engine): 1 (as recorded) to 1.05.
  router.put('/api/content/:id/takes/speed', async (req, res, { id }) => {
    const b = await readJson(req);
    const pkg = editablePackage(db, id, { asStored: true });
    if (!pkg.takePlan) throw invalid('Plan the takes first');
    const speed = paceOf(b);
    const v = addVersion(db, id, { ...pkg, takePlan: { ...pkg.takePlan, speed } }, { createdBy: 'owner', note: `Takes: pace ${speed}x`, actor: 'owner' });
    recordDecision(db, id, 'takes.speed', { speed });
    ok(res, { versionNo: v.version_no, speed });
  });

  // A still of a take at `t` seconds (the Takes tab shows each attempt by its middle): made once, then served.
  router.get('/api/takes/:id/frame', async (req, res, { id }, url) => {
    const a = db.get('SELECT * FROM assets WHERE id = ?', id);
    if (!a || a.kind !== TAKE_KIND) throw notFound('Take');
    // A take is measured when it is transcribed; until then it has no stills.
    const length = parseJson(a.meta_json, {}).takeLook?.seconds;
    if (!(length > 0)) throw notFound('Still');
    const t = Number(url.searchParams.get('t'));
    if (!Number.isFinite(t) || t < 0 || t > length + 0.5) throw invalid('A time inside the take');
    const file = await takeFrame({ id: a.id, path: a.path }, Math.min(t, Math.max(0, length - 0.05)));
    serveFile(req, res, file, path.join(paths.media, 'take-frames'));
  });

  // The take's light copy for the Edit screen's player: started in the background on the first ask (one at a time), then
  // its /files/ address. A short disk or a failed copy is not an error: the editor keeps playing the original.
  router.post('/api/takes/:id/proxy', (req, res, { id }) => {
    const a = db.get('SELECT * FROM assets WHERE id = ?', id);
    if (!a || a.kind !== TAKE_KIND) throw notFound('Take');
    const got = requestProxy({ id: a.id, path: a.path, seconds: parseJson(a.meta_json, {}).takeLook?.seconds ?? null });
    ok(res, got.state === 'ready' ? { state: 'ready', url: mediaUrl(paths.data, got.file) } : got);
  });

  // A part of a take never to use (a phone call, a mistake): seconds on the take's own clock.
  router.put('/api/assets/:id/exclude', async (req, res, { id }) => {
    const b = await readJson(req);
    const a = db.get('SELECT * FROM assets WHERE id = ?', id); // read after the wait: his answer about who reads the words may have come meanwhile
    if (!a || a.kind !== TAKE_KIND) throw notFound('Take');
    const meta = parseJson(a.meta_json, {});
    const ranges = excludeRanges(b, meta.takeLook?.seconds ?? Infinity);
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, exclude: ranges }), id);
    forgetTake(db, id);
    db.audit('owner', 'take.exclude', id, { ranges: ranges.length });
    ok(res, { id, exclude: ranges });
  });
}
