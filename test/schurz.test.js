'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const box={window:{},TextDecoder,ArrayBuffer,Uint8Array,Float32Array,DataView,URLSearchParams};
vm.createContext(box);
for(const f of ['vfo.js','kiwi.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),box);
const {decodeAudio,messageFields,tuneCommand,makeResampler}=box.window.HeritageKiwiProtocol;
const B20={lo:14000000,hi:14070000};

function packet(flags,values){
  const b=new ArrayBuffer(10+2*values.length),d=new DataView(b);
  [83,78,68,flags].forEach((v,i)=>d.setUint8(i,v));
  d.setUint32(4,7,true);d.setUint16(8,570);
  values.forEach((v,i)=>d.setInt16(10+2*i,v,(flags&0x80)!==0));
  return b;
}
test('decodeAudio reads both byte orders, sequence and level',()=>{
  for(const flags of [0,0x80]){
    const a=decodeAudio(packet(flags,[16384,-32768]));
    assert.deepEqual(Array.from(a.samples),[.5,-1]);
    assert.equal(a.seq,7);assert.equal(a.rssi,-70);
  }
});
test('decodeAudio rejects compressed, stereo and foreign packets',()=>{
  assert.equal(decodeAudio(packet(0x10,[1])),null);
  assert.equal(decodeAudio(packet(0x08,[1])),null);
  assert.equal(decodeAudio(new ArrayBuffer(20)),null);
  assert.equal(decodeAudio('SND'),null);
});
test('messageFields splits text and binary messages',()=>{
  const want=['audio_rate=12000','sample_rate=12001.1'];
  assert.deepEqual(Array.from(messageFields('MSG '+want.join(' '))),want);
  const bytes=new TextEncoder().encode('MSG '+want.join(' '));
  assert.deepEqual(Array.from(messageFields(bytes.buffer)),want);
  assert.equal(messageFields('other').length,0);
});
test('tuneCommand centres the filter on a 750 Hz tone',()=>{
  assert.equal(tuneCommand(14060000,500),'SET mod=cw low_cut=500 high_cut=1000 freq=14059.250');
  assert.equal(tuneCommand(3560000,100),'SET mod=cw low_cut=700 high_cut=800 freq=3559.250');
});
test('the shaft returns every whole hertz and both band edges',()=>{
  const {turnsAt,carrierAt}=box;
  for(const hz of [B20.lo,B20.hi,14060000,14055001,14012347])
    assert.equal(carrierAt(B20,turnsAt(B20,hz)),hz);
});
test('resampling has no seams between packets',()=>{
  const ir=12001.135,tone=(s,n)=>Float32Array.from({length:n},(_,i)=>Math.sin(2*Math.PI*750*(s+i)/ir));
  for(const or of [44100,48000]){
    const whole=Array.from(makeResampler(or)(tone(0,512*40),ir)),r=makeResampler(or),parts=[];
    for(let k=0;k<40;k++)parts.push(...r(tone(k*512,512),ir));
    assert.deepEqual(parts,whole);
    let peak=0;
    for(let i=100;i<parts.length-100;i++)
      peak=Math.max(peak,Math.abs(parts[i]-Math.sin(2*Math.PI*750*i/or)));
    assert.ok(peak<.003,'peak error '+peak);
  }
});
