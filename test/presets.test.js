'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const box={};
vm.createContext(box);
vm.runInContext(read('vfo.js')+';this.BANDS=BANDS;this.PRESETS=PRESETS',box);
const {BANDS,PRESETS,turnsAt,carrierAt}=box;
const WANT={
  80:{qrp:3560000,qrs:3555000,sota:3558000,iota:3530000},
  40:{qrp:7030000,qrs:7035000,sota:7032000,iota:7025000},
  30:{qrp:10116000,qrs:10125000,sota:10118000,iota:10115000},
  20:{qrp:14060000,qrs:14055000,sota:14062000,iota:14040000}
};
test('keys stand in the order QRP, QRS, SOTA, IOTA',()=>{
  assert.deepEqual(Array.from(PRESETS,p=>p.id),['qrp','qrs','sota','iota']);
  const html=read('index.html'),at=PRESETS.map(p=>html.indexOf(`<button id="${p.id}"`));
  assert.ok(at.every((v,i)=>v>0&&(i===0||v>at[i-1])));
});
for(const band of BANDS)for(const {id} of PRESETS)
  test(`${band.id} m ${id.toUpperCase()} stops on the exact hertz`,()=>{
    assert.equal(band[id],WANT[band.id][id]);
    assert.equal(carrierAt(band,turnsAt(band,band[id])),WANT[band.id][id]);
  });
test('marks never overlap on the dial',()=>{
  const px=314/8000; // dial pixels per hertz; a mark is 10 px wide
  for(const band of BANDS){
    const f=PRESETS.map(p=>band[p.id]).sort((a,b)=>a-b);
    for(let i=1;i<f.length;i++)assert.ok((f[i]-f[i-1])*px>12);
  }
});
