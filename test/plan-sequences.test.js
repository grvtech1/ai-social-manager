// Random sequences of what he and the machine can do to one video's picture plan (approve, edit, runs that come back or fail,
// a preview, a restore ...), on the real routes and job handlers. Kaggle and the render are fakes. After each sequence the runs
// return and the jobs run, then the rules of the plan step are checked. Fixed seeds: a failure prints the seed and the events.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeVoiceRun, cancelVoiceRun } from '../src/cloud/voice-runs.js';
import { ACTIVE as CLIP_ACTIVE, cancelClipRun } from '../src/cloud/ai-clips.js';
import { registerAiClips } from '../src/web/api-aiclips.js';
import { clip } from '../src/looks/adapters/clip.js';
import { runGoing } from '../src/content/approval-step.js';
import { saveAndRender } from '../src/content/presenter-actions.js';
import { PLAN_WAIT, planApproved } from '../src/content/plan-approval.js';
import { getVersion } from '../src/content/store.js';
import { runBack } from '../src/jobs/run-back.js';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from '../src/core/util.js';
import { openDatabase } from '../src/db/database.js';
import { freshDb } from './helpers.js';
import { callRoute } from './plan-hold-helpers.js';
import { asset, attach, drain, fingerprint, kaggleSecrets, publishState, restoreEndsRunsForTest, rig } from './plan-hold-rig.js';

const SEQUENCES = Number(process.env.PLAN_SEQUENCES ?? 500);
const SHOT = 'A quiet wooden desk with a small lamp and an open notebook.';
const WEIGHTED = [['approve', 5], ['approvePhone', 1], ['editScene', 1], ['editLine', 1], ['voiceOk', 2], ['voiceFail', 1], ['clipsOk', 2], ['clipsFail', 1],
  ['cancel', 1], ['preview', 1], ['handClips', 1], ['runJobs', 3], ['restoreLocal', 1], ['restoreKnown', 1], ['restoreStranger', 1], ['finishRender', 4],
  ['approvePublish', 5], ['schedulePost', 5], ['stuckVoice', 1]];
const POOL = WEIGHTED.flatMap(([name, n]) => Array(n).fill(name));
const CONTINUING = new Set(['voiceOk', 'voiceFail', 'clipsOk', 'clipsFail', 'cancel', 'runJobs']);
const KEEPS_PUBLISH = new Set(['voiceFail', 'clipsFail', 'cancel', 'runJobs', 'preview', 'handClips', 'stuckVoice', 'finishRender', 'restoreLocal', 'restoreKnown', 'restoreStranger']);

// A new database for every sequence is a copy of one migrated, empty file: much faster than migrating each time.
let template = null;
function emptyDatabase() {
  if (!template) {
    const db = freshDb('seq-template');
    template = db.raw.prepare('PRAGMA database_list').get().file;
    db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
  }
  const copy = path.join(path.dirname(template), `seq-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  fs.copyFileSync(template, copy);
  return openDatabase(copy);
}

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const activeRuns = (r) => ({
  voice: r.db.all("SELECT * FROM voice_runs WHERE status IN ('queued','transliterating','uploading','running','downloading')"),
  clips: r.db.all(`SELECT * FROM ai_clip_runs WHERE status IN (${CLIP_ACTIVE.map((s) => `'${s}'`).join(',')})`),
});
const anyActive = (r) => { const a = activeRuns(r); return a.voice.length + a.clips.length > 0; };
const renderJobIds = (r) => new Set(r.db.all("SELECT id FROM jobs WHERE type = 'content.render'").map((j) => j.id));
const runIds = (r) => new Set([...r.db.all('SELECT id FROM voice_runs'), ...r.db.all('SELECT id FROM ai_clip_runs')].map((x) => x.id));

/** Events that can happen now (a run can only come back when one goes ...): the others are left out, so a sequence is never mostly nothing. */
function possible(r) {
  const a = activeRuns(r);
  const queued = (type) => r.db.get("SELECT 1 AS x FROM jobs WHERE type = ? AND status IN ('queued','running')", type);
  const publishApproved = r.db.get('SELECT approved_version_id AS a FROM content_items WHERE id = ?', r.id).a;
  const finished = r.db.get("SELECT 1 AS x FROM renders WHERE version_id = ? AND status = 'succeeded'", r.version().id);
  const clipsOn = Boolean(r.pkg().fullAi?.aiClipsEngine);
  const map = {
    voiceOk: a.voice.length, voiceFail: a.voice.length, clipsOk: a.clips.length, clipsFail: a.clips.length, cancel: a.voice.length + a.clips.length, stuckVoice: a.voice.length,
    preview: clipsOn, handClips: clipsOn, runJobs: queued('fullai.next'), finishRender: queued('content.render'),
    approvePublish: finished && !publishApproved, schedulePost: publishApproved && !r.db.get('SELECT 1 AS x FROM posts WHERE content_id = ?', r.id),
  };
  return (name) => (name in map ? Boolean(map[name]) : true);
}

/** One event on the video. Returns a short word for the log, and whether it was a press that went through. */
async function act(h, name, rnd) {
  const { r } = h;
  const pkg = r.pkg();
  switch (name) {
    case 'approve': case 'approvePhone': {
      const res = await callRoute(r.router, 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: r.version().id }, { viaPhone: name === 'approvePhone' });
      h.pressed = res.status === 200;
      return res.status === 200 ? `${res.status} step=${res.data.step ?? ''} ${res.data.queued ?? ''}${res.data.error ? ' error' : ''}` : `${res.status} ${res.error?.code ?? ''}: ${res.error?.message ?? ''}`;
    }
    case 'editScene': case 'editLine': {
      const edited = name === 'editScene'
        ? pkg.scenes.map((s) => (s.id === 's2' ? { ...s, layout: s.layout === 'split' ? 'face' : 'split' } : s))
        : pkg.scenes.map((s, i) => (i === 1 ? { ...s, narration: `${s.narration} More${h.edits}.` } : s));
      try { saveAndRender(r.db, r.settings, r.id, { ...pkg, scenes: edited }, name); h.edits += 1; h.editAt = h.step; return 'saved'; } catch (e) { return `refused: ${e.message}`.slice(0, 60); }
    }
    case 'voiceOk': case 'voiceFail': return returnRuns(h, 'voice', name === 'voiceOk');
    case 'clipsOk': case 'clipsFail': return returnRuns(h, 'clips', name === 'clipsOk');
    case 'cancel': return cancelOne(h, rnd);
    case 'preview': {
      if (!pkg.fullAi?.aiClipsEngine) return 'skipped';
      try { clip.start({ db: r.db, settings: r.settings, secrets: kaggleSecrets }, { contentId: r.id, lineId: 's2' }, { written: SHOT }); return 'started'; } catch (e) { return `refused: ${e.message}`.slice(0, 80); }
    }
    case 'handClips': {
      if (!pkg.fullAi?.aiClipsEngine) return 'skipped';
      const res = await callRoute(r.router, 'POST', `/api/content/${r.id}/ai-clips`, { points: [{ sceneId: 's2', shot: SHOT }], engine: 'ltx' });
      return res.status === 200 ? 'started' : `refused ${res.status}: ${res.error?.message ?? ''}`.slice(0, 80);
    }
    case 'runJobs': return (await drain(r)) ? 'ran' : 'nothing';
    case 'restoreLocal': case 'restoreKnown': case 'restoreStranger': {
      await restoreEndsRunsForTest(r, { restoreLocal: 'local', restoreKnown: 'known', restoreStranger: 'stranger' }[name]);
      await drain(r);
      return 'restored';
    }
    case 'finishRender': return finishRender(h);
    case 'approvePublish': return approvePublish(h);
    case 'schedulePost': return schedulePost(h);
    case 'stuckVoice': return stuckVoice(h);
    default: throw new Error(`no event ${name}`);
  }
}

async function returnRuns(h, kind, ok) {
  const { r } = h;
  let n = 0;
  if (kind === 'voice') {
    for (const run of activeRuns(r).voice) {
      if (ok) asset(r, 'voice_narration', `ast_voice_${run.id}`, JSON.stringify({ narrationFingerprint: fingerprint(getVersion(r.db, run.version_id).package) }));
      r.db.run('UPDATE voice_runs SET status = ? WHERE id = ?', ok ? 'done' : 'failed', run.id);
      runBack(r.db, { contentId: r.id, kind, runId: run.id, ok });
      n += 1;
    }
  } else {
    for (const run of activeRuns(r).clips) {
      const tasks = JSON.parse(run.tasks_json);
      if (ok && !tasks.some((t) => t?.preview === true)) await attach(r, tasks.map((t) => t.sceneId).filter((id) => !r.pkg().scenes.find((s) => s.id === id)?.broll), run.id);
      r.db.run('UPDATE ai_clip_runs SET status = ? WHERE id = ?', ok ? 'done' : 'failed', run.id);
      runBack(r.db, { contentId: r.id, kind, runId: run.id, ok });
      n += 1;
    }
  }
  return n ? `${n} ${ok ? 'back' : 'failed'}` : 'none going';
}

function cancelOne(h, rnd) {
  const a = activeRuns(h.r);
  const all = [...a.voice.map((x) => ['voice', x.id]), ...a.clips.map((x) => ['clips', x.id])];
  if (!all.length) return 'none going';
  const [kind, id] = all[Math.floor(rnd() * all.length)];
  try { (kind === 'voice' ? cancelVoiceRun : cancelClipRun)(h.r.db, id); return `${kind} cancelled`; } catch (e) { return `refused: ${e.message}`.slice(0, 60); }
}

function finishRender(h) {
  const { r } = h;
  const job = r.db.get("SELECT * FROM jobs WHERE type = 'content.render' AND status IN ('queued','running') ORDER BY created_at DESC");
  if (!job) return 'no render';
  const versionId = job.idempotency_key.split(':')[1];
  r.db.run("INSERT INTO renders (id, content_id, version_id, status, created_at) VALUES (?, ?, ?, 'succeeded', ?)", `rnd_${job.id}`, r.id, versionId, nowIso());
  r.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
  if (versionId === r.version().id) r.db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", r.id);
  return 'finished';
}

function approvePublish(h) {
  const { r } = h;
  const vid = r.version().id;
  if (!r.db.get("SELECT 1 AS x FROM renders WHERE version_id = ? AND status = 'succeeded'", vid)) return 'no finished render';
  if (r.db.get('SELECT approved_version_id AS a FROM content_items WHERE id = ?', r.id).a) return 'already';
  r.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, 'h', 'approved', 'owner', ?)", `apr_${h.step}`, r.id, vid, nowIso());
  r.db.run("UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?", vid, r.id);
  return 'approved for publishing';
}

function schedulePost(h) {
  const { r } = h;
  const approved = r.db.get('SELECT approved_version_id AS a FROM content_items WHERE id = ?', r.id).a;
  if (!approved) return 'not approved';
  if (r.db.get('SELECT 1 AS x FROM posts WHERE content_id = ?', r.id)) return 'already';
  const apr = r.db.get("SELECT id FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", r.id);
  if (!apr) return 'no approval';
  r.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', ?, ?, 'scheduled', 'auto', ?, ?)", `post_${h.step}`, r.id, approved, apr.id, nowIso(), nowIso());
  r.db.run("UPDATE content_items SET state = 'scheduled' WHERE id = ?", r.id);
  return 'scheduled';
}

function stuckVoice(h) {
  const run = activeRuns(h.r).voice[0];
  if (!run) return 'none going';
  h.r.db.run("UPDATE voice_runs SET status = 'downloading' WHERE id = ?", run.id);
  h.r.db.run("UPDATE jobs SET status = 'cancelled' WHERE type LIKE 'voice.%' AND status IN ('queued','running','paused')");
  return 'left in downloading';
}

/** Rules that hold after every event. `seen`: what existed before the event. */
function afterEvent(h, name, result, seen, before, out) {
  const { r } = h;
  const newRuns = [...runIds(r)].filter((id) => !seen.runs.has(id));
  const newRenders = [...renderJobIds(r)].filter((id) => !seen.renders.has(id)).length;
  const pkg = r.pkg();
  const approvedNow = Boolean(pkg.fullAi) && planApproved(pkg) && Boolean(pkg.storyboard?.approvedAt);
  const press = (name === 'approve' || name === 'approvePhone') && h.pressed;
  if (press) h.pressNo += 1;
  if (press) h.pressAt = h.step;
  const mine = press || CONTINUING.has(name);
  if (newRuns.length && !press && !['preview', 'handClips'].includes(name) && !(CONTINUING.has(name) && h.pressAt > h.editAt && approvedNow)) out.push(['2', `${name}: a run started without a press after the last edit (${newRuns.length})`]);
  if (mine && newRuns.length + newRenders > 1) out.push(['5', `${name}: one press started ${newRuns.length} runs and ${newRenders} renders`]);
  if (mine) for (const id of newRuns) {
    const kind = r.db.get('SELECT 1 AS x FROM voice_runs WHERE id = ?', id) ? 'voice' : 'clips';
    h.chain[h.pressNo] = { ...(h.chain[h.pressNo] ?? {}), [kind]: ((h.chain[h.pressNo] ?? {})[kind] ?? 0) + 1 };
    if (h.chain[h.pressNo][kind] > 1) out.push(['5', `press ${h.pressNo} started a second ${kind} run`]);
  }
  if (/being made/.test(result) && !anyActive(r) && !seen.active) out.push(['4', `${name}: refused as being made while nothing was going`]);
  if (KEEPS_PUBLISH.has(name) && before.approved) {
    const now = publishState(r);
    if (now.approved !== before.approved || now.posts !== before.posts || now.current !== before.current) out.push(['3', `${name}: a finished video lost its version, publish approval or posts (${JSON.stringify(before)} -> ${JSON.stringify(now)})`]);
  }
}

async function oneSequence(seed, named = null) {
  const rnd = random(seed);
  const engine = named?.engine ?? (rnd() < 0.5 ? 'indicf5' : 'kokoro');
  const clips = named?.clips ?? rnd() < 0.6;
  const r = rig({ name: 'seq', engine, clips, db: emptyDatabase() });
  registerAiClips(r.router, { db: r.db, secrets: kaggleSecrets, getSettings: () => r.settings });
  const h = { r, step: 0, edits: 0, editAt: -1, pressAt: -1, pressNo: 0, pressed: false, chain: {} };
  const events = [];
  const broken = [];
  const length = named ? named.events.length : 4 + Math.floor(rnd() * 7);
  for (let i = 0; i < length; i += 1) {
    const can = possible(r);
    const choices = POOL.filter(can);
    const name = named ? named.events[i] : choices[Math.floor(rnd() * choices.length)];
    h.step = i;
    h.pressed = false;
    const seen = { runs: runIds(r), renders: renderJobIds(r), active: anyActive(r) };
    const before = publishState(r);
    let result;
    try { result = await act(h, name, rnd); } catch (e) { result = `THREW ${e.message}`.slice(0, 120); broken.push(['0', `${name} threw: ${e.message}`.slice(0, 160)]); }
    events.push(`${name} -> ${result}`);
    afterEvent(h, name, result, seen, before, broken);
    const blocked = runGoing(r.db, r.id, r.pkg()); // what the plan shows beside the Approve button
    if (blocked && !anyActive(r)) broken.push(['4', `${name}: the plan says a run is being made while nothing is going`]);
  }
  await settleAll(h, events, broken);
  const file = r.db.raw.prepare('PRAGMA database_list').get().file;
  r.db.close();
  for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
  return { seed, engine, clips, events, broken };
}

/** Every run returns and the jobs run until nothing moves; then the video must not be left stuck. */
async function settleAll(h, events, broken) {
  const { r } = h;
  for (const run of r.db.all("SELECT id FROM voice_runs WHERE status = 'downloading'")) {
    const live = r.db.get("SELECT 1 AS x FROM jobs WHERE type = 'voice.poll' AND status IN ('queued','running') AND json_extract(payload_json, '$.runId') = ?", run.id);
    if (!live) { try { cancelVoiceRun(r.db, run.id); events.push('(end) stuck voice run stopped'); } catch (e) { broken.push(['6', `a voice run left in downloading with no job cannot be stopped: ${e.message}`]); r.db.run("UPDATE voice_runs SET status = 'failed' WHERE id = ?", run.id); } }
  }
  for (let round = 0; round < 8; round += 1) {
    const a = await returnRuns(h, 'voice', true);
    const b = await returnRuns(h, 'clips', true);
    const c = await drain(r);
    if (a === 'none going' && b === 'none going' && !c) break;
  }
  const pkg = r.pkg();
  if (!pkg.fullAi || !planApproved(pkg)) return;
  const going = anyActive(r)
    || r.db.get("SELECT 1 AS x FROM jobs WHERE type IN ('content.render','fullai.next') AND status IN ('queued','running') AND json_extract(payload_json, '$.contentId') = ?", r.id)
    || r.db.get("SELECT 1 AS x FROM renders WHERE version_id = ? AND status = 'succeeded'", r.version().id);
  const reason = r.db.get('SELECT state_reason AS s FROM content_items WHERE id = ?', r.id).s;
  // What the plan step writes when something is missing: "Waiting for ..." (not the plan's own OK, he gave it) or the missing AI shot. "Storyboard approved" tells nothing.
  const tells = (/^Waiting for /.test(reason ?? '') && !reason.includes(PLAN_WAIT)) || /^AI clips selected/.test(reason ?? '');
  if (!going && !tells) broken.push(['1', `approved, nothing going, no job, no render, and no reason (state_reason: ${reason ?? 'none'})`]);
}

// Paths the random sequences are too unlikely to walk, kept as sequences of their own (every rule is checked on them too).
const NAMED = [
  { engine: 'indicf5', clips: false, events: ['approve', 'editScene', 'approve'] },
  { engine: 'indicf5', clips: false, events: ['approve', 'editLine', 'approve', 'voiceOk', 'runJobs'] },
  { engine: 'kokoro', clips: true, events: ['approve', 'editScene', 'approve', 'clipsOk', 'runJobs'] },
  { engine: 'indicf5', clips: true, events: ['approve', 'editScene', 'handClips', 'voiceOk', 'runJobs', 'approve'] },
  { engine: 'indicf5', clips: false, events: ['approve', 'voiceOk', 'runJobs', 'finishRender', 'approvePublish', 'schedulePost', 'restoreStranger'] },
  { engine: 'kokoro', clips: true, events: ['approve', 'clipsOk', 'restoreLocal', 'runJobs', 'approve', 'restoreKnown'] },
  { engine: 'indicf5', clips: false, events: ['approve', 'voiceOk', 'restoreStranger', 'approve', 'voiceOk', 'restoreStranger'] },
];

test('named sequences keep the rules of the picture plan', async () => {
  const bad = [];
  for (const [i, named] of NAMED.entries()) {
    const s = await oneSequence(1000 + i, named);
    if (s.broken.length) bad.push(`named ${i} (${s.engine}, clips ${s.clips})\n  ${s.events.join('\n  ')}\n  BROKEN: ${s.broken.map((b) => `rule ${b[0]}: ${b[1]}`).join(' | ')}`);
  }
  assert.deepEqual(bad, []);
});

test(`${SEQUENCES} random sequences of the picture plan keep its rules`, { timeout: 560_000 }, async () => {
  const found = new Map();
  const shown = [];
  const tally = new Map();
  for (let seed = 1; seed <= SEQUENCES; seed += 1) {
    const s = await oneSequence(seed);
    for (const e of s.events) { const k = e.replace(/\d+ (back|failed)/, 'N $1').replace(/:.*$/, '').replace(/ -> (\d+ step=\w*)?.*/, (m, a) => ` -> ${a ?? m.slice(4, 24)}`); tally.set(k, (tally.get(k) ?? 0) + 1); }
    if (!s.broken.length) continue;
    for (const [rule] of s.broken) found.set(rule, (found.get(rule) ?? 0) + 1);
    if (shown.length < 4) shown.push(`seed ${s.seed} (${s.engine}, clips ${s.clips})\n  ${s.events.join('\n  ')}\n  BROKEN: ${s.broken.map((b) => `rule ${b[0]}: ${b[1]}`).join(' | ')}`);
  }
  console.log(`# events: ${[...tally].sort().map(([k, n]) => `${k} x${n}`).join('; ')}`);
  const summary = [...found].sort().map(([rule, n]) => `rule ${rule}: ${n} sequences`).join(', ');
  assert.equal(found.size, 0, `${summary}\n${shown.join('\n')}`);
});
