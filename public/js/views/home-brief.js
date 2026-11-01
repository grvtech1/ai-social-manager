/**
 * Home → "Aaj ka plan" (src/planning/brief.js): the morning brief, read when Home opens — the last video and why,
 * what to make today, the prayog side, approved videos waiting, when to post, missing numbers, comments. Each part a
 * few lines with a link. All layout via CSS classes (CSP blocks inline style="...").
 */
import { html } from '../lib.js';

/** The section, or nothing when the brief has nothing to say. `brief` = GET /api/brief (null if it failed). */
export function briefSection(brief) {
  if (!brief?.sections?.length) return '';
  const taskCount = brief.sections.length;
  return html`
    <section class="home-brief" aria-label="Today's plan">
      <div class="home-vids-header"><h3 class="home-section-title">☀️ Today's plan</h3></div>
      <!-- C2 Slice 5: on phone, collapse to a single summary row; desktop shows all panels -->
      <details class="home-brief-phone">
        <summary>Today plan &rsaquo; ${taskCount} task${taskCount === 1 ? '' : 's'}</summary>
        <div class="brief-content brief-grid">${brief.sections.map((s) => html`
          <div class="brief-part brief-${s.key}">
            <div class="brief-title">${s.icon} ${s.title}</div>
            ${s.lines.map((l) => html`<p class="small">${l}</p>`)}
            ${s.href ? html`<a class="small brief-link" href="${s.href}">Open &rarr;</a>` : ''}
          </div>`)}
        </div>
      </details>
    </section>`;
}
