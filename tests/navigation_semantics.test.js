const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../web/core.js');

function fixture(count=6,template='piano'){
  let value=C.createScore(template);value.bpm=120;
  while(value.parts[0].measures.length<count)value=C.applyCommand(value,{type:'add-measure',measureId:value.parts[0].measures.at(-1).id,position:'after'});
  for(const part of value.parts){part.measures=part.measures.slice(0,count);part.measures.forEach((measure,index)=>measure.events.push(C.makeNote(60+index,{duration:1})));}
  return value;
}
function mark(value,index,name,extra={}){return C.applyCommand(value,{type:'set-navigation',measureId:value.parts[0].measures[index].id,mark:name,...extra});}

test('Da Capo repeats from the beginning once and does not create an infinite second jump',()=>{
  const value=mark(fixture(3),2,'dc');
  assert.deepEqual(C.playbackMeasureOrder(value),[0,1,2,0,1,2]);
  assert.deepEqual(C.buildTimeline(value).events.map(event=>event.midi),[60,61,62,60,61,62]);
  assert.equal(C.buildTimeline(value).duration,12);
});

test('Dal Segno returns to its named earlier measure instead of the beginning',()=>{
  let value=mark(fixture(4),1,'segno',{label:'verse'});value=mark(value,3,'ds',{target:'verse'});
  assert.deepEqual(C.playbackMeasureOrder(value),[0,1,2,3,1,2,3]);
});

test('Fine is ignored on the initial pass and terminates the requested return traversal',()=>{
  let value=mark(fixture(4),1,'fine');
  assert.deepEqual(C.playbackMeasureOrder(value),[0,1,2,3]);
  value=mark(value,3,'dcFine');assert.deepEqual(C.playbackMeasureOrder(value),[0,1,2,3,0,1]);
  let ds=mark(fixture(5),1,'segno');ds=mark(ds,2,'fine');ds=mark(ds,4,'dsFine');
  assert.deepEqual(C.playbackMeasureOrder(ds),[0,1,2,3,4,1,2]);
});

test('Da Capo and Dal Segno al Coda take To Coda only on the return, then continue in the named coda',()=>{
  let dc=mark(fixture(6),1,'toCoda',{label:'tail'});dc=mark(dc,5,'coda',{label:'tail'});dc=mark(dc,3,'dcCoda',{coda:'tail'});
  assert.deepEqual(C.playbackMeasureOrder(dc),[0,1,2,3,0,1,5]);
  let ds=mark(fixture(7),1,'segno');ds=mark(ds,2,'toCodaSign');ds=mark(ds,6,'coda');ds=mark(ds,4,'dsCoda');
  assert.deepEqual(C.playbackMeasureOrder(ds),[0,1,2,3,4,1,2,6]);
});

test('navigation edits synchronize all parts and persist and undo as one command',()=>{
  const value=fixture(3,'piano_violin'),history=new C.History(value);
  history.execute({type:'set-navigation',measureId:value.parts[1].measures[2].id,mark:'dc'});
  const edited=history.score;
  assert.deepEqual(edited.parts[0].measures[2].navigation,{jump:{kind:'dc',until:'auto'}});
  assert.deepEqual(edited.parts[1].measures[2].navigation,edited.parts[0].measures[2].navigation);
  assert.deepEqual(C.deserialize(C.serialize(edited)),edited);
  assert.deepEqual(history.undo(),value);
  history.redo();history.execute({type:'set-navigation',measureId:value.parts[0].measures[2].id,mark:null});
  assert.equal(history.score.parts[0].measures[2].navigation,undefined);
});

test('missing or unreachable navigation targets are explicit playback errors while incomplete editing remains possible',()=>{
  const missingSegno=mark(fixture(3),2,'ds');assert.throws(()=>C.playbackMeasureOrder(missingSegno),/segno|target/i);
  const missingFine=mark(fixture(3),2,'dcFine');assert.throws(()=>C.buildTimeline(missingFine),/fine/i);
  let backwardCoda=mark(fixture(3),0,'coda');backwardCoda=mark(backwardCoda,1,'toCoda');
  assert.throws(()=>C.playbackMeasureOrder(backwardCoda),/coda|forward/i);
  let forwardSegno=mark(fixture(3),2,'segno');forwardSegno=mark(forwardSegno,0,'ds');
  assert.throws(()=>C.playbackMeasureOrder(forwardSegno),/segno|backward/i);
  const missingCoda=mark(fixture(3),2,'dcCoda');assert.throws(()=>C.exportMIDI(missingCoda),/coda/i);
});

test('duplicate markers and malformed navigation fields reject without mutating the last valid score',()=>{
  const value=mark(fixture(3),0,'segno'),history=new C.History(value);
  assert.throws(()=>history.execute({type:'set-navigation',measureId:value.parts[0].measures[1].id,mark:'segno'}),/duplicate|segno/i);
  assert.deepEqual(history.score,value);assert.equal(history.canUndo,false);
  for(const navigation of [{fine:'yes'},{jump:{kind:'other',until:'auto'}},{jump:{kind:'ds',until:'auto',target:''}},{segno:'a b'},{unknown:true}]){
    const invalid=C.clone(value);invalid.parts[0].measures[1].navigation=navigation;
    assert.ok(C.validateScore(invalid).length);assert.throws(()=>C.serialize(invalid));
  }
});

test('ordinary repeats remain intact and after-jump repeats follow their explicit policy',()=>{
  let value=fixture(4);value.parts[0].measures[0].repeatStart=true;value.parts[0].measures[1].repeatEnd=true;
  value=mark(value,3,'dc');
  assert.deepEqual(C.playbackMeasureOrder(value),[0,1,0,1,2,3,0,1,2,3]);
  value=C.applyCommand(value,{type:'update-measure',measureId:value.parts[0].measures[1].id,patch:{repeatAfterJump:true}});
  assert.deepEqual(C.playbackMeasureOrder(value),[0,1,0,1,2,3,0,1,0,1,2,3]);
  const xml=C.exportMusicXML(value);assert.match(xml,/after-jump="yes"/);
  assert.equal(C.importMusicXML(xml).parts[0].measures[1].repeatAfterJump,true);
});

test('a return without repeated sections takes the final volta ending',()=>{
  let value=fixture(4);value.parts[0].measures[0].repeatStart=true;
  Object.assign(value.parts[0].measures[1],{repeatEnd:true,ending:'1'});value.parts[0].measures[2].ending='2';
  value=mark(value,3,'dc');
  assert.deepEqual(C.playbackMeasureOrder(value),[0,1,0,2,3,0,2,3]);
});

test('a first-visit jump at a backward-repeat bar is not delayed until an extra ordinary repeat',()=>{
  let value=fixture(3);value.parts[0].measures[0].repeatStart=true;value.parts[0].measures[2].repeatEnd=true;
  value=mark(value,2,'dc');
  assert.deepEqual(C.playbackMeasureOrder(value),[0,1,2,0,1,2]);
});

test('al Fine reports a marker that becomes unreachable in the return volta instead of silently finishing elsewhere',()=>{
  let value=fixture(4);value.parts[0].measures[0].repeatStart=true;
  Object.assign(value.parts[0].measures[1],{repeatEnd:true,ending:'1'});value.parts[0].measures[2].ending='2';
  value=mark(value,1,'fine');value=mark(value,3,'dcFine');
  assert.throws(()=>C.playbackMeasureOrder(value),/fine|unreachable/i);
});

const whole='<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>';
function musicxml(measures){return '<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list><part id="P1">'+measures.map((body,index)=>'<measure number="'+(index+1)+'">'+(index===0?'<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>':'')+body+'</measure>').join('')+'</part></score-partwise>';}

test('independent MusicXML sound navigation imports and exports real destinations rather than words alone',()=>{
  const to='<direction><direction-type><words>To Coda</words></direction-type><sound tocoda="tail"/></direction>';
  const jump='<direction><direction-type><words>D.S. al Coda</words></direction-type><sound dalsegno="verse"/></direction>';
  const xml=musicxml([whole,'<direction><direction-type><segno/></direction-type><sound segno="verse"/></direction>'+whole,whole+to,whole+jump,'<direction><direction-type><coda/></direction-type><sound coda="tail"/></direction>'+whole]);
  const value=C.importMusicXML(xml);assert.deepEqual(C.playbackMeasureOrder(value),[0,1,2,3,1,2,4]);
  const exported=C.exportMusicXML(value);assert.match(exported,/<sound[^>]*segno="verse"/);assert.match(exported,/<sound[^>]*dalsegno="verse"/);assert.match(exported,/<sound[^>]*tocoda="tail"/);assert.match(exported,/<sound[^>]*coda="tail"/);
  assert.deepEqual(C.playbackMeasureOrder(C.importMusicXML(exported)),[0,1,2,3,1,2,4]);
});

test('Fine and Da Capo use standard sound attributes and preserve their position after partial voices',()=>{
  let value=fixture(3);value.parts[0].measures[1].events=[C.makeNote(64)];value=mark(value,1,'fine');value=mark(value,2,'dcFine');
  const xml=C.exportMusicXML(value);assert.match(xml,/<sound[^>]*fine="yes"/);assert.match(xml,/<sound[^>]*dacapo="yes"/);
  const imported=C.importMusicXML(xml);assert.deepEqual(C.playbackMeasureOrder(imported),[0,1,2,0,1]);
  assert.equal(imported.parts[0].measures[1].events[0].duration,4);
});

test('unsupported interior navigation and non-default time-only directives fail explicitly',()=>{
  const interior=musicxml(['<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note><direction><direction-type><words>D.C.</words></direction-type><sound dacapo="yes"/></direction>']);
  assert.throws(()=>C.importMusicXML(interior),/navigation|boundary|position/i);
  const timed=musicxml([whole+'<direction><direction-type><words>D.C.</words></direction-type><sound dacapo="yes" time-only="3"/></direction>']);
  assert.throws(()=>C.importMusicXML(timed),/time-only|unsupported/i);
});

test('nested repeat expansion remains bounded even when navigation is present',()=>{
  let value=fixture(9);for(let i=0;i<4;i++)value.parts[0].measures[i].repeatStart=true;
  for(let i=4;i<8;i++){value.parts[0].measures[i].repeatEnd=true;value.parts[0].measures[i].repeatCount=16;}
  value=mark(value,8,'dc');assert.throws(()=>C.playbackMeasureOrder(value),/limit|expansion/i);
});
