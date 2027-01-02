'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const IR=12001.135,OR=48000,N=512;

function load(){
  const timers=[],sockets=[];
  class WebSocket{
    static OPEN=1;
    constructor(url){this.url=url;this.readyState=1;sockets.push(this)}
    send(){} close(){}
  }
  const box={window:{},URLSearchParams,TextDecoder,ArrayBuffer,Uint8Array,Float32Array,DataView,WebSocket,
    setTimeout:f=>timers.push(f),clearTimeout:i=>{if(i)timers[i-1]=null},setInterval:()=>0,clearInterval(){}};
  vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','kiwi.js'),'utf8'),box);
  const rx=new box.window.KiwiReceiver(),blocks=[];
  rx.ctx={state:'running',currentTime:0,sampleRate:OR,close:async()=>{},
    createBuffer:(_,n)=>({data:new Float32Array(n),copyToChannel(s){this.data.set(s)}}),
    createBufferSource:()=>({connect(){},disconnect(){},stop(){},start(t){blocks.push({at:Math.round(t*OR),data:this.buffer.data})}})};
  rx.gain={};rx.state='connecting';
  return {rx,blocks,timers,sockets,run:()=>timers.splice(0).forEach(f=>f?.())};
}
function pcm(signal,k){
  const b=new ArrayBuffer(10+2*N),d=new DataView(b);
  [83,78,68,0].forEach((v,i)=>d.setUint8(i,v));
  for(let i=0;i<N;i++)d.setInt16(10+2*i,Math.round(20000*signal((k*N+i)/IR)));
  return b;
}
// Packets are due every N/IR seconds; stalls hold them back, then release a burst.
function play(signal,seconds,stalls=[]){
  const r=load(),{rx}=r;rx.rate=IR;rx.configured=true;
  const leads=[];
  for(let k=0;k*N/IR<seconds;k++){
    let t=k*N/IR;
    for(const [from,to] of stalls)if(t>=from&&t<to)t=to;
    rx.ctx.currentTime=t;
    rx.receive(pcm(signal,k));
    leads.push({t,lead:rx.nextFrame/OR-t});
  }
  const end=Math.max(...r.blocks.map(b=>b.at+b.data.length)),out=new Float32Array(end);
  for(const b of r.blocks)out.set(b.data,b.at);
  return {...r,leads,out,lead:t=>Math.min(...leads.filter(l=>l.t>=t&&l.t<t+1).map(l=>l.lead))};
}
const tone=t=>.5*Math.sin(2*Math.PI*750*t);
function pitch(x,from,to){ // mean frequency from rising zero crossings
  let first=0,last=0,n=0;
  for(let i=Math.round(from*OR);i<to*OR;i++)if(x[i-1]<0&&x[i]>=0){
    const z=i-x[i]/(x[i]-x[i-1]);
    if(!n)first=z;last=z;n++;
  }
  return (n-1)*OR/(last-first);
}
const STALL=[[10,10.9]];

test('a steady connection is passed through untouched',()=>{
  const r=play(tone,20);
  assert.ok(Math.abs(r.lead(18)-r.lead(1))<.003);
  assert.equal(r.rx.draining,false);
  const n=r.blocks.reduce((s,b)=>s+b.data.length,0);
  assert.ok(Math.abs(n/OR-r.blocks.length*N/IR)<.001);
});
test('the delay after a stall returns to normal',()=>{
  const r=play(tone,45,STALL),normal=r.lead(5);
  console.log('lead s: before',normal.toFixed(3),'after stall',r.lead(11).toFixed(3),'+10 s',r.lead(21).toFixed(3),'+20 s',r.lead(31).toFixed(3),'end',r.lead(43).toFixed(3));
  assert.ok(r.lead(11)>normal+.5);
  assert.ok(Math.abs(r.lead(43)-normal)<.03);
});
test('catching up keeps the pitch and makes no clicks',()=>{
  const r=play(tone,45,STALL);
  const f=pitch(r.out,17,24);
  let jump=0;
  for(let i=17*OR;i<40*OR;i++)jump=Math.max(jump,Math.abs(r.out[i]-2*r.out[i-1]+r.out[i-2]));
  const clean=.5*20000/32768*(2*Math.PI*750/OR)**2;
  console.log('pitch',f.toFixed(3),'Hz; curvature vs clean tone',(jump/clean).toFixed(2));
  assert.ok(Math.abs(f-750)<.5);
  assert.ok(jump<clean*1.5);
});
test('catching up keeps the Morse proportions',()=>{
  const dit=.06,cycle=12; // 20 WPM: dit, gap, dah, letter gap ... repeated
  const on=u=>u<1||(u>=2&&u<5)||(u>=8&&u<9);
  const key=t=>on((t/dit)%cycle)?tone(t):0;
  const r=play(key,45,STALL),marks=[];
  let start=-1,quiet=0;
  for(let i=17*OR;i<23*OR;i++){
    if(Math.abs(r.out[i])>.03){if(start<0)start=i;quiet=0}
    else if(start>=0&&++quiet>OR*.004){marks.push((i-quiet-start)/OR);start=-1}
  }
  const m=marks.slice(1,-1),dits=m.filter(x=>x<.1),dahs=m.filter(x=>x>=.1),avg=a=>a.reduce((x,y)=>x+y)/a.length;
  console.log('dit ms',(1000*avg(dits)).toFixed(1),'min',(1000*Math.min(...dits)).toFixed(1),'dah ms',(1000*avg(dahs)).toFixed(1),'ratio',(avg(dahs)/avg(dits)).toFixed(2));
  assert.ok(Math.abs(avg(dahs)/avg(dits)-3)<.2);
  assert.ok(Math.min(...dits)>.05);
});
test('repeated stalls and a long outage also recover',()=>{
  const r=play(tone,120,[[10,10.5],[14,14.8],[30,30.9],[50,55],[80,80.4],[81,81.6]]);
  const peak=Math.max(...r.leads.map(l=>l.lead));
  console.log('peak lead',peak.toFixed(3),'end',r.lead(118).toFixed(3),'after 5 s outage +25 s',r.lead(79).toFixed(3));
  assert.ok(peak<1.2);
  assert.ok(r.lead(79)<.3);
  assert.ok(r.lead(118)<.3);
});
test('technical failures move on, administrative ones stop',()=>{
  const site=r=>r.sockets.at(-1).url.split('/')[2];
  for(const fail of [r=>r.rx.receive('MSG freq_offset=116000'),r=>r.rx.receive('MSG badp=1'),
    r=>r.rx.receive('MSG too_busy=4'),r=>r.rx.ws.onclose({code:1000}),r=>r.rx.ws.onclose({code:1002})]){
    const r=load();r.rx.connect();fail(r);
    assert.equal(site(r),'kiwisdr.dl0hgn.ipv64.net');fail(r);
    assert.equal(site(r),'altstetten01.kiwisdr.ch');fail(r);
    assert.equal(r.rx.state,'error');assert.equal(r.sockets.length,3);
  }
  const away=load();away.rx.connect();
  away.rx.ws.onclose({code:1001});away.run();
  assert.equal(site(away),'kiwi.770net.de:8073');
  away.rx.ws.onclose({code:1001});
  assert.equal(site(away),'kiwisdr.dl0hgn.ipv64.net');
  for(const fail of [r=>r.rx.receive('MSG ip_limit=60'),r=>r.rx.receive('MSG kick_by_admin'),r=>r.rx.ws.onclose({code:1008})]){
    const r=load();r.rx.connect();fail(r);
    assert.equal(r.rx.state,'error');assert.equal(r.sockets.length,1);
  }
});
