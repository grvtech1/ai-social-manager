// demo scene (engine tests): a window card, a label, a stamp and a moving cursor. Uses beat-local time.
import { windowCard, label, stamp, chip, cursor } from 'engine/props.js';
import { pop, lerp } from 'engine/util.js';

export default {
  id: 'card', theme: 'paper',
  async build(stage, ctx) {
    const win = windowCard(stage, { x: 90, y: 420, w: 900, h: 520, name: 'card-demo', url: String(ctx.params.url || 'demo.local') });
    label(win.body, { x: 40, y: 40, text: 'a demo label', css: 'font-size:30px;font-weight:700;color:var(--ink);', name: 'demo-label', kind: 'text' });
    const st = stamp(stage, { x: 640, y: 380, text: 'DEMO', size: 50, name: 'stamp-demo' });
    const c = chip(stage, { x: 120, y: 980, text: 'chip one', or: true, name: 'chip-demo' });
    const cur = cursor(stage);
    return {
      layers: 4,
      update(t) {
        const p = pop(t, 0.3, 0.26);
        st.style.opacity = p > 0 ? 1 : 0; st.style.transform = `rotate(-7deg) scale(${p.toFixed(3)})`;
        c.style.opacity = t > 0.5 ? 1 : 0;
        cur.style.left = `${lerp(200, 700, Math.min(1, t / 1.4)).toFixed(1)}px`; cur.style.top = `${(640 + 20 * Math.sin(t * 5)).toFixed(1)}px`;
      },
    };
  },
};
