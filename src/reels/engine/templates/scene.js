// scene.js - the scene template a new reel starts from (new-reel.mjs copies it once per beat as scenes/<beat-id>.js). It already follows AUTHORING.md:
// one primary mover (the card settles in 0.15-0.25 s BEFORE the first headline word), a stamp that pops on every declared event, a slow cursor so the
// beat never freezes, and softPunch (a bounded pop on ONE prop) instead of any global dim. Replace the card with the beat's real hero.
// Rules: every pixel is a pure function of t (no Date, Math.random, timers, CSS animation); text >= 22 px; mark() every box the gate should see.
import { el, mark, clamp, lerp, settle, easeInOut, softPunch, springDamped } from 'engine/util.js';
import { windowCard, label, stamp, chip, cursor } from 'engine/props.js';

export default {
  id: 'template', theme: 'paper',                                  // the beat's theme in the spec wins; this is advisory
  async build(stage, ctx) {
    // ctx = { beat, params, ev (timeline events), a, b, dur, theme, fps, plan, presenter }; beat.events are ABSOLUTE times of visible sub-events
    const events = (ctx.beat.events || []).map((e) => e - ctx.a);   // beat-local seconds
    const first = (ctx.beat.headline?.words?.[0]?.t ?? ctx.a + 0.3) - ctx.a;
    const win = windowCard(stage, { x: 90, y: 420, w: 900, h: 520, name: 'hero-card', url: String(ctx.params.url || 'source.local') });
    label(win.body, { x: 40, y: 40, text: String(ctx.params.title || 'replace this hero'), css: 'font-size:34px;font-weight:700;color:var(--ink);', name: 'hero-title', kind: 'text' });
    const st = stamp(stage, { x: 640, y: 380, text: String(ctx.params.stamp || 'NEW'), size: 50, name: 'hero-stamp' });
    const c = chip(stage, { x: 120, y: 980, text: String(ctx.params.chip || 'one fact, one chip'), or: true, name: 'hero-chip' });
    const cur = cursor(stage);
    return {
      layers: 4,
      update(t) {
        // 1) the hero arrives before the word: settles 0.2 s ahead of the first headline word, never later than 0.35 s into the beat
        const arrive = settle(t, Math.min(0.35, first - 0.2), 0.3);
        win.card.style.opacity = arrive.toFixed(3);
        win.card.style.transform = `translateY(${((1 - easeInOut(arrive)) * 40).toFixed(1)}px)`;
        // 2) one stamp pop per declared event: a bounded pop on one prop (softPunch), the previous one fades away
        const k = events.findIndex((e, i) => t >= e && (i === events.length - 1 || t < events[i + 1]));
        const e0 = k >= 0 ? events[k] : -1, p = softPunch(t, e0);
        st.style.opacity = k >= 0 ? 1 : 0;
        st.style.transform = `translateY(${p.dy.toFixed(1)}px) rotate(-7deg) scale(${(springDamped(t - e0, 14, 0.5) * p.s).toFixed(3)})`;
        c.style.opacity = t > Math.max(0.5, first) ? 1 : 0;
        // 3) a slow cursor keeps the beat alive between events
        cur.style.left = `${lerp(200, 700, clamp(t / Math.max(1.4, ctx.dur))).toFixed(1)}px`;
        cur.style.top = `${(640 + 14 * Math.sin(t * 3)).toFixed(1)}px`;
      },
    };
  },
};
