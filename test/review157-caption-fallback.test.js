import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultSettings } from '../src/core/settings.js';
import { buildAss, captionPlacement } from '../src/media/captions.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';
import { captionHeaderFilter, captionUpperBandOccupied } from '../src/media/render.js';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';

const frame={w:858,captionBottom:1450};
const builds=[buildAss,buildKineticAss];
const settings=()=>{
  const s=defaultSettings();
  s.production.captions.fontSize=60;
  s.production.captions.popScale=false;
  s.production.captions.colors={...s.production.captions.colors,text:'#FFFFFF',active:'#FFFFFF'};
  s.production.captions.kinetic={...s.production.captions.kinetic,variant:'word',previewNext:false};
  return s;
};
const cue={start:0,end:2,text:'Clear words'};
const dialogue=ass=>ass.split('\n').filter(line=>line.startsWith('Dialogue:'));

test('a close-up uses a measured above-head band before changing the picture layout',()=>{
  for(const build of builds){
    const s=settings();
    const result=build([{...cue,faceTop:500,faceBottom:1800}],{settings:s,frame});
    assert.equal(result.headerHeight,0);
    assert.ok(result.fallbacks.length>0);
    assert.ok(result.fallbacks.every(f=>f.mode==='above-head'&&f.top>=s.production.safeArea.top&&f.bottom<=472&&f.fontSize>=48));
    assert.ok(dialogue(result.ass).every(event=>event.includes('\\pos(')));
  }
});

test('opening titles and pop-ups reserve the upper band for their actual display interval',()=>{
  assert.equal(captionUpperBandOccupied(cue,[{start:2,end:3}]),false);
  assert.equal(captionUpperBandOccupied(cue,[{start:0.5,end:1}]),true);
  for(const build of builds){
    const result=build([{...cue,faceTop:500,faceBottom:1800,upperBandOccupied:true}],{settings:settings(),frame});
    assert.ok(result.headerHeight>0,'the caption is separated from the complete composed picture');
    assert.ok(result.fallbacks.every(f=>f.mode==='header'));
  }
});

test('an unavailable or unmeasured top band reserves a readable header for every cue',()=>{
  for(const build of builds)for(const faceTop of [undefined,40]){
    const s=settings();
    const result=build([{...cue,faceTop,faceBottom:1800},{start:2,end:4,text:'Other line\nKept whole',faceTop:500,faceBottom:1000}],{settings:s,frame});
    assert.ok(result.headerHeight>0);
    assert.ok(result.headerHeight<1920-320);
    assert.ok(result.fallbacks.every(f=>f.mode==='header'&&f.headerHeight===result.headerHeight&&f.top>=s.production.safeArea.top&&f.bottom<result.headerHeight&&f.fontSize>=48));
    const events=dialogue(result.ass);
    assert.ok(events.length>=2);
    assert.ok(events.some(event=>event.includes('\\N')),'manual line breaks survive the global fallback');
    assert.ok(events.every(event=>Number(event.match(/\\pos\([\d.]+,([\d.]+)\)/)?.[1])<result.headerHeight),'no cue retains a pre-transform bottom position');
  }
});

test('a safe split seam stays fixed; an unsafe seam gets a global header rather than crossing the face',()=>{
  for(const build of builds){
    const s=settings();
    s.production.captions.position={x:0.6,y:0.1,scale:1};
    const safe=build([{...cue,marginV:750}],{settings:s,frame});
    assert.equal(safe.headerHeight,0);
    assert.ok(dialogue(safe.ass).every(event=>event.includes('\\pos(648,1170)')));
    const unsafe=build([{...cue,marginV:750,faceTop:500,faceBottom:1140}],{settings:s,frame});
    assert.ok(unsafe.headerHeight>0);
    assert.ok(unsafe.fallbacks.every(f=>f.mode==='header'));
  }
});

test('mixed manual and kinetic fallback diagnostics retain the original cue indices',()=>{
  const result=buildKineticAss([
    {...cue,text:'Manual\nCaption',faceTop:500,faceBottom:1000},
    {start:2,end:4,text:'Automatic words',faceTop:40,faceBottom:1800},
  ],{settings:settings(),frame});
  assert.ok(result.headerHeight>0);
  assert.deepEqual([...new Set(result.fallbacks.map(f=>f.index))].sort(),[0,1]);
});

test('the production header filter contains the entire image and refuses invalid geometry',()=>{
  assert.equal(captionHeaderFilter(0),'');
  const filter=captionHeaderFilter(300);
  assert.match(filter,/force_original_aspect_ratio=decrease/);
  assert.match(filter,/h=1620/);
  assert.match(filter,/pad=w=1080:h=1920:.*y=300/);
  assert.doesNotMatch(filter,/crop/);
  for(const height of [-1,1.5,1800])assert.throws(()=>captionHeaderFilter(height),/caption header/);
});

test('invalid anatomical coordinates still fail instead of silently hiding corrupt measurements',()=>{
  assert.throws(()=>captionPlacement({faceBottom:1920},{settings:settings(),frame,fontSize:60}),/outside the output frame/);
});

test('libass keeps real glyph pixels outside the face; a header preserves all four picture corners', {skip:!ffmpegVersion()&&'FFmpeg not installed',timeout:60000},async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'asm-caption-fallback-'));
  try{
    fs.mkdirSync(path.join(dir,'fonts'));
    for(const name of fs.readdirSync(paths.fonts).filter(name=>name.endsWith('.ttf')))fs.copyFileSync(path.join(paths.fonts,name),path.join(dir,'fonts',name));
    for(const [style,build]of builds.entries())for(const mode of ['above-head','header']){
      const faceTop=mode==='above-head'?500:40;
      const result=build([{...cue,faceTop,faceBottom:1800}],{settings:settings(),frame});
      fs.writeFileSync(path.join(dir,'caption.ass'),result.ass);
      const header=captionHeaderFilter(result.headerHeight);
      const filter=[
        `drawbox=x=200:y=${faceTop}:w=680:h=${1840-faceTop}:color=0x008000:t=fill`,
        'drawbox=x=0:y=0:w=48:h=48:color=red:t=fill',
        'drawbox=x=1032:y=0:w=48:h=48:color=red:t=fill',
        'drawbox=x=0:y=1872:w=48:h=48:color=red:t=fill',
        'drawbox=x=1032:y=1872:w=48:h=48:color=red:t=fill',
        ...(header?[header]:[]),
        'subtitles=filename=caption.ass:fontsdir=fonts','format=rgb24',
      ].join(',');
      const filename=`${style}-${mode}.rgb`;
      await ffmpeg(['-f','lavfi','-i','color=c=0x000080:s=1080x1920:r=10:d=0.4','-vf',filter,'-ss','0.2','-frames:v','1','-threads','1','-f','rawvideo',filename],{cwd:dir,timeoutMs:20000});
      const pixels=fs.readFileSync(path.join(dir,filename));
      let whiteTop=1920,whiteBottom=-1,whiteCount=0,maxNeutral=0;
      const redCorners=[0,0,0,0];
      const splitY=result.headerHeight+(1920-result.headerHeight)/2;
      for(let y=0;y<1920;y++)for(let x=0;x<1080;x++){
        const at=(y*1080+x)*3,r=pixels[at],g=pixels[at+1],b=pixels[at+2];
        const neutral=Math.max(r,g,b)-Math.min(r,g,b)<=3;
        if(neutral)maxNeutral=Math.max(maxNeutral,Math.min(r,g,b));
        if(neutral&&Math.min(r,g,b)>220){whiteCount++;whiteTop=Math.min(whiteTop,y);whiteBottom=Math.max(whiteBottom,y);}
        if(r>180&&g<70&&b<70)redCorners[(y>=splitY?2:0)+(x>=540?1:0)]++;
      }
      assert.ok(whiteCount>100,`${style}/${mode}: actual caption positive control, count=${whiteCount}, neutral=${maxNeutral}, bytes=${pixels.length}`);
      assert.ok(whiteTop>=settings().production.safeArea.top-8,`${style}/${mode} glyph top ${whiteTop}`);
      assert.ok(whiteBottom<(result.headerHeight||faceTop)-20,`${style}/${mode} glyph bottom ${whiteBottom}`);
      assert.ok(redCorners.every(count=>count>100),'every original corner, including a possible generator mark, remains in view');
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
