// Advice on the recording itself. The render corrects what it can (haze, loudness, noise), but
// a clip that starts washed out, quiet or noisy never looks and sounds as good as a clean one.
// The measurements are taken during the render; this turns them into what to do on the next take.

export const RECORDING = Object.freeze({
  hazeDark: 46, // darkest region this far above video black (16) = a veil of light over the picture
  brightRoom: 35, // the room behind you is this much brighter than you (0-255)
  quietLufs: -35, // quieter than this, lifting the voice lifts the room with it
  minVoiceOverRoomDb: 20,
});

// What the check needs, in his words, each with the measurements that tell it.
const NEEDED = Object.freeze([
  ['a haze over the picture', ['dark']], ['the light on your face', ['youLuma', 'roomLuma']], ['how loud you recorded', ['rawLufs']], ['the noise of the room', ['speechDb', 'floorDb']],
]);

const num = (v) => (Number.isFinite(v) ? v : null);

/** What limits this recording: [{ id, issue, fix }], most visible first. Missing measurements are skipped. */
export function recordingAdvice(m = {}) {
  const dark = num(m?.dark);
  const [you, room] = [num(m?.youLuma), num(m?.roomLuma)];
  const lufs = num(m?.rawLufs);
  const [speech, floor] = [num(m?.speechDb), num(m?.floorDb)];
  const out = [];
  if (dark !== null && dark >= RECORDING.hazeDark) out.push({ id: 'haze', issue: 'the picture is washed out (its darkest parts are grey, not black)', fix: 'Wipe the phone lens before recording.' });
  if (you !== null && room !== null && room - you >= RECORDING.brightRoom) out.push({ id: 'backlight', issue: 'the room behind you is brighter than your face', fix: 'Turn so the window or lamp lights your face, not the wall behind you.' });
  if (lufs !== null && lufs < RECORDING.quietLufs) out.push({ id: 'quiet', issue: `your voice was recorded very quietly (${Math.round(lufs)} LUFS)`, fix: 'Keep the phone within an arm\'s length, or use a wired earphone microphone.' });
  if (m?.shirtWallClose) out.push({ id: 'shirt_wall', issue: `your shirt is close in colour to the wall behind you${Number.isFinite(m.shirtWallDe) ? ` (ΔE ${m.shirtWallDe})` : ''}, so the studio cut-out may show at the edges`, fix: 'Use the original room for this video (Studio → Layout & media), or next time wear a shirt that stands out from the wall.' });
  if (speech !== null && floor !== null && speech - floor < RECORDING.minVoiceOverRoomDb) out.push({ id: 'noise', issue: `room noise is close to your voice (only ${Math.round(speech - floor)} dB apart)`, fix: 'Switch off the fan or AC and close the window while you record.' });
  return out;
}

/** The QC check for a render's `recording` measurements, or null when there are none (no own recording). */
export function recordingCheck(recording) {
  const m = recording ?? {};
  if (![m.dark, m.rawLufs, m.speechDb, m.youLuma].some((v) => Number.isFinite(v))) return null;
  const advice = recordingAdvice(m);
  const base = { id: 'recording.quality', group: 'Recording', label: 'The recording itself: light, lens and sound' };
  if (!advice.length) {
    const facts = [Number.isFinite(m.rawLufs) ? `voice recorded at ${Math.round(m.rawLufs)} LUFS` : null, Number.isFinite(m.dark) ? 'blacks are black' : null].filter(Boolean);
    const missing = NEEDED.filter(([, keys]) => !keys.every((k) => Number.isFinite(m[k]))).map(([name]) => name);
    // Not measured is not a fault: it is said in a quiet line, and nothing waits for it.
    if (missing.length) return { ...base, status: 'skipped', detail: `Not measured: ${missing.join(', ')}${facts.length ? ` (${facts.join(', ')})` : ''}.`, fix: null };
    return { ...base, status: 'pass', detail: `No measured light or noise issue detected${facts.length ? ` (${facts.join(', ')})` : ''}. Focus, natural delivery and readable demos still need playback review.`, fix: null };
  }
  const issues = advice.map((a) => a.issue).join('; ');
  return { ...base, status: 'warn', detail: `${issues[0].toUpperCase()}${issues.slice(1)}. The edit corrected what it could; a cleaner take will look and sound better.`, fix: `For the next take: ${advice.map((a) => a.fix).join(' ')}` };
}
