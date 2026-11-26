import {html} from '../lib.js';
export function canvasControls(scene,hasVideo){return hasVideo?html`<div class="edit-canvas-tools"><button class="btn sm" data-canvas-mode="caption" type="button">Position caption</button><button class="btn sm" data-canvas-mode="off" type="button">Hide guides</button></div><p class="help">Drag the caption guide to save its position. Apply updates the video; the renderer keeps measured faces and platform edges clear.</p>`:'';}
export function wireCanvasControls(el,{draft,scene,command,mode='off',onMode=null}){
  const screen=el.querySelector('.edit-screen'),video=screen?.querySelector('video');
  if(!video)return ()=>{};
  const handle=document.createElement('button');handle.type='button';handle.className='edit-canvas-handle';handle.hidden=true;handle.textContent='Drag caption guide';handle.setAttribute('aria-label','Caption position guide');screen.appendChild(handle);
  let target=mode,active=null;
  const state=()=>draft.project.package.editSettings?.captions?.position??{x:0.5,y:0.76};
  const bounds=()=>{const b=screen.getBoundingClientRect(),v=video.getBoundingClientRect();const ratio=video.videoWidth&&video.videoHeight?video.videoWidth/video.videoHeight:9/16;const w=Math.min(v.width,v.height*ratio),h=w/ratio;return {x:v.left-b.left+(v.width-w)/2,y:v.top-b.top+(v.height-h)/2,w,h,left:b.left,top:b.top};};
  function position(point){const b=bounds();handle.style.width=`${Math.min(150,b.w*0.6)}px`;handle.style.height=target==='motion'?`${Math.min(160,b.h*0.3)}px`:'46px';handle.style.left=`${b.x+point.x*b.w}px`;handle.style.top=`${b.y+point.y*b.h}px`;handle.style.transform=target==='motion'?'translate(-50%,-50%)':'translate(-50%,-100%)';}
  const showTarget=(next)=>{target=next;onMode?.(next);handle.hidden=target==='off';handle.dataset.target=target;handle.textContent=target==='motion'?'Drag card guide':'Drag caption guide';if(target!=='off')position(state());};
  const choose=(event)=>showTarget(event.currentTarget.dataset.canvasMode);
  if(target!=='off')showTarget(target);
  el.querySelectorAll('[data-canvas-mode]').forEach(b=>b.addEventListener('click',choose));
  const xy=(event)=>{const b=bounds();return {x:Math.max(0,Math.min(1,(event.clientX-b.left-b.x)/b.w)),y:Math.max(0,Math.min(1,(event.clientY-b.top-b.y)/b.h))};};
  handle.addEventListener('pointerdown',(event)=>{active=event.pointerId;handle.setPointerCapture(active);video.pause();event.preventDefault();});
  handle.addEventListener('pointermove',(event)=>{if(active===event.pointerId)position(xy(event));});
  handle.addEventListener('pointerup',(event)=>{if(active!==event.pointerId)return;active=null;const point=xy(event);command({type:'caption.position',...point,scale:state().scale??1});});
  handle.addEventListener('keydown',(event)=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();const point={...state()};point.x=Math.max(0,Math.min(1,point.x+(event.key==='ArrowLeft'?-0.01:event.key==='ArrowRight'?0.01:0)));point.y=Math.max(0,Math.min(1,point.y+(event.key==='ArrowUp'?-0.01:event.key==='ArrowDown'?0.01:0)));command({type:'caption.position',...point,scale:point.scale??1});});
  handle.addEventListener('pointercancel',()=>{active=null;position(state());});
  const resize=()=>{if(target!=='off')position(state());};window.addEventListener('resize',resize);
  return ()=>window.removeEventListener('resize',resize);
}
