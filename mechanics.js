'use strict';
// Dry, quiet mechanical sounds. Neither effect sends commands to the SDR.
// Fetch the two short samples up front, but unlock audio only on a user gesture.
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
  const motor=sample('motor'),detent=sample('detent');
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

  // With the receiver off the lever is still a physical control. Allow a
  // single short click, without opening a network channel or changing the
  // phone's playback session. Dispose of the temporary context promptly.
  let local=null,release;
  function releaseLocal(){
    clearTimeout(release);
    const ctx=local;
    local=null;
    if(ctx&&ctx.state!=='closed')ctx.close().catch(()=>{});
  }
  async function click(rx,direction){
    let ctx=rx.ctx,output=rx.gain;
    if(!ctx){
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)return;
      if(!local||local.state==='closed')local=new Audio();
      ctx=local;
      output=ctx.destination;
      clearTimeout(release);
      release=setTimeout(releaseLocal,650);
      if(ctx.state!=='running')ctx.resume().catch(()=>{});
    }
    const buffer=await detent(ctx);
    if(!buffer||ctx.state==='closed'||(ctx!==rx.ctx&&ctx!==local))return;
    const src=ctx.createBufferSource(),level=ctx.createGain();
    src.buffer=buffer;
    src.playbackRate.value=direction>0?1.025:.975;
    level.gain.value=ctx===local ? .077 : .14;
    src.connect(level);
    level.connect(output);
    src.onended=()=>{src.disconnect();level.disconnect()};
    src.start();
  }
  // An unavailable or unsupported sample must never interrupt tuning.
  return {
    brake,releaseLocal,
    spin:(...args)=>spin(...args).catch(()=>{}),
    click:(...args)=>click(...args).catch(()=>{})
  };
})();
