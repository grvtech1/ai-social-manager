// Real browser + real editor HTTP handlers: the full-screen editor (#/editor/<id>) mounts its six steps, saves
// caption and sound changes to the draft without rendering, keeps the step, guards Apply on a scheduled video,
// and lays out on a phone. Isolated data, no worker/scheduler/cloud.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import {freshDb,settingsFor} from './helpers.js';
import {createContentItem,addVersion,currentVersion} from '../src/content/store.js';
import {packageFromIdea} from '../src/scripting/template.js';
import {getIdea} from '../src/research/ideas.js';
import {createRouter,ok,fail,serveFile,send} from '../src/web/http.js';
import {registerEditor} from '../src/web/api-editor.js';
import {registerEditorResources} from '../src/web/api-editor-resources.js';
import {paths} from '../src/config.js';
import {launchBrowser,locateBrowser} from '../src/media/cdp.js';

const PAGE='<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';
// mounts the workspace on the fixture detail; window.remount() destroys and mounts it again (step memory check)
const FIXTURE="import {api,state} from '/js/lib.js';import {mountWorkspace} from '/js/views/editor-workspace.js';let ws=null;async function draw(){const f=await api('GET','/api/fixture');state.settings=f.settings;ws?.destroy();ws=await mountWorkspace(document.getElementById('view'),{id:f.detail.item.id,load:async()=>({d:(await api('GET','/api/fixture')).detail,jobs:[]})});window.editorReady=true;}window.remount=async()=>{window.editorReady=false;await draw();};draw().catch(e=>{window.editorError=e.message;});";

test('full-screen editor: seven steps, draft-only changes, step memory, Apply guard, phone layout',{skip:!locateBrowser(),timeout:120000},async(t)=>{
  const db=freshDb('editor-workspace'),settings=settingsFor(db,{production:{voice:{provider:'sapi'}}});
  const item=createContentItem(db,{title:'Workspace fixture',series:'ai-in-30',pillar:'tutorial'});
  const source=packageFromIdea(getIdea('token-basics'),settings);
  const scenes=['hook','context','explanation','takeaway','cta'].map((role,i)=>({...source.scenes[0],id:`p${i+1}`,role,narration:`Point ${i+1} shows a useful example.`,claimIds:[],delivery:undefined}));
  addVersion(db,item.id,{...source,scenes,claims:[],presenter:{mode:'none',assetId:null,focusY:0.4}},{createdBy:'test'});
  const router=createRouter();
  registerEditor(router,{db,getSettings:()=>settings});registerEditorResources(router,{db});
  // urls.video non-null so the full editor opens (C2: shell() shows no-render block when urls:null).
  // The no-render block is tested separately in 'editor workspace: no-render block'.
  const detail=()=>({item:db.get('SELECT * FROM content_items WHERE id=?',item.id),version:currentVersion(db,item.id),versions:db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC',item.id),render:null,urls:{video:'/v.mp4'}});
  router.get('/api/fixture',(req,res)=>ok(res,{detail:detail(),settings}));
  router.get('/api/content/:id/preview',(req,res)=>ok(res,{preview:null,job:null}));
  router.get('/api/content/:id/hooks',(req,res)=>ok(res,[]));
  const server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      const match=router.match(req.method,url.pathname);
      if(match)return await match.handler(req,res,match.params,url);
      if(url.pathname==='/')return send(res,200,PAGE,{'content-type':'text/html; charset=utf-8'});
      if(url.pathname==='/fixture.js')return send(res,200,FIXTURE,{'content-type':'text/javascript; charset=utf-8'});
      const file=path.resolve(paths.public,`.${url.pathname}`);
      if(!file.startsWith(paths.public+path.sep))return send(res,404,'not found');
      return serveFile(req,res,file,paths.public);
    }catch(err){fail(res,err);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const browser=await launchBrowser({width:1440,height:1000});t.after(()=>browser.close());
  const cdp=browser.cdp;
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const evalJs=async(expression)=>{const r=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);if(r.exceptionDetails)throw new Error(r.exceptionDetails.text+': '+r.exceptionDetails.exception?.description);return r.result.value;};
  const wait=async(expression)=>{for(let i=0;i<100;i++){if(await evalJs(expression))return;await new Promise(r=>setTimeout(r,100));}throw new Error(`Browser condition timed out: ${expression}; ${await evalJs('window.editorError??document.body.innerText.slice(0,400)')}`);};
  const draft=()=>evalJs(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>j.data??j)`);
  await cdp.send('Page.enable',{},sessionId);
  await cdp.send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`},sessionId);
  await wait('window.editorReady');

  // 1. seven steps (cut, captions, hook, sounds, cover, export, effects); Cut is the Edit room
  assert.equal(await evalJs('document.querySelectorAll(".ew-steps [data-step]").length'),7);
  assert.equal(await evalJs('document.querySelector(".ew-steps .active").dataset.step'),'cut');
  await wait('document.querySelectorAll("[data-scene]").length===5');
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".ew-preview")).display'),'none');
  assert.match(await evalJs('document.querySelector(".ew-count").textContent'),/Step 1 of 7/);

  // 2. Captions: a change goes to the draft only — no render job, no new version, Apply becomes possible
  await evalJs('document.querySelector("[data-ew-next]").click()');
  await wait('document.querySelector("[data-cap-layout]")');
  assert.equal(await evalJs('document.querySelectorAll("[data-cap-hl]").length'),5,'five highlight styles for readable chunks');
  await evalJs('{const r=document.querySelector("[data-cap-hl][value=highlighter]");r.checked=true;r.dispatchEvent(new Event("change"))}');
  await wait('!document.querySelector("[data-ew-apply]").disabled');
  assert.equal((await draft()).project.package.editSettings.captions.highlightStyle,'highlighter');
  await wait('document.querySelector("[data-cap-layout][value=kinetic-word]")&&!document.querySelector(".ew-controls").disabled');
  await evalJs('{const r=document.querySelector("[data-cap-layout][value=kinetic-word]");r.checked=true;r.dispatchEvent(new Event("change"))}');
  await wait(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>(j.data??j).project.package.editSettings.captions.style==='kinetic')`);
  assert.deepEqual((await draft()).project.package.editSettings.captions.kinetic,{variant:'word'});
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n,0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n,1);

  // 3. keyboard: arrow down moves to Hook; the step is remembered across a remount
  await evalJs('document.querySelector("#ew-tab-captions").focus();document.querySelector(".ew-steps").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}))');
  await wait('document.querySelector(".ew-steps .active").dataset.step==="hook"');
  await wait('document.querySelector(".ew-panel").textContent.includes("No hook options")');
  // the hook card is real markup, never its escaped source shown as text (28 Oct bug: hooksCard returns a string)
  assert.equal(await evalJs('Boolean(document.querySelector(".ew-panel .ew-step-card .empty, .ew-panel .ew-step-card .hooks-card"))'),true);
  assert.doesNotMatch(await evalJs('document.querySelector(".ew-panel").textContent'),/<div|class=/);
  await evalJs('window.remount()');
  await wait('window.editorReady&&document.querySelector(".ew-steps .active")?.dataset.step==="hook"');

  // 4. Sounds: effects saved to the draft, still no render
  await evalJs('document.querySelector("#ew-tab-sounds").click()');
  await wait('document.querySelector("[data-audio-save]")');
  await evalJs('document.querySelector("[data-sfx]").checked=true;document.querySelector("[data-audio-save]").click()');
  await wait(`fetch('/api/content/${item.id}/editor').then(r=>r.json()).then(j=>(j.data??j).project.package.editSettings?.sfx?.enabled===true)`);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n,0);

  // 5. Cover without a render explains itself; Export of an unapproved video points to approval
  await evalJs('document.querySelector("#ew-tab-cover").click()');
  await wait('document.querySelector(".ew-panel").textContent.includes("Render the video first")');
  await evalJs('document.querySelector("#ew-tab-export").click()');
  await wait('document.querySelector(".ew-panel").textContent.includes("Approve the video")');
  // Export is now step 6 of 7 — "Next" leads to Effects (step 7), so it is NOT hidden here.
  // "Next" is hidden only on the last step (Effects).
  await evalJs('document.querySelector("#ew-tab-effects").click()');
  await wait('document.querySelector(".ew-steps .active").dataset.step==="effects"');
  assert.equal(await evalJs('document.querySelector("[data-ew-next]").hidden'),true);

  // 6. a scheduled video: banner, and the first Apply click only asks — no new version
  db.run("UPDATE content_items SET state='scheduled' WHERE id=?",item.id);
  await evalJs('window.remount()');
  await wait('window.editorReady&&document.querySelector(".ew-guard")');
  await wait('!document.querySelector("[data-ew-apply]").disabled');
  await evalJs('document.querySelector("[data-ew-apply]").click()');
  assert.match(await evalJs('document.querySelector("[data-ew-apply]").textContent'),/schedule hatega/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n,1);

  // 7. phone: the steps become a scrolling bar on top and the page does not scroll sideways
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
  await evalJs('window.remount()');
  await wait('window.editorReady');
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".ew-steps")).flexDirection'),'row');
  assert.ok(await evalJs('document.documentElement.scrollWidth<=window.innerWidth+1'),'no sideways page scroll at 390 px');
});

test('editor workspace: no-render block shown when urls:null',{skip:!locateBrowser(),timeout:60000},async(t)=>{
  const db=freshDb('editor-workspace-norender');
  const settings=settingsFor(db,{production:{voice:{provider:'sapi'}}});
  const item=createContentItem(db,{title:'No Render Fixture',series:'ai-in-30',pillar:'tutorial'});
  const source=packageFromIdea(getIdea('token-basics'),settings);
  const scenes=['hook','context','explanation','takeaway','cta'].map((role,i)=>({...source.scenes[0],id:`p${i+1}`,role,narration:`Point ${i+1}.`,claimIds:[],delivery:undefined}));
  addVersion(db,item.id,{...source,scenes,claims:[],presenter:{mode:'none',assetId:null,focusY:0.4}},{createdBy:'test'});
  const router=createRouter();
  registerEditor(router,{db,getSettings:()=>settings});registerEditorResources(router,{db});
  // urls:null — real API shape when no render exists (api-content.js withUrls returns urls:null when no render row)
  const detail=()=>({item:db.get('SELECT * FROM content_items WHERE id=?',item.id),version:currentVersion(db,item.id),versions:db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC',item.id),render:null,urls:null});
  router.get('/api/fixture',(req,res)=>ok(res,{detail:detail(),settings}));
  const server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      const match=router.match(req.method,url.pathname);
      if(match)return await match.handler(req,res,match.params,url);
      if(url.pathname==='/')return send(res,200,PAGE,{'content-type':'text/html; charset=utf-8'});
      if(url.pathname==='/fixture.js')return send(res,200,FIXTURE,{'content-type':'text/javascript; charset=utf-8'});
      const file=path.resolve(paths.public,`.${url.pathname}`);
      if(!file.startsWith(paths.public+path.sep))return send(res,404,'not found');
      return serveFile(req,res,file,paths.public);
    }catch(err){fail(res,err);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const browser=await launchBrowser({width:1440,height:1000});t.after(()=>browser.close());
  const cdp=browser.cdp;
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const evalJs=async(expression)=>{const r=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);if(r.exceptionDetails)throw new Error(r.exceptionDetails.text+': '+r.exceptionDetails.exception?.description);return r.result.value;};
  const wait=async(expression)=>{for(let i=0;i<100;i++){if(await evalJs(expression))return;await new Promise(r=>setTimeout(r,100));}throw new Error(`Browser condition timed out: ${expression}; ${await evalJs('window.editorError??document.body.innerText.slice(0,400)')}`);};
  await cdp.send('Page.enable',{},sessionId);
  await cdp.send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`},sessionId);
  await wait('window.editorReady');
  // no-render block: no steps bar, "Make the full video first." message, link back to video page
  assert.equal(await evalJs('document.querySelectorAll(".ew-steps").length'),0,'full editor steps bar must not render');
  assert.ok(await evalJs('Boolean(document.querySelector(".ew-no-render-block"))'),'no-render block must be visible');
  assert.match(await evalJs('document.querySelector(".ew-no-render-block p").textContent'),/Make the full video first/);
  assert.match(await evalJs('document.querySelector(".ew-no-render-block a").getAttribute("href")'),new RegExp(`#/studio/${item.id}`));
});
