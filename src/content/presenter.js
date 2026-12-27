// Presenter and clip choices are part of the versioned package (they change pixels, audio and
// disclosures), so every change here produces a new version that needs a fresh review.
// Disclosures and the platform AI flags are recomputed from the facts, never left stale.
import { disclosureLines } from '../scripting/platform.js';

const ALL_DISCLOSURE_LINES = (d) => disclosureLines({ ...d, notes: [] });
// Every fixed sentence the app can write. A flag switched off by a script edit leaves its old
// sentence in the text; it is still recognised here, so it never outlives the fact it stated.
const FIXED_LINES = [
  ...ALL_DISCLOSURE_LINES({ syntheticVoice: true, syntheticPresenter: true, virtualBackground: true, syntheticVideo: true, aiGeneratedVisuals: true, illustrativeVisuals: true }),
  ...ALL_DISCLOSURE_LINES({ aiTwin: true, virtualBackground: true }),
  // Sentences the app wrote before (still in saved scripts): recognised so a rewrite replaces them, never doubles them.
  'Some video clips are AI-generated (Google Veo) and labelled on screen.',
];

/** Where the end of a text starts that is kept when it has to be shortened: its sources, else its line of hashtags. */
function endOf(lines) {
  const sources = lines.findLastIndex((l) => /^Sources:/.test(l));
  return sources > 0 ? sources : /^#\S+(\s+#\S+)*$/.test(lines.at(-1).trim()) ? lines.length - 1 : lines.length;
}
/** `text` in at most `room` characters: the words before its end give way (all of it does when that end alone is too long). */
function shortened(text, room) {
  if (text.length <= room) return text;
  const lines = text.split('\n');
  const at = endOf(lines);
  const end = lines.slice(at).map((l) => `\n${l}`).join('');
  const fits = end && end.length < room / 2;
  const words = fits ? lines.slice(0, at).join('\n') : text;
  const left = Math.max(0, room - (fits ? end.length + 2 : 1));
  return `${words.slice(0, left).trimEnd()}…${fits ? `\n${end}` : ''}`;
}

/**
 * Remove every known disclosure sentence from a text block, then append the current ones.
 * Over the platform limit, the body is shortened — the disclosure is always kept whole.
 */
function rewriteDisclosureBlock(text, before, after, max) {
  const known = new Set([...FIXED_LINES, ...ALL_DISCLOSURE_LINES(before), ...ALL_DISCLOSURE_LINES(after)]);
  const kept = String(text).split('\n').filter((l) => !known.has(l.trim()));
  while (kept.length && !kept.at(-1).trim()) kept.pop();
  const block = ALL_DISCLOSURE_LINES(after).join('\n');
  const tail = block ? `\n\n${block}` : '';
  return `${shortened(kept.join('\n'), max - tail.length)}${tail}`;
}

const needsAiInfo = (d) => Boolean(d.syntheticVoice || d.aiGeneratedVisuals || d.syntheticPresenter || d.syntheticVideo);

/** The platform labels that are on although no fact of the package asks for them: he put them on by hand. */
export function labelsByHand({ disclosures: d, platforms }) {
  return {
    youtube: platforms.youtube.containsSyntheticMedia && !d.syntheticPresenter && !d.syntheticVideo,
    instagram: platforms.instagram.isAiGenerated && !needsAiInfo(d),
  };
}

/**
 * Return a copy of the package with new disclosure facts, the description/caption disclosure
 * lines rewritten, and the YouTube "altered or synthetic" and Instagram "AI info" flags set.
 */
export function withDisclosures(pkg, patch) {
  const before = pkg.disclosures;
  const after = { ...before, ...patch };
  const yt = pkg.platforms.youtube;
  const ig = pkg.platforms.instagram;
  return {
    ...pkg,
    disclosures: after,
    platforms: {
      youtube: {
        ...yt,
        description: rewriteDisclosureBlock(yt.description, before, after, 4900),
        // An AI-animated, realistic person or realistic AI video clips are disclosed (YouTube
        // does not clearly exempt them); a flag set by hand stays unless we set it ourselves.
        containsSyntheticMedia: Boolean(after.syntheticPresenter || after.syntheticVideo) || (yt.containsSyntheticMedia && !before.syntheticPresenter && !before.syntheticVideo),
      },
      instagram: {
        ...ig,
        caption: rewriteDisclosureBlock(ig.caption, before, after, 2200),
        // The same rule: a label he put on by hand stays.
        isAiGenerated: needsAiInfo(after) || (ig.isAiGenerated && !needsAiInfo(before)),
      },
    },
  };
}

/**
 * Set the presenter. Camera and avatar clips carry your own voice; a photo uses your uploaded
 * narration when there is one (`ownVoice`), otherwise the synthetic voice stays disclosed.
 */
export function applyPresenter(pkg, presenter, { ownVoice = false } = {}) {
  const mode = presenter.mode;
  const voiceFromClip = mode === 'camera' || mode === 'avatar';
  // Per-video choices carry over unless set here. A studio background is for a clip of a real
  // room: your camera clip, or an avatar clip made from one (your AI twin).
  const prev = pkg.presenter ?? {};
  const layout = presenter.layout ?? prev.layout;
  // Which half you take on a half screen: this video's choice stays when the presenter changes.
  const splitOrder = presenter.splitOrder ?? prev.splitOrder;
  // An AI avatar from a photo never inherits a studio cut-out; your AI twin (a real recording) may.
  const twin = mode === 'avatar' && presenter.clonedVoice === true;
  const background = mode === 'camera' || twin ? presenter.background ?? prev.background : mode === 'avatar' ? presenter.background : undefined;
  const studioGrade = voiceFromClip && background ? presenter.studioGrade ?? prev.studioGrade ?? 'neutral' : undefined;
  // Your own studio photo stays with the video while it is in the studio.
  const backdrop = background === 'studio' ? presenter.backdrop ?? prev.backdrop : undefined;
  // The look of your camera clip carries over too (src/media/look.js), through any presenter: only a camera clip uses
  // it, and trying the photo layout must not lose an "as recorded" he chose (the caller sets a first camera's default).
  const look = presenter.look ?? prev.look;
  const next = {
    ...pkg,
    presenter: { mode, assetId: mode === 'none' ? null : presenter.assetId ?? null, focusY: presenter.focusY ?? 0.4, ...(layout ? { layout } : {}), ...(splitOrder ? { splitOrder } : {}), ...(background ? { background } : {}), ...(studioGrade ? { studioGrade } : {}), ...(backdrop ? { backdrop } : {}), ...(look ? { look } : {}) },
  };
  return withDisclosures(next, {
    syntheticPresenter: mode === 'avatar',
    aiTwin: twin,
    // An avatar clip that speaks with a cloned voice (`clonedVoice`) is a synthetic voice, even though it comes from the clip.
    syntheticVoice: presenter.clonedVoice === true || !(voiceFromClip || ownVoice),
    virtualBackground: background === 'studio',
  });
}

/** Choose what plays in the clip half for one scene. */
export function setBroll(pkg, sceneId, broll, { stockCredit = undefined } = {}) {
  if (!pkg.scenes.some((s) => s.id === sceneId)) throw new Error(`Unknown scene ${sceneId}`);
  const scenes = pkg.scenes.map((s) => {
    if (s.id !== sceneId) return s;
    if (!broll || broll.kind === 'visual') {
      const { broll: _old, ...rest } = s;
      return rest;
    }
    return { ...s, broll: { kind: broll.kind, ...(broll.assetId ? { assetId: broll.assetId } : {}), ...(broll.prompt ? { prompt: String(broll.prompt).slice(0, 900) } : {}), ...(broll.clipStart != null ? { clipStart: broll.clipStart } : {}), ...(broll.clipEnd != null ? { clipEnd: broll.clipEnd } : {}), ...(broll.kind === 'page' && broll.page ? { page: broll.page } : {}), ...(broll.kind === 'motion' && broll.motion ? { motion: broll.motion } : {}) } };
  });
  const next = { ...pkg, scenes };
  return stockCredit === undefined ? next : withDisclosures(next, { stockFootage: stockCredit });
}

export const presenterMode = (pkg) => pkg.presenter?.mode ?? 'none';
export const isSplit = (pkg) => presenterMode(pkg) !== 'none';
