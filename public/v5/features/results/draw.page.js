// Results: the presses of the drawing and of the groups under it, which follow the same platform and number.
import { defaultPick, folded, drawModel, nextPick, metricsFor } from './draw.model.js';
import { bestModel } from './best.model.js';
import { drawBody, drawSaid, freshView } from './draw.view.js';
import { seriesNames } from './groups.model.js';
import { groupsAnswer, groupsBody } from './groups.view.js';

const DRAW_PLATFORM = 'data-draw-platform';
const DRAW_METRIC = 'data-draw-metric';
const DRAW_ALL = 'data-draw-all';

/**
 * `draw` is the page's safe drawing (null when a value cannot be drawn), `live()` false
 * once the page was left or drawn again. Returns { click(target), update(posts, byPlatform) }.
 */
export function createDraw({ view, posts, byPlatform, draw, live, now, series: list }) {
  let pick = defaultPick(posts);
  let open = false;
  const series = seriesNames(list); // the names he gave his series come with the page's own numbers

  const put = (selector, render) => {
    const place = view.querySelector(selector);
    if (!place) return false;
    const markup = draw(render);
    if (markup === null) return false;
    place.innerHTML = markup;
    return true;
  };
  const bars = () => put('#dw-body', () => drawBody(posts, pick, open, bestModel(posts, now)));
  // A group he opened stays open through a redraw.
  function groups() {
    const wasOpen = [...view.querySelectorAll('#rg-body details[open]')].map(d => d.dataset.fold);
    if (!put('#rg-body', () => groupsBody(posts, pick, series))) return;
    const answer = view.querySelector('[data-answer="groups"]'); // the closed line speaks of the same platform and number
    if (answer) answer.textContent = `· ${groupsAnswer(posts, pick, series)}`;
    for (const fold of view.querySelectorAll('#rg-body details')) if (wasOpen.includes(fold.dataset.fold)) fold.open = true;
  }

  function choose(change) {
    const next = nextPick(pick, change);
    if (next.platform === pick.platform && next.metric === pick.metric) return;
    pick = next;
    open = false;
    const offered = metricsFor(pick.platform);
    for (const b of view.querySelectorAll(`[${DRAW_PLATFORM}]`)) b.setAttribute('aria-pressed', String(b.getAttribute(DRAW_PLATFORM) === pick.platform));
    for (const b of view.querySelectorAll(`[${DRAW_METRIC}]`)) {
      const key = b.getAttribute(DRAW_METRIC);
      b.setAttribute('aria-pressed', String(key === pick.metric));
      b.hidden = !offered.includes(key);
    }
    if (!bars()) return;
    groups();
    const said = view.querySelector('#dw-said');
    if (said) said.textContent = drawSaid(posts, pick);
  }

  // The focus goes to the first bar that was folded away.
  function showAll() {
    const first = folded(drawModel(posts, pick.platform, pick.metric).rows, false).head.length;
    open = true;
    if (bars()) view.querySelectorAll('#dw-body .dw-row a')[first]?.focus();
  }

  return {
    click(target) {
      const platform = target.closest(`[${DRAW_PLATFORM}]`);
      const metric = target.closest(`[${DRAW_METRIC}]`);
      if (platform) choose({ platform: platform.getAttribute(DRAW_PLATFORM) });
      else if (metric) choose({ metric: metric.getAttribute(DRAW_METRIC) });
      else if (target.closest(`[${DRAW_ALL}]`)) showAll();
      else return false;
      return true;
    },
    update(nextPosts, nextByPlatform) {
      posts = nextPosts;
      byPlatform = nextByPlatform;
      put('#dw-fresh', () => freshView(byPlatform, now));
      if (bars()) groups();
    },
  };
}
