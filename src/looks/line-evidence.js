// Which lines must show their own proof (P01 A3): a real product step backed by its page or its recording. Read-only: asset rows
// and a file check on this computer, never the network. Nothing is written and nothing is captured here.
//   lineEvidence(db, { contentId, pkg, lines }) -> Map lineId -> { kind, onDisk, required, status }   (lines without proof are left out)
// A line's proof is what its own scene names (a page or a recording, with the asset id, offsets and marks on the scene) or a page
// he kept in the storyboard. It is never another line's page. A "demo" role alone proves nothing: a run of demo lines next to each
// other needs proof only when one of them names some (a continuous demo). Then every step of that run needs its own.
//   status 'ok'               the proof is there (asset row and file)
//          'capture_required' the proof is needed but missing: no shot is made and it cannot go into the video
//          'source_check'     he chose another look for a step that needs proof: kept as he chose, with a warning
//          null               not part of a continuous demo (a page or recording on another line: `onDisk` says if its file is there)
// His own media on a scene (the Studio editor's media scene: `visual` media, no `broll`) plays as it is, in any look: kind 'media',
// 'ok' while its file is there. Only a real screen recording or screenshot makes its run a continuous demo (an illustration does not).
import fs from 'node:fs';
import { keptChoices } from '../content/storyboard-keep.js';
import { lookOfKind } from './from-storyboard.js';

const DEMO = 'demo';
const SCREEN = 'screen';
const MEDIA = 'media';
const REAL_MEDIA = new Set(['Real screen recording', 'Real screenshot']); // package-schema.js MEDIA_LABELS that show a real step

/** The proof a scene names itself (its page or recording), else a page he kept in the storyboard (not captured yet), else null. */
function declaredOf(scene, kept) {
  const v = scene?.visual;
  if (v?.type === MEDIA) return { kind: MEDIA, assetId: typeof v.assetId === 'string' && v.assetId ? v.assetId : null, real: REAL_MEDIA.has(v.label) };
  const b = scene?.broll;
  if (b?.kind === 'page' || b?.kind === 'recording') return { kind: b.kind, assetId: typeof b.assetId === 'string' && b.assetId ? b.assetId : null };
  return kept?.kind === 'page' ? { kind: 'page', assetId: null } : null;
}

/** True when the asset is on this computer: a page capture of this video, or a recording or his media, with its file still there. */
function onDisk(db, contentId, { kind, assetId }) {
  if (!assetId) return false;
  const row = kind === 'page'
    ? db.get("SELECT path FROM assets WHERE id = ? AND kind = 'page_still' AND content_id = ?", assetId, contentId)
    : db.get('SELECT path FROM assets WHERE id = ?', assetId);
  return typeof row?.path === 'string' && row.path !== '' && fs.existsSync(row.path);
}

/** Line ids of the demo runs that name proof somewhere: every line of such a run needs its own. */
function requiredIds(lines, declared) {
  const out = new Set();
  let run = [];
  const close = () => {
    if (run.some((id) => declared.has(id) && (declared.get(id).kind !== MEDIA || declared.get(id).real))) run.forEach((id) => out.add(id));
    run = [];
  };
  for (const l of lines) {
    if (l.role === DEMO) run.push(l.lineId);
    else close();
  }
  close();
  return out;
}

function statusOf({ required, ok, ownLook, media }) {
  if (!required) return null;
  if (media) return ok ? 'ok' : 'capture_required'; // his media plays whatever the look: no source check
  if (ownLook && ownLook !== SCREEN) return 'source_check';
  return ok ? 'ok' : 'capture_required';
}

/** `lines` = the looks view's lines in script order ({ lineId, role, look, source }). */
export function lineEvidence(db, { contentId, pkg, lines }) {
  const scenes = new Map((pkg?.scenes ?? []).map((s) => [s.id, s]));
  const kept = keptChoices(pkg ?? {});
  const declared = new Map(lines.map((l) => [l.lineId, declaredOf(scenes.get(l.lineId), kept.get(l.lineId))]).filter(([, d]) => d));
  const required = requiredIds(lines, declared);
  const out = new Map();
  for (const line of lines) {
    const d = declared.get(line.lineId) ?? null;
    if (!d && !required.has(line.lineId)) continue;
    const storyLook = kept.get(line.lineId)?.kind && kept.get(line.lineId).kind !== 'page' ? lookOfKind(kept.get(line.lineId).kind) : null;
    const ownLook = line.source === 'owner' && line.look ? line.look : storyLook; // his row first, else his kept storyboard choice
    const ok = Boolean(d) && onDisk(db, contentId, d);
    out.set(line.lineId, Object.freeze({ kind: d?.kind ?? null, onDisk: ok, required: required.has(line.lineId), status: statusOf({ required: required.has(line.lineId), ok, ownLook, media: d?.kind === MEDIA }) }));
  }
  return out;
}

export const CAPTURE_REQUIRED = 'capture_required';
export const SOURCE_CHECK = 'source_check';
