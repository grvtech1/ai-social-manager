// W0.4 F3: the offers to post a missed slot, and his click on one. Nothing here publishes by itself: the POST is his press.
import { ok, readJson } from './http.js';
import { invalid } from '../core/errors.js';
import { catchUpOffers, useCatchUpOffer } from '../publishing/catch-up.js';

export function registerCatchUp(router, ctx) {
  const { db, getSettings } = ctx;

  router.get('/api/catch-up', (req, res) => ok(res, { offers: catchUpOffers(db, getSettings(), Date.now()) }));

  router.get('/api/content/:id/catch-up', (req, res, { id }) => ok(res, { offers: catchUpOffers(db, getSettings(), Date.now()).filter((o) => o.contentId === id) }));

  router.post('/api/posts/:id/catch-up', async (req, res, { id }) => {
    const key = (await readJson(req))?.key;
    if (typeof key !== 'string' || !key.startsWith(`${id}@`)) throw invalid('The offer key does not belong to this post');
    ok(res, useCatchUpOffer(db, getSettings(), { key, actor: req.viaPhone ? 'phone' : 'owner' }));
  });
}
