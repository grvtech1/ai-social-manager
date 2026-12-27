import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { openDatabase } from '../src/db/database.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { applyEditorDraft, commandEditorDraft, editorTakeWords, getEditorDraft, prepareEditorCommand, redoEditorDraft, resetEditorDraft, restoreEditorVersion, undoEditorDraft } from '../src/content/edit-drafts.js';
import { enqueue } from '../src/jobs/queue.js';
import { nowIso, sha256File } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { Readable } from 'node:stream';
import { registerEditor } from '../src/web/api-editor.js';
import { createRouter } from '../src/web/http.js';

function fixture({ voice='sapi', joined=false }={}) {
  const db=freshDb('editor');
  const settings=settingsFor(db,{production:{voice:{provider:voice}}});
  const item=createContentItem(db,{title:'Editing fixture',series:'ai-in-30',pillar:'tutorial'});
  const source=packageFromIdea(getIdea('token-basics'),settings);
  const scenes=['hook','context','explanation','takeaway','cta'].map((role,i)=>({...source.scenes[0],id:`p${i+1}`,role,narration:`Point ${i+1} begins here. The second line is complete.`,claimIds:[],beats:[],delivery:undefined}));
  const pkg={...source,scenes,claims:[],presenter:{mode:joined?'camera':'none',assetId:joined?'ast_joined':null,focusY:0.4}};
  const takePlan={engine:'lines',madeAt:nowIso(),by:'fixture',points:scenes.map(s=>({sceneId:s.id,takeId:'ast_take',start:0,end:4,score:1,why:'fixture',added:[],drop:[],alternatives:[]})),lines:scenes.flatMap(s=>[1,2].map(i=>({id:`${s.id}:${i}`,sceneId:s.id,text:i===1?`Point ${Number(s.id.slice(1))} begins here.`:'The second line is complete.',status:'kept',takeId:'ast_take',start:i-1,end:i,coverage:1,why:'fixture'}))),pieces:[]};
  pkg.takePlan=takePlan;
  if(joined) db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES ('ast_joined','presenter_video','joined.mp4','joined.mp4','hash','user_upload','owned',?,?,?)",item.id,nowIso(),JSON.stringify({joinedFrom:{segments:[]}}));
  const version=addVersion(db,item.id,pkg,{createdBy:'test'});
  return {db,settings,item,version};
}
function asset(db,id,contentId,kind='take_video',meta={}) {
  db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)',id,kind,`${id}.mp4`,`${id}.mp4`,'source hash','user_upload','owned',contentId,nowIso(),JSON.stringify(meta));
}
const count=(db,table)=>db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
const move={type:'point.move',sceneId:'p3',toIndex:1};

test('draft gestures persist, undo/redo/reopen retain revision; zero jobs or versions until Apply',()=>{
  const {db,item,version}=fixture();
  let d=getEditorDraft(db,item.id);
  assert.equal(d.rev,0);
  d=commandEditorDraft(db,item.id,d.rev,move);
  assert.deepEqual(d.project.package.scenes.map(s=>s.id),['p1','p3','p2','p4','p5']);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'neo'});
  d=commandEditorDraft(db,item.id,d.rev,{type:'captions.set',style:'kinetic'});
  d=undoEditorDraft(db,item.id,d.rev);
  assert.equal(d.project.package.editSettings,undefined);
  d=undoEditorDraft(db,item.id,d.rev);
  assert.equal(d.project.package.cardStyle,version.package.cardStyle);
  d=redoEditorDraft(db,item.id,d.rev);
  assert.equal(d.project.package.cardStyle,'neo');
  const saved=getEditorDraft(db,item.id);
  assert.deepEqual(saved,d);
  assert.equal(count(db,'jobs'),0);
  assert.equal(count(db,'content_versions'),1);
  assert.equal(currentVersion(db,item.id).id,version.id);
});

test('draft survives closing the SQLite connection and reopening its file',()=>{
  const {db,item}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'pink'});
  const file=db.get('PRAGMA database_list').file;
  db.close();
  const reopened=openDatabase(file);
  try { assert.deepEqual(getEditorDraft(reopened,item.id),d); } finally { reopened.close(); }
});

test('optimistic revisions reject stale gestures/undo/Apply; invalid commands roll back',()=>{
  const {db,item,settings}=fixture();
  const old=getEditorDraft(db,item.id);
  const d=commandEditorDraft(db,item.id,old.rev,{type:'style.set',cardStyle:'blue'});
  for(const fn of [()=>commandEditorDraft(db,item.id,old.rev,move),()=>undoEditorDraft(db,item.id,old.rev),()=>applyEditorDraft(db,settings,item.id,old.rev)]) assert.throws(fn,/another window/);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'music.set',volumeDb:-90}),/invalid/);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'blue',admin:true}),/invalid/);
  assert.deepEqual(getEditorDraft(db,item.id),d);
  assert.equal(count(db,'jobs'),0);
});

test('a divergent edit discards redo, no-op leaves revision unchanged, history remains bounded',()=>{
  const {db,item}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'blue'});
  const rev=d.rev;
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'blue'});
  assert.equal(d.rev,rev);
  d=undoEditorDraft(db,item.id,d.rev);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'pink'});
  assert.equal(d.canRedo,false);
  for(let i=0;i<70;i++) d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:i%2?'neo':'blue'});
  assert.equal(d.history.length,60);
});

test('new saved version makes draft stale; explicit reset rebases without touching versions',()=>{
  const {db,item}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'pink'});
  const current=currentVersion(db,item.id);
  const newer=addVersion(db,item.id,{...current.package,cardStyle:'neo'},{createdBy:'test'});
  assert.equal(getEditorDraft(db,item.id).stale,true);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,move),/card colour also changed on another screen/);
  d=resetEditorDraft(db,item.id,d.rev);
  assert.equal(d.baseVersionId,newer.id);
  assert.equal(d.project.package.cardStyle,'neo');
  assert.equal(d.dirty,false);
  assert.equal(count(db,'content_versions'),2);
});

test('Apply creates exactly one version, queues only a preview; repeated Apply is idempotent by revision',()=>{
  const {db,item,settings}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'neo'});
  const result=applyEditorDraft(db,settings,item.id,d.rev);
  assert.equal(result.job.type,'content.preview');
  assert.equal(count(db,'content_versions'),2);
  assert.equal(count(db,'jobs'),1);
  assert.equal(result.draft.dirty,false);
  assert.throws(()=>applyEditorDraft(db,settings,item.id,d.rev),/another window/);
  const same=applyEditorDraft(db,settings,item.id,result.draft.rev);
  assert.equal(same.unchanged,true);
  assert.equal(count(db,'content_versions'),2);
});

test('Apply holds for a missing recording rather than starting synthesis; active mutable jobs block Apply',()=>{
  const {db,item,settings}=fixture({voice:'upload'});
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'neo'});
  const r=applyEditorDraft(db,settings,item.id,d.rev);
  assert.match(r.waitingFor,/recording/);
  assert.equal(r.job,null);
  assert.equal(count(db,'jobs'),0);
  d=commandEditorDraft(db,item.id,r.draft.rev,{type:'style.set',cardStyle:'pink'});
  enqueue(db,{type:'takes.join',payload:{contentId:item.id}});
  assert.throws(()=>applyEditorDraft(db,settings,item.id,d.rev),/in progress/);
  assert.equal(count(db,'content_versions'),2);
});

test('joined-take reorder queues one join only on Apply, while fixed recordings cannot be reordered',()=>{
  const {db,item,settings}=fixture({joined:true});
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,move);
  assert.equal(count(db,'jobs'),0);
  const r=applyEditorDraft(db,settings,item.id,d.rev);
  assert.equal(r.job.type,'takes.join');
  assert.equal(count(db,'content_versions'),2);
  db.run("UPDATE assets SET meta_json='{}' WHERE id='ast_joined'");
  const next=commandEditorDraft.bind(null,db,item.id,r.draft.rev,move);
  assert.throws(next,/recorded order/);
});

test('word exclusions are source-clock exact, package-owned, bounded and undoable; original media metadata unchanged',()=>{
  const {db,item}=fixture({joined:true});
  const meta={takeLook:{seconds:4},transcript:{source:'fixture',method:'manual',clock:'file',words:[{text:'A',start:0,end:0.4},{text:'word',start:0.5,end:0.9},{text:'here',start:1,end:1.5}]}};
  asset(db,'ast_take',item.id,'take_video',meta);
  const before=db.get("SELECT * FROM assets WHERE id='ast_take'");
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'take.exclude',takeId:'ast_take',firstWord:1,lastWord:2});
  assert.deepEqual(d.project.package.takePlan.takeExcludes,[{takeId:'ast_take',ranges:[{from:0.5,to:1.5}]}]);
  assert.deepEqual(db.get("SELECT * FROM assets WHERE id='ast_take'"),before);
  assert.equal(editorTakeWords(db,item.id)[0].words[1].text,'word');
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'take.exclude',takeId:'ast_take',ranges:[{from:3,to:5}]}),/inside the measured take/);
  d=undoEditorDraft(db,item.id,d.rev);
  assert.equal(d.project.package.takePlan.takeExcludes,undefined);
});

test('editor take words say which words have estimated timing (est), so the Edit screen does not offer to cut them',()=>{
  const {db,item}=fixture({joined:true});
  const meta={takeLook:{seconds:4},transcript:{source:'fixture',method:'mixed',clock:'file',words:[{text:'A',start:0,end:0.4},{text:'guess',start:0.5,end:0.9,est:true},{text:'here',start:1,end:1.5}]}};
  asset(db,'ast_take',item.id,'take_video',meta);
  const words=editorTakeWords(db,item.id)[0].words;
  assert.deepEqual(words[1],{index:1,text:'guess',start:0.5,end:0.9,est:true});
  assert.deepEqual(words[0],{index:0,text:'A',start:0,end:0.4},'a measured word has no est field');
});

test('cross-project takes/music and unknown source words are rejected',()=>{
  const {db,item}=fixture();
  const other=createContentItem(db,{title:'Other',series:'x',pillar:'news'});
  asset(db,'ast_other',other.id);
  asset(db,'ast_music',other.id,'music');
  const d=getEditorDraft(db,item.id);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'take.exclude',takeId:'ast_other',ranges:[]}),/not found/);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'music.set',assetId:'ast_music'}),/this video/);
  asset(db,'ast_take',item.id);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'take.exclude',takeId:'ast_take',firstWord:0,lastWord:1}),/measured source words/);
});

test('line drops, pace/pauses, audio and caption edits are reversible without rendering',()=>{
  const {db,item}=fixture();
  asset(db,'ast_music',item.id,'music');
  let d=getEditorDraft(db,item.id);
  const commands=[{type:'line.decision',lineId:'p2:1',decision:'drop'},{type:'pace.set',speed:1.03},{type:'pauses.set',face:0.8,broll:1.2},{type:'music.set',assetId:'ast_music',volumeDb:-24,fadeIn:1,mute:false},{type:'sfx.set',enabled:true,volumeDb:-12,fadeOut:0.2},{type:'captions.set',style:'kinetic',fontSize:90,maxLines:2,cues:[{start:0,end:1,text:'A useful\nline.'}]}];
  for(const c of commands) d=commandEditorDraft(db,item.id,d.rev,c);
  assert.equal(d.project.package.takePlan.lines.find(l=>l.id==='p2:1').status,'dropped');
  assert.equal(d.project.package.editSettings.music.volumeDb,-24);
  assert.equal(d.project.package.editSettings.captions.cues[0].text,'A useful\nline.');
  const reset=commandEditorDraft(db,item.id,d.rev,{type:'captions.set',cues:null});
  assert.equal(reset.project.package.editSettings.captions.cues,undefined);
  assert.throws(()=>commandEditorDraft(db,item.id,reset.rev,{type:'captions.set',cues:[{start:1,end:2,text:'first'},{start:0,end:1,text:'second'}]}),/without overlap/);
  assert.equal(count(db,'jobs'),0);
  for(let i=0;i<commands.length+1;i++) d=undoEditorDraft(db,item.id,getEditorDraft(db,item.id).rev);
  assert.equal(d.dirty,false);
});

test('point removal retains invariants and drops dangling references; hook/CTA cannot be moved',()=>{
  const {db,item}=fixture();
  let d=getEditorDraft(db,item.id);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'point.move',sceneId:'p2',toIndex:0}),/hook stays/);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'point.move',sceneId:'p5',toIndex:1}),/action stays/);
  d=commandEditorDraft(db,item.id,d.rev,{type:'point.remove',sceneId:'p3'});
  assert.equal(d.project.package.takePlan.lines.some(l=>l.sceneId==='p3'),false);
  d=commandEditorDraft(db,item.id,d.rev,{type:'point.remove',sceneId:'p2'});
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'point.remove',sceneId:'p4'}),/at least three/);
});

test('Restore creates a new immutable version; stale/foreign versions or a dirty draft cannot replace it',()=>{
  const {db,item,settings,version}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'neo'});
  assert.throws(()=>restoreEditorVersion(db,settings,item.id,d.rev,version.id),/Apply or reset/);
  const applied=applyEditorDraft(db,settings,item.id,d.rev);
  db.run("UPDATE jobs SET status='succeeded'");
  const r=restoreEditorVersion(db,settings,item.id,applied.draft.rev,version.id);
  assert.notEqual(r.version.id,version.id);
  assert.equal(r.version.version_no,3);
  assert.equal(r.version.package.cardStyle,version.package.cardStyle);
  assert.equal(db.get('SELECT package_json FROM content_versions WHERE id=?',version.id).package_json,JSON.stringify(version.package));
  db.run("UPDATE jobs SET status='succeeded'");
  const other=createContentItem(db,{title:'Other',series:'x',pillar:'news'});
  const foreign=addVersion(db,other.id,version.package,{createdBy:'test'});
  assert.throws(()=>restoreEditorVersion(db,settings,item.id,r.draft.rev,foreign.id),/not found/);
});

test('Apply revokes existing approval and refuses an externally in-flight post atomically',()=>{
  const {db,item,settings,version}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'neo'});
  db.run("UPDATE content_items SET state='approved', approved_version_id=? WHERE id=?",version.id,item.id);
  const applied=applyEditorDraft(db,settings,item.id,d.rev);
  assert.equal(db.get('SELECT approved_version_id FROM content_items WHERE id=?',item.id).approved_version_id,null);
  assert.equal(db.get('SELECT state FROM content_items WHERE id=?',item.id).state,'scripted');
  db.run("UPDATE jobs SET status='succeeded'");
  d=commandEditorDraft(db,item.id,applied.draft.rev,{type:'style.set',cardStyle:'pink'});
  db.run("UPDATE content_items SET state='uploading' WHERE id=?",item.id);
  const n=count(db,'content_versions');
  assert.throws(()=>applyEditorDraft(db,settings,item.id,d.rev),/uploading/);
  assert.equal(count(db,'content_versions'),n);
  assert.equal(getEditorDraft(db,item.id).rev,d.rev);
});

test('damaged draft is reported and explicit reset recovers saved version; malformed rows never look clean',()=>{
  const {db,item}=fixture();
  const d=getEditorDraft(db,item.id);
  db.run("UPDATE edit_drafts SET project_json='broken' WHERE content_id=?",item.id);
  assert.throws(()=>getEditorDraft(db,item.id),/cannot be read/);
  const reset=resetEditorDraft(db,item.id,d.rev);
  assert.equal(reset.dirty,false);
  assert.equal(reset.rev,d.rev+1);
});

test('pure editor commands reject invalid caption/control schemas and unsafe split layouts',()=>{
  const {version}=fixture();
  const project=createEditProject(version.package);
  for(const c of [{type:'captions.set',fontSize:200},{type:'sfx.set',volumeDb:10},{type:'captions.set'},{type:'music.set',url:'https://evil.test/music.wav'}]) assert.throws(()=>applyEditorCommand(project,c),/invalid/);
  assert.throws(()=>applyEditorCommand(project,{type:'scene.layout',sceneId:'p1',layout:'split'}),/opening/);
  assert.throws(()=>applyEditorCommand(project,{type:'scene.layout',sceneId:'p2',layout:'cutaway'}),/clip, screen or motion card/);
});

test('a chosen telling brings its own note about changed words, and the old note goes with the old telling',()=>{
  const {db,item}=fixture();
  const words=['Point','2','never','begins','here.','Point','2','begins','here.','Point','3','begins','here.'].map((text,i)=>({text,start:i*0.4,end:i*0.4+0.3}));
  asset(db,'ast_chosen',item.id,'take_video',{takeLook:{seconds:4},transcript:{source:'fixture',method:'manual',clock:'file',words}});
  const checkAfter=(d,firstWord,lastWord)=>{const next=commandEditorDraft(db,item.id,d.rev,{type:'line.take',lineId:'p2:1',takeId:'ast_chosen',firstWord,lastWord});return [next,next.project.package.takePlan.lines.find(l=>l.id==='p2:1').check];};
  const [d,named]=checkAfter(getEditorDraft(db,item.id),0,4);
  assert.deepEqual(named,{kind:'added',text:'never'});
  const [both,later]=checkAfter(d,5,12);
  assert.deepEqual([later.kind,later.text,later.other.takeId],['added','3','ast_chosen']);
  assert.equal(checkAfter(both,5,8)[1],undefined);
});

test('line take selection uses the measured source telling, keeps an explicit choice and rejects unrelated/estimated words',()=>{
  const {db,item}=fixture();
  const words=['Point','2','begins','here.','unrelated','thing'].map((text,i)=>({text,start:i*0.4,end:i*0.4+0.3}));
  asset(db,'ast_chosen',item.id,'take_video',{takeLook:{seconds:4},transcript:{source:'fixture',method:'manual',clock:'file',words}});
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'line.take',lineId:'p2:1',takeId:'ast_chosen',firstWord:0,lastWord:3});
  assert.equal(d.project.package.takePlan.lineChoices[0].takeId,'ast_chosen');
  assert.equal(d.project.package.takePlan.lineChoices[0].lineId,'p2:1');
  assert.equal(d.project.package.takePlan.lines.find(l=>l.id==='p2:1').takeId,'ast_chosen');
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'line.take',lineId:'p2:1',takeId:'ast_chosen',firstWord:4,lastWord:5}),/do not contain this line/);
  assert.equal(count(db,'jobs'),0);
});

test('presets merge only validated style settings while preserving this project\'s caption timing',()=>{
  const {db,item}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'captions.set',cues:[{start:0,end:1,text:'Keep this timing'}]});
  d=commandEditorDraft(db,item.id,d.rev,{type:'preset.apply',cardStyle:'neo',editSettings:{captions:{style:'kinetic',fontSize:88},sfx:{enabled:false}}});
  assert.equal(d.project.package.editSettings.captions.cues[0].text,'Keep this timing');
  assert.equal(d.project.package.cardStyle,'neo');
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'preset.apply',editSettings:{captions:{cues:[]}}}),/does not include/);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,{type:'preset.apply',editSettings:{secret:'hidden'}}),/invalid/);
});

test('relink requires actual matching file hash, same project/kind, missing original and an unforgeable server preparation',async()=>{
  const {db,item}=fixture();
  const file=path.join(paths.uploads,'editor-music.wav');
  fs.mkdirSync(paths.uploads,{recursive:true});
  fs.writeFileSync(file,'owned source fixture bytes');
  const hash=await sha256File(file);
  asset(db,'ast_missing',item.id,'music');
  asset(db,'ast_replacement',item.id,'music');
  db.run('UPDATE assets SET path=?,sha256=? WHERE id=?',path.join(paths.uploads,'missing.wav'),hash,'ast_missing');
  db.run('UPDATE assets SET path=?,sha256=? WHERE id=?',file,hash,'ast_replacement');
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'music.set',assetId:'ast_missing'});
  const command={type:'asset.relink',assetId:'ast_missing',replacementAssetId:'ast_replacement'};
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,command),/Verify the unchanged replacement/);
  const prepared=await prepareEditorCommand(db,item.id,command);
  d=commandEditorDraft(db,item.id,d.rev,command,prepared);
  assert.equal(d.project.package.editSettings.music.assetId,'ast_replacement');
  assert.equal(db.get("SELECT path FROM assets WHERE id='ast_missing'").path,path.join(paths.uploads,'missing.wav'));
  assert.equal(await sha256File(file),hash);
  fs.writeFileSync(file,'changed source bytes');
  await assert.rejects(prepareEditorCommand(db,item.id,command),/changed or does not match/);
  assert.throws(()=>commandEditorDraft(db,item.id,d.rev,command,prepared),/Verify the unchanged replacement/);
});

test('visual-only Apply and version restore retain the exact derived editor presenter asset',()=>{
  const {db,item,version,settings}=fixture({joined:true});
  const file=path.join(paths.uploads,'derived-editor-source.mp4');
  fs.mkdirSync(paths.uploads,{recursive:true});
  fs.writeFileSync(file,'derived media fixture');
  asset(db,'ast_derived',item.id,'presenter_video',{editorVersionId:version.id,joinedFrom:{segments:[]}});
  db.run("UPDATE assets SET path=? WHERE id='ast_derived'",file);
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'captions.set',fontSize:80});
  const applied=applyEditorDraft(db,settings,item.id,d.rev);
  assert.equal(applied.version.package.presenter.assetId,'ast_derived');
  assert.equal(applied.job.type,'content.preview');
  db.run("UPDATE jobs SET status='succeeded'");
  const restored=restoreEditorVersion(db,settings,item.id,applied.draft.rev,version.id);
  assert.equal(restored.version.package.presenter.assetId,'ast_derived');
});

test('editor routes persist gestures with revision checks and reject forged verification fields',async()=>{
  const {db,item,settings}=fixture();
  const router=createRouter();
  registerEditor(router,{db,getSettings:()=>settings});
  const call=async(method,suffix,body)=>{
    const route=router.match(method,`/api/content/${item.id}/editor${suffix}`);
    assert.ok(route);
    let status,result;
    const res={writeHead(code){status=code;},end(value){result=JSON.parse(value);}};
    const req=Readable.from(body === undefined?[]:[Buffer.from(JSON.stringify(body))]);
    await route.handler(req,res,route.params,new URL('http://127.0.0.1'));
    assert.equal(status,200);
    return result.data;
  };
  let d=await call('GET','');
  assert.ok(Array.isArray(d.takes));
  const initial=d.rev;
  d=await call('POST','/command',{rev:d.rev,command:{type:'style.set',cardStyle:'neo'}});
  assert.equal(d.dirty,true);
  await assert.rejects(call('POST','/command',{rev:initial,command:move}),/another window/);
  await assert.rejects(call('POST','/command',{rev:d.rev,command:{type:'style.set',cardStyle:'blue'},verifiedReplacement:'fake'}),/unknown fields/);
  d=await call('POST','/undo',{rev:d.rev});
  assert.equal(d.dirty,false);
  assert.equal(count(db,'jobs'),0);
});

test('a queue write failure rolls Apply version, approval revocation and draft revision back together',()=>{
  const {db,item,version,settings}=fixture();
  let d=getEditorDraft(db,item.id);
  d=commandEditorDraft(db,item.id,d.rev,{type:'style.set',cardStyle:'neo'});
  db.run("UPDATE content_items SET state='approved',approved_version_id=? WHERE id=?",version.id,item.id);
  const originalRun=db.run;
  db.run=(sql,...params)=>{
    if (/INSERT INTO jobs/.test(sql)) throw new Error('fixture queue failure');
    return originalRun(sql,...params);
  };
  assert.throws(()=>applyEditorDraft(db,settings,item.id,d.rev),/fixture queue failure/);
  db.run=originalRun;
  assert.equal(count(db,'content_versions'),1);
  assert.equal(getEditorDraft(db,item.id).rev,d.rev);
  assert.equal(db.get('SELECT approved_version_id FROM content_items WHERE id=?',item.id).approved_version_id,version.id);
});
