import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {freshDb,settingsFor} from './helpers.js';
import {addVersion,createContentItem,currentVersion} from '../src/content/store.js';
import {packageFromIdea} from '../src/scripting/template.js';
import {getIdea} from '../src/research/ideas.js';
import {paths} from '../src/config.js';
import {nowIso,sha256File} from '../src/core/util.js';
import {editorSourcePackage,editorJoinReady} from '../src/content/editor-source.js';
import {editorMedia,saveEditorPreset,listEditorPresets,packageEditorProject} from '../src/content/editor-library.js';
import {parseCaptionFile,renderEditorRange} from '../src/content/editor-preview.js';
import {withEditSettings,editedCaptionCues,audioFades} from '../src/media/edit-settings.js';
import {previewAllowed} from '../src/content/preview-job.js';
import {frameTime,fpsOf,timelineOf} from '../public/js/editor-model.js';
import {chooseStoryFromTranscripts} from '../src/edit/choose.js';
import {tokensOf} from '../src/edit/tokens.js';
import {enqueue} from '../src/jobs/queue.js';
import {renderFingerprintInput} from '../src/content/package-schema.js';
import {applyEditorCommand,createEditProject} from '../src/content/edit-project.js';
import {motionControlAt,controlledMotionSvg} from '../src/media/editor-motion.js';

function fixture(){const db=freshDb('editor-integration'),settings=settingsFor(db,{production:{voice:{provider:'sapi'}}});const item=createContentItem(db,{title:'Editor integration',series:'ai-in-30',pillar:'tutorial'});const pkg=packageFromIdea(getIdea('token-basics'),settings);const version=addVersion(db,item.id,pkg,{createdBy:'test'});return {db,settings,item,version};}
async function asset(db,item,id,kind,bytes,meta={}){const file=path.join(paths.uploads,`${id}.mp4`);fs.writeFileSync(file,bytes);db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)',id,kind,file,`${id}.mp4`,await sha256File(file),'user_upload','owned',item.id,nowIso(),JSON.stringify(meta));return file;}

test('full-screen cutaway changes the render fingerprint while the default face choice stays compatible',()=>{
  const {version}=fixture();const pkg=version.package;
  const face=structuredClone(pkg),cut=structuredClone(pkg);face.scenes[1].shot='face';cut.scenes[1].shot='cutaway';
  assert.notDeepEqual(renderFingerprintInput(face,{}),renderFingerprintInput(cut,{}));
  const original=structuredClone(face);delete original.scenes[1].shot;
  assert.deepEqual(renderFingerprintInput(face,{}),renderFingerprintInput(original,{}));
});
test('points-engine word exclusion is refused instead of saving an edit the renderer ignores',()=>{
  const {version}=fixture();const pkg=version.package;pkg.takePlan={madeAt:nowIso(),by:'fixture',points:pkg.scenes.map(s=>({sceneId:s.id,takeId:'take',start:0,end:2,score:1,why:'fixture',added:[],drop:[],alternatives:[]}))};
  assert.throws(()=>applyEditorCommand(createEditProject(pkg),{type:'take.exclude',takeId:'take',ranges:[{from:0,to:1}]},{takeLimit:2}),/line by line/);
});
test('exact narration relink updates the bound voice asset without altering other fields',()=>{
  const {version}=fixture();const pkg={...version.package,voice:{engine:'indicf5',narrationAssetId:'missing_voice'}};
  const result=applyEditorCommand(createEditProject(pkg),{type:'asset.relink',assetId:'missing_voice',replacementAssetId:'new_voice'},{verifiedReplacement:'new_voice'});
  assert.equal(result.project.package.voice.narrationAssetId,'new_voice');assert.equal(pkg.voice.narrationAssetId,'missing_voice');
});
test('motion keyframes interpolate source-local controls and clip only the card body',()=>{
  const control={x:0.5,y:0.5,scale:1,opacity:1,keyframes:[{at:0,x:0.5,y:0.5,scale:1,opacity:1,easing:'linear'},{at:2,x:0.7,y:0.3,scale:1.2,opacity:0.5,easing:'linear'}]};
  const at=motionControlAt(control,1,3);assert.equal(at.x,0.6);assert.equal(at.scale,1.1);assert.equal(at.opacity,0.75);
  assert.throws(()=>motionControlAt(control,1,1),/inside this scene/);
  const svg=controlledMotionSvg('<rect id="body"/>',control,1,3,{x:50,y:100,w:900,h:600});assert.match(svg,/clip-path="url\(#editor-motion-safe\)"/);assert.match(svg,/opacity="0.75"/);
});

test('per-project audio/captions do not mutate defaults and cues reject invalid final clocks',()=>{const {settings}=fixture();const old=JSON.stringify(settings);const pkg={editSettings:{captions:{style:'kinetic',cues:[{start:0,end:1,text:'One\nTwo'}]},music:{enabled:true,volumeDb:-20,fadeIn:2},sfx:{mute:true}}};const effective=withEditSettings(settings,pkg);assert.equal(effective.production.captions.style,'kinetic');assert.equal(effective.production.sfx.enabled,false);assert.equal(JSON.stringify(settings),old);assert.equal(editedCaptionCues([],pkg,2)[0].text,'One\nTwo');assert.throws(()=>editedCaptionCues([],pkg,0.5),/inside this render/);assert.equal(audioFades({fadeIn:3,fadeOut:4},2),',afade=t=in:d=1,afade=t=out:st=1:d=1');});
test('paid per-video override is rejected even with a free global voice',()=>{const {settings}=fixture();assert.throws(()=>previewAllowed(settings,{voice:{engine:'elevenlabs'}}),/would pay/);assert.doesNotThrow(()=>previewAllowed(settings,{voice:{engine:'sapi'}}));});
test('rational frame stepping and estimate labels are honest',()=>{assert.equal(fpsOf('30000/1001'),30000/1001);assert.equal(fpsOf('0/0'),30);assert.ok(Math.abs(frameTime(1,1,fpsOf('30000/1001'))-1.0343666667)<1e-6);const pkg={scenes:[{id:'a',role:'hook',narration:'One two three four five.'}]};assert.equal(timelineOf(pkg,{scenes:[{sceneId:'a',start:0,end:12}]})[0].measured,false);assert.equal(timelineOf(pkg,{scenes:[{sceneId:'a',start:0,end:12}]},{measured:true})[0].end,12);});
test('an editor join failure cannot fall back to an old presenter clip',async()=>{const {db,item,version}=fixture();db.run("INSERT INTO jobs (id,type,payload_json,status,priority,max_attempts,attempts,run_after,created_at,updated_at) VALUES ('join','takes.join',?,'failed',1,1,1,?,?,?)",JSON.stringify({contentId:item.id,editorVersionId:version.id}),nowIso(),nowIso(),nowIso());assert.throws(()=>editorSourcePackage(db,version),/not joined/);await asset(db,item,'derived','presenter_video','derivative',{editorVersionId:version.id,joinedFrom:{segments:[]}});const applied=editorSourcePackage(db,version);assert.equal(applied.presenter.assetId,'derived');assert.equal(currentVersion(db,item.id).content_hash,version.content_hash);editorJoinReady(db,item.id,version.id,'derived');editorJoinReady(db,item.id,version.id,'derived');assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='content.preview'").n,1);assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n,1);});
test('manual line choice never substitutes another take when excluded',()=>{const line={id:'p:1',sceneId:'p',text:'Keep these exact spoken words here.',tokens:tokensOf('Keep these exact spoken words here.')};const words=line.text.split(' ').map((text,i)=>({text,start:i,end:i+0.8}));const opts={choices:[{lineId:line.id,takeId:'chosen',start:0,end:6}]};const positive=chooseStoryFromTranscripts([line],[{id:'chosen',words},{id:'other',words}],tokensOf,opts);assert.equal(positive.lines[0].take,'chosen');const missing=chooseStoryFromTranscripts([line],[{id:'chosen',words,exclude:[{from:0,to:6}]},{id:'other',words}],tokensOf,opts);assert.equal(missing.lines[0].status,'missing');});
test('media search is project-scoped and presets omit media/captions/consent',async()=>{const {db,item}=fixture();await asset(db,item,'own','music','music');const other=createContentItem(db,{title:'Other',series:'ai-in-30',pillar:'tutorial'});await asset(db,other,'other','music','private');assert.deepEqual(editorMedia(db,{contentId:item.id,query:'own'}).map(a=>a.id),['own']);const p=saveEditorPreset(db,{name:'My calm edit',settings:{captions:{style:'chunk',cues:[{start:0,end:1,text:'private line'}]},music:{assetId:'own',enabled:true,volumeDb:-25}}});assert.equal(p.settings.music.assetId,undefined);assert.equal(p.settings.captions.cues,undefined);assert.equal(listEditorPresets(db).length,1);});
test('portable project includes only used media with relative paths and original hashes intact',async()=>{const {db,item,version}=fixture();const file=await asset(db,item,'used','music','track');await asset(db,item,'unused','music','do not copy');const pkg={...version.package,editSettings:{music:{assetId:'used',enabled:true}}};const v=addVersion(db,item.id,pkg,{createdBy:'test'});const before=await sha256File(file);const out=await packageEditorProject(db,item.id,{includeMedia:true,versionId:v.id});const manifest=JSON.parse(fs.readFileSync(path.join(out.directory,'project.json'),'utf8'));assert.deepEqual(manifest.assets.map(a=>a.id),['used']);assert.equal(manifest.assets[0].relativePath,'media/used.mp4');assert.equal(await sha256File(file),before);assert.ok(!JSON.stringify(manifest).includes(paths.uploads));});
test('caption source parsing preserves line breaks and ordered render clocks',()=>{assert.deepEqual(parseCaptionFile('1\n00:00:01,200 --> 00:00:02,400\nOne\nTwo\n\n2\nbad --> clock\nNo'),[{start:1.2,end:2.4,text:'One\nTwo'}]);});
test('range preview validates render identity and never synthesizes or changes approval',async()=>{const {db,item,version}=fixture();const dir=path.join(paths.media,item.id,'render');fs.mkdirSync(dir,{recursive:true});const video=path.join(dir,'final.mp4');fs.writeFileSync(video,'fixture video');const hash=await sha256File(video);db.run("INSERT INTO renders (id,content_id,version_id,status,video_path,video_sha256,duration_s,created_at) VALUES ('rnd',?,?,'succeeded',?,?,10,?)",item.id,version.id,video,hash,nowIso());let calls=0;const run=async(args)=>{calls++;fs.writeFileSync(args.at(-1),'encoded sample');assert.ok(args.includes(video));};const inspect=async()=>({streams:[{codec_type:'video'}],format:{duration:'2'}});const first=await renderEditorRange({db,contentId:item.id,versionId:version.id,from:1,to:3,run,inspect});assert.equal(first.needsReview,true);assert.equal(first.kind,'sample-from-full-render');await renderEditorRange({db,contentId:item.id,versionId:version.id,from:1,to:3,run,inspect});assert.equal(calls,1);await assert.rejects(renderEditorRange({db,contentId:item.id,versionId:version.id,from:1,to:11,run,inspect}),/inside the full render/);assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals').n,0);assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n,1);});
