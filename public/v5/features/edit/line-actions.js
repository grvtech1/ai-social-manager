// Local auditions use a separate media element. The section preview and its job are untouched.
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';

// The audition's file is let go (no src, no loading) so a closed preview does not keep a download or a decoder busy.
const release=video=>{if(video.getAttribute('src')){video.removeAttribute('src');video.load();}};

export function createAudition(video) {
  let serial=0, end=null, frame=0, done=null;
  // `done(true)` when the take reached its end, `done(false)` when it was stopped or replaced: a chain waits on it.
  const settle=finished=>{const cb=done;done=null;end=null;if(frame)globalThis.cancelAnimationFrame?.(frame);frame=0;video.pause();cb?.(finished);};
  const stop=()=>{serial++;settle(false);};
  const cancel=()=>{stop();release(video);};
  const reached=()=>video.currentTime>=end||video.ended===true;
  const tick=()=>{frame=0;if(end===null)return;if(reached()){settle(true);return;}if(!video.paused&&globalThis.requestAnimationFrame)frame=globalThis.requestAnimationFrame(tick);};
  return {
    cancel,
    tick(){if(end!==null && reached()) settle(true);},
    async play(candidate,onDone) {
      stop();
      const token=serial;
      if (!Number.isFinite(candidate.start) || !Number.isFinite(candidate.end) ||
          candidate.start<0 || candidate.end<=candidate.start ||
          !Number.isFinite(video.duration) || candidate.end>video.duration+.05) throw Error('This take is not ready to play.');
      video.volume=1;video.muted=false;video.playbackRate=1;
      video.currentTime=candidate.start;end=candidate.end;done=onDone??null;
      try { await video.play(); if(token!==serial && end===null) video.pause(); else if(token===serial)tick(); }
      catch(error){if(token===serial){done=null;cancel();}throw error;}
    }
  };
}

// The tools of the chosen sentence (the dock draws them under it): no picker, no heading. Close preview shows only while there is something to close.
export function lineActionsView({lines=[],lineId='',candidates=[],suggestions=[],history=[],busy=false,locked=false,message='',open=false}) {
  const off=busy||locked;
  const showing=open||candidates.length>0||suggestions.length>0;
  return html`<section class="eacts" aria-label="Sentence tools">
    <div><button class="btn sm" type="button" data-line-action="compare"${off?' disabled':''}>Compare takes</button>
    <button class="btn sm" type="button" data-line-action="suggest"${off?' disabled':''}>Suggest cuts</button>${showing?html`
    <button class="btn sm" type="button" data-line-action="cancel">Close preview</button>`:''}</div>
    ${candidates.length===2?html`<div><button type="button" class="btn sm" data-line-action="playBoth"${off?' disabled':''}>Listen to both</button></div>`:''}
    ${candidates.map((c,i)=>html`<div><p>Take ${i+1}${c.current?' (current)':''} · ${c.start.toFixed(2)}–${c.end.toFixed(2)} s</p><p>${c.text}</p>
      <button type="button" class="btn sm" data-line-action="play" data-choice="${c.id}"${off?' disabled':''}>Listen</button>
      <button type="button" class="btn sm" data-line-action="lock" data-choice="${c.id}"${off?' disabled':''}>Use this take</button></div>`)}
    ${suggestions.map(p=>html`<div><p>Cut “${p.text}” (${p.why})</p><button class="btn sm" type="button" data-line-action="apply" data-choice="${p.id}"${off?' disabled':''}>Accept</button>
      <button class="btn sm" type="button" data-line-action="decline" data-choice="${p.id}">Decline</button></div>`)}
    ${history.map(p=>html`<button type="button" class="btn sm" data-line-action="undo" data-choice="${p.id}"${off?' disabled':''} >Undo suggested cut “${p.text ?? 'Selected words'}”</button>`)}
    <p role="status">${message}</p>
  </section>`;
}

// Only a supplied local media URL may reach the audition player. An abort supersedes every pending seek.
export function loadAudition(video,url,signal) {
  if(!ownFile(url)) return Promise.reject(Error('This take has no local preview.'));
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(Error('Preview cancelled.'));return;}
    let timer;
    const cleanup=()=>{clearTimeout(timer);video.removeEventListener('loadedmetadata',ready);video.removeEventListener('error',failed);signal.removeEventListener('abort',cancel);};
    const ready=()=>{cleanup();resolve();};
    const failed=()=>{cleanup();release(video);reject(Error('This take could not be played.'));};
    const cancel=()=>{cleanup();release(video);reject(Error('Preview cancelled.'));};
    video.addEventListener('loadedmetadata',ready);
    video.addEventListener('error',failed);
    signal.addEventListener('abort',cancel,{once:true});
    timer=setTimeout(failed,15000);
    try{video.src=url;video.load();}catch(error){cleanup();reject(error);}
  });
}
