// The quiet ways into the paper reel desk from other screens: only while Paper drawing is on, and never an error on their page.

/** contentId -> the address of its newest paper reel. Empty while Paper drawing is off or the answers cannot be read. */
export async function paperReels(api) {
  try {
    const { settings } = await api('GET', '/api/settings');
    if (settings?.risoReels?.enabled !== true) return new Map();
    const { episodes } = await api('GET', '/api/riso/episodes');
    return new Map(episodes.filter((e) => e.videoId).sort((a, b) => (a.number ?? 0) - (b.number ?? 0))
      .map((e) => [e.videoId, `#/riso/${encodeURIComponent(e.id)}`]));
  } catch {
    return new Map(); // only a second way in: the screen it stands on works without it
  }
}
