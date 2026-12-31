import fs from 'node:fs';
import path from 'node:path';
import { currentVersion, latestRender } from './store.js';
import { invalid, conflict } from '../core/errors.js';
import { paths } from '../config.js';
import { insideDir, isNetworkPath } from '../core/safe-paths.js';
import { sha256, sha256File } from '../core/util.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';
import { withX264Threads } from '../media/memory.js';
import { mediaUrl } from '../web/http.js';
import { projectedCaptionList } from './caption-anchor-context.js';

export function ownedMediaFile(file) {
  // A network path is refused before existsSync would open it (6 Dec security review).
  if (!file || isNetworkPath(file) || !fs.existsSync(file)) return false;
  const actual=fs.realpathSync(file);
  return [paths.media,paths.uploads].some((root)=>fs.existsSync(root) && insideDir(fs.realpathSync(root),actual)) && fs.statSync(actual).isFile();
}
export function parseCaptionFile(text) {
  const time = (s) => {const m=/^(\d+):(\d{2}):(\d{2})[,.](\d{3})$/.exec(s);return m ? Number(m[1])*3600+Number(m[2])*60+Number(m[3])+Number(m[4])/1000 : NaN;};
  return text.replace(/\r/g,'').trim().split(/\n\s*\n/).flatMap((block)=>{
    const lines=block.split('\n');
    const index=lines.findIndex((s)=>s.includes(' --> '));
    if(index<0)return [];
    const [a,b]=lines[index].split(' --> ');
    const start=time(a),end=time(b),caption=lines.slice(index+1).join('\n').trim();
    return Number.isFinite(start)&&end>start&&caption ? [{start,end,text:caption}] : [];
  });
}
export function editorCaptions(db,contentId) {
  const version=currentVersion(db,contentId);
  if(!version)throw invalid('Apply a project first');
  if(version.package.editSettings?.captions?.cues)return {versionId:version.id,...projectedCaptionList(db,version,version.package.editSettings.captions.cues),source:'project'};
  const render=latestRender(db,version.id);
  if(render && ownedMediaFile(render.srt_path) && fs.statSync(render.srt_path).size<=2e6) {
    return {versionId:version.id,cues:parseCaptionFile(fs.readFileSync(render.srt_path,'utf8')),source:'render'};
  }
  // No current-version render: look for a succeeded render on any older version for this content.
  // Returns the cues read-only so the creator can see the timings while they prepare a new render.
  const staleRender=db.get(
    'SELECT r.* FROM renders r JOIN content_versions cv ON r.version_id=cv.id WHERE cv.content_id=? AND r.status=? AND r.version_id!=? ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1',
    contentId,'succeeded',version.id,
  );
  if(staleRender && ownedMediaFile(staleRender.srt_path) && fs.statSync(staleRender.srt_path).size<=2e6) {
    return {versionId:version.id,cues:parseCaptionFile(fs.readFileSync(staleRender.srt_path,'utf8')),source:'stale-render'};
  }
  return {versionId:version.id,cues:[],source:'not-rendered'};
}
export async function renderEditorRange({db,contentId,versionId,renderId=null,videoSha256=null,from,to,run=ffmpeg,inspect=probe}) {
  const version=currentVersion(db,contentId);
  if(!version || version.id!==versionId)throw conflict('The version changed before the range preview started');
  const render=latestRender(db,versionId);
  if(renderId && (render?.id!==renderId||render.video_sha256!==videoSha256))throw conflict('The full render changed before this sample started','Request a fresh sample of the current full render.');
  const gone=filmDeletedAt(render);
  if(gone)throw conflict(filmDeletedLine(gone));
  if(!render || !ownedMediaFile(render.video_path))throw invalid('Make the full render before requesting a composition-accurate sample');
  if(!Number.isFinite(from)||!Number.isFinite(to)||from<0||to<=from||to>render.duration_s+0.001||to-from>30)throw invalid('Choose a range of up to 30 seconds inside the full render');
  if(await sha256File(render.video_path)!==render.video_sha256)throw conflict('The full render changed on disk');
  const key=sha256(JSON.stringify([render.video_sha256,from,to]));
  const dir=path.join(paths.media,contentId,`range-${key.slice(0,20)}`);
  fs.mkdirSync(dir,{recursive:true});
  const out=path.join(dir,'sample.mp4'), pending=path.join(dir,'sample.pending.mp4');
  const complete=async(file)=>{try{const got=await inspect(file);return got.streams?.some(s=>s.codec_type==='video')&&Math.abs(Number(got.format?.duration)-(to-from))<=0.25;}catch{return false;}};
  if(fs.existsSync(out)&&!await complete(out))fs.rmSync(out);
  if(!fs.existsSync(out)){
    try {
      await withX264Threads(1,()=>run(['-i',render.video_path,'-ss',String(from),'-t',String(to-from),'-map','0:v:0','-map','0:a:0?','-c:v','libx264','-preset','fast','-crf','20','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',pending],{timeoutMs:5*60_000,cwd:dir}));
      if(!await complete(pending))throw invalid('The range sample is incomplete');
      fs.renameSync(pending,out);
    } finally {fs.rmSync(pending,{force:true});}
  }
  return {versionId,renderId:render.id,from,to,url:mediaUrl(paths.data,out),needsReview:true,kind:'sample-from-full-render'};
}
