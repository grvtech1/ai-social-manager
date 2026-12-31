// What a filed reel says about its voice, its music and its effects: only what the reel states itself (import_def.json). What it does not say has the
// rights 'unknown', and the guard names it (guards.js): nothing is called his, or made in code, by default. Pure.
const STATED = ['name', 'origin', 'license', 'usage_rights'];
const NAMES = { MUSIC: 'Music', SFX: 'Sound effects' };
const NONE = { MUSIC: 'There is no music.', SFX: 'There are no sound effects.' };
export const VOICE_RIGHTS = Object.freeze({ own_clone: 'owned', own_recording: 'owned', stock: 'licensed' });

/** [{ field, message }]: a clone of his voice needs his consent stated, and a stock voice is not his. */
export function voiceIssues(d) {
  if (d.VOICE_SOURCE === 'own_clone' && d.VOICE_CONSENT !== true) return [{ field: 'VOICE_CONSENT', message: 'a clone of the creator\'s voice needs VOICE_CONSENT: true' }];
  if (d.VOICE_SOURCE !== 'stock' && (/stock/i.test(`${d.VOICE_ASSET_NAME} ${d.VOICE_LICENSE}`) || /\bstock (voice|tts)\b/i.test(d.VOICE_NOTE))) return [{ field: 'VOICE_SOURCE', message: `"${d.VOICE_SOURCE}", but the reel calls it a stock voice` }];
  if (d.VOICE_SOURCE === 'own_recording' && d.TTS_PROVIDER !== 'upload') return [{ field: 'TTS_PROVIDER', message: 'write "upload" for his own recording' }];
  return [];
}

export const voiceAsset = (d) => ({
  kind: 'tts_voice', name: d.VOICE_ASSET_NAME, origin: 'generated', license: d.VOICE_LICENSE, usage_rights: VOICE_RIGHTS[d.VOICE_SOURCE],
  voice_source: d.VOICE_SOURCE, voice_consent: d.VOICE_SOURCE === 'own_clone' && d.VOICE_CONSENT === true,
});

/** What is wrong with a MUSIC or SFX that is stated, or null. */
export function soundIssue(said, field) {
  if (said === undefined || said === 'none') return null;
  const whole = said && typeof said === 'object' && STATED.every((k) => typeof said[k] === 'string' && said[k].trim());
  if (!whole || said.usage_rights === 'unknown') return `write "none", or an object with ${STATED.join(', ')} (leave out what is not known)`;
  return field === 'MUSIC' && !said.platforms?.length ? 'say in platforms where this music may be used' : null;
}

/** { notes, assets } of the music and the effects. */
export function soundOf(d) {
  const parts = ['MUSIC', 'SFX'].map((field) => {
    const said = d[field], kind = field.toLowerCase();
    if (said === 'none') return { note: NONE[field], assets: [] };
    if (said) return { note: `${NAMES[field]}: ${said.name} (${said.license}).`, assets: [{ kind, ...said }] };
    return { note: `${NAMES[field]}: where from is not known, check it.`, assets: [{ kind, name: `${NAMES[field]} (where from is not known)`, origin: 'unknown', usage_rights: 'unknown' }] };
  });
  return { note: parts.map((p) => p.note).join(' '), assets: parts.flatMap((p) => p.assets) };
}

/** Guard: the film says where its voice, its music and its effects come from. */
export function checkSoundAndVoice({ assets = [], spoken = '' }) {
  const missing = assets.filter((a) => !a.usage_rights || a.usage_rights === 'unknown')
    .map((a) => `The rights of "${a.name}" are not known. ${NAMES[a.kind?.toUpperCase()] ? `State ${a.kind.toUpperCase()} in import_def.json.` : 'Write its usage_rights.'}`);
  const voices = assets.filter((a) => a.kind === 'tts_voice');
  if (!voices.length && spoken.trim()) missing.push('Somebody speaks, but no voice is named. State VOICE_SOURCE in import_def.json.');
  for (const v of voices) {
    if (!Object.hasOwn(VOICE_RIGHTS, v.voice_source ?? '')) missing.push(`"${v.name}" does not say where the voice comes from. State VOICE_SOURCE (${Object.keys(VOICE_RIGHTS).join(', ')}) in import_def.json.`);
    else if (v.voice_source === 'own_clone' && v.voice_consent !== true) missing.push(`"${v.name}" is a clone of the creator's voice without consent on record. State VOICE_CONSENT in import_def.json.`);
  }
  return missing.length ? { ok: false, detail: missing.join(' ') } : { ok: true, detail: 'the voice and every sound say where they come from' };
}
