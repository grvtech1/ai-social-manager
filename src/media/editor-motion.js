import {invalid} from '../core/errors.js';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function ease(value,type='linear') {
  const t=clamp(value,0,1);
  if(type==='ease-in')return t*t;
  if(type==='ease-out')return 1-(1-t)*(1-t);
  if(type==='ease-in-out')return t*t*(3-2*t);
  return t;
}
export function motionControlAt(control,t,duration) {
  const base={x:control?.x??0.5,y:control?.y??0.5,scale:control?.scale??1,opacity:control?.opacity??1};
  const keys=control?.keyframes??[];
  if(keys.some((k,i)=>!Number.isFinite(k.at)||k.at<0||k.at>duration||i>0&&k.at<=keys[i-1].at))throw invalid('Motion keyframes must be ordered inside this scene');
  let from={at:0,...base};
  for(const key of keys){
    const to={...from,...key};
    if(t<key.at){const amount=ease((t-from.at)/(key.at-from.at),key.easing);return Object.fromEntries(['x','y','scale','opacity'].map((name)=>[name,from[name]+(to[name]-from[name])*amount]));}
    from=to;
  }
  return Object.fromEntries(['x','y','scale','opacity'].map((name)=>[name,from[name]]));
}
// Only the drawn motion card body moves. Source chips, captions and presenter stay outside this group.
export function controlledMotionSvg(body,control,t,duration,area) {
  if(!control)return body;
  const c=motionControlAt(control,t,duration);
  const cx=area.x+area.w/2,cy=area.y+area.h/2;
  const dx=(c.x-0.5)*area.w,dy=(c.y-0.5)*area.h;
  const number=(n)=>Number(n.toFixed(5));
  return `<defs><clipPath id="editor-motion-safe"><rect x="${area.x}" y="${area.y}" width="${area.w}" height="${area.h}"/></clipPath></defs><g clip-path="url(#editor-motion-safe)"><g opacity="${number(c.opacity)}" transform="translate(${number(cx+dx)} ${number(cy+dy)}) scale(${number(c.scale)}) translate(${number(-cx)} ${number(-cy)})">${body}</g></g>`;
}
