/* Heritage CW · Native KiwiSDR external API client.
 * Protocol fields verified against jks-prv/kiwiclient (independent JS implementation).
 * External API endpoint, not the browser-only path. One explicit user-initiated channel.
 */
(() => {
'use strict';
const RECEIVERS=[
  {origin:'wss://kiwi.770net.de:8073',name:'DL0HC',country:'Německo'},
  {origin:'wss://kiwisdr.dl0hgn.ipv64.net',name:'DL0HGN/DQ1V',country:'Německo'},
  {origin:'wss://altstetten01.kiwisdr.ch',name:'HB9HEH',country:'Švýcarsko'}
];
// Test links select a starting slot only. They never supply a host or power up.
const requested=window.location?new URLSearchParams(window.location.search).get('rx'):null;
const FIRST_RX=requested==='2'?1:requested==='3'?2:0;
const TRY_NEXT=new Set(['too_busy','down','exclusive_use','monitor','no_api','wb_only']);
const CW_PITCH=750;
// Kiwi can send a refusal before an empty WebSocket close frame. The
// receiver's decision always wins over transport-level recovery.
const TERMINAL_MESSAGES=new Map([
  ['too_busy','{rx} nemá volný kanál pro SCHURZ. Zkus to později.'],
  ['exclusive_use','{rx} je vyhrazený pro jiný provoz.'],
  ['monitor','{rx} teď nemá volný kanál pro příjem.'],
  ['down','{rx} je momentálně mimo provoz.'],
  ['inactivity_timeout','{rx} ukončil příjem kvůli nečinnosti.'],
  ['ip_limit','Byl vyčerpán časový limit příjmu na {rx}.'],
  ['kick_by_admin','Správce {rx} ukončil příjem.'],
  ['no_api','{rx} nepovolil externí přístup.'],
  ['wb_only','{rx} teď nepodporuje příjem CW.'],
  ['password_timeout','Vypršel čas pro přihlášení k {rx}.'],
  ['redirect','{rx} požaduje přesměrování na jiný přijímač.'],
  ['camp_disconnect','{rx} ukončil sdílený příjem.'],
  ['no_reopen_retry','{rx} ukončil spojení. Zkus to později.']
]);
function tuneCommand(hz,width) {
  // The UI displays the received carrier (RF passband center). Kiwi's native
  // frequency command expects the BFO/zero-beat reference, offset by CW pitch.
  return 'SET mod=cw low_cut='+Math.round(CW_PITCH-width/2)+' high_cut='+Math.round(CW_PITCH+width/2)+' freq='+((hz-CW_PITCH)/1000).toFixed(3);
}
function decodeAudio(packet) {
  if(!(packet instanceof ArrayBuffer) || packet.byteLength<=10) return null;
  const bytes=new Uint8Array(packet);
  if(bytes[0]!==83||bytes[1]!==78||bytes[2]!==68) return null;
  // Reject compressed or stereo frames, including initial frames before server acknowledges uncompressed PCM.
  if((bytes[3]&0x18)!==0||(packet.byteLength-10)%2!==0) return null;
  const dv=new DataView(packet), samples=new Float32Array((packet.byteLength-10)/2);
  const littleEndian=(bytes[3]&0x80)!==0;
  for(let i=0;i<samples.length;i++) samples[i]=dv.getInt16(10+2*i,littleEndian)/32768;
  return {samples,rssi:dv.getUint16(8,false)/10-127,seq:dv.getUint32(4,true)};
}
function messageFields(packet) {
  if(typeof packet==='string') return packet.startsWith('MSG ')?packet.slice(4).split(/\s+/):[];
  if(!(packet instanceof ArrayBuffer)||packet.byteLength<4)return [];
  const b=new Uint8Array(packet);
  if(b[0]!==77||b[1]!==83||b[2]!==71)return [];
  return new TextDecoder().decode(b.subarray(4)).split(/\s+/);
}
// Four-point cubic interpolation. Keep two samples of lookahead across PCM
// packets instead of extrapolating at the last sample of every packet.
function makeResampler(outputRate) {
  let a,b,c,phase=0;
  return function resample(input,inputRate) {
    const out=new Float32Array(Math.ceil(input.length*outputRate/inputRate)+1);
    let n=0;
    for(const d of input){
      if(b===undefined){b=d;continue;}
      if(c===undefined){c=d;a=2*b-c;continue;}
      // One input interval spans outputRate units. Advance by the actual
      // receiver rate for each output sample, carrying the fractional phase.
      while(phase<outputRate){
        const t=phase/outputRate;
        out[n++]=b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
        phase+=inputRate;
      }
      phase-=outputRate;
      a=b;b=c;c=d;
    }
    return out.subarray(0,n);
  };
}
const FADE=64;
// Fade from the audio that was due next into the audio that replaces it.
function join(from,to) {
  const out=to.slice(),n=Math.min(FADE,from.length,out.length);
  for(let i=0;i<n;i++){const w=(i+1)/(n+1);out[i]=from[i]*(1-w)+to[i]*w;}
  return out;
}
// Shorten a packet by 20 to 52 samples without changing the pitch. Cut where
// the waveform best matches itself, which for a CW tone is a whole period.
function shorten(x) {
  let best=-2,at=0,drop=0;
  for(let p=40;p+52+FADE<=x.length;p+=96){
    for(let d=20;d<=52;d++){
      let xy=0,xx=1e-12,yy=1e-12;
      for(let i=0;i<FADE;i++){const a=x[p+i],b=x[p+d+i];xy+=a*b;xx+=a*a;yy+=b*b;}
      const match=xy/Math.sqrt(xx*yy);
      if(match>best){best=match;at=p;drop=d;}
    }
  }
  if(!drop)return x;
  const out=new Float32Array(x.length-drop);
  out.set(x.subarray(0,at));
  out.set(join(x.subarray(at,at+FADE),x.subarray(at+drop)),at);
  return out;
}

class KiwiReceiver {
  constructor(callbacks={}) {
    this.onState=callbacks.onState||(()=>{});
    this.onMeter=callbacks.onMeter||(()=>{});
    this.receiverIndex=FIRST_RX;
    this.state='idle'; this.ws=null;this.ctx=null;this.gain=null;this.sources=new Set();
    this.playbackSession=null;
    this.playbackUsers=new Set();
    this.hz=14060000; this.width=250; this.volume=.55;this.rate=0;this.nextFrame=0;this.resample=null;
    this.leads=[];this.draining=false;this.skipped=null;
    this.keepalive=null;this.watchdog=null;this.retuneTimer=null;this.lastFrame=0;this.startAt=0;this.ignoreUntil=0;this.configured=false;this.lastTuneAt=0;this.lastMeterAt=0;
  }
  get receiver(){return RECEIVERS[this.receiverIndex];}
  emit(state,detail=''){this.state=state;this.onState(state,detail);}
  send(command){if(this.ws?.readyState===WebSocket.OPEN)this.ws.send(command);}
  // Controls and RF use independent contexts but share one iOS audio session.
  // Change the category before opening either context. An OFF click may outlive RF.
  requestPlayback(owner=this){
    this.playbackUsers.add(owner);
    if(this.playbackSession)return;
    try {
      const session=window.navigator?.audioSession;
      if(!session)return;
      const previous=session.type;
      if(previous==='playback'||typeof previous!=='string')return;
      session.type='playback';
      this.playbackSession={session,previous};
    } catch { /* Audio Session is optional. Keep the existing Web Audio path. */ }
  }
  releasePlayback(owner=this){
    this.playbackUsers.delete(owner);
    if(this.playbackUsers.size)return;
    const saved=this.playbackSession;
    this.playbackSession=null;
    if(!saved)return;
    try {
      if(saved.session.type==='playback')saved.session.type=saved.previous;
    } catch { /* A closing page may no longer have an active audio session. */ }
  }
  async start(hz,width) {
    if(this.state==='connecting'||this.state==='live')return;
    this.receiverIndex=FIRST_RX;
    this.hz=hz;this.width=width;this.emit('connecting','Otevírám audio kanál · '+this.receiver.name+'…');
    let context=null;
    try {
      // Create/resume synchronously from the user's tap for iOS autoplay restrictions.
      const AudioContext=window.AudioContext||window.webkitAudioContext;
      if(!AudioContext)throw new Error('Tento prohlížeč nepodporuje Web Audio.');
      this.requestPlayback();
      const ctx=new AudioContext();this.ctx=context=ctx;
      this.gain=ctx.createGain();this.gain.gain.value=this.volume;this.gain.connect(ctx.destination);
      // Some browsers leave resume() pending forever. stop() clears this timer,
      // and the context check below discards a late result.
      this.openTimer=setTimeout(()=>{
        if(this.ctx===ctx)this.stop('error','Zvuk se nepodařilo spustit. Zapni přijímač znovu.');
      },5000);
      await ctx.resume();
      if(this.ctx!==ctx||this.state!=='connecting'){try{await ctx.close()}catch{}return;}
      clearTimeout(this.openTimer);this.openTimer=null;
      this.retried=false;
      this.connect();
    } catch(e) {if(this.ctx===context)this.stop('error',e?.message||'Zvuk nelze spustit.');}
  }
  resumeAudio(){
    const ctx=this.ctx;
    if(ctx&&(ctx.state==='suspended'||ctx.state==='interrupted'))ctx.resume().catch(()=>{});
  }
  nextReceiver(reason){
    if(!this.ctx)return;
    if(this.receiverIndex+1>=RECEIVERS.length){
      this.stop('error','Žádný z vybraných přijímačů není dostupný. '+reason);
      return;
    }
    // Move forward only. OFF/new ON is the only way back to the first site.
    this.disconnect();
    this.receiverIndex++;
    this.retried=false;
    const {name,country}=this.receiver;
    this.emit('connecting','Připojuji '+name+' · '+country+'…');
    this.connect();
  }
  recover(reason){
    // One retry per interruption, including a close before the first sample.
    // Keep the tap-authorized audio context and the latest tuning across it.
    const ctx=this.ctx;
    if(!ctx||!this.ws)return;
    if(this.retried){this.nextReceiver(reason);return;}
    this.retried=true;
    this.disconnect();
    this.emit('connecting','Obnovuji příjem · '+this.receiver.name+'…');
    const deadline=Date.now()+30000;
    const retry=()=>{
      this.retryTimer=null;
      if(this.state!=='connecting'||this.ctx!==ctx||this.ws)return;
      if(window.navigator?.onLine===false){
        const remaining=deadline-Date.now();
        if(remaining<=0){this.stop('error','Chybí připojení k síti. Po návratu signálu přijímač znovu zapni.');return;}
        this.retryTimer=setTimeout(retry,Math.min(1000,remaining));
        return;
      }
      this.resumeAudio();
      this.connect();
    };
    this.retryTimer=setTimeout(retry,1500);
  }
  connect(){
      this.pausedAt=0;
      this.nextFrame=0;this.resample=null;this.rate=0;this.configured=false;this.lastFrame=0;this.startAt=Date.now();this.ignoreUntil=0;this.lastTuneAt=0;this.lastMeterAt=0;
      // Use native external API path; do not identify as the Kiwi web frontend.
      const {origin,name}=this.receiver;
      let ws;
      try{ws=new WebSocket(origin+'/'+Math.floor(Date.now()/1000)+'/SND');}
      catch{this.nextReceiver('Spojení s '+name+' se nepodařilo otevřít.');return;}
      this.ws=ws;ws.binaryType='arraybuffer';
      ws.onopen=()=>{
        if(this.ws!==ws)return;
        // A slow socket handshake must not use up the first-audio timeout.
        this.startAt=Date.now();
        this.send('SET auth t=kiwi p=');
        if(!this.retried)this.emit('connecting','Připojeno k '+name+', čekám na zvuk…');
      };
      ws.onmessage=e=>{if(this.ws===ws)this.receive(e.data);};
      ws.onerror=()=>{if(this.ws===ws)this.recover('Spojení s '+name+' se nezdařilo. Zkontroluj síť nebo to zkus později.');};
      ws.onclose=e=>{if(this.ws!==ws)return;
        // 1005 means the close frame carried no status, even when wasClean is true.
        if([1001,1005,1006,1011,1012,1013].includes(e.code)){
          this.recover('Spojení s '+name+' se přerušilo. Zkus přijímač znovu zapnout.');
        }else if(e.code===1008)this.stop('error',name+' ukončil spojení ('+e.code+').');
      // Any other close: do not knock again here, try the next site.
      else this.nextReceiver(name+' ukončil spojení ('+e.code+').');
      };
      this.keepalive=setInterval(()=>this.send('SET keepalive'),1000);
      this.watchdog=setInterval(()=>{
        const now=Date.now();
        if(this.ws!==ws)return;
        if(this.ctx?.state==='suspended'||this.ctx?.state==='interrupted'){
          if(!this.pausedAt){this.pausedAt=now;this.resumeAudio();}
          if(now-this.pausedAt>12000)this.stop('idle','Přehrávání bylo pozastaveno prohlížečem. Zapni příjem znovu.');
          return;
        }
        if(this.pausedAt){this.pausedAt=0;this.startAt=now;if(this.lastFrame)this.lastFrame=now;}
        // A silent site with a backup gets 6 s and no second try. The last site,
        // or a phone without network, keeps the longer wait and the retry.
        const skip=this.receiverIndex+1<RECEIVERS.length&&window.navigator?.onLine!==false;
        if(!this.lastFrame&&now-this.startAt>=(skip?6000:12000)){
          const reason=ws.readyState===WebSocket.OPEN
            ?'Z '+name+' nepřišel zvuk. Zkus přijímač zapnout později.'
            :'Spojení s '+name+' se nepodařilo navázat. Zkus to později.';
          if(skip)this.nextReceiver(reason);else this.recover(reason);
          return;
        }
        if(this.lastFrame&&now-this.lastFrame>8000)this.recover('Příjem z '+name+' se přerušil. Zkus to později.');
      },1000);
  }
  receive(packet) {
    const fields=messageFields(packet);
    if(fields.length){
      // An explicit session limit wins even if a packet also reports busy.
      const terminal=fields.map(f=>f.split('=',1)[0]).filter(k=>TERMINAL_MESSAGES.has(k));
      if(terminal.length){
        const key=terminal.find(k=>!TRY_NEXT.has(k))||terminal[0];
        const reason=TERMINAL_MESSAGES.get(key).replace('{rx}',this.receiver.name);
        if(TRY_NEXT.has(key))this.nextReceiver(reason);
        else this.stop('error',reason);
        return;
      }
      for(const field of fields){
        const i=field.indexOf('='), key=i<0?field:field.slice(0,i),val=i<0?'':field.slice(i+1);
        if(key==='badp'&&val!=='0'){
          // A site that wants a password or refuses this client is no use now.
          this.nextReceiver(this.receiver.name+' teď nepustil SCHURZ dovnitř (kód '+val+').');
          return;
        }
        if(key==='audio_rate'&&Number(val)>0)this.send('SET AR OK in='+Math.round(Number(val))+' out='+Math.round(this.ctx?.sampleRate||44100));
        if(key==='sample_rate'){
          const rate=Number(val);if(!Number.isFinite(rate)||rate<8000||rate>96000)continue;
          this.rate=rate;
          if(!this.configured){
            this.configured=true;
            this.send('SET squelch=0 max=0');
            this.send('SET genattn=0');
            this.send('SET gen=0 mix=-1');
            this.send(tuneCommand(this.hz,this.width));
            this.lastTuneAt=Date.now();
            this.send('SET agc=1 hang=0 thresh=-100 slope=6 decay=1000 manGain=50');
            this.send('SET compression=0');
            this.send('SET ident_user=SCHURZ-OK1JDV');
            this.send('SET keepalive');
            // Discard the receiver's stale audio frames left from its previous channel.
            this.ignoreUntil=Date.now()+150;
          }
        }
        if(key==='freq_offset'&&Number(val)!==0){this.nextReceiver(this.receiver.name+' má nepodporovaný frekvenční offset.');return;}
      }
      return;
    }
    const a=decodeAudio(packet);
    if(!a||!this.configured||!this.rate||!this.ctx||!this.gain||Date.now()<this.ignoreUntil)return;
    const ctx=this.ctx;if(ctx.state!=='running')return;
    const now=ctx.currentTime,rate=ctx.sampleRate;
    this.lastFrame=Date.now();
    if(this.state!=='live')this.liveSince=this.lastFrame;
    if(this.lastFrame-this.liveSince>=30000)this.retried=false;
    // Keep one output sample clock until a real discontinuity, even on retune.
    if(!this.resample||this.nextFrame<(now+.006)*rate){
      this.nextFrame=Math.round((now+.22)*rate);
      this.resample=makeResampler(rate);
      this.leads=[];this.draining=false;this.skipped=null;this.leadSince=now;
    }
    const input=this.catchUp(a.samples,now,this.nextFrame/rate-now);
    if(!input)return;
    const samples=this.resample(input,this.rate);
    if(!samples.length)return;
    const buf=ctx.createBuffer(1,samples.length,rate);
    buf.copyToChannel(samples,0);
    const src=ctx.createBufferSource();src.buffer=buf;src.connect(this.gain);this.sources.add(src);
    src.onended=()=>{this.sources.delete(src);try{src.disconnect()}catch{}};
    src.start(this.nextFrame/rate);this.nextFrame+=samples.length;
    if(Date.now()-this.lastMeterAt>=150){this.lastMeterAt=Date.now();this.onMeter(a.rssi);}
    if(this.state!=='live')this.emit('live','Živý příjem · '+this.receiver.name+' · '+this.receiver.country);
  }
  // A network stall followed by a burst leaves extra audio in the queue, and
  // the delay would stay until power-off. Remove it a few milliseconds at a time.
  catchUp(samples,now,lead) {
    // Far behind: play what is queued, skip once, then continue near live.
    if(lead>(this.skipped?.6:1.1)){
      this.skipped??=samples.slice(0,FADE);
      return null;
    }
    if(this.skipped){
      samples=join(this.skipped,samples);
      this.skipped=null;this.leads=[];this.leadSince=now;
    }
    // The smallest lead of the last 5 s is what this connection never needed.
    this.leads.push({now,lead});
    while(this.leads[0].now<now-5)this.leads.shift();
    const spare=Math.min(...this.leads.map(l=>l.lead));
    if(now-this.leadSince<5||spare<=.225)this.draining=false;
    else if(spare>.27)this.draining=true;
    if(!this.draining)return samples;
    const out=shorten(samples),cut=(samples.length-out.length)/this.rate;
    for(const l of this.leads)l.lead-=cut;
    return out;
  }
  retune(hz,width) {
    if(hz===this.hz&&width===this.width)return;
    this.hz=hz;this.width=width;
    if(!this.configured)return;
    // Throttle tuning to 10 commands/s, always send the latest selected value.
    // Do NOT flush PCM or mute audio on tuning: that caused repeated dropouts.
    if(this.retuneTimer!==null)return;
    const commit=()=>{
      this.retuneTimer=null;
      if(!this.configured)return;
      this.lastTuneAt=Date.now();
      this.send(tuneCommand(this.hz,this.width));
    };
    const delay=Math.max(0,100-(Date.now()-this.lastTuneAt));
    if(delay===0)commit();else this.retuneTimer=setTimeout(commit,delay);
  }
  setVolume(value){this.volume=Math.max(0,Math.min(1,Number(value)));if(this.gain&&this.ctx)this.gain.gain.setTargetAtTime(this.volume,this.ctx.currentTime,.015);}
  flush(){for(const src of this.sources){try{src.stop();src.disconnect()}catch{}}this.sources.clear();this.nextFrame=0;this.resample=null;this.leads=[];this.draining=false;this.skipped=null;}
  disconnect() {
    clearTimeout(this.openTimer);this.openTimer=null;
    clearTimeout(this.retryTimer);this.retryTimer=null;this.configured=false;
    clearInterval(this.keepalive);clearInterval(this.watchdog);clearTimeout(this.retuneTimer);this.retuneTimer=null;
    const ws=this.ws;this.ws=null;if(ws){ws.onclose=null;ws.onerror=null;ws.onmessage=null;try{ws.close(1000,'RX stopped')}catch{}}
    this.flush();
  }
  stop(state='idle',detail='Příjem vypnutý.') {
    this.disconnect();
    const ctx=this.ctx;this.ctx=null;this.gain=null;if(ctx)try{ctx.close().catch(()=>{})}catch{}
    this.releasePlayback();
    this.rate=0;this.configured=false;this.lastFrame=0;this.onMeter(null);this.emit(state,detail);
  }
}
window.KiwiReceiver=KiwiReceiver;
// Pure protocol helpers exposed for deterministic, offline tests.
window.HeritageKiwiProtocol={decodeAudio,messageFields,tuneCommand,makeResampler,shorten};
})();
