// P09 step 4: what the Image posts list page reads: the rows and options (posts.api.js loadList) and whether the design tools are on.
// The Settings answer is the only place that says so for a list; a failed read means off, and a route change (AbortError) goes through.
import { query } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { loadList } from './posts.api.js';

const SETTINGS_TTL_MS = 2_000;

export async function loadDesignTools({ ask = query, api = lazyApi } = {}) {
  try {
    const settings = await ask('posts:settings', () => api('GET', '/api/settings'), { ttl: SETTINGS_TTL_MS });
    return settings?.imagePosts?.designTools === true;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return false;
  }
}

/** { rows, options, designTools } */
export async function loadListPage(deps = {}) {
  const [list, designTools] = await Promise.all([loadList(deps), loadDesignTools(deps)]);
  return { ...list, designTools };
}
