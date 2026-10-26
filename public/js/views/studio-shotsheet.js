// A3: Shot sheet per script — phone-readable recording guide.
// Route: #/studio/<id>/shots  (modal with a print stylesheet link).
// CSP: external CSS only — no inline styles or handlers.
import { api, html, raw, mount, modal } from '../lib.js';

// Role labels in short Hinglish for the shot sheet.
const ROLE_LABEL = {
  hook:        'Hook',
  context:     'Context',
  demo:        'Demo',
  explanation: 'Explain',
  takeaway:    'Takeaway',
  cta:         'CTA',
};

/**
 * Open the shot sheet for `contentId` as a modal.
 * Fetches GET /api/content/:id/shotsheet, renders hook → scenes → CTA.
 * A "Print" link uses window.print() (no inline handler — wired below).
 */
export async function openShotSheet(contentId) {
  const { sheet } = await api('GET', `/api/content/${contentId}/shotsheet`);
  if (!sheet) {
    modal('Shot sheet', html`<p class="muted">Script taiyaar nahi hua abhi.</p>`);
    return;
  }

  const content = html`
    <div class="shotsheet" id="shotsheet-content">
      <div class="shotsheet-header">
        <p class="shotsheet-face-note">${sheet.faceNote}</p>
        <div class="shotsheet-hook">${raw(sheet.hookLine)}</div>
      </div>
      <ol class="shotsheet-scenes">
        ${sheet.items.map((item) => html`
          <li class="shotsheet-scene" data-role="${item.role}">
            <span class="shotsheet-role">${ROLE_LABEL[item.role] ?? item.role}</span>
            <p class="shotsheet-narration">${raw(item.narration)}</p>
            ${item.screenStep ? html`<span class="shotsheet-screen">${raw(item.screenStep)}</span>` : ''}
          </li>
        `)}
      </ol>
      <div class="shotsheet-cta">
        <strong>CTA:</strong> ${raw(sheet.cta)}
      </div>
      <p class="shotsheet-print-hint">
        <button class="btn" id="shotsheet-print-btn" type="button">Print / save as PDF</button>
      </p>
    </div>
  `;

  modal('Shot sheet — recording guide', content);

  // Wire print button without inline handler (CSP: no inline event attrs).
  const printBtn = document.getElementById('shotsheet-print-btn');
  if (printBtn) printBtn.addEventListener('click', () => window.print());
}

/**
 * Mount a "Shot sheet" button into `el`.  One-line mount in studio.js.
 * The button calls openShotSheet when clicked.
 */
export function mountShotSheetButton(el, contentId) {
  if (!el) return;
  mount(el, html`<button class="btn" id="shotsheet-open-btn" type="button">Shot sheet</button>`);
  const btn = el.querySelector('#shotsheet-open-btn');
  if (btn) btn.addEventListener('click', () => openShotSheet(contentId));
}
