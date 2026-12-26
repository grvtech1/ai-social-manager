// Phone review (Telegram), weekly native-scheduling bundles, native analytics CSV imports.
import { readJson, ok } from './http.js';
import { enqueue } from '../jobs/queue.js';
import { importPostedUrls } from '../publishing/bundle.js';
import { importNativeCsv } from '../analytics/native-import.js';
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';

export function registerAutomation(router, ctx) {
  const { db, telegram } = ctx;

  router.get('/api/telegram', (req, res) => ok(res, telegram.status()));
  router.post('/api/telegram/pair', async (req, res) => ok(res, await telegram.pair()));
  router.post('/api/telegram/test', async (req, res) => ok(res, await telegram.test()));
  router.post('/api/telegram/unpair', (req, res) => ok(res, telegram.unpair()));

  router.get('/api/bundles', (req, res) => ok(res, db.all("SELECT id, period_start, period_end, data_json, created_at FROM reports WHERE kind = 'weekly_bundle' ORDER BY created_at DESC LIMIT 12").map((r) => ({ ...r, data: parseJson(r.data_json, {}) }))));
  router.post('/api/bundles/weekly', (req, res) => ok(res, enqueue(db, { type: 'export.weekly_bundle', idempotencyKey: `manual:bundle:${Date.now()}`, maxAttempts: 1 }), 202));
  router.post('/api/bundles/posted-urls', async (req, res) => {
    const { csv } = await readJson(req, 500_000);
    if (!csv) throw invalid('Paste or choose the posted_urls.csv file');
    ok(res, importPostedUrls(db, csv));
  });

  router.post('/api/analytics/import-native', async (req, res) => {
    const b = await readJson(req, 5_000_000);
    if (!b.csv) throw invalid('Choose the CSV exported from YouTube Studio or Meta Business Suite');
    const platform = ['youtube', 'instagram'].includes(b.platform) ? b.platform : null;
    ok(res, importNativeCsv(db, { csv: String(b.csv), platform, asOf: b.asOf || null, dryRun: b.dryRun === true }));
  });
}
