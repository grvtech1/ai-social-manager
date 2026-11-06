// demo scene (engine tests): an extruded 3D number inside a card (WebGL insert from the shared kit). Dark theme.
import { el, mark } from 'engine/util.js';
import { scoreboardPanel, label } from 'engine/props.js';
import { createDigits } from 'engine/digits.js';

export default {
  id: 'num', theme: 'dark',
  async build(stage, ctx) {
    scoreboardPanel(stage, { x: 60, y: 420, w: 960, h: 520, name: 'card-score' });
    label(stage, { x: 116, y: 440, text: '// demo number', css: 'font-size:22px;color:rgba(244,240,232,0.7);', name: 'panel-label', kind: 'text' });
    const cv = el('canvas', 'ins', 'left:66px;top:474px;', stage); mark(cv, 'digits-canvas', 'free');
    const dg = createDigits(cv, { w: 948, h: 424, mode: 'stack', mainSize: 290, unitSize: 124, depth: 64, bevel: 6, dark: true, glow: true, particles: 40, seed: 3 });
    dg.setText(String(ctx.params.value || '12'), 'pts');
    return { layers: 3, update(t) { dg.render(t); } };
  },
};
