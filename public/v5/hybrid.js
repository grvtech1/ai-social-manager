import { api } from '../v2/core/dom.js';
import { html } from './core/html.js';
import { createRouter } from './core/router.js';
import { ROUTES } from './core/routes.js';
import { SPRITE } from './ui/icons.js';
import { installPressGuard } from './core/press-guard.js';

installPressGuard(document);
document.body.insertAdjacentHTML('afterbegin',SPRITE);
const view = document.querySelector('#view');
const nav = document.querySelector('#top');
const csrf = document.querySelector('meta[name=csrf-token]').content;
document.querySelector('#connection').innerHTML = String(html`<b>AI PopUp</b><span>Cloud trial · Shared samples reset on restart</span>
<form action="/logout" method="post"><input type="hidden" name="csrf" value="${csrf}"><button class="btn sm">Sign out</button></form>`);
const links = [['home','Home'],['videos','My videos'],['calendar','Calendar'],['pictures','Carousel'],['results','Results']];
function bar(name) {
  nav.innerHTML = String(html`<nav aria-label="Workspace">${links.map(([key,label])=>html`<a class="btn sm" aria-current="${key===name?'page':'false'}" href="#/${key}">${label}</a>`)}
    <a class="btn sm" href="/planner">Quick planner</a></nav>`);
}
const page = (v,body) => { v.innerHTML=String(html`<section class="bridge">${body}</section>`);v.removeAttribute('aria-busy'); };
async function home(v) {
  const items = await api('GET','/api/content');
  page(v,html`<h1>Choose a video</h1><p>Try an opening, set captions and make a card preview on your laptop. Personal files, AI services and posting stay off.</p>
  <div class="projects">${items.map(item=>html`<article><small>Sample · ${item.language}</small><h2>${item.title}</h2>
    <a class="btn k" href="#/script/${item.id}">Script</a>
    <a class="btn" href="#/make/${item.id}">Make</a>
    <a class="btn" href="#/preview/${item.id}">Edit &amp; preview</a></article>`)}</div>`);
}
const states={idle:'',busy:'Another preview is in progress.',waiting:'Waiting for the laptop…',running:'Making the preview on your laptop…',
  expired:'Connection lost. Check the laptop before trying again.',changed:'The script changed. Request a fresh preview.',
  failed:'The preview could not be made. Check the laptop window.',saved:'Saved on the laptop in AI-PopUp-Previews.'};
async function preview(v,{rest:[id]}) {
  const base='/api/content/'+encodeURIComponent(id);
  const info=await api('GET',base);
  let draft=await api('GET',base+'/editor');
  let status, busy=false, alive=true, sequence=0;
  page(v,html`<a href="#/script/${id}">Back to script</a><h1>${info.item.title}</h1>
    <p>Card preview with a synthetic Windows voice. Planned footage and 3D shots are not included. The file stays on the laptop.</p>
    <section class="controls"></section><p role="status"></p><button class="btn k" id="render-local" disabled>Make preview on laptop</button>`);
  const panel=v.querySelector('.controls'), message=v.querySelector('[role=status]'), render=v.querySelector('#render-local');
  function controls(){
    const pkg=draft.project.package, ed=pkg.editSettings ?? {};
    const field=(label,type,key,values,selected)=>html`<label>${label}<select data-type="${type}" data-key="${key}">${values.map(value=>html`<option value="${value}"${value===selected?html` selected`:''}>${value}</option>`)}</select></label>`;
    panel.innerHTML=String(html`${field('Card style','style.set','cardStyle',['auto','neo','blue','pink'],pkg.cardStyle ?? 'auto')}
      ${field('Captions','captions.set','style',['chunk','kinetic'],ed.captions?.style ?? 'chunk')}
      ${field('Sound effects','sfx.set','enabled',['On','Off'],ed.sfx?.enabled===false?'Off':'On')}
      <div><button class="btn sm" data-step="undo"${draft.canUndo?'':html` disabled`}>Undo</button>
      <button class="btn sm" data-step="redo"${draft.canRedo?'':html` disabled`}>Redo</button></div>`);
  }
  async function refresh(){
    if(!alive || busy)return;
    const n=++sequence;
    try{
      const s=await api('GET',base+'/preview');
      if(!alive || busy || sequence!==n)return;
      status=s;
      const changed=s.revision!==draft.baseVersionId+'.'+draft.rev || s.conflict;
      const connection=s.online?'Laptop connected. ':s.state==='saved'?'':s.state==='running'?'Laptop disconnected. Check the output folder. ':'Laptop offline. Start the worker for a preview. ';
      message.textContent=changed?'Edits changed. Reload this page.':connection+(s.stale?'Previous preview is out of date.':states[s.state]);
      render.disabled=changed || !s.online || ['waiting','running','busy'].includes(s.state);
    }catch{render.disabled=true;message.textContent='Connection lost. Reload to reconnect.';}
  }
  async function change(step,command){
    if(busy)return;
    busy=true;render.disabled=true;panel.inert=true;
    try{
      if(step==='render')await api('POST',base+'/preview',{revision:status.revision});
      else draft=await api('POST',base+'/editor/'+step,{rev:draft.rev,command});
      controls();busy=false;await refresh();
    }catch(err){controls();message.textContent=err.message;clearInterval(timer);}
    finally{busy=false;panel.inert=false;}
  }
  panel.onchange=({target:t})=>change('command',{type:t.dataset.type,[t.dataset.key]:t.dataset.key==='enabled'?t.value==='On':t.value});
  panel.onclick=({target:t})=>{if(t.dataset.step) change(t.dataset.step);};
  render.onclick=()=>change('render');
  controls();
  const timer=setInterval(refresh,3000);
  await refresh();
  return ()=>{alive=false;clearInterval(timer);};
}
function localOnly(v){
  page(v,html`<h1>Available on your laptop</h1><p>This tool needs the full local app. No files or accounts are connected here.</p><a class="btn" href="#/home">Back to videos</a>`);
}
const local=async()=>({mount:localOnly});
const routes=Object.fromEntries(Object.keys(ROUTES).map(key=>[key,local]));
for (const key of ['script','videos','results','calendar','pictures','make','review']) routes[key]=ROUTES[key];
routes.home=async()=>({mount:home});
routes.preview=routes.edit=async()=>({mount:preview});
createRouter({routes,view,onOpening:bar,onShown(name){
  const id=location.hash.split('/')[2]?.split('?')[0];
  if(['script','make','review'].includes(name)&&/^cnt_\w+$/.test(id)) {
    nav.querySelector('nav').insertAdjacentHTML('beforeend',String(html`<a class="btn k sm" href="#/preview/${id}">Edit &amp; preview</a>`));
  }
}});
