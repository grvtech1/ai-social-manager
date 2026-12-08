// Phase 1: HTML generators for the Episode detail page. Pure functions; no DOM side-effects.
// Shows the 8-step stepper and the ready check. All write buttons are absent (not disabled) in Phase 1.
import { STRINGS } from '../../strings/en.js';
import { loading, error } from '../../ui/state.js';

const T = STRINGS.series;
const TE = T.episode;

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escAttr = (s) => String(s ?? '').replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));

// 1 Dec: the shared states, like every v2 page — no extra live region (the page keeps exactly two; v2-live-regions test)
/** Loading state HTML. */
export function loadingHtml() {
  return String(loading({ shape: 'page' }));
}

/** Load-failed state HTML (the Retry button carries data-action="retry"). */
export function loadFailedHtml(why) {
  return String(error({ what: why ? `${T.loadFailed} ${why}` : T.loadFailed, retryAction: 'retry' }));
}

/**
 * Episode detail HTML.
 * @param {object} detail  Result of episodeDetail() from series.model.js.
 * @param {object} [opts]  fromScript: made from a video's script, so only its title: no file checklist, no steps it cannot start yet.
 */
export function episodeHtml(detail, { fromScript = false } = {}) {
  const ep = detail;
  const seriesPrefix = ep.number ? `Ep.${ep.number}` : ep.reel_rel;
  const title = fromScript && ep.title ? ep.title : seriesPrefix + (ep.title ? ': ' + ep.title : '');
  return `
<div class="se-page">
  <div class="se-header">
    <a href="#/series" class="se-header__back btn btn-quiet" aria-label="${escAttr(TE.back)}">&larr; ${escHtml(TE.back)}</a>
    <div class="se-header__meta">
      <span class="se-header__series">${escHtml(ep.series ?? '')}</span>
      <h1 class="se-header__title">${escHtml(title)}</h1>
    </div>
  </div>

  ${fromScript ? '' : `${stepperHtml(ep.stepper)}

  <section class="se-ready" aria-label="${escAttr(TE.readyCheck)}">
    <h2 class="se-ready__heading">${escHtml(TE.readyCheck)}</h2>
    ${ep.readiness ? readinessHtml(ep.readiness) : `<p class="se-ready__none">${escHtml(TE.noReadiness)}</p>`}
  </section>`}
</div>`;
}

function stepperHtml(stepper) {
  return `
<nav class="se-stepper" aria-label="Episode steps" role="list">
  ${(stepper ?? []).map((step, i) => `
  <div class="se-stepper__step se-stepper__step--${escAttr(step.status)}" role="listitem" aria-current="${step.status === 'running' ? 'step' : 'false'}">
    <span class="se-stepper__num">${i + 1}</span>
    <span class="se-stepper__label">${escHtml(step.label)}</span>
    <span class="se-stepper__status">${escHtml(TE.stepStatus[step.status] ?? '—')}</span>
  </div>`).join('')}
</nav>`;
}

function readinessHtml(readiness) {
  const scriptPlural = readiness.scriptLines === 1 ? TE.scriptLines.one : TE.scriptLines.other;
  const unitPlural = readiness.unitCount === 1 ? TE.unitCount.one : TE.unitCount.other;
  const scriptSummary = readiness.scriptLines ? `${escHtml(TE.scriptLinesLabel)}: ${escHtml(scriptPlural.replace('{n}', readiness.scriptLines))}` : '';
  const unitSummary = readiness.unitCount ? `${escHtml(TE.unitCountLabel)}: ${escHtml(unitPlural.replace('{n}', readiness.unitCount))}` : '';
  const summary = [scriptSummary, unitSummary].filter(Boolean).join(' · ');
  return `
${summary ? `<p class="se-ready__summary">${summary}</p>` : ''}
<ul class="se-ready__list" aria-label="${escAttr(TE.readyCheck)}">
  ${(readiness.checks ?? []).map((c) => `
  <li class="se-ready__item se-ready__item--${escAttr(c.status)}">
    <span class="se-ready__icon" aria-hidden="true">${checkIcon(c.status)}</span>
    <span class="se-ready__key">${escHtml(c.label)}</span>
    ${c.path ? `<span class="se-ready__path">${escHtml(c.path)}</span>` : ''}
    <span class="se-ready__status">${escHtml(c.statusLabel)}</span>
  </li>`).join('')}
</ul>
<p class="se-ready__stage">${escHtml(readiness.stageLabel ?? readiness.stage ?? '')}</p>`;
}

function checkIcon(status) {
  const icons = { ok: '[ok]', missing: '[!!]', flagged: '[!]', na: '[--]' };
  return icons[status] ?? '[?]';
}
