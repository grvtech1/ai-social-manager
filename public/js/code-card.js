// Conversion must preserve commands and indentation, or refuse before saving.
export function toCodeCard(visual) {
  const from = [...(visual.items ?? []), ...(visual.steps ?? [])];
  const text = [visual.text, visual.headline, visual.heading, visual.label].find(t => typeof t === 'string' && t.trim()) ?? '';
  const lines = (from.length ? from : text.split(/\r?\n/)).map(l => String(l).trimEnd()).filter(l => l.trim());
  if (lines.length > 8 || lines.some(l => l.length > 80)) throw new Error('Code card needs at most 8 lines and 80 characters per line. Shorten or split the source into cards before converting; no text was saved or cut.');
  if (!lines.length) throw new Error('Add a command or code before converting this scene.');
  return { type: 'code', label: 'Terminal', lines };
}
