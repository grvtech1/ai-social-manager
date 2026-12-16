// The caller supplies the same API client as Home. All sections share a single response.
export async function loadResults(api) {
  try {
    const summary = await api('GET', '/api/analytics/summary');
    if (![summary?.posts, summary?.byTopic, summary?.byOpening].every(Array.isArray)) return { failed: true };
    return { failed: false, summary };
  } catch {
    return { failed: true };
  }
}
