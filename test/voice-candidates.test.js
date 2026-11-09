import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {freshDb,settingsFor,fakeRenderAndQc} from './helpers.js';
import {paths} from '../src/config.js';
import {createContentItem,addVersion,currentVersion,approve,latestQc} from '../src/content/store.js';
import {getIdea} from '../src/research/ideas.js';
import {packageFromIdea} from '../src/scripting/template.js';
import {segmentUnits} from '../src/voice/segment-units.js';
import {newId,nowIso,sha256} from '../src/core/util.js';
import {pcmWavHeader,pcmWav,importVoiceCandidates,validateCandidateManifest,verifyCandidateNarration,unitTextFingerprint,voiceTextFingerprint,listVoiceCandidates,selectVoiceCandidates,INDICF5_WEIGHTS_SHA256} from '../src/content/voice-candidates.js';
import {registerVoiceCandidates} from '../src/web/api-voice-candidates.js';
import {synthesiseIndicF5} from '../src/media/tts-indicf5.js';
import {pollVoiceRun} from '../src/cloud/voice-runs.js';
import {renderContent} from '../src/media/render.js';
import {commandEditorDraft,getEditorDraft,resetEditorDraft} from '../src/content/edit-drafts.js';
import {enqueue} from '../src/jobs/queue.js';

function wav(value=1000,seconds=0.2) {
  const pcm=Buffer.alloc(Math.round(seconds*48000)*2);
  for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE((i/2)%120<60?value:-value,i);
  return Buffer.concat([pcmWavHeader(pcm.length),pcm]);
}
const inspect = async file=>({streams:[{codec_type:'audio',codec_name:'pcm_s16le',sample_rate:'48000',channels:1}],format:{duration:String(pcmWav(fs.readFileSync(file)).seconds)}});
function manifestFor(run) {
  const outputs={};
  const units=run.units.map(unit=>({...unit,textFingerprint:unitTextFingerprint(unit),defaultSeed:7,candidates:[7,21].map((seed,index)=>{
    const file=`candidate_${unit.id}_${index+1}.wav`,audio=wav(index?2000:1000),words=unit.text.split(/\s+/);
    outputs[file]=audio;
    return {file,seed,sha256:sha256(audio),bytes:audio.length,seconds:0.2,words:words.map((text,i)=>({text,start:i*0.2/words.length,end:(i+1)*0.2/words.length})),model:'AI4Bharat/IndicF5',weightsSha256:INDICF5_WEIGHTS_SHA256,asrScore:0.9,heard:'diagnostic only',needsReview:true};
  })}));
  const manifest={schemaVersion:1,runId:run.id,rules:'indicf5-tightened-v1',units};
  outputs['voice_candidates.json']=Buffer.from(JSON.stringify(manifest));
  return {manifest,outputs};
}
async function fixture({realProbe=false}={}) {
  const db=freshDb();settingsFor(db,{review:{humanOnly:false}});
  const item=createContentItem(db,{title:'Narration selection',series:'ai-in-30',pillar:'tutorial'});
  const pkg=packageFromIdea(getIdea('agents-explained'),settingsFor(db));
  pkg.presenter={mode:'none'};pkg.voice={engine:'indicf5'};pkg.disclosures.syntheticVoice=true;
  const version=addVersion(db,item.id,pkg,{createdBy:'test'});
  const run={id:newId('vcr'),content_id:item.id,version_id:version.id,units:segmentUnits(pkg.scenes)};
  const {manifest,outputs}=manifestFor(run),dir=path.join(paths.tmp,run.id);fs.mkdirSync(dir,{recursive:true});
  const calls=[];
  const files=Object.keys(outputs).map(name=>({name,url:`https://storage.googleapis.com/fixture/${name}`}));
  const kaggle={download:async(url,dest,max)=>{const name=url.split('/').at(-1);calls.push({name,max});assert.ok(outputs[name].length<=max);fs.writeFileSync(dest,outputs[name]);}};
  const candidateSet=await importVoiceCandidates({db,run,files,kaggle,dir,...(realProbe?{}:{inspect})});
  const sourceId=newId('ast'),sourcePath=path.join(paths.uploads,`${sourceId}.wav`);fs.writeFileSync(sourcePath,wav());
  db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,'vo.wav',?,'generated','owned',1,0,1,?,?,?,'[]')",sourceId,sourcePath,sha256(wav()),item.id,nowIso(),JSON.stringify({narrationFingerprint:voiceTextFingerprint(pkg.scenes),runId:run.id,voiceCandidates:candidateSet,scenes:[],words:{}}));
  return {db,item,version,run,manifest,outputs,files,kaggle,dir,calls,candidateSet,sourceId};
}

test('bounded candidate import preserves all files with exact hashes and sanitized audition URLs',async()=>{
  const f=await fixture();
  try{
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM assets WHERE kind='voice_candidate'").n,f.run.units.length*2);
    const result=listVoiceCandidates(f.db,f.item.id);
    assert.equal(result.available,true);assert.equal(result.units.length,f.run.units.length);
    assert.deepEqual(result.units.map(u=>u.id),f.run.units.map(u=>u.id));
    assert.ok(result.units.every(u=>u.candidates.length===2&&u.candidates.every(c=>c.url?.startsWith('/files/uploads/')&&c.needsReview&&c.sourceSha256.length===64)));
    assert.ok(!JSON.stringify(result).includes(paths.uploads));
    assert.ok(!JSON.stringify(result).includes('storage.googleapis'));
    const before=f.db.get('SELECT COUNT(*) AS n FROM assets').n;
    await importVoiceCandidates({db:f.db,run:f.run,files:f.files,kaggle:f.kaggle,dir:f.dir,inspect});
    assert.equal(f.db.get('SELECT COUNT(*) AS n FROM assets').n,before,'reimport deduplicates verified source files');
  }finally{f.db.close();}
});

test('manifest rejects reordered/missing/duplicate units, candidate paths and unbounded media before downloads',()=>{
  const run={id:'vcr_fixture',units:[{id:'u01',sceneId:'hook',text:'One line.'},{id:'u02',sceneId:'end',text:'Another line.'}]};
  const {manifest}=manifestFor(run);
  assert.equal(validateCandidateManifest(manifest,run),manifest);
  const bad=change=>{const copy=structuredClone(manifest);change(copy);assert.throws(()=>validateCandidateManifest(copy,run),/candidate|units|script|default|size/i);};
  bad(m=>m.units.reverse());bad(m=>m.units.pop());bad(m=>m.units[1]=m.units[0]);
  bad(m=>m.units[0].candidates[0].file='../ref.wav');
  bad(m=>m.units[0].candidates[0].file='https://elsewhere/audio.wav');
  bad(m=>m.units[0].candidates.push(...m.units[0].candidates));
  bad(m=>m.units[0].candidates[0].bytes=1e9);
  bad(m=>m.units[0].candidates[0].words.pop());
  bad(m=>m.units[0].defaultSeed=123);
});

test('strict WAV parsing refuses renamed media, non-PCM, incomplete frames and metadata lies',()=>{
  assert.equal(pcmWav(wav()).seconds,0.2);
  for(const buffer of [Buffer.from('#EXTM3U\nhttps://example.com'),wav().subarray(0,100),Buffer.alloc(100)])assert.throws(()=>pcmWav(buffer),/WAV/);
  const stereo=wav();stereo.writeUInt16LE(2,22);assert.throws(()=>pcmWav(stereo),/mono/);
});

test('partial selections keep one default for every other unit in script order and revoke approval',async()=>{
  const f=await fixture();
  try{
    await fakeRenderAndQc(f.db,f.item.id,f.version.id,{qcResult:'pass',checks:[]});
    await approve(f.db,f.item.id,{ reviewer: 'owner',versionId:f.version.id,acknowledged:latestQc(f.db,f.version.id).checks.filter(c=>c.status==='manual').map(c=>c.id)});
    const chosen=f.candidateSet.units[1].candidates[1];
    const result=await selectVoiceCandidates({db:f.db,contentId:f.item.id,versionId:f.version.id,selections:[{unitId:f.run.units[1].id,candidateId:chosen.id}]});
    const version=currentVersion(f.db,f.item.id);
    assert.equal(version.id,result.versionId);assert.equal(version.package.voice.narrationAssetId,result.assetId);
    assert.equal(version.package.disclosures.syntheticVoice,true);
    assert.match(version.package.platforms.youtube.description,/AI|synthetic/i);
    assert.equal(version.package.platforms.instagram.isAiGenerated,true);
    assert.equal(f.db.get('SELECT approved_version_id FROM content_items WHERE id=?',f.item.id).approved_version_id,null);
    const asset=f.db.get('SELECT * FROM assets WHERE id=?',result.assetId),meta=JSON.parse(asset.meta_json),audio=fs.readFileSync(asset.path);
    const data=audio.subarray(44);
    let samples=Math.round(0.12*48000);
    assert.ok(data.subarray(0,samples*2).every(b=>b===0),'real PCM contains the same lead as its word clock');
    f.run.units.forEach((unit,index)=>{
      if(index)samples+=Math.round((f.run.units[index-1].sceneId===unit.sceneId?0.25:0.45)*48000);
      assert.equal(data.readInt16LE(samples*2),index===1?2000:1000,`unit ${unit.id} plays exactly once in source order`);
      samples+=9600;
    });
    assert.equal(data.length,samples*2);
    assert.deepEqual(meta.voiceSelections.map(s=>s.unitId),f.run.units.map(u=>u.id));
    assert.equal(meta.words[f.run.units[0].sceneId][0].start,0.12);
    assert.equal(listVoiceCandidates(f.db,f.item.id).units[1].selectedCandidateId,chosen.id);
    assert.equal(result.needsReview,true);
    const chosenDefaults=structuredClone(f.candidateSet);chosenDefaults.units[1].defaultSeed=chosen.seed;
    assert.equal(verifyCandidateNarration(f.db,asset.path,meta,chosenDefaults),true);
    const brokenTimeline=structuredClone(meta);brokenTimeline.scenes[1].start+=0.12;
    assert.throws(()=>verifyCandidateNarration(f.db,asset.path,brokenTimeline,chosenDefaults),/clock/);
    assert.throws(()=>verifyCandidateNarration(f.db,asset.path,meta,f.candidateSet),/exactly once/,'a different take cannot pass as the technical default');
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE 'voice.%'").n,0,'selection never starts synthesis or a remote job');
    // The version-bound selected WAV is accepted by the actual IndicF5 slicer.
    const out=path.join(paths.tmp,'selected-slices');
    const sliced=await synthesiseIndicF5({db:f.db,contentId:f.item.id,scenes:version.package.scenes,dir:out,narrationAssetId:result.assetId});
    assert.equal(sliced.files.length,version.package.scenes.length);
  }finally{f.db.close();}
});

test('actual preview keeps one continuous selected narration clock and never adds Setup scene pads',async()=>{
  const f=await fixture();
  try{
    const first=f.candidateSet.units[0];
    const result=await selectVoiceCandidates({db:f.db,contentId:f.item.id,versionId:f.version.id,selections:[{unitId:first.id,candidateId:first.candidates[0].id}]});
    const source=f.db.get('SELECT * FROM assets WHERE id=?',result.assetId),meta=JSON.parse(source.meta_json),duration=pcmWav(fs.readFileSync(source.path)).seconds;
    const settings=settingsFor(f.db);settings.production.scenePadSeconds=3;settings.production.music.enabled=false;settings.production.sfx.enabled=false;settings.hardware.x264Preset='ultrafast';
    const render=await renderContent({db:f.db,contentId:f.item.id,settings,secrets:{get:async()=>{throw new Error('No external synthesis is allowed');}},preview:true,force:true});
    assert.ok(Math.abs(render.durationSeconds-duration)<0.002,'continuous source duration survives rendering without per-scene padding');
    const row=f.db.get('SELECT * FROM renders WHERE id=?',render.renderId),timing=JSON.parse(row.timings_json);
    assert.equal(row.tts_provider,'indicf5');
    assert.ok(Math.abs(timing.scenes[1].start-meta.scenes[1].start)<0.002,'the next visual starts on the stored narration clock');
    assert.equal(timing.timingMethod,'measured_per_scene_audio');
  }finally{f.db.close();}
});

test('stale, duplicate, unknown and cross-unit selections cannot create a version or narration',async()=>{
  const f=await fixture();
  try{
    const a=f.candidateSet.units[0],b=f.candidateSet.units[1],before=f.db.get('SELECT COUNT(*) AS n FROM content_versions').n;
    for(const selections of [[{unitId:a.id,candidateId:b.candidates[0].id}],[{unitId:a.id,candidateId:a.candidates[0].id},{unitId:a.id,candidateId:a.candidates[1].id}],[{unitId:'unknown',candidateId:a.candidates[0].id}]])await assert.rejects(selectVoiceCandidates({db:f.db,contentId:f.item.id,versionId:f.version.id,selections}),/Choose/);
    await assert.rejects(selectVoiceCandidates({db:f.db,contentId:f.item.id,versionId:'stale',selections:[{unitId:a.id,candidateId:a.candidates[0].id}]}),/script changed/);
    assert.equal(f.db.get('SELECT COUNT(*) AS n FROM content_versions').n,before);
    const asset=f.db.get('SELECT * FROM assets WHERE id=?',a.candidates[0].id);fs.appendFileSync(asset.path,'corrupt');
    await assert.rejects(selectVoiceCandidates({db:f.db,contentId:f.item.id,versionId:f.version.id,selections:[{unitId:a.id,candidateId:a.candidates[0].id}]}),/missing or changed/);
    assert.equal(f.db.get('SELECT COUNT(*) AS n FROM content_versions').n,before);
  }finally{f.db.close();}
});

test('a changed script cannot reuse stale candidates or silently fall back to a different set',async()=>{
  const f=await fixture();
  try{
    const next=structuredClone(f.version.package);next.scenes[1].narration='A different explanation is needed here.';
    addVersion(f.db,f.item.id,next,{createdBy:'test'});
    assert.equal(listVoiceCandidates(f.db,f.item.id).available,false);
  }finally{f.db.close();}
});

test('candidate download mismatch is refused before storing assets',async()=>{
  const db=freshDb();
  try{
    const run={id:'vcr_broken',content_id:'not-used',units:[{id:'u01',sceneId:'hook',text:'One line.'}]}, {outputs}=manifestFor(run);
    const dir=path.join(paths.tmp,'candidate-broken');fs.mkdirSync(dir,{recursive:true});
    const files=Object.keys(outputs).map(name=>({name,url:`https://storage.googleapis.com/fixture/${name}`}));
    const kaggle={download:async(url,dest)=>fs.writeFileSync(dest,url.endsWith('.json')?outputs['voice_candidates.json']:Buffer.from('not audio'))};
    await assert.rejects(importVoiceCandidates({db,run,files,kaggle,dir,inspect}),/size\/hash/);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM assets WHERE kind='voice_candidate'").n,0);
  }finally{db.close();}
});

test('candidate output WAVs pass a real local media probe before being retained',async()=>{
  const db=freshDb();
  try{
    const settings=settingsFor(db),item=createContentItem(db,{title:'Probe candidate',series:'ai-in-30',pillar:'tutorial'}),version=addVersion(db,item.id,packageFromIdea(getIdea('agents-explained'),settings),{createdBy:'test'});
    const run={id:newId('vcr'),content_id:item.id,version_id:version.id,units:[{id:'u01',sceneId:'hook',text:'Clear words.'}]},{outputs}=manifestFor(run);
    const dir=path.join(paths.tmp,'candidate-real-probe');fs.mkdirSync(dir,{recursive:true});
    const files=Object.keys(outputs).map(name=>({name,url:`https://storage.googleapis.com/fixture/${name}`}));
    const kaggle={download:async(url,dest)=>fs.writeFileSync(dest,outputs[url.split('/').at(-1)])};
    const result=await importVoiceCandidates({db,run,files,kaggle,dir});
    assert.equal(result.units[0].candidates.length,2);
  }finally{db.close();}
});

test('a camera recording never claims to use a selected synthetic narration it would ignore',async()=>{
  const f=await fixture();
  try{
    const pkg={...f.version.package,presenter:{mode:'camera',assetId:'ast_camera_fixture'}};
    const version=addVersion(f.db,f.item.id,pkg,{createdBy:'test'});
    assert.equal(listVoiceCandidates(f.db,f.item.id).available,false);
    const first=f.candidateSet.units[0];
    await assert.rejects(selectVoiceCandidates({db:f.db,contentId:f.item.id,versionId:version.id,selections:[{unitId:first.id,candidateId:first.candidates[0].id}]}),/presenter recording/);
  }finally{f.db.close();}
});

test('choosing narration cannot discard dirty editor work or overlap an active render',async()=>{
  const f=await fixture();
  try{
    const first=f.candidateSet.units[0],request={db:f.db,contentId:f.item.id,versionId:f.version.id,selections:[{unitId:first.id,candidateId:first.candidates[0].id}]};
    const draft=getEditorDraft(f.db,f.item.id);
    commandEditorDraft(f.db,f.item.id,draft.rev,{type:'captions.set',fontSize:88});
    await assert.rejects(selectVoiceCandidates(request),/Apply or reset/);
    assert.equal(getEditorDraft(f.db,f.item.id).project.package.editSettings.captions.fontSize,88);
    assert.equal(currentVersion(f.db,f.item.id).id,f.version.id);
    resetEditorDraft(f.db,f.item.id,getEditorDraft(f.db,f.item.id).rev);
    enqueue(f.db,{type:'content.render',payload:{contentId:f.item.id}});
    await assert.rejects(selectVoiceCandidates(request),/current edit\/render/);
    assert.equal(currentVersion(f.db,f.item.id).id,f.version.id);
  }finally{f.db.close();}
});

test('routes expose only the exact local version selection contract',()=>{
  const routes=[];
  registerVoiceCandidates({get:(path,fn)=>routes.push({path,fn}),post:(path,fn)=>routes.push({path,fn})},{db:null});
  assert.deepEqual(routes.map(r=>r.path),['/api/content/:id/voice-candidates','/api/content/:id/voice-candidates/select']);
});

test('a missing promised candidate manifest retains private outputs and later polls do not delete them',async()=>{
  const db=freshDb();
  try{
    const settings=settingsFor(db),item=createContentItem(db,{title:'Retain outputs',series:'ai-in-30',pillar:'tutorial'}),pkg=packageFromIdea(getIdea('agents-explained'),settings),version=addVersion(db,item.id,pkg,{createdBy:'test'});
    const id='vcr_retain',slug='asm-voice-run-vcr-retain',now=nowIso();
    db.run("INSERT INTO voice_runs (id,content_id,version_id,status,owner,kernel_ref,units_json,created_at,updated_at,started_at) VALUES (?,?,?,'running','tester',?,'[]',?,?,?)",id,item.id,version.id,`tester/${slug}`,now,now,now);
    const outputs={'vo.wav':wav(),'vo_timeline.json':Buffer.from(JSON.stringify({scenes:[{id:'hook',start:0,end:0.2}],words:{}})),'report.json':Buffer.from(JSON.stringify({candidateManifestVersion:1}))};
    let deletes=0;
    const kaggle={kernelStatus:async()=>({status:'COMPLETE'}),kernelOutput:async()=>({files:Object.keys(outputs).map(name=>({name,url:`https://storage.googleapis.com/${name}`}))}),download:async(url,dest)=>fs.writeFileSync(dest,outputs[url.split('/').at(-1)]),deleteKernel:async()=>{deletes++;},deleteDataset:async()=>{deletes++;}};
    const result=await pollVoiceRun({db,settings,runId:id,client:kaggle,secrets:null});
    assert.equal(result.retainedForRecovery,true);assert.equal(deletes,0);
    assert.equal((await pollVoiceRun({db,settings,runId:id,client:kaggle,secrets:null})).retainedForRecovery,true);assert.equal(deletes,0);
  }finally{db.close();}
});
