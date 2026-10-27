import {api,html} from '../lib.js';

export function timelineTracks({segments,cues,music,sfx,timings,measured,waveformAssetId}) {
  const total=segments.at(-1)?.end??0;
  const block=(start,end,label,kind)=>html`<button class="edit-track-event" data-event-start="${start}" data-event-end="${end}" data-event-kind="${kind}" type="button" title="${label}: ${start.toFixed(2)}–${end.toFixed(2)}s">${label}</button>`;
  const lane=(label,contents)=>html`<div class="edit-track-row"><strong class="small">${label}</strong><div class="edit-track-lane" data-track-duration="${total}">${contents}</div></div>`;
  const overlays=measured?(timings?.movingWindows??[]).flatMap(w=>Array.isArray(w)&&Number.isFinite(w[0])&&Number.isFinite(w[1])?[{start:w[0],end:w[1]}]:Number.isFinite(w.start)&&Number.isFinite(w.end)?[w]:[]):[];
  const events=measured?(timings?.visualEvents??[]):[];
  return html`<div class="edit-extra-tracks" aria-label="Audio, captions and visual timing">
    ${lane('Voice',block(0,total,measured?'Applied narration':'Narration estimate','voice'))}
    ${cues.length?lane('Captions',cues.map((q,i)=>block(q.start,q.end,`${i+1}. ${q.text}`,'caption'))):''}
    ${music.enabled&&!music.mute?lane('Music',block(0,total,'Music · auto ducked','music')):''}
    ${overlays.length?lane('Visuals',overlays.map(w=>block(w.start,w.end,'Visual','overlay'))):''}
    ${sfx.enabled&&!sfx.mute&&events.length?lane('Events',events.map(t=>block(t,Math.min(total,t+0.18),'Effect','sfx'))):''}
    ${waveformAssetId?html`<button class="btn sm" data-load-waveform="${waveformAssetId}" type="button">Load source waveform</button><canvas class="edit-waveform" data-editor-waveform width="600" height="60" hidden aria-label="Source waveform; click to seek the applied video"></canvas><p class="help" data-waveform-note>Waveform uses the applied source clock. Draft edits appear after Apply.</p>`:''}
  </div>`;
}

export function wireTimelineTracks(el,video,{measured,current=()=>true}) {
  const seek=time=>{if(video&&Number.isFinite(video.duration)){video.pause();video.currentTime=Math.max(0,Math.min(video.duration,time));}};
  for(const lane of el.querySelectorAll('[data-track-duration]')){
    const total=Number(lane.dataset.trackDuration)||1;
    lane.querySelectorAll('[data-event-start]').forEach(node=>{
      const start=Number(node.dataset.eventStart),end=Number(node.dataset.eventEnd);
      node.style.left=`${100*start/total}%`;node.style.width=`${Math.max(0.3,100*(end-start)/total)}%`;
      node.onclick=()=>seek(start);
    });
  }
  let disposed=false;
  const button=el.querySelector('[data-load-waveform]'),canvas=el.querySelector('[data-editor-waveform]'),note=el.querySelector('[data-waveform-note]');
  let peaks=[],sourceDuration=0;
  const draw=()=>{
    if(!canvas||!peaks.length)return;
    canvas.width=Math.max(1,canvas.clientWidth||600);
    const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
    ctx.clearRect(0,0,w,h);ctx.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#6944e9';
    peaks.forEach((peak,i)=>{const height=Math.max(1,peak*(h-4));ctx.fillRect(i*w/peaks.length,(h-height)/2,Math.max(1,w/peaks.length),height);});
    if(measured&&video&&sourceDuration>0){ctx.fillStyle='#f54b62';ctx.fillRect(w*video.currentTime/sourceDuration,0,2,h);}
  };
  if(button)button.onclick=async()=>{
    button.disabled=true;
    try{const data=await api('GET',`/api/assets/${encodeURIComponent(button.dataset.loadWaveform)}/waveform`);if(disposed||!current())return;peaks=data.peaks;sourceDuration=data.duration;canvas.hidden=false;draw();note.textContent=measured?'Source waveform. Click to seek the applied video.':'Source waveform for reference; apply the draft before matching its new timing.';}catch(err){if(!disposed&&current())note.textContent=err.message;}finally{if(!disposed&&current())button.disabled=false;}
  };
  if(canvas)canvas.onclick=event=>{if(measured)seek(event.offsetX/Math.max(1,canvas.clientWidth)*sourceDuration);};
  video?.addEventListener('timeupdate',draw);window.addEventListener('resize',draw);
  return ()=>{disposed=true;video?.removeEventListener('timeupdate',draw);window.removeEventListener('resize',draw);};
}
