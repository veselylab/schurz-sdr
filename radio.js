'use strict';
const BANDS=[{id:'80',lo:3500000,hi:3570000,q:3560000,s:3555000},{id:'40',lo:7000000,hi:7040000,q:7030000,s:7035000},{id:'30',lo:10100000,hi:10130000,q:10116000,s:10125000},{id:'20',lo:14000000,hi:14070000,q:14060000,s:14055000}];
const STORAGE='heritage-cw-v1';
const clamp=(n,l,h)=>Math.max(l,Math.min(h,n));
function readState(){try{return JSON.parse(localStorage.getItem(STORAGE))||{}}catch{return {}}}
const step=1;
const saved=readState();
let band=BANDS.find(b=>b.id===saved.band)||BANDS[3];
const legacy=saved.memory?.[band.id];
let position=clamp(Number.isFinite(saved.turns)?saved.turns:
 turnsAt(band,Number.isFinite(legacy)?legacy:band.q),0,TRAVEL);
let hz=carrierAt(band,position);
let bw=[4,5].includes(saved.revision)&&BW.includes(saved.bw)?saved.bw:500;
let drive=null;
let preset=null;
function showPreset(){
 for(const id of ['qrp','qrs']) $(id).setAttribute('aria-pressed',String(preset===id));
}
// Name the receiver on the glass only when connecting takes noticeably long.
let waitTimer=null,waiting=false;
const rx=new KiwiReceiver({onState:(state,detail)=>{
 const status=$('rxdetail');
 if(state!=='connecting'){clearTimeout(waitTimer);waitTimer=null;waiting=false}
 else if(waitTimer===null)waitTimer=setTimeout(()=>{waiting=true;status.classList.remove('speech')},1500);
 const notice=state==='error'||waiting||detail.startsWith('Obnovuji příjem')||detail.includes('pozastaveno');
 status.classList.toggle('speech',!notice);
 status.textContent=detail;
 const active=state==='live'||state==='connecting';
 on=active;rig.classList.toggle('powered',active);scheduleDraw();
 $('qrp').disabled=$('qrs').disabled=!active;
 if(!active){stopDrive();preset=null;showPreset()}
 $('listen').setAttribute('aria-label',active?'STOP RX':'START RX');$('listen').setAttribute('aria-pressed',String(active));
}});
rx.setVolume(.55);
window.addEventListener('pointerdown',()=>rx.resumeAudio?.(),true);
window.addEventListener('keydown',()=>rx.resumeAudio?.(),true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)rx.resumeAudio?.()});
$('listen').onclick=()=>{
 const powerOn=rx.state!=='live'&&rx.state!=='connecting';
 // Unlock both paths inside the same tap. Disconnect the radio immediately on OFF.
 mechanics.power(rx,powerOn);
 if(powerOn)rx.start(hz,bw);
 else rx.stop();
};
window.addEventListener('pagehide',()=>{stopDrive();writeMemory();mechanics.releaseLocal();rx.stop()});
$('listen').addEventListener('click',writeMemory);

let persistTimer=null;
function writeMemory(){try{localStorage.setItem(STORAGE,JSON.stringify({revision:5,band:band.id,turns:position,bw}))}catch{}}
function persist(){if(persistTimer===null)persistTimer=setTimeout(()=>{persistTimer=null;writeMemory()},200)}
let held=null;
function selectBand(i){
 const next=BANDS[clamp(i,0,3)],slot=BANDS.indexOf(next);
 // The detent also clicks when the lever drops back into the same slot.
 if(next!==band||Math.abs(lp-slot)>.1)mechanics.band(rx,slot-BANDS.indexOf(band)||slot-lp);
 moveMask(slot,140);
 if(next===band)return;
 stopDrive();preset=null;band=next;hz=carrierAt(band,position);render();persist()
}
handle.addEventListener('pointerdown',e=>{
 if(held||e.button!==0||!e.isPrimary)return;
 e.preventDefault();
 stopDrive();
 handle.setPointerCapture(e.pointerId);
 mechanics.prime(rx);
 const pitch=LP*panelScale;
 moveMask(lp,0);
 held={id:e.pointerId,y:panelAxes(e.clientX,e.clientY).y,start:BANDS.indexOf(band),from:lp,pitch};
});
function sliderPosition(e){
 return clamp(held.from+(panelAxes(e.clientX,e.clientY).y-held.y)/held.pitch,0,3)
}
handle.addEventListener('pointermove',e=>{
 if(held?.id===e.pointerId)moveMask(sliderPosition(e),0)
});
function finishBand(e){
 if(!held || (e.type!=='blur' && held.id!==e.pointerId))return;
 const target=e.type==='pointerup'?Math.round(sliderPosition(e)):held.start;
 held=null;
 selectBand(target)
}
for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,finishBand);
window.addEventListener('blur',finishBand);
handle.onkeydown=e=>{
 if(held||!['ArrowUp','ArrowDown'].includes(e.key))return;
 e.preventDefault();selectBand(BANDS.indexOf(band)+(e.key==='ArrowUp'?-1:1))
};

// Filter selection works with the power off, just like the mechanical keys.
function showFilter(){
  keys.forEach((key,i)=>key.setAttribute('aria-pressed',String(BW[i]===bw)));
}
keys.forEach((key,i)=>key.addEventListener('click',()=>{
  bw=BW[i];
  showFilter();
  rx.retune(hz,bw);
  persist();
}));
function updateReading(){
  $('knob').setAttribute('aria-valuenow',hz);
  $('knob').setAttribute('aria-valuetext',(hz/1e6).toFixed(6)+' MHz');
}
function render(){
  const i=BANDS.indexOf(band);
  handle.setAttribute('aria-valuenow',3-i);
  handle.setAttribute('aria-valuetext',band.id+' m');
  $('knob').setAttribute('aria-valuemin',band.lo);
  $('knob').setAttribute('aria-valuemax',band.hi);
  updateReading();
  for(const [id,f] of [['qrp',band.q],['qrs',band.s]]){
    $(id).setAttribute('aria-label',id.toUpperCase()+' '+f/1000+' kHz');
  }
  showPreset();
  rx.retune(hz,bw);
  scheduleDraw();
}
// The knob, four dial strips and receiver follow one shaft, even in transit.
function stopDrive(){
 if(!drive)return;
 mechanics.brake();
 drive=null; preset=null; showPreset(); writeMemory()
}
function recall(id,target){
 if($(id).disabled||held||drive?.id===id)return;
 const end=turnsAt(band,target),distance=Math.abs(end-position);
 stopDrive();
 if(distance<1e-8||motion.matches){
   moveShaft(end,id);return
 }
 // Acceleration ramp, constant cruise, then symmetric braking to the stop.
 const speed=.75*Math.min(11,3.8+distance*.21);
 const duration=Math.max(.34,distance/speed+.26);
 drive={id,start:position,end,duration,ramp:Math.min(.26,duration/2),time:null};
 preset=id;showPreset();scheduleDraw()
}
function advanceDrive(now){
 const d=drive;
 if(d.time===null){
   d.time=now;
   mechanics.spin(rx,d.duration,d.ramp);
 }
 const t=(now-d.time)/1000, r=d.ramp, left=d.duration-t;
 if(left<=0){
   mechanics.brake();
   drive=null;moveShaft(d.end,d.id,true);writeMemory();return
 }
 const travel=t<r?t*t/(2*r):left<r?d.duration-r-left*left/(2*r):t-r/2;
 moveShaft(d.start+(d.end-d.start)*travel/(d.duration-r),d.id,true);
 scheduleDraw()
}
function tune(n){moveShaft(turnsAt(band,n))}
$('knob').addEventListener('pointerdown',e=>{if(e.isPrimary&&e.button===0)stopDrive()});
function moveShaft(turns,id=null,motor=false){
 if(!motor)stopDrive();
 position=clamp(turns,0,TRAVEL);
 if(!motor)scheduleDraw();
 persist();
 const next=carrierAt(band,position);
 if(next===hz&&!id)return;
 if(preset!==id){preset=id;showPreset()}
 if(next===hz)return;
 hz=next;
 updateReading();rx.retune(hz,bw)
}
$('qrp').onclick=()=>recall('qrp',band.q);$('qrs').onclick=()=>recall('qrs',band.s);
function key(e){let d=0;if(['ArrowLeft','ArrowDown'].includes(e.key))d=-step;else if(['ArrowRight','ArrowUp'].includes(e.key))d=step;else if(e.key==='PageUp')d=100;else if(e.key==='PageDown')d=-100;else if(e.key==='Home'){e.preventDefault();tune(band.lo);return}else if(e.key==='End'){e.preventDefault();tune(band.hi);return}else return;e.preventDefault();tune(hz+d)}
$('knob').addEventListener('keydown',key);
// A mouse notch is one step. Touchpads send many small deltas, so add them up.
let wheelSum=0;
$('knob').addEventListener('wheel',e=>{
 e.preventDefault();
 // Browsers turn Shift+wheel into horizontal scrolling.
 const delta=(e.deltaY||(e.shiftKey?e.deltaX:0))*(e.deltaMode?33:1);
 if(!delta)return;
 if(delta*wheelSum<0)wheelSum=0;
 wheelSum+=delta;
 if(Math.abs(wheelSum)<50)return;
 wheelSum=0;
 tune(hz-Math.sign(delta)*(e.shiftKey?100:10))
},{passive:false});
const tuningState=()=>({position,band});
const cancelVfoDrag=bindTuning($('knob'),tuningState,moveShaft,panelAxes);
function cancelPanelDrag(){
  cancelVfoDrag();
  if(held){
    held=null;
    moveMask(BANDS.indexOf(band),0);
  }
}

setupPanel();
showFilter();
render();
persist();
