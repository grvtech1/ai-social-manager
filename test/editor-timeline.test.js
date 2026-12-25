import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {freshDb,settingsFor} from './helpers.js';
import {packageFromIdea} from '../src/scripting/template.js';
import {getIdea} from '../src/research/ideas.js';
import {addVersion,createContentItem,currentVersion} from '../src/content/store.js';
import {createEditProject,applyEditorCommand} from '../src/content/edit-project.js';
import {commandEditorDraft,getEditorDraft,prepareEditorCommand,undoEditorDraft,redoEditorDraft} from '../src/content/edit-drafts.js';
import {cueWords,renderFingerprintInput,validatePackage} from '../src/content/package-schema.js';
import {scriptLines} from '../src/edit/lines.js';
import {nowIso} from '../src/core/util.js';
import {paths} from '../src/config.js';
import {decisionsOf,storyPlan} from '../src/content/story-plan.js';

function basePackage(settings) {
  const p=packageFromIdea(getIdea('token-basics'),settings);
  const roles=['hook','context','explanation','takeaway','cta'];
  const texts=['A useful question opens this video.','Real evidence makes this explanation useful. Another complete sentence follows here.','The actual demonstration explains the problem clearly.','These practical steps solve the problem safely.','Save this useful explanation for later.'];
  const scenes=roles.map((role,i)=>({id:`p${i+1}`,role,narration:texts[i],visual:{type:'title',headline:`Point ${i+1}`},claimIds:i===1?['c1']:[]}));
  return {...p,scenes,presenter:{mode:'none',assetId:null,focusY:0.4},claims:[{id:'c1',text:'The supported fact',type:'confirmed_fact',sourceIds:['s1']}],sources:[{id:'s1',url:'https://example.com/source',publisher:'Official source',title:'Source title',publishedAt:null,retrievedAt:null,evidenceId:null}],sourceCards:[{sceneId:'p2',claimId:'c1',factId:'f1',source:'Official source',date:null,label:'A real source',url:'https://example.com/source'}],storyboard:{madeAt:nowIso(),by:'rules',approvedAt:nowIso(),scenes:scenes.map(s=>({sceneId:s.id,kind:'face',by:'rules',why:'fixture',notes:[]}))}};
}
function withPlan(pkg,{engine='lines',sourceWords=true}={}) {
  const words=[];
  const lines=scriptLines(pkg).map(line=>{
    const start=words.length*0.4;
    const own=line.text.split(/\s+/).map(text=>{const at=words.length*0.4;const w={text,start:at,end:at+0.3};words.push(w);return w;});
    return {id:line.id,sceneId:line.sceneId,text:line.text,status:'kept',takeId:'ast_take',start,end:own.at(-1).end,coverage:1,why:'fixture'};
  });
  const points=pkg.scenes.map(s=>{const own=lines.filter(l=>l.sceneId===s.id);return {sceneId:s.id,takeId:'ast_take',start:own[0].start,end:own.at(-1).end,score:1,why:'fixture',added:[],drop:[],alternatives:[]};});
  return {pkg:{...pkg,takePlan:{madeAt:nowIso(),by:'fixture',engine,points,lines,pieces:[],lineChoices:lines.map(l=>({lineId:l.id,takeId:l.takeId,start:l.start,end:l.end})),leftOut:[{lineId:'p2:2',takeId:'ast_alt',start:40,end:43,why:'retake'}]}},words:sourceWords?words:[]};
}
function fixture({plan=false,engine='lines',sourceWords=true,fixed=false,notes={}}={}) {
  const db=freshDb('timeline');
  const settings=settingsFor(db,{production:{voice:{provider:'sapi'}}});
  const item=createContentItem(db,{title:'Timeline fixture',series:'ai-in-30',pillar:'tutorial'});
  let pkg=basePackage(settings),words=[];
  if(plan)({pkg,words}=withPlan(pkg,{engine,sourceWords}));
  for(const [id,check] of Object.entries(notes))pkg.takePlan.lines.find(l=>l.id===id).check=check;
  if(plan)db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES ('ast_take','take_video','take.mp4','take.mp4','source-hash','user_upload','owned',?,?,?)",item.id,nowIso(),JSON.stringify({takeLook:{seconds:100},...(words.length?{transcript:{source:'fixture',method:'manual',clock:'file',words}}:{})}));
  if(fixed) {
    pkg.presenter={mode:'camera',assetId:'ast_fixed',focusY:0.4};
    db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES ('ast_fixed','presenter_video','fixed.mp4','fixed.mp4','hash','user_upload','owned',?,?,'{}')",item.id,nowIso());
  }
  const version=addVersion(db,item.id,pkg,{createdBy:'test'});
  return {db,item,settings,version,words};
}
const command=(f,d,c)=>commandEditorDraft(f.db,f.item.id,d.rev,c);
const normalized=text=>text.trim().replace(/\s+/g,' ');

test('splitting preserves every spoken word, source and fact, stable IDs and fresh delivery cues; undo restores original',()=>{
  const f=fixture();let d=getEditorDraft(f.db,f.item.id);
  const original=d.project.package.scenes[1];
  d=command(f,d,{type:'point.split',sceneId:'p2',wordIndex:3});
  const [left,right]=d.project.package.scenes.slice(1,3);
  assert.equal(left.id,'p2');assert.equal(right.id,'p2-2');
  assert.equal(normalized(`${left.narration} ${right.narration}`),normalized(original.narration));
  assert.deepEqual(left.claimIds,original.claimIds);assert.deepEqual(right.claimIds,original.claimIds);
  assert.equal(cueWords(left.delivery.cue),cueWords(left.narration));assert.equal(cueWords(right.delivery.cue),cueWords(right.narration));
  assert.equal(d.project.package.sourceCards.find(c=>c.sceneId===right.id).url,'https://example.com/source');
  assert.equal(d.project.package.storyboard.approvedAt,null);
  assert.ok(d.project.notices.some(n=>/inside a sentence/.test(n)));
  assert.equal(validatePackage(d.project.package).ok,true);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM jobs').n,0);
  d=undoEditorDraft(f.db,f.item.id,d.rev);assert.deepEqual(d.project.package,f.version.package);
  d=redoEditorDraft(f.db,f.item.id,d.rev);assert.equal(d.project.package.scenes[2].id,'p2-2');
  assert.equal(currentVersion(f.db,f.item.id).id,f.version.id);
});

test('hook and CTA split/duplicate retain one opening hook and the final CTA',()=>{
  let p=createEditProject(basePackage(settingsFor(freshDb())));
  p=applyEditorCommand(p,{type:'point.split',sceneId:'p1',wordIndex:3}).project;
  assert.equal(p.package.scenes[0].role,'hook');assert.equal(p.package.scenes[1].role,'context');
  p=applyEditorCommand(p,{type:'point.duplicate',sceneId:'p1'}).project;assert.equal(p.package.scenes.filter(s=>s.role==='hook').length,1);
  p=applyEditorCommand(p,{type:'point.duplicate',sceneId:'p5'}).project;
  assert.equal(p.package.scenes.at(-1).id,'p5');assert.equal(p.package.scenes.at(-2).role,'takeaway');
  p=applyEditorCommand(p,{type:'point.split',sceneId:'p5',wordIndex:3}).project;
  assert.equal(p.package.scenes.at(-1).role,'cta');assert.equal(p.package.scenes.at(-2).role,'takeaway');
});

test('measured word split remaps selected take ranges and IDs without silently choosing another take',()=>{
  const f=fixture({plan:true});let d=getEditorDraft(f.db,f.item.id);
  const old=d.project.package.takePlan.lines.find(l=>l.id==='p2:1');
  d=command(f,d,{type:'point.split',sceneId:'p2',wordIndex:3});
  const p=d.project.package.takePlan;const left=p.lines.find(l=>l.id==='p2:1'),right=p.lines.find(l=>l.id==='p2-2:1');
  assert.equal(left.text,'Real evidence makes');assert.equal(right.text,'this explanation useful.');
  assert.equal(left.takeId,old.takeId);assert.equal(right.takeId,old.takeId);
  assert.equal(left.start,old.start);assert.equal(right.end,old.end);assert.ok(left.end<=right.start);
  assert.equal(p.lineChoices.find(c=>c.lineId===right.id).start,right.start);
  assert.equal(p.lines.find(l=>l.id==='p2-2:2').text,'Another complete sentence follows here.');
  assert.equal(p.leftOut.find(l=>l.lineId==='p2-2:2').takeId,'ast_alt');assert.equal(p.pieces.length,0);
  const rebuilt=storyPlan({scenes:d.project.package.scenes,takes:[{id:'ast_take',words:f.words}],decisions:decisionsOf(p),choices:p.lineChoices});
  assert.equal(rebuilt.lines.every(l=>l.status==='kept'),true);
  assert.equal(rebuilt.lines.find(l=>l.id===right.id).start,right.start);
});

test('a split line does not carry the "listen to this" note of the whole line; a line that only moved keeps its own',()=>{
  const note={kind:'missing',text:'evidence'},other={kind:'cut',text:'not'};
  const f=fixture({plan:true,notes:{'p2:1':note,'p2:2':other}});
  const d=command(f,getEditorDraft(f.db,f.item.id),{type:'point.split',sceneId:'p2',wordIndex:3});
  const checks=Object.fromEntries(d.project.package.takePlan.lines.filter(l=>l.sceneId.startsWith('p2')).map(l=>[l.id,l.check]));
  assert.deepEqual(checks,{'p2:1':undefined,'p2-2:1':undefined,'p2-2:2':other});
});

test('sentence split keeps dropped decisions and chosen source attached to the same text',()=>{
  const f=fixture({plan:true});let d=getEditorDraft(f.db,f.item.id);
  d=command(f,d,{type:'line.decision',lineId:'p2:2',decision:'drop'});
  d=command(f,d,{type:'point.split',sceneId:'p2',wordIndex:6});
  const line=d.project.package.takePlan.lines.find(l=>l.id==='p2-2:1');
  assert.equal(line.status,'dropped');assert.equal(line.decision,'drop');assert.equal(line.text,'Another complete sentence follows here.');
  assert.ok(d.project.package.takePlan.lineChoices.find(c=>c.lineId===line.id));
});

test('unmeasured/stale sources and point-engine splitting are rejected atomically',()=>{
  const f=fixture({plan:true,sourceWords:false});const d=getEditorDraft(f.db,f.item.id);
  assert.throws(()=>command(f,d,{type:'point.split',sceneId:'p2',wordIndex:3}),/measured source words/);
  assert.equal(getEditorDraft(f.db,f.item.id).rev,d.rev);
  const point=fixture({plan:true,engine:'points'});const pd=getEditorDraft(point.db,point.item.id);
  assert.throws(()=>command(point,pd,{type:'point.split',sceneId:'p2',wordIndex:3}),/line by line/);
  const project=createEditProject(withPlan(basePackage(f.settings)).pkg);
  project.package.takePlan.lines.find(l=>l.id==='p2:1').text='stale words';
  assert.throws(()=>applyEditorCommand(project,{type:'point.split',sceneId:'p2',wordIndex:3},{takeSources:[{id:'ast_take',words:f.words}]}),/stale/);
});

test('fixed camera recordings reject split and duplicate rather than detach picture from voice',()=>{
  const f=fixture({fixed:true});const d=getEditorDraft(f.db,f.item.id);
  for(const c of [{type:'point.split',sceneId:'p2',wordIndex:3},{type:'point.duplicate',sceneId:'p2'}])assert.throws(()=>command(f,d,c),/recorded order/);
  assert.equal(getEditorDraft(f.db,f.item.id).rev,d.rev);
});

test('duplicates copy source choices, demos, facts, disclosures and unused candidate references',()=>{
  const f=fixture({plan:true});let d=getEditorDraft(f.db,f.item.id);const original=d.project.package.scenes[1];
  d=command(f,d,{type:'point.duplicate',sceneId:'p2'});const copy=d.project.package.scenes[2];
  assert.equal(copy.narration,original.narration);assert.deepEqual(copy.claimIds,original.claimIds);
  assert.deepEqual(d.project.package.disclosures,f.version.package.disclosures);assert.deepEqual(d.project.package.demo,f.version.package.demo);
  assert.equal(d.project.package.takePlan.lineChoices.find(c=>c.lineId==='p2-2:1').start,f.version.package.takePlan.lineChoices.find(c=>c.lineId==='p2:1').start);
  assert.equal(d.project.package.takePlan.leftOut.find(c=>c.lineId==='p2-2:2').takeId,'ast_alt');
  assert.equal(d.project.package.sourceCards.filter(c=>c.sceneId==='p2-2').length,1);assert.deepEqual(getEditorDraft(f.db,f.item.id),d);
  const rebuilt=storyPlan({scenes:d.project.package.scenes,takes:[{id:'ast_take',words:f.words}],decisions:decisionsOf(d.project.package.takePlan),choices:d.project.package.takePlan.lineChoices});
  assert.equal(rebuilt.lines.every(l=>l.status==='kept'),true);
  assert.equal(rebuilt.lines.find(l=>l.id==='p2-2:1').start,rebuilt.lines.find(l=>l.id==='p2:1').start);
});

test('popups partition by word; anchored motion and cold open follow their spoken half',()=>{
  const pkg=basePackage(settingsFor(freshDb()));
  pkg.scenes[1].beats=[{word:'Real',text:'Real proof',kind:'keyword'},{word:'Another',text:'Next',kind:'keyword'}];
  pkg.scenes[1].broll={kind:'motion',motion:{type:'big',value:'Proof',word:'Another'}};
  pkg.coldOpen={sceneId:'p2'};pkg.editSettings={transforms:[{sceneId:'p2',x:0.6,y:0.5,scale:1,opacity:1,keyframes:[]}]};
  const p=applyEditorCommand(createEditProject(pkg),{type:'point.split',sceneId:'p2',wordIndex:6}).project.package;
  const [left,right]=p.scenes.slice(1,3);
  assert.equal(left.beats[0].word,'Real');assert.equal(right.beats[0].word,'Another');assert.equal(left.broll,undefined);assert.equal(right.broll.motion.word,'Another');
  assert.equal(p.coldOpen.sceneId,right.id);assert.equal(p.editSettings.transforms[0].sceneId,right.id);
});

test('split refuses visual anchors/keyframes spanning boundary rather than erase timing data',()=>{
  const pkg=basePackage(settingsFor(freshDb()));
  pkg.scenes[1].broll={kind:'motion',motion:{type:'rules',title:'Rules',items:[{text:'Real',word:'Real',missing:false},{text:'Another',word:'Another',missing:false}]}};
  let p=createEditProject(pkg);assert.throws(()=>applyEditorCommand(p,{type:'point.split',sceneId:'p2',wordIndex:6}),/spoken-word anchors/);
  pkg.scenes[1].broll={kind:'motion',motion:{type:'big',value:'Proof'}};
  p=applyEditorCommand(createEditProject(pkg),{type:'motion.control',sceneId:'p2',keyframes:[{at:1,x:0.5,y:0.5,scale:1,opacity:1,easing:'linear'}]}).project;
  assert.throws(()=>applyEditorCommand(p,{type:'point.split',sceneId:'p2',wordIndex:6}),/keyframes before splitting/);
});

test('manual captions block structure edits until cleared; invalid boundaries/excess scenes cannot be saved',()=>{
  let p=createEditProject(basePackage(settingsFor(freshDb())));p=applyEditorCommand(p,{type:'captions.set',cues:[{start:0,end:1,text:'Manual'}]}).project;
  for(const c of [{type:'point.split',sceneId:'p2',wordIndex:3},{type:'point.duplicate',sceneId:'p2'},{type:'point.move',sceneId:'p2',toIndex:2},{type:'point.remove',sceneId:'p2'}])assert.throws(()=>applyEditorCommand(p,c),/custom caption timings/);
  p=applyEditorCommand(p,{type:'captions.set',cues:null}).project;
  for(const wordIndex of [0,-1,500,2.5])assert.throws(()=>applyEditorCommand(p,{type:'point.split',sceneId:'p2',wordIndex}),/invalid|spoken words/);
  while(p.package.scenes.length<10)p=applyEditorCommand(p,{type:'point.duplicate',sceneId:'p2'}).project;
  assert.throws(()=>applyEditorCommand(p,{type:'point.duplicate',sceneId:'p2'}),/at most ten/);assert.throws(()=>applyEditorCommand(p,{type:'point.split',sceneId:'p2',wordIndex:3}),/at most ten/);
  assert.equal(new Set(p.package.scenes.map(s=>s.id)).size,10);
});

test('caption position/motion controls persist, validate safe ranges and undo without rendering',()=>{
  const f=fixture();const pkg=currentVersion(f.db,f.item.id).package;pkg.scenes[1].broll={kind:'motion',motion:{type:'big',value:'Evidence'}};addVersion(f.db,f.item.id,pkg,{createdBy:'test'});
  let d=getEditorDraft(f.db,f.item.id);d=command(f,d,{type:'caption.position',x:0.6,y:0.8,scale:1.1});
  assert.deepEqual(d.project.package.editSettings.captions.position,{x:0.6,y:0.8,scale:1.1});
  const frames=[{at:0,x:0.5,y:0.5,scale:0.8,opacity:0.5,easing:'linear'},{at:1.5,x:0.6,y:0.4,scale:1.1,opacity:1,easing:'ease-in-out'}];
  d=command(f,d,{type:'motion.control',sceneId:'p2',x:0.55,keyframes:frames});
  assert.equal(d.project.package.editSettings.transforms[0].scale,1);assert.deepEqual(d.project.package.editSettings.transforms[0].keyframes,frames);assert.equal(d.project.package.storyboard.approvedAt,null);
  assert.notDeepEqual(renderFingerprintInput(f.version.package,f.settings),renderFingerprintInput(d.project.package,f.settings));
  const rev=d.rev;
  for(const c of [{type:'motion.control',sceneId:'p2',scale:2},{type:'motion.control',sceneId:'p2',opacity:0},{type:'motion.control',sceneId:'p3',x:0.6},{type:'motion.control',sceneId:'p2',keyframes:[frames[1],frames[0]]},{type:'caption.position',x:2,y:0.8}])assert.throws(()=>command(f,d,c),/invalid|Only a motion|keyframes/);
  assert.equal(getEditorDraft(f.db,f.item.id).rev,rev);d=undoEditorDraft(f.db,f.item.id,d.rev);assert.equal(d.project.package.editSettings.transforms,undefined);assert.equal(f.db.get('SELECT COUNT(*) AS n FROM jobs').n,0);
});

test('presets retain scene-specific motion controls and package validation rejects dangling transforms',()=>{
  const pkg=basePackage(settingsFor(freshDb()));pkg.scenes[1].broll={kind:'motion',motion:{type:'big',value:'Proof'}};
  let project=applyEditorCommand(createEditProject(pkg),{type:'motion.control',sceneId:'p2',x:0.7}).project;
  project=applyEditorCommand(project,{type:'preset.apply',cardStyle:'neo',editSettings:{captions:{style:'kinetic'}}}).project;
  assert.equal(project.package.editSettings.transforms[0].x,0.7);
  const invalid=structuredClone(project.package);invalid.editSettings.transforms[0].sceneId='missing';
  assert.equal(validatePackage(invalid).ok,false);
});

test('source clipping measures duration, bounds in/out and preserves source bytes/AI disclosure',async()=>{
  const f=fixture();const pkg=currentVersion(f.db,f.item.id).package;
  const file=path.join(paths.uploads,'timeline-source.mp4');fs.mkdirSync(paths.uploads,{recursive:true});fs.writeFileSync(file,'fixture media bytes');
  f.db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at) VALUES ('ast_video','ai_video',?,'source.mp4','hash','generated','owned',?,?)",file,f.item.id,nowIso());
  pkg.scenes[1].broll={kind:'ai',assetId:'ast_video',prompt:'Literal illustration'};pkg.disclosures.syntheticVideo=true;pkg.platforms.youtube.containsSyntheticMedia=true;pkg.platforms.instagram.isAiGenerated=true;addVersion(f.db,f.item.id,pkg,{createdBy:'test'});
  let d=getEditorDraft(f.db,f.item.id);const c={type:'scene.clip',sceneId:'p2',clipStart:1,clipEnd:3};
  assert.throws(()=>command(f,d,c),/Measure the unchanged source clip/);
  const prepared=await prepareEditorCommand(f.db,f.item.id,c,{probeMedia:async()=>({format:{duration:'4'}})});
  d=commandEditorDraft(f.db,f.item.id,d.rev,c,prepared);assert.equal(d.project.package.scenes[1].broll.clipEnd,3);assert.equal(d.project.package.disclosures.syntheticVideo,true);assert.equal(d.project.package.platforms.instagram.isAiGenerated,true);
  assert.throws(()=>commandEditorDraft(f.db,f.item.id,d.rev,{...c,clipEnd:5},prepared),/measured duration/);
  d=commandEditorDraft(f.db,f.item.id,d.rev,{type:'scene.clip',sceneId:'p2',clipStart:2},prepared);assert.equal(d.project.package.scenes[1].broll.clipEnd,undefined);assert.equal(fs.readFileSync(file,'utf8'),'fixture media bytes');
  await assert.rejects(prepareEditorCommand(f.db,f.item.id,c,{probeMedia:async()=>({format:{duration:'unknown'}})}),/could not be measured/);
});

test('removing a motion scene removes its transform/notes and undo restores exact state',()=>{
  const f=fixture();const pkg=currentVersion(f.db,f.item.id).package;pkg.scenes[1].broll={kind:'motion',motion:{type:'big',value:'Evidence'}};addVersion(f.db,f.item.id,pkg,{createdBy:'test'});
  let d=getEditorDraft(f.db,f.item.id);d=command(f,d,{type:'motion.control',sceneId:'p2',x:0.6});d=command(f,d,{type:'point.duplicate',sceneId:'p2'});const before=structuredClone(d.project);
  d=command(f,d,{type:'point.remove',sceneId:'p2-2'});assert.equal(d.project.package.editSettings.transforms.some(t=>t.sceneId==='p2-2'),false);assert.equal(d.project.package.editNotes.some(t=>t.sceneId==='p2-2'),false);
  d=undoEditorDraft(f.db,f.item.id,d.rev);assert.deepEqual(d.project,before);
});
