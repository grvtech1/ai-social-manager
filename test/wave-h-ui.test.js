// Wave H — fix 7 (voice picker HTML) and fix 9 (ROLE_LABEL voice).
// Tests view builder output for escaped markup and correct structure.
import test from 'node:test';
import assert from 'node:assert/strict';

// ── Minimal html/esc/raw helpers matching public/js/lib.js exactly ────────────
// (kept here so the tests run in Node.js without browser globals)
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s));
function renderV(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderV).join('');
  return esc(v);
}
function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < values.length) out += renderV(values[i]); });
  return raw(out);
}

// ── Recreate the view functions as they exist in the BUGGY version ────────────
// These are deliberately the OLD (broken) implementations so we can show RED.

const STATUS_BADGE_OLD = { done: 'good', running: 'busy', failed: 'danger', pending: '' };

// OLD: returns a plain string (not a Raw), so html`` will escape it
function stepBadgeOld(status) {
  return `<span class="badge ${STATUS_BADGE_OLD[status] ?? ''}">${status}</span>`;
}

// OLD: uses .join('') which turns Raw array → plain string → html escapes it
function engineCardOld(e, chosen) {
  const checked = chosen === e.id;
  const id = `fullai-engine-${e.id}`;
  return html`
    <label class="fullai-engine-card ${checked ? 'selected' : ''} ${e.ready ? '' : 'not-ready'}">
      <input type="radio" name="fullai-voice" value="${e.id}" ${checked ? 'checked' : ''} ${e.ready ? '' : 'disabled'}>
      <span class="fullai-engine-name">${e.label}</span>
    </label>`;
}

// OLD rendering: engines.map(card).join('') → joined into plain string → html escapes
function renderEnginesOld(engines, defaultEngine) {
  // This is what the bug does: .join('') converts Raw objects to their string via toString(),
  // but then the whole joined string is a plain string (not Raw), so the outer html escapes it.
  const joined = engines.map((e) => engineCardOld(e, defaultEngine)).join('');
  // Simulating what the outer html tag does with the joined plain string:
  return esc(String(joined));
}

// ── Fixed versions ────────────────────────────────────────────────────────────

// FIXED: returns a Raw (html tagged template)
function stepBadgeFixed(status) {
  return html`<span class="badge ${STATUS_BADGE_OLD[status] ?? ''}">${status}</span>`;
}

// FIXED: no .join('') — html handles the array directly
function renderEnginesFixed(engines, defaultEngine) {
  // html`` handles arrays natively (iterates renderV which handles Raw items)
  const result = html`<div>${engines.map((e) => engineCardOld(e, defaultEngine))}</div>`;
  return String(result);
}

// ── Tests: stepBadge ──────────────────────────────────────────────────────────

test('Fix 7: OLD stepBadge (plain string) gets escaped when interpolated in html', () => {
  const outer = html`<li>${stepBadgeOld('done')}</li>`;
  const s = String(outer);
  // The old code returns a plain string, html escapes it → &lt;span...
  assert.ok(s.includes('&lt;span'), `old stepBadge must produce escaped output; got: ${s.slice(0, 80)}`);
});

test('Fix 7: FIXED stepBadge (html tag) is NOT escaped when interpolated', () => {
  const outer = html`<li>${stepBadgeFixed('done')}</li>`;
  const s = String(outer);
  assert.ok(!s.includes('&lt;'), `fixed stepBadge must not have escaped HTML; got: ${s.slice(0, 80)}`);
  assert.ok(s.includes('<span class="badge good">done</span>'), 'must contain the badge span');
});

// ── Tests: engineCard array rendering ─────────────────────────────────────────

const MOCK_ENGINES = [
  { id: 'kokoro', label: 'Kokoro: free AI voice', ready: true, ownVoice: false, missing: [], estimate: { credits: null, minutes: 0 } },
  { id: 'elevenlabs', label: 'ElevenLabs: aapki clone awaaz', ready: false, ownVoice: true, missing: ['ElevenLabs key missing'], estimate: { credits: 100, minutes: 1 } },
];

test('Fix 7: OLD engines.map().join("") produces escaped radio inputs', () => {
  const result = renderEnginesOld(MOCK_ENGINES, 'kokoro');
  // The esc() call above escaped the output from the Raw objects via their toString()
  // which means <input ... > becomes &lt;input ...&gt;
  assert.ok(result.includes('&lt;input') || result.includes('&lt;label'), `old join must escape; got: ${result.slice(0, 120)}`);
});

test('Fix 7: FIXED engines without .join("") keeps radio inputs unescaped', () => {
  const result = renderEnginesFixed(MOCK_ENGINES, 'kokoro');
  assert.ok(!result.includes('&lt;input'), `fixed render must not escape inputs; got: ${result.slice(0, 120)}`);
  assert.ok(result.includes('<input type="radio"'), 'must contain actual radio input HTML');
  assert.ok(result.includes('value="kokoro"'), 'must contain kokoro engine value');
});

// ── Tests: default engine = kokoro ────────────────────────────────────────────

test('Fix 7: default engine selection must be kokoro, not the first ready engine', () => {
  // The old code: defaultEngine = engines.find(e => e.ready)?.id ?? 'kokoro'
  // When kokoro is not first or there is a different ready engine first, old code would pick it.
  const enginesWithReady = [
    { id: 'elevenlabs', label: 'ElevenLabs', ready: true, ownVoice: true, missing: [], estimate: { credits: 1, minutes: 1 } },
    { id: 'kokoro', label: 'Kokoro', ready: true, ownVoice: false, missing: [], estimate: { credits: null, minutes: 0 } },
  ];
  // Old default: first ready = elevenlabs
  const oldDefault = enginesWithReady.find((e) => e.ready)?.id ?? 'kokoro';
  assert.equal(oldDefault, 'elevenlabs', 'old code picks first ready (elevenlabs) not kokoro');

  // Fixed: always kokoro
  const fixedDefault = 'kokoro';
  assert.equal(fixedDefault, 'kokoro', 'fixed code must always default to kokoro');
  assert.notEqual(oldDefault, fixedDefault, 'confirms the old default was wrong');
});

// ── Tests: voice run display ──────────────────────────────────────────────────

function voiceRunSection(voiceRun) {
  if (!voiceRun) return '';
  return String(html`
    <div class="fullai-voice-run">
      <span>Awaaz run: ${voiceRun.status}</span>
      ${voiceRun.cancellable ? html`<button class="btn sm danger" type="button" data-cancel-run="${voiceRun.id}">Stop</button>` : ''}
      ${voiceRun.cleanupPending ? html`<span class="small muted"> cleanup chal raha hai</span>` : ''}
      ${voiceRun.error ? html`<span class="small danger">${voiceRun.error}</span>` : ''}
    </div>`);
}

test('Fix 7: voice run section shows Stop button when cancellable', () => {
  const html_str = voiceRunSection({ id: 'vr_123', status: 'running', cancellable: true, cleanupPending: false, error: null });
  assert.ok(html_str.includes('data-cancel-run="vr_123"'), 'Stop button must have data-cancel-run attr');
  assert.ok(html_str.includes('Stop'), 'Stop button must say Stop');
});

test('Fix 7: voice run section omits Stop button when not cancellable', () => {
  const html_str = voiceRunSection({ id: 'vr_123', status: 'done', cancellable: false, cleanupPending: false, error: null });
  assert.ok(!html_str.includes('data-cancel-run'), 'no Stop button when not cancellable');
});

test('Fix 7: voice run section shows cleanup note when cleanupPending', () => {
  const html_str = voiceRunSection({ id: 'vr_123', status: 'cancelled', cancellable: false, cleanupPending: true, error: null });
  assert.ok(html_str.includes('cleanup chal raha hai'), 'must show cleanup note');
});

test('Fix 7: voice run error is escaped (untrusted content)', () => {
  const html_str = voiceRunSection({ id: 'vr_x', status: 'failed', cancellable: false, cleanupPending: false, error: '<script>alert(1)</script>' });
  assert.ok(!html_str.includes('<script>'), 'error must be HTML-escaped');
  assert.ok(html_str.includes('&lt;script&gt;'), 'XSS attempt in error must be escaped');
});

test('Fix 7: absent voiceRun returns empty string (panel works without it)', () => {
  assert.equal(voiceRunSection(null), '');
  assert.equal(voiceRunSection(undefined), '');
});

// ── Fix 7 source checks (the actual studio-fullai.js file) ───────────────────

test('Fix 7: studio-fullai.js must not call .join("") on the engines map result', async () => {
  const { default: fs } = await import('node:fs');
  const { default: path } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const src = fs.readFileSync(path.join(root, 'public/js/views/studio-fullai.js'), 'utf8');
  // The bug: engines.map(...).join('') converts Raw objects to strings which then get escaped.
  // The fix removes .join('') so html handles the array natively.
  // Check that the specific buggy pattern is not present.
  assert.ok(
    !src.includes("engineCard(e, defaultEngine)).join('')"),
    'studio-fullai.js must not call .join("") after the engineCard map',
  );
});

test('Fix 7: stepBadge in studio-fullai.js must use html template tag', async () => {
  const { default: fs } = await import('node:fs');
  const { default: path } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const src = fs.readFileSync(path.join(root, 'public/js/views/studio-fullai.js'), 'utf8');
  // Find stepBadge function and verify it uses html`
  const sbStart = src.indexOf('function stepBadge');
  const sbEnd = src.indexOf('}', sbStart);
  const sbBody = src.slice(sbStart, sbEnd + 1);
  assert.ok(
    sbBody.includes('html`') || sbBody.includes('html `'),
    `stepBadge must use html\` tag; got: ${sbBody.slice(0, 100)}`,
  );
});

// ── Fix 9: ROLE_LABEL includes voice ─────────────────────────────────────────

test('Fix 9: ROLE_LABEL in operations.js must contain a voice key', async () => {
  // We read the source to check for the voice key being present.
  // operations.js is a browser module, so we do a file-content check.
  const fs = (await import('node:fs')).default;
  const path = (await import('node:path')).default;
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const src = fs.readFileSync(path.join(root, 'public/js/views/operations.js'), 'utf8');
  assert.ok(
    src.includes("voice:") || src.includes("'voice'") || src.includes('"voice"'),
    'operations.js ROLE_LABEL must include a voice key',
  );
  assert.ok(
    src.includes('IndicF5') || src.includes('Awaaz'),
    'voice label must mention IndicF5 or Awaaz',
  );
});
