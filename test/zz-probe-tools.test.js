import './helpers.js';
import test from 'node:test';
import { bootShell } from './v2-shell-browser-util.mjs';
test('probe', { timeout: 300_000 }, async () => {
  const page = await bootShell();
  for (const width of [390, 1440]) {
    await page.open('#/settings/accounts?tab=tools', { width });
    await page.wait('Boolean(document.querySelector(".pp-bridge"))');
    await new Promise((r) => setTimeout(r, 2500));
    const r = await page.evalJs(`(() => {
      const de = document.documentElement;
      const wide = [...document.querySelectorAll('#view *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > ${width} + 1; }).slice(0, 12).map((e) => e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0] + ' r=' + Math.round(e.getBoundingClientRect().right) + ' w=' + Math.round(e.getBoundingClientRect().width));
      const txt = document.querySelector('.pp-bridge')?.innerText ?? '';
      return JSON.stringify({ sw: de.scrollWidth, cw: de.clientWidth, h: de.scrollHeight, ovx: getComputedStyle(document.body).overflowX + '/' + getComputedStyle(de).overflowX, wide, hasPath: /[A-Za-z]:[\\/]/.test(txt), sample: txt.slice(0, 700) });
    })()`);
    console.log('PROBE ' + width + ' ' + r);
  }
  await page.close();
});
