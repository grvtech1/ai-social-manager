// Made-up words of a recording and a made-up page, for the "Facts you said" tests (plain and browser). Import after
// ./helpers.js (it sets the throw-away data folder before any src module).
import { defaultSettings } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromRecording, placeholderPackage } from '../src/content/recording-package.js';
import { mergeRetakes, sentencesFromWords } from '../src/edit/transcript-sentences.js';

export const TAKE = 'ast_take1';

export const LINES = Object.freeze([
  '19 जुलाई को लूमो का नया मॉडल आया।',
  'इसका प्लान 20 डॉलर का है।',
  'अब तक 50 लाख लोग इसे चला चुके हैं।',
  'Yeh 28 September se sabke liye free hoga.',
  'आप क्या सोचते हैं मुझे बताइए।',
]);

/** The words of a take saying these sentences: 0.4 s a word, a pause of 1 s after each sentence. */
export function say(lines) {
  let t = 0;
  return lines.flatMap((line) => {
    const words = line.split(' ').map((text, i) => ({ text, start: Math.round((t + i * 0.4) * 100) / 100, end: Math.round((t + i * 0.4 + 0.3) * 100) / 100 }));
    t += words.length * 0.4 + 1;
    return words;
  });
}

const SENTENCES = [
  'Lumo released its new model on July 19 in San Francisco.',
  'The plan costs $20 a month.',
  'More than 5 million people have used it.',
  'It will be free for everyone from 29 September.',
];
export const PAGE_TEXT = SENTENCES.join('\n');
export const PAGE_HTML = `<html><head><title>Lumo ships a new model</title></head><body><main><h1>Lumo ships a new model</h1>${SENTENCES.map((s) => `<p>${s}</p>`).join('')}</main></body></html>`;

export function recordingPackage(lines = LINES, takeId = TAKE) {
  const words = say(lines);
  const pkg = packageFromRecording(placeholderPackage({ title: 'Lumo update', language: 'hinglish', settings: defaultSettings() }), {
    takeId, words, sentences: mergeRetakes(sentencesFromWords(words), words),
  });
  return { pkg, words };
}

/** A video made from a recording of these sentences, with its take and the take's words, in this database. */
export function recordingVideo(db, lines = LINES, takeId = TAKE) {
  const { pkg, words } = recordingPackage(lines, takeId);
  const item = createContentItem(db, { title: 'Lumo update', series: pkg.topic.series, pillar: pkg.topic.pillar, language: 'hinglish' });
  db.run(
    "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at, meta_json) VALUES (?, 'take_video', 'take.mp4', 'take.mp4', 'seed', 'user_upload', 'owned', ?, datetime('now'), ?)",
    takeId, item.id, JSON.stringify({ transcript: { source: 'seed', words } }),
  );
  const version = addVersion(db, item.id, pkg, { createdBy: 'import' });
  return { id: item.id, versionId: version.id, pkg, words };
}
