// overlay.js - the fixed top zone: mono chapter strip + live counter (global), and ONE headline caption per beat (ghost words fill as spoken,
// the key word is an orange serif italic). Everything is a function of t.
import { el, mark, smooth, clamp, lerp, outCubic } from './util.js';

export function buildStrip() {
  const l = document.getElementById('strip-l'), r = document.getElementById('strip-r');
  mark(l, 'strip-left', 'text'); mark(r, 'strip-right', 'text');
  return (label, counter) => { if (l.textContent !== label) l.textContent = label; if (r.textContent !== counter) r.textContent = counter; };
}

export const chapterAt = (chapters, t) => {
  let c = chapters[0];
  for (const x of chapters) if (t >= x.a - 1e-9) c = x;
  return c;
};

const EASE = { linear: (x) => x, outCubic, smooth: (x) => x * x * (3 - 2 * x) };

/** counter steps [{t, text}] or ramps [{t, t1, from, to, text:'X {n}', dp, ease}] -> text at t (a ramp holds its end value) */
export function counterAt(counter, t) {
  let cur = '';
  for (const c of counter) {
    if (c.t > t) break;
    if (c.t1 !== undefined) cur = c.text.replace('{n}', lerp(c.from, c.to, (EASE[c.ease] || EASE.linear)(clamp((t - c.t) / (c.t1 - c.t)))).toFixed(c.dp ?? 0));
    else cur = c.text;
  }
  return cur;
}

// words: [{w, t, key?, br?}] - spoken time t; ghost grey until said; key = orange serif italic; br = line break AFTER this word
export function buildHeadline(h, words) {
  h.innerHTML = '';
  const spans = words.map((wd) => {
    const s = el('span', 'hw' + (wd.key ? ' key' : ''), '', h, wd.w);
    if (wd.br) h.appendChild(document.createElement('br'));
    return s;
  });
  mark(h, 'headline', 'text');
  const update = (t) => {
    spans.forEach((s, i) => {
      const said = t >= words[i].t;
      s.classList.toggle('ghost', !said);
      const k = said ? 1 - smooth(0, 0.16, t - words[i].t) : 0;       // tiny pop on the spoken frame
      s.style.transform = `translateY(${(-5 * k).toFixed(2)}px) scale(${(1 + 0.05 * k).toFixed(3)})`;
    });
  };
  // line structure for the orphan check: words grouped by their rendered row
  update.lines = () => {
    const rows = [];
    let prevLeft = Infinity;
    spans.forEach((s, i) => {
      const left = s.getBoundingClientRect().left;          // a new row starts when x jumps back to the left margin
      if (!rows.length || left < prevLeft - 5) rows.push({ words: [] });
      rows[rows.length - 1].words.push(words[i].w);
      prevLeft = left;
    });
    return rows.map((r) => r.words);
  };
  return update;
}
