import path from 'node:path';
import {invalid} from '../core/errors.js';
import {ffmpeg,probe} from './ffmpeg.js';
import {cachedStage} from './stage-cache.js';
import {withX264Threads} from './memory.js';

// Only time is cut. The whole frame (including generator watermark) remains untouched.
export async function boundedClipAsset(asset,bounds,{dir,index,log=()=>{}}) {
  if(!bounds || !(bounds.clipStart>0) && bounds.clipEnd===undefined)return asset;
  const total=Number((await probe(asset.path)).format?.duration);
  const from=bounds.clipStart??0,to=bounds.clipEnd??total;
  if(!Number.isFinite(total)||!Number.isFinite(from)||!Number.isFinite(to)||from<0||to<=from||to>total+0.05)throw invalid('The selected visual range is outside its source clip');
  const out=path.join(dir,`editor_clip_${index}.mp4`);
  const make=()=>withX264Threads(1,()=>ffmpeg(['-i',asset.path,'-ss',String(from),'-t',String(to-from),'-map','0:v:0','-an','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p',out],{cwd:dir,timeoutMs:5*60_000})).then(()=>out);
  const file=await cachedStage({name:'editor source trim',dir,inputs:{source:asset.path,sha256:asset.sha256,from,to},out,log},make);
  return {...asset,path:file};
}
