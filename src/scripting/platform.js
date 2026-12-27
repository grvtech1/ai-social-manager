// Platform-specific packaging. YouTube and Instagram get different metadata, not copies.
import { truncate } from '../core/util.js';

const clean = (s) => String(s ?? '').replace(/[<>]/g, '').trim();

export function disclosureLines(disclosures) {
  const lines = [];
  if (disclosures.aiTwin) {
    // Says exactly what is AI (face movement and voice) and what is real (the face, the words).
    lines.push('The presenter is my AI twin: my real face from an earlier recording, with lip movements made by AI, speaking an AI clone of my own voice, made with my consent.');
  } else {
    if (disclosures.syntheticVoice) lines.push('Narration uses a synthetic (text-to-speech) voice.');
    if (disclosures.syntheticPresenter) lines.push('The presenter is an AI-animated avatar made from my own photo, speaking my recorded voice.');
  }
  if (disclosures.virtualBackground) lines.push(disclosures.aiTwin ? 'The studio background is added digitally.' : 'The studio background is added digitally; the video and voice are real.');
  // No engine named: a clip may come from Veo, LTX-2.5 or MiniMax H3, and a wrong name would be a false disclosure.
  if (disclosures.syntheticVideo) lines.push('Some video clips are AI-generated and labelled on screen.');
  if (disclosures.aiGeneratedVisuals) lines.push('Some images are AI-generated and labelled on screen.');
  if (disclosures.illustrativeVisuals) lines.push('Diagrams are illustrations, not real product screens, unless labelled "Real screen recording".');
  if (disclosures.stockFootage) lines.push(`Stock video: ${disclosures.stockFootage}`);
  if (disclosures.fileCredit) lines.push(`Credit: ${disclosures.fileCredit}`);
  if (disclosures.sponsorship) lines.push(`Paid partnership: ${disclosures.sponsorship}`);
  for (const n of disclosures.notes ?? []) lines.push(n);
  return lines;
}

function sourceDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function youtubeMeta({ title, question, takeaway, body = null, sources, disclosures, brand, tags }) {
  const parts = [clean(question), '', clean(body ?? `Takeaway: ${takeaway}`)];
  if (sources.length) {
    parts.push('', 'Sources:');
    // Links that leave their feed's own site are never published (they could be injected).
    for (const s of sources) parts.push(`• ${clean(s.publisher)}, "${clean(s.title)}"${s.linkTrusted === false ? '' : `: ${s.url}`}`);
  }
  const disc = disclosureLines(disclosures);
  if (disc.length) parts.push('', ...disc);
  parts.push('', `${clean(brand.name)}: ${clean(brand.promise)}`);
  let total = 0;
  const keptTags = [];
  for (const t of [...new Set(tags.map((x) => clean(x).replace(/,/g, '')).filter(Boolean))]) {
    const cost = t.length + (t.includes(' ') ? 2 : 0) + 1;
    if (total + cost > 480) break;
    keptTags.push(truncate(t, 60));
    total += cost;
  }
  return { title: truncate(clean(title), 100), description: truncate(parts.join('\n'), 4900), tags: keptTags.slice(0, 15), containsSyntheticMedia: false };
}

export function instagramMeta({ hook, takeaway, body = null, cta, sources, disclosures, hashtags, maxHashtags }) {
  const tags = [...new Set(hashtags.filter((h) => /^#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]{0,59}$/u.test(h)))].slice(0, maxHashtags);
  const lines = ['', clean(cta)];
  if (sources.length) lines.push('', `Sources: ${[...new Set(sources.map((s) => (s.linkTrusted === false ? clean(s.publisher) : `${clean(s.publisher)} (${sourceDomain(s.url)})`)))].join(', ')}`);
  const disc = disclosureLines(disclosures);
  if (disc.length) lines.push('', ...disc);
  if (tags.length) lines.push('', tags.join(' '));
  // Too long for Instagram: the body gives way, so the sources, the AI sentence and the tags at the end are never cut off.
  const captionWith = (middle) => [clean(hook), '', middle, ...lines].join('\n');
  const caption = captionWith(truncate(clean(body ?? takeaway), 2200 - captionWith('').length));
  // Conservative default: synthetic narration or AI images → request Instagram's AI label.
  return { caption: truncate(caption, 2200), hashtags: tags, isAiGenerated: Boolean(disclosures.syntheticVoice || disclosures.aiGeneratedVisuals || disclosures.syntheticPresenter || disclosures.syntheticVideo) };
}

export function computeDisclosures({ settings, scenes, demoRequired, sponsorship = null, notes = [] }) {
  const mediaScenes = scenes.filter((s) => s.visual.type === 'media');
  return {
    syntheticVoice: settings.production.voice.provider !== 'upload',
    aiGeneratedVisuals: mediaScenes.some((s) => s.visual.label === 'AI-generated illustration'),
    illustrativeVisuals: scenes.some((s) => ['flow', 'compare', 'stat', 'prompt', 'bullets', 'code'].includes(s.visual.type)) || (demoRequired && !mediaScenes.length),
    sponsorship,
    notes: notes.slice(0, 6),
  };
}
