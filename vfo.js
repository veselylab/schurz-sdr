'use strict';
function bindTuning(el,rotary,read,change,rotate=()=>{}) {
 let drag=null;
 const degrees=180/Math.PI;
 el.addEventListener('pointerdown',e=>{
   if(drag||e.button!==0||e.isPrimary===false)return;
   e.preventDefault();
   const r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
   const x=e.clientX-cx,y=e.clientY-cy;
   el.setPointerCapture(e.pointerId);
   drag={id:e.pointerId,x,y,cx,cy,w:r.width,edge:rotary&&Math.hypot(x,y)>r.width*.23,rest:0,axis:null,time:e.timeStamp,speed:null,unit:10,dir:0,band:read().band};
 });
 el.addEventListener('pointermove',e=>{
   const d=drag;
   if(!d||d.id!==e.pointerId)return;
   const {hz,band,step}=read();
   if(d.band!==band){drag=null;return}
   const x=e.clientX-d.cx,y=e.clientY-d.cy;
   let delta;
   if(!rotary)delta=(d.x-x)*8000/d.w/step;
   else if(d.edge){
     if(Math.min(Math.hypot(x,y),Math.hypot(d.x,d.y))<d.w*.12){d.x=x;d.y=y;d.time=e.timeStamp;d.speed=null;d.rest=0;return}
     delta=Math.atan2(d.x*y-d.y*x,d.x*x+d.y*y)*degrees/4;
   }else{
     if(!d.axis){
       if(Math.hypot(x-d.x,y-d.y)<3)return;
       d.axis=Math.abs(x-d.x)>Math.abs(y-d.y)?'x':'y';
     }
     delta=(d.axis==='x'?x-d.x:d.y-y)/5;
   }
   d.x=x;d.y=y;
   if(!delta)return;
   let unit=step;
   if(rotary){
     // Measure physical degrees per second, independent of the tuning ratio.
     const dt=Math.max(1,e.timeStamp-d.time),dir=Math.sign(delta);
     const speed=Math.abs(delta)*4000/dt;
     const reverse=d.dir!==0 && dir!==d.dir;
     if(reverse||dt>160){d.rest=0;d.unit=10;d.speed=null}
     const weight=1-Math.exp(-dt/55);
     d.speed=d.speed===null?speed:d.speed+(speed-d.speed)*weight;
     d.time=e.timeStamp;d.dir=dir;
     // Separate up/down thresholds keep a steady hand from toggling gears.
     if(d.speed>=(d.unit===100?205:260))unit=100;
     else if(d.speed>=(d.unit>=50?60:85))unit=50;
     d.unit=unit;
     if((hz<=band.lo&&dir<0)||(hz>=band.hi&&dir>0)){d.rest=0;return}
     rotate(delta*4);
   }
   d.rest+=delta;
   const n=Math.round(d.rest);
   d.rest-=n;
   const target=hz+n*unit;
   if(target<=band.lo&&delta<0||target>=band.hi&&delta>0)d.rest=0;
   if(n)change(target);
 });
 for(const type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(drag?.id===e.pointerId)drag=null});
}
