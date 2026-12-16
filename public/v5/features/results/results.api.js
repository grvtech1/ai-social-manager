const isRow = row => row !== null && typeof row === 'object' && !Array.isArray(row);
const rows = (list, check) => Array.isArray(list) && list.every(check);
const grouped = row => isRow(row) && typeof row.group === 'string';

// The caller supplies the same API client as Home. All sections share a single response.
export async function loadResults(api) {
  try {
    const summary = await api('GET', '/api/analytics/summary');
    const usable = rows(summary?.posts, isRow) && rows(summary?.byTopic, grouped) && rows(summary?.byOpening, grouped);
    if (!usable) return { failed: true };
    return { failed: false, summary };
  } catch {
    return { failed: true };
  }
}
