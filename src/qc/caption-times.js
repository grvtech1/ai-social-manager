// Check: a caption that stands still too long (timings.captionTimes, src/media/render-record.js). Null when none does and for a video
// made before the render filed it.
const LONG = 3; // s
const MOST = 3;

export function captionLongCheck(timings) {
  const long = (timings?.captionTimes?.shown ?? []).filter(([from, to]) => to - from > LONG);
  if (!long.length) return null;
  const say = ([from, to, text]) => `"${text}" stands for ${(to - from).toFixed(1)} s at ${from} s`;
  return {
    id: 'captions.long', group: 'Captions', label: 'No caption stands still too long', status: 'warn',
    detail: `${long.slice(0, MOST).map(say).join('. ')}.${long.length > MOST ? ` And ${long.length - MOST} more.` : ''} Is something said there that has no words?`,
    fix: 'Listen there in Edit: words that were not heard can be heard again.',
  };
}
