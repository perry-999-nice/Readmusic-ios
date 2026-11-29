const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../web/audio.js');
test('A4 frequency and octave relation preserve pitch',()=>{
  assert.equal(A.frequency(69),440);
  assert.equal(A.frequency(81),880);
});
test('frequency rejects values outside the MIDI pitch range',()=>{
  for(const midi of [-1,128,NaN,Infinity,'69']) assert.throws(()=>A.frequency(midi),/MIDI|pitch|invalid/i);
});
test('WAV is PCM16 mono with audible note after initial silence',()=>{
  const wav=A.makeWav({duration:0.5,events:[{time:.1,duration:.25,midi:69,velocity:100}]},{sampleRate:8000});
  const v=new DataView(wav.buffer,wav.byteOffset,wav.byteLength);
  assert.equal(Buffer.from(wav.slice(0,4)).toString(),'RIFF');
  assert.equal(Buffer.from(wav.slice(8,12)).toString(),'WAVE');
  assert.equal(v.getUint32(24,true),8000);
  assert.equal(v.getUint16(22,true),1);
  assert.equal(v.getUint16(34,true),16);
  assert.equal(v.getUint32(40,true),wav.length-44);
  assert.equal(v.getInt16(44+300*2,true),0);
  const samples=[];for(let i=900;i<2000;i++)samples.push(Math.abs(v.getInt16(44+i*2,true)));
  assert.ok(Math.max(...samples)>1000);
});
test('overlapping loud voices do not wrap PCM or produce non-finite samples',()=>{
  const events=Array.from({length:32},()=>({time:0,duration:.2,midi:60,velocity:127}));
  const w=A.makeWav({duration:.2,events},{sampleRate:8000});
  const v=new DataView(w.buffer);let peak=0;
  for(let p=44;p<w.length;p+=2)peak=Math.max(peak,Math.abs(v.getInt16(p,true)));
  assert.ok(peak>1000&&peak<=32767);
});
test('oversized and malformed timelines reject instead of allocating unbounded audio',()=>{
  assert.throws(()=>A.makeWav({duration:8000,events:[]}),/长|long|limit/i);
  assert.throws(()=>A.makeWav({duration:1,events:[{time:-1,duration:.1,midi:60,velocity:90}]}),/时间|time|invalid/i);
});
test('WAV rejects non-finite timeline fields and unsafe sample rates',()=>{
  assert.throws(()=>A.makeWav({duration:NaN,events:[]}),/duration|invalid/i);
  assert.throws(()=>A.makeWav({duration:1,events:[{time:0,duration:Infinity,midi:60,velocity:90}]}),/duration|invalid/i);
  assert.throws(()=>A.makeWav({duration:1,events:[]},{sampleRate:1}),/sample|rate|invalid/i);
});
