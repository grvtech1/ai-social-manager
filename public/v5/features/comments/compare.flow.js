// App v5 Comments: "Two versions": two AIs each write one reply, he picks one, and it only fills his answer box. Nothing is sent from here.
// The run is the app's own AI compare (POST /api/ai/compare, laptop only). State, actions and markup of the small panel.
import { html } from '../../core/html.js';
import { placeNames } from '../../core/place-names.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { commentLang, plain } from './comments.model.js';

const C = COM.compare;
export const POLL_MS = 2_000;
export const POLL_TRIES = 90;
const WAITING = ['queued', 'running'];
const why = (text) => `${plain(text).replace(/[.!?]+$/, '')}.`;

/** ctx: api, clock, session, state (state.compare), paint, say, patchRow(id, fields), note(text), alive(). */
export function compareFor(ctx) {
  const { api, clock, session, state } = ctx;
  let turn = 0;
  const set = (mine, patch) => {
    if (mine !== turn || !ctx.alive()) return false;
    state.compare = patch === null ? null : Object.freeze({ ...state.compare, ...patch });
    ctx.paint();
    return true;
  };
  const failed = (mine, err) => set(mine, err?.code === 'laptop_only' ? { phase: 'laptop' } : { phase: 'failed', why: why(err?.message ?? err) });
  const close = () => { turn += 1; state.compare = null; ctx.paint(); };

  async function open(id) {
    if (state.compare?.id === id) { close(); return; }
    const mine = ++turn;
    state.compare = Object.freeze({ id, phase: 'loading' });
    ctx.paint();
    try {
      const plan = await api.comparePlan(id);
      set(mine, plan?.canRun ? { phase: 'ready', summary: plan.summary ?? '', notice: plan.notice ?? '' } : { phase: 'cannot', why: why(placeNames(plan?.why)) });
    } catch (err) {
      failed(mine, err);
    }
  }

  async function start() {
    const now = state.compare;
    if (!now || !['ready', 'failed'].includes(now.phase)) return;
    const mine = ++turn;
    set(mine, { phase: 'writing' });
    try {
      const { runId } = await api.compareStart(now.id);
      for (let i = 0; i < POLL_TRIES; i += 1) {
        await new Promise((resolve) => clock.setTimeout(resolve, POLL_MS));
        if (mine !== turn || !ctx.alive()) return;
        const run = await api.compareRun(runId);
        if (WAITING.includes(run.status)) continue;
        if (run.status === 'failed') set(mine, { phase: 'failed', why: why(run.error) });
        else set(mine, { phase: 'results', runId, entries: run.entries ?? [] });
        return;
      }
      set(mine, { phase: 'slow' });
    } catch (err) {
      failed(mine, err);
    }
  }

  /** label: 'A' | 'B', or 'none' for neither. */
  async function pick(label) {
    const now = state.compare;
    if (now?.phase !== 'results' || now.picking || ctx.session.flow.state(now.id)) return; // a waiting reply keeps its own words
    const mine = turn;
    set(mine, { picking: true });
    try {
      await api.comparePick(now.runId, label);
      const reply = now.entries.find((e) => e.label === label)?.preview?.reply;
      if (reply) {
        session.drafts.set(now.id, reply);
        session.standard.delete(now.id);
        ctx.patchRow(now.id, { draft_reply: reply, status: 'drafted' });
        ctx.note(C.picked);
      }
      set(mine, null);
    } catch (err) {
      failed(mine, err);
    }
  }

  return { openCompare: open, startCompare: start, pickCompare: pick, closeCompare: close };
}

function versionView(entry) {
  const reply = entry.preview?.reply;
  return html`<li class="cm-version"><h4>${fmt(C.version, { label: entry.label })}</h4>
    ${reply ? html`<p lang="${commentLang(reply) || 'en'}">${reply}</p><button type="button" class="btn" data-act="pick-version" data-label="${entry.label}" data-focus="pick-${entry.label}">${fmt(C.use, { label: entry.label })}</button>`
    : html`<p class="cm-hint">${fmt(C.noText, { why: why(entry.error) })}</p>`}</li>`;
}

function body(c) {
  const start = (label) => html`<button type="button" class="btn k" data-act="start-compare" data-focus="start-compare">${label}</button>`;
  switch (c.phase) {
    case 'loading': return html`<p>${C.loading}</p>`;
    case 'cannot': return html`<p class="cm-warn">${fmt(C.cannot, { why: c.why })} <a class="cm-link" href="#/settings">${COM.sheet.settings}</a></p>`;
    case 'ready': return html`<p>${C.why}</p><p class="cm-hint">${c.summary}${c.notice ? ` ${c.notice}` : ''}</p>${start(C.start)}`;
    case 'writing': return html`<p>${C.writing}</p>`;
    case 'laptop': return html`<p class="cm-warn">${C.laptop}</p>`;
    case 'failed': return html`<p class="cm-bad">${fmt(C.failed, { why: c.why })}</p>${start(C.again)}`;
    case 'slow': return html`<p class="cm-warn">${C.slow}</p>`;
    default: return html`<ul class="cm-versions">${c.entries.map(versionView)}</ul><button type="button" class="cm-link" data-act="pick-version" data-label="none">${C.neither}</button>`;
  }
}

export const compareView = (c) => (c ? html`<section class="cm-compare" aria-labelledby="cm-compare-h">
  <h3 id="cm-compare-h" tabindex="-1">${C.heading}</h3>${body(c)}
  <button type="button" class="cm-link cm-compare-x" data-act="close-compare">${C.close}</button></section>` : '');
