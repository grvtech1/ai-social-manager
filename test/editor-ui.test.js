// Real browser + real editor HTTP handlers, isolated data, no worker/scheduler/cloud.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

test('real editor saves, undoes, reopens and applies at desktop and phone widths without gesture renders',{skip:!locateBrowser(),timeout:120000},async(t)=>{
  const db=freshDb('editor-ui'),settings=settingsFor(db,{production:{voice:{provider:'sapi'}}});
  const item=createContentItem(db,{title:'Browser editing fixture',series:'ai-in-30',pillar:'tutorial'});
  const source=packageFromIdea(getIdea('token-basics'),settings);
  const scenes=['hook','context','explanation','takeaway','cta'].map((role,i)=>({...source.scenes[0],id:`p${i+1}`,role,narration:`Point ${i+1} shows a useful example.`,claimIds:[],delivery:undefined}));
  const v=addVersion(db,item.id,{...source,scenes,claims:[],presenter:{mode:'none',assetId:null,focusY:0.4}},{createdBy:'test'});
  const router=createRouter();
  registerEditor(router,{db,getSettings:()=>settings});registerEditorResources(router,{db});
  const detail=()=>({item,version:currentVersion(db,item.id),versions:db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC',item.id),render:null,urls:null});
  router.get('/api/fixture',(req,res)=>ok(res,{detail:detail(),settings}));
  router.get('/api/content/:id/preview',(req,res)=>ok(res,{preview:null,job:null}));
  let server;
  server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      const match=router.match(req.method,url.pathname);
      if(match)return await match.handler(req,res,match.params,url);
      if(url.pathname==='/')return send(res,200,'<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"></head><body><main id="editor" class="card"></main><div id="modal-root"></div><div id="toasts" role="status"></div><script type="module" src="/fixture.js"></script></body></html>',{'Content-Type':'text/html'});
      if(url.pathname==='/fixture.js')return send(res,200,"import {api,state} from '/js/lib.js';import {mountEditRoom} from '/js/views/studio-editroom.js';async function draw(){const f=await api('GET','/api/fixture');state.settings=f.settings;await mountEditRoom(document.querySelector('#editor'),f.detail,draw);window.editorReady=true;}draw().catch(e=>{window.editorError=e.stack;});",{'Content-Type':'text/javascript'});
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
  const wait=async(expression)=>{for(let i=0;i<100;i++){if(await evalJs(expression))return;await new Promise(r=>setTimeout(r,100));}throw new Error(`Browser condition timed out: ${expression}; ${await evalJs('window.editorError??document.body.innerText')}`);};
  await cdp.send('Page.enable',{},sessionId);
  await cdp.send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`},sessionId);
  await wait('window.editorReady');
  assert.equal(await evalJs('document.querySelectorAll("[data-scene]").length'),5);
  await evalJs('document.querySelector("[data-scene=p3]").click();document.querySelector("[data-move=\\"-1\\"]").click()');
  await wait('!document.querySelector("[data-undo]").disabled');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n,0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n,1);
  await evalJs('document.querySelector("[data-undo]").click()');
  await wait('!document.querySelector("[data-redo]").disabled');
  await evalJs('document.querySelector("[data-redo]").click()');
  await wait('!document.querySelector("[data-apply]").disabled');
  const before=db.get('SELECT rev FROM edit_drafts WHERE content_id=?',item.id).rev;
  await cdp.send('Page.reload',{},sessionId);await wait('window.editorReady');
  assert.equal(db.get('SELECT rev FROM edit_drafts WHERE content_id=?',item.id).rev,before);
  assert.equal(await evalJs('document.querySelectorAll("[data-scene]")[1].dataset.scene'),'p3');
  // The import dialog must bind uploads to the current content item, not a string's missing .id.
  await evalJs('document.querySelector("[data-view=media]").click();document.querySelector("[data-upload]").click()');
  await wait('Boolean(document.querySelector("#upload"))');
  const imported=await evalJs(`(async()=>{const original=window.fetch;let target=null;window.fetch=async(url,options)=>{if(String(url).startsWith('/api/assets?')){target=String(url);return new Response(JSON.stringify({ok:true,data:{id:'fixture_upload'},error:null}),{headers:{'Content-Type':'application/json'}});}return original(url,options);};const form=document.querySelector('#upload');const data=new DataTransfer();data.items.add(new File(['fake image'],'fixture.png',{type:'image/png'}));form.querySelector('[name=kind]').value='generated_image';form.querySelector('[name=file]').files=data.files;form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));for(let i=0;i<50&&!target;i++)await new Promise(r=>setTimeout(r,20));window.fetch=original;return target;})()`);
  assert.equal(new URL(imported,'http://127.0.0.1').searchParams.get('content_id'),item.id);
  await wait('!document.querySelector("#upload")');
  // A cancelled Reset preserves autosaved work; an accepted Reset is explicit and queues nothing.
  const resetRev=db.get('SELECT rev FROM edit_drafts WHERE content_id=?',item.id).rev;
  await evalJs(`window.resetCalls=0;window.confirmCalls=0;window.beforeResetFetch=window.fetch;window.fetch=(url,options)=>{if(String(url).endsWith('/editor/reset')&&options?.method==='POST')window.resetCalls++;return window.beforeResetFetch(url,options);};window.confirm=()=>{window.confirmCalls++;return false;};document.querySelector('[data-reset]').click();`);
  assert.equal(await evalJs('window.confirmCalls'),1);
  assert.equal(await evalJs('window.resetCalls'),0);
  assert.equal(db.get('SELECT rev FROM edit_drafts WHERE content_id=?',item.id).rev,resetRev);
  await evalJs('window.confirm=()=>{window.confirmCalls++;return true;};document.querySelector("[data-reset]").click()');
  await wait('document.querySelector("[data-apply]").disabled && document.body.innerText.includes("Applied")');
  assert.equal(await evalJs('window.confirmCalls'),2);
  assert.equal(await evalJs('window.resetCalls'),1);
  await evalJs('window.fetch=window.beforeResetFetch');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n,0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n,1);
  await evalJs('document.querySelector("[data-view=story]").click();document.querySelector("[data-scene=p3]").click();document.querySelector("[data-move=\\"-1\\"]").click()');
  await wait('!document.querySelector("[data-apply]").disabled');
  // The raw source waveform cannot seek an edited render even when their version matches.
  const waveformCheck=await evalJs(`(async()=>{
    const {timelineTracks,wireTimelineTracks}=await import('/js/views/studio-editroom-tracks.js');
    const {mount}=await import('/js/lib.js');
    const host=document.createElement('div');document.body.append(host);
    mount(host,timelineTracks({segments:[{start:0,end:10}],cues:[],music:{},sfx:{},timings:{},measured:true,waveformAssetId:'raw_source'}));
    const player={duration:10,currentTime:4,pause(){}};
    const original=window.fetch;
    window.fetch=async(url,options)=>String(url).includes('/raw_source/waveform')?new Response(JSON.stringify({ok:true,data:{peaks:[0.2,0.9,0.1],duration:50}}),{headers:{'Content-Type':'application/json'}}):original(url,options);
    const cleanup=wireTimelineTracks(host,player,{measured:true});host.querySelector('[data-load-waveform]').click();
    for(let i=0;i<50&&host.querySelector('canvas').hidden;i++)await new Promise(r=>setTimeout(r,20));
    const canvas=host.querySelector('canvas');canvas.dispatchEvent(new MouseEvent('click',{clientX:200,bubbles:true}));
    const result={loaded:!canvas.hidden,time:player.currentTime,note:host.querySelector('[data-waveform-note]').textContent};
    cleanup();host.remove();window.fetch=original;return result;
  })()`);
  assert.equal(waveformCheck.loaded,true);
  assert.equal(waveformCheck.time,4);
  assert.match(waveformCheck.note,/clock may differ/);
  const evidence=process.env.ASM_UI_EVIDENCE_DIR??path.join(paths.tmp,'editor-ui');fs.mkdirSync(evidence,{recursive:true});
  for(const width of [1440,390]){
    await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<600},sessionId);
    await new Promise(r=>setTimeout(r,100));
    assert.ok(await evalJs('document.documentElement.scrollWidth<=window.innerWidth+1'),'Editor must not overflow viewport');
    const png=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},sessionId);
    fs.writeFileSync(path.join(evidence,`editor-${width}.png`),Buffer.from(png.data,'base64'));
  }
  await evalJs('document.querySelector("[data-apply]").click()');
  await wait('document.querySelector("[data-apply]").disabled && document.body.innerText.includes("Applied")');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n,2);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='content.preview'").n,1);
  assert.notEqual(currentVersion(db,item.id).id,v.id);
});
