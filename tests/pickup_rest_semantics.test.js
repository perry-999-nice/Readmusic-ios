const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../web/core.js');
const N = require('../web/notation.js');

function score(template = 'piano') {
  const value = C.createScore(template);
  value.bpm = 120;
  for (const part of value.parts) part.measures = part.measures.slice(0, 3);
  return value;
}
function ids(value) { return value.parts.map(part => part.measures.map(measure => measure.id)); }

test('pickup shortens only its actual quarter-beat capacity and preserves later meter and playback spacing', () => {
  let value = score();
  value.parts[0].measures.forEach((measure, i) => measure.events.push(C.makeNote(60 + i)));
  value = C.applyCommand(value, { type: 'set-pickup', measureId: value.parts[0].measures[0].id, duration: { n: 1, d: 1 } });
  const [first, second] = value.parts[0].measures;
  assert.equal(first.time, null);
  assert.equal(second.time, null);
  assert.deepEqual(C.effectiveTime(value, value.parts[0].id, second.id), { beats: 4, beatType: 4 });
  assert.deepEqual(C.measureCapacity(value, value.parts[0].id, first.id), { n: 1, d: 1 });
  assert.deepEqual(C.measureCapacity(value, value.parts[0].id, second.id), { n: 4, d: 1 });
  assert.deepEqual(C.buildTimeline(value).events.map(event => event.time), [0, 0.5, 2.5]);
});

test('fractional compound-meter pickups remain exact and synchronize all parts in one undo step', () => {
  const value = score('piano_violin'); value.time = { beats: 6, beatType: 8 };
  for (const part of value.parts) part.measures[0].events.push(C.makeNote(60, { duration: 4, dots: 1 }));
  const history = new C.History(value);
  history.execute({ type: 'set-pickup', measureId: value.parts[1].measures[0].id, duration: { n: 3, d: 2 } });
  for (const part of history.score.parts) assert.deepEqual(part.measures[0].pickup, { n: 3, d: 2 });
  assert.equal(C.buildTimeline(history.score).duration, 3.75);
  assert.deepEqual(history.undo(), value);
});

test('pickup commands reject zero, oversized, malformed and note-truncating durations atomically', () => {
  const value = score(); value.parts[0].measures[0].events.push(C.makeNote(60, { duration: 2 }));
  const history = new C.History(value), measureId = value.parts[0].measures[0].id;
  for (const duration of [{n:0,d:1},{n:4,d:1},{n:1,d:0},{n:1.5,d:1},{n:1,d:1}]) {
    assert.throws(() => history.execute({type:'set-pickup',measureId,duration}));
    assert.deepEqual(history.score,value);
    assert.equal(history.canUndo,false);
  }
});

test('three 3/4 full-rest measures preserve later music, every staff and one-step undo', () => {
  const value = score('piano_violin'); value.time={beats:3,beatType:4};
  value.parts.forEach(part => { part.measures[0].events.push(C.makeNote(60)); part.measures[1].events.push(C.makeNote(62)); });
  const originalIds=ids(value),history=new C.History(value);
  const out=history.execute({type:'insert-rest-measures',measureId:value.parts[0].measures[0].id,count:3,position:'after'});
  for(let pi=0;pi<out.parts.length;pi++) {
    const part=out.parts[pi]; assert.equal(part.measures.length,6); assert.equal(part.measures[4].id,originalIds[pi][1]);
    assert.equal(part.measures[1].multipleRest,3);
    for(const measure of part.measures.slice(1,4)) for(let staff=1;staff<=part.staves;staff++) {
      const rests=measure.events.filter(event=>event.staff===staff);
      assert.equal(rests.length,1); assert.equal(rests[0].type,'rest');
      assert.deepEqual(C.durationOf(rests[0]),{n:3,d:1});
    }
  }
  assert.equal(C.buildTimeline(out).events.filter(event=>event.partId===out.parts[0].id)[1].time,6);
  assert.deepEqual(history.undo(),value); assert.deepEqual(history.redo(),out);
});

test('at-position rest groups include the target, preserve later notes and reject overwriting any part', () => {
  const value=score('piano_violin'); value.time={beats:6,beatType:8};
  value.parts.forEach(part=>part.measures[2].events.push(C.makeNote(67)));
  const out=C.applyCommand(value,{type:'insert-rest-measures',measureId:value.parts[0].measures[1].id,count:2,position:'at'});
  assert.equal(out.parts[0].measures.length,4);
  assert.equal(out.parts[0].measures[1].id,value.parts[0].measures[1].id);
  assert.equal(out.parts[0].measures[3].id,value.parts[0].measures[2].id);
  assert.deepEqual(C.durationOf(out.parts[0].measures[1].events[0]),{n:3,d:1});
  value.parts[1].measures[1].events.push(C.makeNote(72));
  assert.throws(()=>C.applyCommand(value,{type:'insert-rest-measures',measureId:value.parts[0].measures[1].id,count:2,position:'at'}),/overwrit|note|occupied/i);
});

test('full-measure rests represent odd and large meters exactly without artificial tuplet notation', () => {
  for(const [time,want] of [[{beats:5,beatType:8},{n:5,d:2}],[{beats:32,beatType:1},{n:128,d:1}]]) {
    const value=score();value.time=time;
    const out=C.applyCommand(value,{type:'insert-rest-measures',measureId:value.parts[0].measures[0].id,count:1,position:'at'});
    const rest=out.parts[0].measures[0].events[0];
    assert.deepEqual(C.durationOf(rest),want);assert.equal(rest.tuplet,null);
    const xml=C.exportMusicXML(out);
    assert.match(xml,/<rest measure="yes"\s*\/>/);
    assert.doesNotMatch(xml,/<time-modification>/);
    assert.deepEqual(C.durationOf(C.importMusicXML(xml).parts[0].measures[0].events[0]),want);
  }
});

test('MusicXML implicit pickup roundtrip keeps nominal time and inferred actual length', () => {
  const xml='<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list><part id="P1"><measure number="0" implicit="yes"><attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type></note></measure><measure number="1"><note><pitch><step>D</step><octave>4</octave></pitch><duration>8</duration><type>whole</type></note></measure></part></score-partwise>';
  const imported=C.importMusicXML(xml);assert.deepEqual(imported.parts[0].measures[0].pickup,{n:1,d:1});
  assert.deepEqual(imported.time,{beats:4,beatType:4});
  const exported=C.exportMusicXML(imported);assert.match(exported,/<measure[^>]*implicit="yes"/);
  const again=C.importMusicXML(exported);assert.deepEqual(again.parts[0].measures[0].pickup,{n:1,d:1});
  assert.deepEqual(C.measureCapacity(again,again.parts[0].id,again.parts[0].measures[1].id),{n:4,d:1});
});

test('MusicXML multiple-rest import/export preserves count, silent bars and following playback position', () => {
  const rest='<note><rest measure="yes"/><duration>3</duration><voice>1</voice><staff>1</staff></note>';
  const xml='<score-partwise><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>3</beats><beat-type>4</beat-type></time><measure-style><multiple-rest>3</multiple-rest></measure-style></attributes>'+rest+'</measure><measure number="2">'+rest+'</measure><measure number="3">'+rest+'</measure><measure number="4"><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>';
  const value=C.importMusicXML(xml);value.bpm=120;
  assert.equal(value.parts[0].measures[0].multipleRest,3);
  assert.equal(C.buildTimeline(value).events[0].time,4.5);
  const exported=C.exportMusicXML(value);assert.match(exported,/<multiple-rest>3<\/multiple-rest>/);
  const roundtrip=C.importMusicXML(exported);assert.equal(roundtrip.parts[0].measures[0].multipleRest,3);
  assert.equal(C.buildTimeline(roundtrip).events[0].time,4.5);
});

test('notation compacts a multi-rest once per staff and retains hit regions for every underlying measure', () => {
  const value=score();value.time={beats:3,beatType:4};
  const out=C.applyCommand(value,{type:'insert-rest-measures',measureId:value.parts[0].measures[0].id,count:3,position:'at'});
  const image=N.renderSVG(out,{width:1000});
  assert.equal((image.svg.match(/class="multiple-rest"/g)||[]).length,2);
  assert.equal((image.svg.match(/class="multiple-rest-count"/g)||[]).length,2);
  for(const measure of out.parts[0].measures.slice(0,3)) assert.ok(image.hitMap.some(hit=>hit.measureId===measure.id));
  assert.equal(image.systems[0].startMeasure,0);assert.equal(image.systems[0].endMeasure,3);
});

test('validator rejects truncated, overlapping, non-silent and underfilled rest groups', () => {
  const value=score();value.time={beats:3,beatType:4};
  const out=C.applyCommand(value,{type:'insert-rest-measures',measureId:value.parts[0].measures[0].id,count:2,position:'at'});
  for(const mutate of [
    d=>d.parts[0].measures[0].multipleRest=99,
    d=>d.parts[0].measures[1].multipleRest=2,
    d=>d.parts[0].measures[1].events.splice(0,1,C.makeNote(60)),
    d=>d.parts[0].measures[1].events[0].measureRest={n:2,d:1},
    d=>d.parts[0].measures[0].pickup={n:1,d:1}
  ]) {const invalid=C.clone(out);mutate(invalid);assert.ok(C.validateScore(invalid).length>0);assert.throws(()=>C.serialize(invalid));}
});

test('editing a grouped rest dissolves its visual grouping and leaves a normal editable duration', () => {
  const value=score();value.time={beats:3,beatType:4};
  let out=C.applyCommand(value,{type:'insert-rest-measures',measureId:value.parts[0].measures[0].id,count:2,position:'at'});
  const event=out.parts[0].measures[0].events[0];
  out=C.applyCommand(out,{type:'update-event',eventId:event.id,patch:{duration:4,dots:0,tuplet:null}});
  assert.equal(out.parts[0].measures[0].multipleRest,undefined);
  assert.equal(out.parts[0].measures[0].events[0].measureRest,undefined);
  assert.deepEqual(C.durationOf(out.parts[0].measures[0].events[0]),{n:1,d:1});
  assert.deepEqual(C.validateScore(out),[]);
});

test('adding a new part to a score with a pickup preserves the shared shortened measure', () => {
  const value=score();
  let out=C.applyCommand(value,{type:'set-pickup',measureId:value.parts[0].measures[0].id,duration:{n:1,d:1}});
  out=C.applyCommand(out,{type:'add-part',instrument:'violin',name:'Violin'});
  assert.deepEqual(out.parts[1].measures[0].pickup,{n:1,d:1});
  assert.deepEqual(C.validateScore(out),[]);
});

test('deleting a meter-change bar keeps remaining full-measure rests valid in the resulting inherited meter', () => {
  const value=score();value.parts[0].measures[0].time={beats:3,beatType:4};
  let out=C.applyCommand(value,{type:'insert-rest-measures',measureId:value.parts[0].measures[0].id,count:2,position:'at'});
  out=C.applyCommand(out,{type:'delete-measure',measureId:out.parts[0].measures[0].id});
  assert.deepEqual(C.durationOf(out.parts[0].measures[0].events[0]),{n:4,d:1});
  assert.equal(out.parts[0].measures[0].multipleRest,undefined);
  assert.deepEqual(C.validateScore(out),[]);
});

test('an empty pickup exports an explicit forward so its exact capacity survives MusicXML', () => {
  const value=score();
  const out=C.applyCommand(value,{type:'set-pickup',measureId:value.parts[0].measures[0].id,duration:{n:1,d:2}});
  const xml=C.exportMusicXML(out);assert.match(xml,/<forward><duration>1<\/duration><\/forward>/);
  const roundtrip=C.importMusicXML(xml);
  assert.deepEqual(roundtrip.parts[0].measures[0].pickup,{n:1,d:2});
});
