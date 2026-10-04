// Daily public-YouTube pass (only with a YouTube Data API key): demand for the evergreen ideas
// that have none yet, and the competitor watch. Stays inside the app's own quota cap.
import { applyEvergreenDemand, createYoutubePublic, parseChannelRef, saveCompetitorVideos } from './youtube-public.js';

const EVERGREEN_PER_DAY = 6; // 6 search calls + 6 units
const MAX_CHANNELS = 15; // 3 units each, no search calls

export async function youtubeDaily({ db, secrets, settings, log = () => {} }) {
  if (!secrets?.has('youtube_api_key')) return { skipped: 'No YouTube Data API key (Setup → Secrets). Demand and competitor watch are off.' };
  const yt = createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone });
  const out = { evergreenChecked: 0, channels: 0, videos: 0, errors: [] };
  if (settings.research.demandProviders.includes('youtube_search')) {
    const stale = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const topics = db.all(
      "SELECT id, title FROM topics WHERE origin = 'idea_bank' AND status IN ('candidate', 'selected') AND (demand_json NOT LIKE '%youtube_search%' OR updated_at < ?) ORDER BY score DESC LIMIT ?",
      stale, EVERGREEN_PER_DAY
    );
    for (const t of topics) {
      try {
        applyEvergreenDemand(db, t.id, await yt.searchDemand(t.title, { days: 30 }));
        out.evergreenChecked += 1;
      } catch (err) {
        out.errors.push(`${t.title}: ${err.message}`);
        if (/budget|quota/i.test(err.message)) break;
      }
    }
  }
  const channels = settings.research.competitors.filter((c) => parseChannelRef(c)).slice(0, MAX_CHANNELS);
  for (const ref of channels) {
    try {
      const r = await yt.channelUploads(ref);
      if (r?.error) {
        out.errors.push(`${ref}: ${r.error}`);
        continue;
      }
      saveCompetitorVideos(db, r);
      out.channels += 1;
      out.videos += r.videos.length;
    } catch (err) {
      out.errors.push(`${ref}: ${err.message}`);
      if (/budget|quota/i.test(err.message)) break;
    }
  }
  if (out.errors.length) log(`YouTube: ${out.errors.length} lookup(s) failed — ${out.errors[0]}`, null, 'warn');
  return out;
}
