// placeholder.js - built-in scene "_placeholder": a labelled card with an idle spinner so a skeleton spec still renders. lint-spec refuses it
// (code PLACEHOLDER) until a chapter author replaces it with a real scene.
import { el, mark } from './util.js';
import { card, label, chip } from './props.js';

export default {
  id: '_placeholder',
  async build(stage, ctx) {
    const c = card(stage, { x: 90, y: 480, w: 900, h: 420, name: 'card-placeholder' });
    label(c, { x: 40, y: 34, text: `// placeholder - ${ctx.beat.id}`, css: 'font-size:28px;color:var(--ink);font-weight:700;', name: 'ph-title', kind: 'text' });
    label(c, { x: 40, y: 92, text: String(ctx.params.label || 'a chapter author replaces this scene'), css: 'font-size:24px;', name: 'ph-note', kind: 'text' });
    const dots = Array.from({ length: 8 }, (_, i) => el('i', '', 'position:absolute;width:26px;height:26px;border-radius:50%;background:var(--orange);', c));
    const tag = chip(stage, { x: 780, y: 440, text: 'TODO', or: true, name: 'chip-todo' });
    mark(tag, 'chip-todo', 'solid');
    return {
      layers: 1,
      update(t) {
        dots.forEach((d, i) => {
          const a = (2 * Math.PI * i) / 8 + t * 3;
          d.style.left = `${(450 + 90 * Math.cos(a) - 13).toFixed(1)}px`; d.style.top = `${(250 + 90 * Math.sin(a) - 13).toFixed(1)}px`;
          d.style.opacity = (0.25 + 0.75 * ((i / 8 + t) % 1)).toFixed(2);
        });
      },
    };
  },
};
