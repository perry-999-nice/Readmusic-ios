const test=require('node:test');const assert=require('node:assert/strict');const C=require('../web/core.js');
function fixture(){let d=C.createScore('piano');d.title='A < B & "C"';d.composer='Composer';d.bpm=96;d.time={beats:3,beatType:4};d.key=-2;d.parts[0].measures=d.parts[0].measures.slice(0,2);d.parts[0].measures[0].events=[C.makeNote(61,{duration:8,dots:1,lyrics:['<&>'],tuplet:{actual:3,normal:2}}),C.makeNote(65,{duration:4,voice:2,staff:2}),C.makeRest({duration:4})];d.parts[0].measures[1].events=[C.makeNote(67,{duration:2})];d.parts[0].measures[1].bpm=120;return d;}
test('MusicXML exports escaped metadata and standard musical elements and imports voices tuplets rests',()=>{
 const d=fixture(),xml=C.exportMusicXML(d);assert.match(xml,/<score-partwise/);assert.match(xml,/A &lt; B &amp; &quot;C&quot;/);assert.match(xml,/<time-modification>/);assert.match(xml,/<backup>/);
 const r=C.importMusicXML(xml);assert.deepEqual(C.validateScore(r),[]);assert.equal(r.title,d.title);assert.equal(r.composer,'Composer');assert.equal(r.key,-2);assert.equal(r.time.beats,3);assert.equal(r.parts.length,1);
 const e=r.parts[0].measures[0].events;assert.equal(e.length,3);assert.equal(e[0].pitches[0].midi,61);assert.equal(e[0].dots,1);assert.deepEqual(e[0].tuplet,{actual:3,normal:2});assert.equal(e.find(x=>x.staff===2).voice,2);assert.ok(e.some(x=>x.type==='rest'));assert.deepEqual(e[0].lyrics,['<&>']);assert.equal(r.parts[0].measures[1].bpm,120);
});
test('MusicXML imports an independent chord multi-part fixture and repeat marks',()=>{
 const xml='<score-partwise version="4.0"><work><work-title>Independent</work-title></work><part-list><score-part id="P1"><part-name>Flute</part-name></score-part><score-part id="P2"><part-name>Bass</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>6</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><barline location="left"><repeat direction="forward"/></barline><note><pitch><step>C</step><octave>4</octave></pitch><duration>6</duration><type>quarter</type></note><note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>6</duration><type>quarter</type></note><barline location="right"><repeat direction="backward" times="3"/></barline></measure></part><part id="P2"><measure number="1"><note><rest/><duration>4</duration><type>whole</type></note></measure></part></score-partwise>';
 const d=C.importMusicXML(xml);assert.equal(d.parts.length,2);assert.deepEqual(d.parts[0].measures[0].events[0].pitches.map(p=>p.midi),[60,64]);assert.equal(d.parts[0].measures[0].repeatEnd,true);assert.equal(d.parts[0].measures[0].repeatCount,3);
});
test('MusicXML rejects DTD entity expansion malformed nesting and invalid durations',()=>{
 for(const x of ['<!DOCTYPE score [<!ENTITY x "abc">]><score-partwise/>','<score-partwise><part></score-partwise>','<score-partwise>&unknown;</score-partwise>','<html/>','<score-partwise><part id="P"><measure><attributes><divisions>0</divisions></attributes><note><rest/><duration>1</duration></note></measure></part></score-partwise>'])assert.throws(()=>C.importMusicXML(x));
});
test('MIDI exports format one with tempo and per-part tracks then imports actual notes',()=>{
 let d=fixture();d=C.applyCommand(d,{type:'add-part',instrument:'violin',name:'Strings',notation:'stave',staves:1});d.parts[1].measures[0].events=[C.makeNote(72,{duration:4}),C.makeRest({duration:4}),C.makeNote(74,{duration:4})];
 const b=C.exportMIDI(d);assert.ok(b instanceof Uint8Array);assert.deepEqual(Array.from(b.slice(0,4)),[77,84,104,100]);assert.equal(b[9],1);assert.equal(b[11],3);
 const r=C.importMIDI(b);assert.deepEqual(C.validateScore(r),[]);assert.equal(r.parts.length,2);assert.equal(r.bpm,96);const pitches=r.parts.flatMap(p=>p.measures.flatMap(m=>m.events.flatMap(e=>e.pitches.map(x=>x.midi))));for(const n of [61,65,67,72,74])assert.ok(pitches.includes(n));
 const times=C.buildTimeline(r);assert.ok(times.events.some(e=>e.midi===74&&Math.abs(e.time-1.25)<.01));
});
test('MIDI imports running status and a tempo change without misreading delta bytes',()=>{
 const a=[77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,0,0,0,26,0,255,81,3,7,161,32,0,144,60,100,131,96,60,0,0,255,81,3,15,66,64,0,255,47,0];
 const d=C.importMIDI(Uint8Array.from(a));assert.equal(d.bpm,120);const ev=C.buildTimeline(d).events;assert.equal(ev[0].midi,60);assert.equal(ev[0].duration,.5);
});
test('MIDI imports nonzero tempo events onto measure tempo changes',()=>{
 let d=C.createScore('piano');d.parts[0].measures=d.parts[0].measures.slice(0,2);d.parts[0].measures[0].events=[C.makeNote(60,{duration:1})];d.parts[0].measures[1].events=[C.makeNote(62,{duration:1})];d.bpm=120;d.parts[0].measures[1].bpm=60;const r=C.importMIDI(C.exportMIDI(d));assert.equal(r.parts[0].measures[1].bpm,60);assert.equal(C.buildTimeline(r).events[1].time,2);
});
test('MIDI rejects malformed headers chunks variable integers and unsupported SMPTE',()=>{
 for(const a of [[],[77,84,104,100], [77,84,104,100,0,0,0,6,0,0,0,1,128,0], [77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,0,0,0,5,255,255,255,255,255]])assert.throws(()=>C.importMIDI(Uint8Array.from(a)));
});
