// E1-C: panels/media.js — the Media panel (clips associated with scenes).
// In E1 this is read-only: shows available clips per scene, no upload or relink (backlog E3-7).
// No inline style; no unescaped data via innerHTML. R4-V2 E1.
import { html, raw, esc, mount } from '../../../core/dom.js';
import { STRINGS } from '../../../strings/en.js';

const T = STRINGS.editor;

function mediaItemHtml(clip) {
  const label = clip.label ?? clip.id ?? 'Clip';
  const kind = clip.kind ?? 'face';
  const durationLabel = clip.durationS != null ? `${clip.durationS.toFixed(1)} s` : '';
  return `<li class="media-item" data-id="${esc(clip.id ?? '')}">
    <span class="media-item__kind media-item__kind--${esc(kind)}">${esc(kind === 'broll' ? 'B' : 'F')}</span>
    <span class="media-item__label">${esc(label)}</span>
    <span class="media-item__dur">${esc(durationLabel)}</span>
  </li>`;
}

function clipsFromProject(project) {
  const points = project?.package?.story?.points ?? [];
  return points.flatMap((p) => {
    const clips = [];
    if (p.faceClip) clips.push({ id: p.faceClip, label: `Face — scene ${p.id}`, kind: 'face' });
    if (p.brollClip) clips.push({ id: p.brollClip, label: `B-roll — scene ${p.id}`, kind: 'broll' });
    return clips;
  });
}

/**
 * createMediaPanel(el, { project })
 * → { update({ project }), destroy() }
 */
export function createMediaPanel(el, { project }) {
  let _clips = clipsFromProject(project);

  function render() {
    const content = _clips.length
      ? html`<ul class="media-list">${raw(_clips.map(mediaItemHtml).join(''))}</ul>`
      : html`<p class="panel-empty">No clips yet. Clips appear here once the video has been built.</p>`;
    mount(el, html`<div class="panel-media">
      <h2 class="panel-title">${T.panels.media}</h2>
      ${content}
    </div>`);
  }

  render();

  return {
    update({ project: p }) {
      _clips = clipsFromProject(p);
      render();
    },
    destroy() { el.innerHTML = ''; },
  };
}
