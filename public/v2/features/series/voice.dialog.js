// Voice run dialog for the AI-andar-se riso series (Phase 6).
// Shows: account menu, lines, takes per line, seeds, about-time estimate,
//        Kaggle runs in use "1 of 2", privacy note, Cancel / Start.
// Modelled on the Phase 1 series views; CSP-safe (no inline styles or handlers).
// Targets: 44 px min, works at 390 px.
// Security: no token value ever touches HTML or JS.
// Minimal DOM helpers (core/dom.js does not export these; keep them local).
const el = (tag, attrs = {}) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const text = (node, str) => { node.textContent = str; };
const cls = (node, ...names) => { node.className = names.filter(Boolean).join(' '); };

const ESTIMATE_MIN_PER_LINE = 2; // rough: about 2 min/line at 8 seeds on a T4

/** Format seeds as a readable string for display. */
const seedsDisplay = (seeds) => seeds.length <= 6 ? seeds.join(', ') : `${seeds.slice(0, 5).join(', ')} … (${seeds.length} seeds)`;

/**
 * Build the voice run dialog element.
 *
 * @param {object} opts
 * @param {object[]} opts.accounts  - [{owner, slot, isDefault}] from GET /api/riso/voice/accounts
 * @param {number}   opts.runsInUse - active Kaggle voice runs
 * @param {number}   opts.maxRuns   - settings.maxKaggleVoiceRuns (usually 2)
 * @param {number}   opts.lineCount - number of voice units
 * @param {number[]} opts.seeds     - default seeds from settings
 * @param {function} opts.onCancel  - called when Cancel is clicked
 * @param {function} opts.onStart   - called with { account, seeds } when Start is clicked
 * @returns {HTMLElement}
 */
export function buildVoiceDialog({ accounts, runsInUse, maxRuns, lineCount, seeds, onCancel, onStart }) {
  const slotsLeft = maxRuns - runsInUse;
  const slotsBlocked = slotsLeft <= 0;
  const estimateMin = Math.round(lineCount * ESTIMATE_MIN_PER_LINE * seeds.length / 8);
  const estimateRange = `${Math.max(1, estimateMin - 10)}–${estimateMin + 10} min`;

  // Only the default (slot 1) account may be pre-selected. Never fall back to accounts[0]
  // — that could silently pick a brother's slot when slot 1 owner is not yet known.
  let selectedAccount = accounts.find((a) => a.isDefault)?.owner ?? null;

  const dialog = el('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-labelledby', 'rvd-title');
  cls(dialog, 'riso-voice-dialog');

  // ── Title ──
  const title = el('h2', { id: 'rvd-title' });
  text(title, 'Start the voice run');
  dialog.appendChild(title);

  // ── Account row ──
  const accountRow = el('div');
  cls(accountRow, 'rvd-row');

  const accountLabel = el('label', { for: 'rvd-account' });
  text(accountLabel, 'Kaggle account');
  accountRow.appendChild(accountLabel);

  const accountSelect = el('select', { id: 'rvd-account', name: 'account' });
  accountSelect.setAttribute('aria-label', 'Kaggle account');
  // H2: When slot 1 owner is not yet known, add a placeholder so the browser never
  // shows a brother as already selected. The Start button is disabled until a choice is made.
  if (accounts.length > 0 && !accounts.find((a) => a.isDefault)) {
    const placeholder = el('option', { value: '' });
    text(placeholder, 'Choose an account');
    placeholder.setAttribute('selected', 'selected');
    placeholder.setAttribute('disabled', 'disabled');
    accountSelect.appendChild(placeholder);
  }
  for (const acc of accounts) {
    const opt = el('option', { value: acc.owner });
    text(opt, acc.isDefault ? `${acc.owner} (yours)` : acc.owner);
    if (acc.isDefault) opt.setAttribute('selected', 'selected');
    accountSelect.appendChild(opt);
  }
  if (accounts.length === 0) {
    const opt = el('option', { value: '' });
    text(opt, 'No Kaggle account saved — go to Setup first');
    opt.setAttribute('disabled', 'disabled');
    accountSelect.appendChild(opt);
  }
  accountSelect.addEventListener('change', () => {
    selectedAccount = accountSelect.value || null;
    // Re-enable Start once a real account is chosen.
    if (selectedAccount && !slotsBlocked) {
      startBtn.removeAttribute('disabled');
      startBtn.removeAttribute('aria-disabled');
    }
  });
  accountRow.appendChild(accountSelect);
  dialog.appendChild(accountRow);

  // ── Stats row ──
  const statsRow = el('div');
  cls(statsRow, 'rvd-row rvd-stats');

  const linesSpan = el('span');
  text(linesSpan, `Lines: ${lineCount}`);
  statsRow.appendChild(linesSpan);

  const takesSpan = el('span');
  text(takesSpan, `Seeds: ${seedsDisplay(seeds)}`);
  statsRow.appendChild(takesSpan);

  const timeSpan = el('span');
  text(timeSpan, `About ${estimateRange}`);
  statsRow.appendChild(timeSpan);

  dialog.appendChild(statsRow);

  // ── Runs in use ──
  const slotsRow = el('div');
  cls(slotsRow, 'rvd-row');
  const slotsMsg = el('p', { 'aria-live': 'polite' });
  if (slotsBlocked) {
    text(slotsMsg, `All ${maxRuns} Kaggle voice run slots are in use. Wait for one to finish.`);
    cls(slotsMsg, 'rvd-warn');
  } else {
    text(slotsMsg, `Kaggle now: ${runsInUse} of ${maxRuns} voice runs. ${slotsLeft === 1 ? 'One slot left.' : ''}`);
  }
  slotsRow.appendChild(slotsMsg);
  dialog.appendChild(slotsRow);

  // ── Privacy note ──
  const privacyRow = el('div');
  cls(privacyRow, 'rvd-row rvd-privacy');
  const privacyNote = el('p');
  text(privacyNote, 'Your reference clip and the voice lines are sent to your private Kaggle dataset. Both are deleted from Kaggle after the takes are downloaded.');
  privacyRow.appendChild(privacyNote);
  dialog.appendChild(privacyRow);

  // ── Buttons ──
  const buttonsRow = el('div');
  cls(buttonsRow, 'rvd-row rvd-buttons');

  const cancelBtn = el('button', { type: 'button' });
  cls(cancelBtn, 'btn-secondary');
  text(cancelBtn, 'Cancel');
  cancelBtn.setAttribute('aria-label', 'Cancel and close this dialog');
  cancelBtn.addEventListener('click', () => onCancel?.());
  buttonsRow.appendChild(cancelBtn);

  const startBtn = el('button', { type: 'button' });
  cls(startBtn, 'btn-primary');
  text(startBtn, 'Start voice run');
  startBtn.setAttribute('aria-label', 'Start the Kaggle voice run');
  if (slotsBlocked || accounts.length === 0 || !selectedAccount) {
    startBtn.setAttribute('disabled', 'disabled');
    startBtn.setAttribute('aria-disabled', 'true');
  }
  startBtn.addEventListener('click', () => {
    if (slotsBlocked || !selectedAccount) return;
    onStart?.({ account: selectedAccount, seeds });
  });
  buttonsRow.appendChild(startBtn);

  dialog.appendChild(buttonsRow);

  return dialog;
}

/**
 * Build the in-episode voice run progress bar.
 *
 * @param {object} run - riso_voice_runs row (status, kernel_url, error, etc.)
 * @returns {HTMLElement}
 */
export function buildVoiceProgress(run) {
  const wrap = el('div');
  cls(wrap, 'rvd-progress');

  if (!run) {
    const msg = el('p');
    text(msg, 'No voice run yet.');
    wrap.appendChild(msg);
    return wrap;
  }

  const statusMap = {
    queued: 'Waiting to start…',
    uploading: 'Uploading lines to Kaggle…',
    running: 'Running on Kaggle…',
    downloading: 'Downloading takes…',
    done: 'Takes downloaded.',
    failed: 'Voice run failed.',
    cancelled: 'Cancelled.',
  };

  const statusLine = el('p');
  cls(statusLine, `rvd-status rvd-status--${run.status}`);
  text(statusLine, statusMap[run.status] ?? run.status);
  wrap.appendChild(statusLine);

  if (run.kernel_url) {
    const link = el('a', { href: run.kernel_url, target: '_blank', rel: 'noopener noreferrer' });
    text(link, 'Open on Kaggle');
    wrap.appendChild(link);
  }

  if (run.status === 'failed' && run.error) {
    const errMsg = el('p');
    cls(errMsg, 'rvd-error');
    text(errMsg, String(run.error).slice(0, 300));
    wrap.appendChild(errMsg);
  }

  return wrap;
}
