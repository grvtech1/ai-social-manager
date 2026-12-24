// App v5 P1B (PR B5): a fake world for the Script screen's controller. The calls, the load and the timers are stubs that record
// what was asked; `env.data` is the GET looks answer (the shared fixture) the "server" holds. No DOM, no fetch.
import fs from 'node:fs';
import { createScriptController } from '../public/v5/features/script/script.controller.js';

export const FIXTURE = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8'));
export const clone = (o) => JSON.parse(JSON.stringify(o));
export const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0)); };

export const deferred = () => {
  const d = {};
  d.promise = new Promise((resolve, reject) => { d.resolve = resolve; d.reject = reject; });
  return d;
};

export const apiError = (message, { status = 400, hint } = {}) => Object.assign(new Error(message), { status, ...(hint ? { hint } : {}) });

const withLook = (line, look, over = {}) => ({ ...line, look, source: 'ai', pickId: 'pck_plan2', rev: line.rev + 1, ...over });

/** over: { data, approved, scheduled, impl: { setLook, plan, undo, chooseHook, lineEdit, regenerate, looks, load }, paidVoice }. */
export function makeEnv(over = {}) {
  const env = { data: clone(over.data ?? FIXTURE.data), approved: over.approved ?? false, scheduled: over.scheduled ?? false, log: [], redraws: 0, went: [], timers: [], impl: over.impl ?? {} };
  const rec = (name, fallback) => async (...args) => {
    env.log.push([name, ...args]);
    return (env.impl[name] ?? fallback)(...args);
  };
  const calls = {
    looks: rec('looks', async () => clone(env.data)),
    setLook: rec('setLook', async (id, lineId, look) => {
      const line = env.data.lines.find((l) => l.lineId === lineId);
      Object.assign(line, { look, source: 'owner', reason: '', pickId: null, rev: line.rev + 1 });
      return { line: clone(line) };
    }),
    plan: rec('plan', async () => {
      const todo = env.data.lines.filter((l) => l.look === null);
      env.data.lines = env.data.lines.map((l) => (l.look === null ? withLook(l, 'face') : l));
      env.data.unplanned = 0;
      return { planned: todo.length, pickId: todo.length ? 'pck_plan2' : null };
    }),
    undo: rec('undo', async (id, pickId) => {
      const mine = env.data.lines.filter((l) => l.pickId === pickId);
      env.data.lines = env.data.lines.map((l) => (l.pickId === pickId ? { ...l, look: null, source: null, reason: '', pickId: null, rev: 0 } : l));
      env.data.unplanned = env.data.lines.filter((l) => l.look === null).length;
      return { pickId, kind: 'look', restored: mine.length, kept: [] };
    }),
    chooseHook: rec('chooseHook', async (id, index) => {
      env.data.hooks = env.data.hooks.map((h) => ({ ...h, chosen: h.index === index }));
      return { version: 2, unchanged: false, approvalRevoked: env.approved, captionChanged: false, waitingFor: null };
    }),
    lineEdit: rec('lineEdit', async (id, lineId, body) => {
      env.data.lines = env.data.lines.map((l) => (l.lineId === lineId ? { ...l, narration: body.words } : l));
      env.data.versionId = 'ver_after';
      return { versionId: 'ver_after', versionNo: 2, queued: true, approvalTakenBack: env.approved, postsStopped: env.scheduled ? 1 : 0, dropped: [] };
    }),
    regenerate: rec('regenerate', async () => { env.data.script = { state: 'writing', error: null, jobId: 'job_9' }; return { versionId: null }; }),
  };
  const load = rec('load', async () => ({ looks: clone(env.data), approved: env.approved, scheduled: env.scheduled, paidVoice: over.paidVoice ?? false }));
  const timers = {
    set: (fn) => { env.timers.push(fn); return env.timers.length; },
    clear: (n) => { if (n) env.timers[n - 1] = null; },
  };
  /** Runs the timers that are waiting (one round of polling) and lets the promises settle. */
  env.tick = async () => {
    const fns = env.timers.splice(0);
    for (const fn of fns) if (fn) await fn();
    await settle();
  };
  env.calls = (name) => env.log.filter((c) => c[0] === name);
  env.ctl = createScriptController({ id: 'cnt_1', load, calls, redraw: () => { env.redraws += 1; }, timers, go: (url) => env.went.push(url), pollMs: 5000, maxPolls: 3 });
  return env;
}

/** Start the screen and wait until the first load and the first plan are done. */
export async function started(over) {
  const env = makeEnv(over);
  await env.ctl.start();
  await settle();
  return env;
}
