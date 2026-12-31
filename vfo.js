'use strict';
// Shaft turns are the sole tuning coordinate. Round only the receiver readout.
const TRAVEL=70, VISIBLE_TURNS=8;
function turnsAt(b,hz){return (hz-b.lo)*TRAVEL/(b.hi-b.lo)}
function carrierAt(b,turns){return b.lo+Math.round(turns*(b.hi-b.lo)/TRAVEL)}
function bindTuning(el,rotary,read,change) {
 let drag=null;
 el.addEventListener('pointerdown',e=>{
   if(drag||e.button!==0||e.isPrimary===false)return;
   e.preventDefault();
   const r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
   const x=e.clientX-cx,y=e.clientY-cy;
   el.setPointerCapture(e.pointerId);
   drag={id:e.pointerId,x,y,cx,cy,w:el.clientWidth||r.width,edge:rotary&&Math.hypot(x,y)>r.width*.23,axis:null,band:read().band};
 });
 function move(e){
   const d=drag;
   if(!d||d.id!==e.pointerId)return;
   if(d.band!==read().band){drag=null;return}
   const x=e.clientX-d.cx,y=e.clientY-d.cy;
   let delta;
   if(!rotary)delta=(d.x-x)*VISIBLE_TURNS/d.w;
   else if(d.edge){
     if(Math.min(Math.hypot(x,y),Math.hypot(d.x,d.y))<d.w*.12){d.x=x;d.y=y;return}
     delta=Math.atan2(d.x*y-d.y*x,d.x*x+d.y*y)/(2*Math.PI);
   }else{
     if(!d.axis){
       if(Math.hypot(x-d.x,y-d.y)<2)return;
       d.axis=Math.abs(x-d.x)>Math.abs(y-d.y)?'x':'y';
     }
     delta=(d.axis==='x'?x-d.x:d.y-y)/(Math.PI*d.w);
   }
   d.x=x;d.y=y;
   if(delta)change(read().position+delta);
 }
 el.addEventListener('pointermove',e=>{
   const samples=e.getCoalescedEvents?.();
   if(samples?.length)for(const sample of samples)move(sample);
   else move(e);
 });
 for(const type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(drag?.id===e.pointerId)drag=null});
}
