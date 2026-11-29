'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function renderer() {
  const file = path.join(__dirname, '../web/notation.js');
  assert.ok(fs.existsSync(file), 'independent notation renderer must exist');
  return require(file);
}
function note(id, midi = 60, options = {}) {
  const steps = ['C','C','D','D','E','F','F','G','G','A','A','B'];
  const alterations = [0,1,0,1,0,0,1,0,1,0,1,0];
  return Object.assign({id,type:'note',pitches:[{midi,step:steps[midi%12],alter:alterations[midi%12],octave:Math.floor(midi/12)-1,string:1,fret:0}],duration:4,dots:0,voice:1,staff:1,tuplet:null,lyrics:[],fingering:'',chord:'',dynamic:'',articulations:[],ornaments:[],grace:'',tie:false,slur:false}, options);
}
function rest(id, options = {}) { return Object.assign(note(id), {type:'rest',pitches:[]}, options); }
function measure(id, events = [], options = {}) { return Object.assign({id,time:null,key:null,bpm:null,barline:'single',repeatStart:false,repeatEnd:false,repeatCount:2,ending:'',breakBefore:false,events}, options); }
function score(options = {}) {
  return Object.assign({schemaVersion:1,id:'score1',title:'A study',subtitle:'Andante',composer:'Composer',lyricist:'Poet',bpm:80,key:0,time:{beats:4,beatType:4},notation:'stave',page:{paper:'A4',orientation:'portrait',measuresPerSystem:2,staffScale:1,lyricSize:16},parts:[{id:'p1',name:'Piano',instrument:'piano',notation:'stave',clef:'treble',staves:1,volume:.8,muted:false,solo:false,measures:[measure('m1',[note('n1'),note('n2',64),note('n3',67),rest('r1')])]}],spanners:[]}, options);
}
function render(doc = score(), options = {}) { return renderer().renderSVG(doc, options); }
function allBounds(result) {
  for (const hit of result.hitMap) {
    for (const key of ['x','y','width','height']) assert.ok(Number.isFinite(hit[key]), `${key} must be finite`);
    assert.ok(hit.width > 0 && hit.height > 0);
    assert.ok(hit.x >= 0 && hit.y >= 0, 'hit origins stay inside score');
    assert.ok(hit.x + hit.width <= result.width + .01, 'hit targets stay inside score width');
    assert.ok(hit.y + hit.height <= result.height + .01, 'hit targets stay inside score height');
  }
  assert.doesNotMatch(result.svg, /(?:NaN|Infinity|undefined)/);
}

test('exports browser-independent SVG and finite event and measure hit targets', () => {
  const out = render();
  assert.equal(out.width, 1000);
  assert.match(out.svg, /^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(out.svg, /viewBox="0 0 1000 [\d.]+"/);
  assert.equal(out.hitMap.filter(h=>h.eventId).length, 4);
  assert.equal(out.hitMap.filter(h=>!h.eventId).length, 1);
  assert.match(out.svg, /data-event="n1"/);
  assert.match(out.svg, /data-measure="m1" data-part="p1"/);
  assert.match(out.svg, /class="staff-line"/);
  allBounds(out);
});

test('escapes every user text and identifier before inserting SVG markup', () => {
  const hostile = '\"><script>alert(1)</script>&\'&';
  const doc = score({title:hostile,subtitle:hostile,composer:hostile,lyricist:hostile});
  doc.parts[0].id = hostile;
  doc.parts[0].name = hostile;
  doc.parts[0].measures[0].id = hostile;
  Object.assign(doc.parts[0].measures[0].events[0],{id:hostile,text:hostile,lyrics:[hostile],fingering:hostile,chord:hostile,dynamic:hostile,ornaments:[hostile],articulations:[hostile],grace:hostile});
  const out = render(doc);
  assert.doesNotMatch(out.svg, /<script|alert\(1\)<\/script>|onload=/);
  assert.match(out.svg, /&lt;script&gt;/);
  assert.match(out.svg, /class="event-text"[^>]*>&quot;&gt;&lt;script&gt;/);
  assert.match(out.svg, /data-event="&quot;&gt;&lt;script&gt;/);
  assert.equal(out.hitMap.find(h=>h.eventId).eventId, hostile, 'raw identifiers survive only in structured hitMap');
  allBounds(out);
});

test('same onset in independent voices aligns and later notes advance', () => {
  const doc = score();
  doc.parts[0].measures[0].events=[note('v1a',72,{voice:1,duration:4}),note('v2a',48,{voice:2,duration:2}),note('v1b',74,{voice:1,duration:4}),note('v1c',76,{voice:1,duration:2})];
  const out = render(doc);
  const hit = id=>out.hitMap.find(h=>h.eventId===id);
  assert.equal(hit('v1a').x,hit('v2a').x);
  assert.ok(hit('v1b').x>hit('v1a').x);
  assert.ok(hit('v1c').x>hit('v1b').x);
  assert.match(out.svg,/data-voice="2"/);
  allBounds(out);
});

test('grand staff and multiple parts have independent staff geometry and aligned barlines', () => {
  const doc=score();
  doc.parts[0].staves=2;
  doc.parts[0].measures[0].events.push(note('bass',43,{staff:2,voice:1}));
  doc.parts.push({id:'p2',name:'Flute',instrument:'flute',notation:'stave',clef:'treble',staves:1,measures:[measure('flute1',[note('flute',84)])]});
  const out=render(doc);
  assert.equal((out.svg.match(/class="staff-line"/g)||[]).length,15);
  assert.match(out.svg,/class="grand-brace"/);
  assert.match(out.svg,/data-part="p2"/);
  const h=id=>out.hitMap.find(h=>h.eventId===id);
  assert.equal(h('n1').x,h('bass').x);
  assert.equal(h('n1').x,h('flute').x);
  assert.ok(h('bass').y>h('n1').y);
  assert.ok(h('flute').y>h('bass').y);
  allBounds(out);
});

test('jianpu derives pitch degree, octave dots and duration marks from real pitches', () => {
  const doc=score({key:2,notation:'jianpu'});
  doc.parts[0].notation='jianpu';
  doc.parts[0].measures[0].events=[note('d',62,{duration:8}),note('a',69,{duration:2}),note('upper',86),rest('jr')];
  const out=render(doc);
  assert.match(out.svg,/class="jianpu-degree"[^>]*>1<\/text>/);
  assert.match(out.svg,/class="jianpu-degree"[^>]*>5<\/text>/);
  assert.match(out.svg,/class="jianpu-octave"/);
  assert.match(out.svg,/class="jianpu-duration"/);
  assert.match(out.svg,/class="jianpu-rest"[^>]*>0<\/text>/);
  assert.equal(typeof renderer().renderJianpu,'function');
  assert.match(renderer().renderJianpu(score()).svg,/jianpu-degree/);
  allBounds(out);
});

test('TAB4 and TAB6 draw the specified strings and the supplied frets', () => {
  for (const [notation,strings] of [['tab4',4],['tab6',6]]) {
    const doc=score();doc.parts[0].notation=notation;
    doc.parts[0].measures[0].events=[note('tab',60,{pitches:[{midi:64,step:'E',alter:0,octave:4,string:2,fret:7}]})];
    const out=render(doc);
    assert.equal((out.svg.match(/class="tab-string"/g)||[]).length,strings);
    assert.match(out.svg,/class="tab-fret"[^>]*>7<\/text>/);
    assert.match(out.svg,/data-string="2"/);
    allBounds(out);
  }
});

test('percussion uses a percussion clef and distinguishable unpitched noteheads', () => {
  const doc=score();doc.parts[0].notation='percussion';doc.parts[0].clef='percussion';
  doc.parts[0].measures[0].events=[note('hat',42),note('snare',38),note('kick',36)];
  const out=render(doc);
  assert.match(out.svg,/class="percussion-clef"/);
  assert.match(out.svg,/class="percussion-head/);
  allBounds(out);
});

test('renders changed key and meter, clefs, dotted notes, rests, beams, accidentals and tuplets', () => {
  const doc=score({key:-2,time:{beats:6,beatType:8}});
  doc.parts[0].clef='alto';
  doc.parts[0].measures=[measure('m1',[note('s1',61,{duration:8,dots:1}),note('s2',65,{duration:16}),note('s3',67,{duration:16,tuplet:{actual:3,normal:2}}),rest('r', {duration:2})]),measure('m2',[note('s4',66)],{key:3,time:{beats:3,beatType:4}})];
  const out=render(doc);
  for(const symbol of ['key-signature','time-signature','alto-clef','augmentation-dot','rest-symbol','beam','accidental','tuplet']) assert.match(out.svg,new RegExp(`class="${symbol}(?:[" ])`),symbol);
  assert.match(out.svg,/>6<\/text>/);assert.match(out.svg,/>8<\/text>/);
  allBounds(out);
});

test('engraves all note annotations as visible escaped notation', () => {
  const doc=score();
  Object.assign(doc.parts[0].measures[0].events[0],{text:'pizzicato',lyrics:['First verse','Second verse'],fingering:'1-3',chord:'Cmaj7',dynamic:'mf',articulations:['staccato','accent','tenuto','fermata'],ornaments:['trill','mordent','turn'],grace:'acciaccatura'});
  const out=render(doc);
  for(const symbol of ['event-text','lyric','fingering','chord-symbol','dynamic','articulation','ornament','grace-note']) assert.match(out.svg,new RegExp(`class="${symbol}(?:[" ])`),symbol);
  assert.match(out.svg,/>pizzicato<\/text>/);
  assert.match(out.svg,/>First verse<\/text>/);
  assert.match(out.svg,/>Second verse<\/text>/);
  allBounds(out);
});

test('renders every spanner across systems without losing anchors', () => {
  const doc=score();doc.parts[0].measures=[measure('m1',[note('from',64)]),measure('m2',[note('to',67)],{breakBefore:true})];
  doc.spanners=['slur','tie','pedal','crescendo','diminuendo','ottava','glissando'].map((type,i)=>({id:`sp${i}`,type,fromId:'from',toId:'to',text:type==='ottava'?'8va':''}));
  const out=render(doc);
  assert.equal(out.systems.length,2);
  for(const type of ['slur','tie','pedal','crescendo','diminuendo','ottava','glissando']) assert.match(out.svg,new RegExp(`data-span-type="${type}"`),type);
  assert.ok((out.svg.match(/data-span-type="tie"/g)||[]).length>=2,'cross-system tie has outgoing and incoming segments');
  allBounds(out);
});

test('renders repeat barlines, volta endings and measure repeat symbols', () => {
  const doc=score();doc.parts[0].measures=[measure('m1',[],{repeatStart:true}),measure('m2',[],{repeatEnd:true,repeatCount:3,ending:'1., 2.',barline:'repeat'})];
  const out=render(doc);
  for(const symbol of ['repeat-dot','volta-ending','measure-repeat']) assert.match(out.svg,new RegExp(`class="${symbol}(?:[" ])`),symbol);
  assert.match(out.svg,/>1\., 2\.<\/text>/);
  assert.match(out.svg,/>3×<\/text>/);
  allBounds(out);
});

test('forced breaks and paper orientation produce printable page-aware systems', () => {
  const doc=score();doc.page.measuresPerSystem=3;
  doc.parts[0].measures=Array.from({length:30},(_,i)=>measure(`m${i}`,[note(`e${i}`,60)],{breakBefore:i===1}));
  const out=render(doc,{width:800});
  assert.equal(out.systems[0].measureIds.length,1);
  assert.equal(out.systems[1].measureIds[0],'m1');
  assert.ok(out.systems.some(s=>s.pageIndex>0));
  for(const system of out.systems) assert.ok(system.y+system.height<=(system.pageIndex+1)*out.pageHeight+1,'system fits printable page');
  assert.ok(out.height>=out.pageHeight);
  const landscape=render(score({page:{paper:'A4',orientation:'landscape',measuresPerSystem:2}}),{width:800});
  assert.ok(landscape.pageHeight<out.pageHeight);
  allBounds(out);
});

test('narrow scores expand into readable systems and preserve every hit target', () => {
  const doc=score();doc.page.measuresPerSystem=8;
  doc.parts[0].measures=Array.from({length:8},(_,i)=>measure(`m${i}`,Array.from({length:16},(_,j)=>note(`n${i}-${j}`,60+j,{duration:16}))));
  const out=render(doc,{width:360});
  assert.ok(out.systems.length>=8);
  assert.equal(out.hitMap.filter(h=>h.eventId).length,128);
  assert.ok(out.width>=360);
  allBounds(out);
});

test('empty and long scores render finitely without changing the model', () => {
  const doc=score({title:'',subtitle:'',composer:'',lyricist:'',parts:[]});
  const before=JSON.stringify(doc);
  const empty=render(doc);
  assert.match(empty.svg,/<svg/);allBounds(empty);assert.equal(JSON.stringify(doc),before);
  const long=score();long.parts[0].measures=Array.from({length:180},(_,i)=>measure(`long${i}`,[note(`longnote${i}`,i%2?96:24)]));
  const out=render(long);
  assert.equal(out.hitMap.filter(h=>h.eventId).length,180);
  assert.ok(out.height>2000);allBounds(out);
});

test('selected and sounding events have explicit visual states and mode overrides are local', () => {
  const doc=score();const before=JSON.stringify(doc);
  const out=render(doc,{selectedEventId:'n1',selectedMeasureId:'m1',selectedPartId:'p1',playbackEventId:'n2',viewNotation:'jianpu'});
  assert.match(out.svg,/class="event selected"[^>]*data-event="n1"/);
  assert.match(out.svg,/class="event playing"[^>]*data-event="n2"/);
  assert.match(out.svg,/class="measure selected"/);
  assert.match(out.svg,/jianpu-degree/);
  assert.equal(JSON.stringify(doc),before);
  allBounds(out);
});

test('malformed optional fields cannot inject SVG or generate invalid coordinates', () => {
  const doc=score();doc.page={staffScale:-Infinity,lyricSize:999999};doc.key=NaN;
  doc.parts[0].measures[0].events[0].pitches=[{midi:NaN,step:'<svg',octave:Infinity,alter:99999,string:0,fret:'<bad>'}];
  doc.spanners=[{id:'bad',type:'slur',fromId:'missing',toId:'n1'}];
  const out=render(doc,{width:NaN});allBounds(out);assert.doesNotMatch(out.svg,/<bad>/);
});

test('reports reproducible geometry for a representative printed score', () => {
  const doc=score();doc.parts[0].staves=2;
  doc.parts[0].measures=Array.from({length:8},(_,i)=>measure(`g${i}`,[note(`r${i}`,72+i),note(`l${i}`,43+i,{staff:2,duration:1,lyrics:['line']})]));
  const out=render(doc,{width:1000});
  console.log(JSON.stringify({notationGeometry:{width:out.width,height:out.height,pageHeight:out.pageHeight,systems:out.systems.length,eventTargets:out.hitMap.filter(h=>h.eventId).length,firstSystem:out.systems[0],firstNote:out.hitMap.find(h=>h.eventId)}}));
  allBounds(out);
});
