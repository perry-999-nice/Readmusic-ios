const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const C = require('../web/core.js');
function one() { const d=C.createScore(); d.parts[0].measures=d.parts[0].measures.slice(0,1); return d; }
function insert(d,e,idx) { return C.applyCommand(d,{type:'insert',partId:d.parts[0].id,measureId:d.parts[0].measures[0].id,index:idx,event:e}); }

test('fractions reduce signs and preserve exact dotted tuplet timing',()=>{
 assert.deepEqual(C.fraction(6,-8),{n:-3,d:4});
 assert.deepEqual(C.add(C.fraction(1,3),C.fraction(1,6)),{n:1,d:2});
 assert.deepEqual(C.sub(C.fraction(1),C.fraction(3,2)),{n:-1,d:2});
 assert.deepEqual(C.mul(C.fraction(2,3),C.fraction(9,4)),{n:3,d:2});
 assert.equal(C.compare(C.fraction(2,3),C.fraction(3,4)),-1);
 assert.deepEqual(C.durationOf(C.makeNote(60,{duration:8,dots:2,tuplet:{actual:3,normal:2}})),{n:7,d:12});
 assert.deepEqual(C.measureDuration({beats:6,beatType:8}),{n:3,d:1});
 assert.throws(()=>C.fraction(1,0)); assert.throws(()=>C.fraction(Infinity));
});
test('all eighteen templates produce independent validated scores and pitches roundtrip',()=>{
 assert.equal(C.TEMPLATES.length,18); assert.equal(new Set(C.TEMPLATES.map(t=>t.id)).size,18);
 for(const t of C.TEMPLATES){ const d=C.createScore(t.id); assert.deepEqual(C.validateScore(d),[]); assert.equal(d.parts[0].measures.length,4); }
 assert.deepEqual(C.TEMPLATES.map(t=>t.id),['guitar','drum','vocal','ukulele','piano_vocal','piano_jianpu','guzheng','bass_stave','piano_violin','piano','guitar_vocal','bass_tab4','guzheng_single','ukulele_vocal','guzheng_piano','vocal_vocal','piano_piano','violin']);
 const a=C.createScore(),b=C.createScore(); assert.notEqual(a.id,b.id); a.parts[0].name='changed';assert.notEqual(a.parts[0].name,b.parts[0].name);
 for(let i=0;i<=127;i++) assert.equal(C.pitchToMidi(C.midiToPitch(i)),i);
 assert.equal(C.midiToPitch(61,true).step,'D'); assert.equal(C.midiToPitch(61,true).alter,-1);
 assert.throws(()=>C.makeNote(128));assert.throws(()=>C.createScore('missing'));
});
test('immutable commands insert update transpose delete and clean spanners',()=>{
 const a=one(),n=C.makeNote(60),n2=C.makeNote(64);const before=JSON.stringify(a);
 let d=insert(insert(a,n),n2); assert.equal(JSON.stringify(a),before); assert.equal(d.parts[0].measures[0].events.length,2);
 d=C.applyCommand(d,{type:'add-span',span:{id:'link',type:'slur',fromId:n.id,toId:n2.id,text:''}});
 d=C.applyCommand(d,{type:'update-event',eventId:n.id,patch:{lyrics:['hello'],duration:8}});
 d=C.applyCommand(d,{type:'transpose',semitones:2}); assert.equal(d.parts[0].measures[0].events[0].pitches[0].midi,62);
 d=C.applyCommand(d,{type:'delete',eventId:n2.id});assert.equal(d.spanners.length,0);
 assert.throws(()=>C.applyCommand(d,{type:'update-event',eventId:n.id,patch:{id:'rewritten'}}));
 assert.throws(()=>C.applyCommand(d,{type:'transpose',semitones:100}));
 assert.throws(()=>C.applyCommand(d,{type:'metadata',patch:{unknown:1}}));
 assert.throws(()=>C.applyCommand(d,{type:'insert',partId:d.parts[0].id,measureId:d.parts[0].measures[0].id,event:d.parts[0].measures[0].events[0]}));
 assert.throws(()=>C.applyCommand(d,{type:'delete',eventId:'absent'}));
});
test('part and measure commands keep ordinals aligned with minimum one',()=>{
 let d=one();d=C.applyCommand(d,{type:'add-part',instrument:'violin',name:'Violin',notation:'stave',staves:1});
 const mid=d.parts[0].measures[0].id;
 d=C.applyCommand(d,{type:'add-measure',measureId:mid,position:'before'});assert.deepEqual(d.parts.map(p=>p.measures.length),[2,2]);
 d=C.applyCommand(d,{type:'update-measure',measureId:d.parts[0].measures[0].id,patch:{repeatStart:true,time:{beats:3,beatType:4},ending:'1'}});
 assert.equal(d.parts[0].measures[0].repeatStart,true);
 d=C.applyCommand(d,{type:'update-part',partId:d.parts[1].id,patch:{muted:true,volume:.3}});assert.equal(d.parts[1].volume,.3);
 d=C.applyCommand(d,{type:'notation',partId:d.parts[1].id,notation:'jianpu'});assert.equal(d.parts[1].notation,'jianpu');
 d=C.applyCommand(d,{type:'delete-measure',measureId:mid});assert.deepEqual(d.parts.map(p=>p.measures.length),[1,1]);
 assert.throws(()=>C.applyCommand(d,{type:'delete-measure',measureId:d.parts[0].measures[0].id}));
 d=C.applyCommand(d,{type:'remove-part',partId:d.parts[1].id});assert.equal(d.parts.length,1);assert.throws(()=>C.applyCommand(d,{type:'remove-part',partId:d.parts[0].id}));
});
test('validation and deserialization reject malformed unsafe and excessive documents',()=>{
 const d=one(); d.parts[0].measures[0].events=[C.makeNote()];
 assert.deepEqual(C.deserialize(C.serialize(d)),d);
 for(const mutate of [x=>x.bpm=0,x=>x.parts[0].volume=NaN,x=>x.parts[0].measures[0].events[0].duration=3,x=>x.parts[0].measures[0].events[0].voice=0,x=>x.parts[0].measures[0].events[0].pitches[0].midi=999,x=>x.parts[0].measures[0].events[0].id=x.id,x=>x.spanners.push({id:'s',type:'tie',fromId:'x',toId:'y',text:''})]){
  const b=C.clone(d);mutate(b);assert.ok(C.validateScore(b).length>0);assert.throws(()=>C.serialize(b));
 }
 assert.ok(C.validateScore(null).length);assert.throws(()=>C.deserialize('{"__proto__":{"polluted":true}}'));assert.throws(()=>C.deserialize('[]'));assert.throws(()=>C.deserialize('{'));
});
test('history protects snapshots and invalid commands leave undo stack unchanged',()=>{
 const h=new C.History(one());const e=C.makeNote(65);h.execute({type:'insert',partId:h.score.parts[0].id,measureId:h.score.parts[0].measures[0].id,event:e});
 assert.equal(h.canUndo,true);assert.equal(h.undo().parts[0].measures[0].events.length,0);assert.equal(h.canRedo,true);
 assert.equal(h.redo().parts[0].measures[0].events[0].pitches[0].midi,65);
 assert.throws(()=>h.execute({type:'bad'}));assert.equal(h.canUndo,true);
 h.undo();h.execute({type:'metadata',patch:{title:'New'}});assert.equal(h.canRedo,false);
 const leaked=h.score;leaked.title='outside';assert.equal(h.score.title,'New');
});
test('batch command validates atomically and creates exactly one undo step',()=>{
 const h=new C.History(one()),p=h.score.parts[0],m=p.measures[0];
 const out=h.execute({type:'batch',commands:[{type:'insert',partId:p.id,measureId:m.id,event:C.makeNote(60)},{type:'insert',partId:p.id,measureId:m.id,event:C.makeNote(62)}]});
 assert.equal(out.parts[0].measures[0].events.length,2);assert.equal(h.undo().parts[0].measures[0].events.length,0);
 assert.throws(()=>h.execute({type:'batch',commands:[{type:'insert',partId:p.id,measureId:m.id,event:C.makeNote(60)},{type:'bad'}]}));assert.equal(h.score.parts[0].measures[0].events.length,0);
});
test('timeline interleaves voices and parts and expands repeats without sounding muted parts',()=>{
 let d=one();d.bpm=120;const m=d.parts[0].measures[0];m.repeatStart=true;m.repeatEnd=true;m.repeatCount=2;
 m.events=[C.makeNote(60),C.makeNote(64,{voice:2}),C.makeNote(62)];
 let t=C.buildTimeline(d);assert.equal(t.duration,4);assert.deepEqual(t.events.map(e=>[e.time,e.midi,e.duration]),[[0,60,.5],[0,64,.5],[.5,62,.5],[2,60,.5],[2,64,.5],[2.5,62,.5]]);
 d.parts[0].muted=true;assert.equal(C.buildTimeline(d).events.length,0);
});
test('timeline honors measure tempos and joins explicit ties',()=>{
 const d=one();d.bpm=120;const m=d.parts[0].measures[0];const a=C.makeNote(60,{duration:2}),b=C.makeNote(60,{duration:2});m.events=[a,b];d.spanners=[{id:'tie',type:'tie',fromId:a.id,toId:b.id,text:''}];
 assert.deepEqual(C.buildTimeline(d).events.map(e=>[e.time,e.duration]),[[0,2]]);
 m.bpm=60;assert.equal(C.buildTimeline(d).duration,4);assert.equal(C.buildTimeline(d).events[0].duration,4);
});
test('UMD exposes the same usable API without CommonJS',()=>{
 const box={};vm.runInNewContext(fs.readFileSync(require.resolve('../web/core.js'),'utf8'),box);assert.equal(box.ScoreCore.createScore().schemaVersion,1);
});
