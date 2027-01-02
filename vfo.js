'use strict';
// The only source of preset frequencies and colours, for tuning and the dial.
// SOTA: customary centres of activity. IOTA: recommended meeting frequencies,
// except on 40 m, where 7025 kHz is a reference point of our own.
const PRESETS=[
  {id:'qrp',mark:'#b5251a'},
  {id:'qrs',mark:'#2c7a4b'},
  {id:'sota',mark:'ivory',edge:'#3a2812'},
  {id:'iota',mark:'#2a5fc0'} // amber light turns this into a muted sea blue
];
const BANDS=[
  {id:'80',lo:3500000,hi:3570000,qrp:3560000,qrs:3555000,sota:3558000,iota:3530000},
  {id:'40',lo:7000000,hi:7040000,qrp:7030000,qrs:7035000,sota:7032000,iota:7025000},
  {id:'30',lo:10100000,hi:10130000,qrp:10116000,qrs:10125000,sota:10118000,iota:10115000},
  {id:'20',lo:14000000,hi:14070000,qrp:14060000,qrs:14055000,sota:14062000,iota:14040000}
];
// Shaft turns are the sole tuning coordinate. Round only the receiver readout.
const TRAVEL=70;
function turnsAt(b,hz){return (hz-b.lo)*TRAVEL/(b.hi-b.lo)}
function offsetHz(b,turns){return turns*(b.hi-b.lo)/TRAVEL}
function carrierAt(b,turns){return b.lo+Math.round(offsetHz(b,turns))}
function bindTuning(el,read,change,axes=(x,y)=>({x,y})) {
 let drag=null;
 el.addEventListener('pointerdown',e=>{
   if(drag||e.button!==0||e.isPrimary===false)return;
   e.preventDefault();
   const r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
   const {x,y}=axes(e.clientX-cx,e.clientY-cy);
   el.setPointerCapture(e.pointerId);
   drag={id:e.pointerId,x,y,cx,cy,w:r.width||el.clientWidth,edge:Math.hypot(x,y)>r.width*.23,axis:null,band:read().band};
 });
 function move(e){
   const d=drag;
   if(!d||d.id!==e.pointerId)return;
   if(d.band!==read().band){drag=null;return}
   const {x,y}=axes(e.clientX-d.cx,e.clientY-d.cy);
   let delta;
   if(d.edge){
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
 return ()=>{drag=null};
}
