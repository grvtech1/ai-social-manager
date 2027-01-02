import fs from 'node:fs';
import path from 'node:path';
import { previewSpec, bundledSamples, sampleFingerprint } from './preview-spec.js';
import { paths, ensureDataDirs } from '../config.js';
import { sampleWorkspace } from './workspace.js';
import { currentVersion } from '../content/store.js';
import { getSettings } from '../core/settings.js';
import { chooseHook } from '../content/hook-choice.js';
import { renderContent } from '../media/render.js';
import { probeMp4 } from '../media/ffmpeg.js';
import { withJobContext, assertJobActive } from '../core/job-context.js';
import { assertDiskSpace } from '../ops/prune.js';

export function previewInputs(workspace,input) {
  const job = previewSpec.parse(input);
  if (sampleFingerprint(bundledSamples()[job.sample]) !== job.fingerprint)
    throw new Error('The laptop sample does not match this trial. Use the deployed commit.');
  const {db,samples} = workspace;
  const contentId = [...samples.keys()][job.sample];
  const original = currentVersion(db,contentId).package;
  const pkg = chooseHook(original,job.hook)?.pkg ?? original;
  if (pkg.voice || pkg.presenter || pkg.language !== 'en' || pkg.scenes.some(s=>s.broll))
    throw new Error('Unsupported demo.');
  const settings = getSettings(db);
  settings.production.voice.provider = 'sapi';
  settings.hardware.encoder = 'x264';
  const packageHint = { ...pkg, cardStyle:job.style ?? 'auto',
    editSettings:{captions:job.captions ?? {},mix:job.mix ?? {},sfx:job.sfx ?? {}} };
  return {settings,contentId,packageHint};
}

export async function renderPreview(input, root, signal = AbortSignal.timeout(14 * 60_000)) {
  if (root !== paths.data || path.basename(root)!=='work' || !path.basename(path.dirname(root)).startsWith('session-') ||
      fs.lstatSync(root).isSymbolicLink() || fs.readdirSync(root).length)
    throw new Error('A fresh isolated preview folder is required.');
  assertDiskSpace(root);
  ensureDataDirs();
  const workspace = sampleWorkspace();
  const {db} = workspace;
  try {
    const {settings,contentId,packageHint}=previewInputs(workspace,input);
    return await withJobContext({ signal, active:true, ownsLease:()=>!signal.aborted }, async () => {
      const result = await renderContent({ db, settings, contentId, preview:true, force:true, packageHint,
        secrets:{ has:()=>false, get:()=>null } });
      const row = db.get("SELECT video_path FROM renders WHERE id=? AND status='preview' AND cost_usd=0",result.renderId);
      if (!row || !fs.realpathSync(row.video_path).startsWith(fs.realpathSync(root)+path.sep))
        throw new Error('Preview output not verified.');
      const info = await probeMp4(row.video_path);
      if (!info.streams.some(s=>s.codec_type==='video' && s.width===540 && s.height===960) ||
          !info.streams.some(s=>s.codec_type==='audio'))
        throw new Error('Expected a 540 × 960 preview with sound.');
      assertJobActive();
      const dest = path.join(path.dirname(root),'sample-preview.mp4');
      fs.renameSync(row.video_path,dest);
      return dest;
    });
  } finally {workspace.close();}
}
