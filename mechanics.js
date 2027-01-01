'use strict';
// Fetch the mechanical samples up front. Unlock audio only on a user gesture.
const mechanics=(()=>{
  function sample(name){
    const data=fetch('assets/'+name+'.wav')
      .then(res=>res.ok?res.arrayBuffer():null).catch(()=>null);
    const decoded=new WeakMap();
    return ctx=>{
      if(!decoded.has(ctx)){
        const buffer=data.then(bytes=>bytes&&ctx.state!=='closed'
          ?ctx.decodeAudioData(bytes.slice(0)):null).catch(()=>null);
        decoded.set(ctx,buffer);
      }
      return decoded.get(ctx);
    };
  }
  const toggle=sample('toggle'),detent=sample('detent'),motor=sample('motor');
  let running=null;

  // A preset can be interrupted by hand, switched to the other stop, or
  // cancelled while the first sample is still being decoded.
  function brake(){
    const job=running;
    running=null;
    if(!job?.source||job.ctx.state==='closed')return;
    const t=job.ctx.currentTime;
    job.cut.gain.setTargetAtTime(0,t,.006);
    job.source.stop(t+.03);
  }
  async function spin(rx,duration,ramp){
    brake();
    const ctx=rx.ctx,output=rx.gain;
    if(!ctx||!output)return;
    const job={ctx};
    running=job;
    const started=ctx.currentTime;
    const buffer=await motor(ctx);
    if(!buffer||running!==job||rx.ctx!==ctx||ctx.state==='closed')return;
    const t=ctx.currentTime,remaining=started+duration-t;
    if(remaining<.06)return;
    const rise=Math.min(ramp,remaining*.45),end=t+remaining;
    const src=job.source=ctx.createBufferSource();
    const level=ctx.createGain(),cut=job.cut=ctx.createGain();
    src.buffer=buffer;
    src.loop=true;
    src.playbackRate.setValueAtTime(.64,t);
    src.playbackRate.linearRampToValueAtTime(1,t+rise);
    src.playbackRate.setValueAtTime(1,end-rise);
    src.playbackRate.linearRampToValueAtTime(.58,end);
    // About -46 dBFS at the receiver's normal listening level.
    level.gain.setValueAtTime(0,t);
    level.gain.linearRampToValueAtTime(.11,t+rise*.66);
    level.gain.setValueAtTime(.11,end-rise*.66);
    level.gain.linearRampToValueAtTime(0,end);
    src.connect(level);
    level.connect(cut);
    cut.connect(output);
    src.onended=()=>{
      if(running===job)running=null;
      src.disconnect();level.disconnect();cut.disconnect();
    };
    src.start(t);
    // Also end on the audio clock if the browser suspends animation frames.
    src.stop(end+.01);
  }

  // Switch sounds have a short-lived output of their own. They work before
  // the first power-on and keep playing when the receiver closes its context.
  let local=null;
  function releaseLocal(){
    const bus=local;
    if(!bus)return;
    local=null;
    clearTimeout(bus.timer);
    if(bus.ctx.state!=='closed')bus.ctx.close().catch(()=>{});
    bus.rx.releasePlayback(bus);
  }
  function controls(rx){
    if(local?.ctx.state==='closed')releaseLocal();
    if(!local){
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)return null;
      const bus={rx,active:0};
      rx.requestPlayback(bus);
      try{bus.ctx=new Audio()}
      catch{rx.releasePlayback(bus);return null}
      local=bus;
    }
    // A suspended context or failed download might never fire "ended".
    clearTimeout(local.timer);
    local.timer=setTimeout(releaseLocal,2500);
    if(local.ctx.state!=='running')local.ctx.resume().catch(()=>{});
    return local;
  }
  async function click(rx,load,rate,volume){
    const bus=controls(rx);
    if(!bus)return;
    const {ctx}=bus;
    bus.active++;
    function finish(){
      if(bus!==local||--bus.active)return;
      clearTimeout(bus.timer);
      // Leave enough time for the last samples to reach the speaker.
      bus.timer=setTimeout(releaseLocal,180);
    }
    try{
      const buffer=await load(ctx);
      if(!buffer||bus!==local||ctx.state==='closed'){finish();return}
      const src=ctx.createBufferSource(),level=ctx.createGain();
      src.buffer=buffer;
      src.playbackRate.value=rate;
      level.gain.value=volume;
      src.connect(level);
      level.connect(ctx.destination);
      src.onended=()=>{src.disconnect();level.disconnect();finish()};
      src.start();
    }catch{finish()}
  }
  // Missing sound effects must never interrupt the radio.
  return {
    brake,releaseLocal,
    spin:(...args)=>spin(...args).catch(()=>{}),
    power:(rx,on)=>click(rx,toggle,on?1:.84,.16).catch(()=>{}),
    band:(rx,direction)=>click(rx,detent,direction>0?1.025:.975,.145).catch(()=>{})
  };
})();
