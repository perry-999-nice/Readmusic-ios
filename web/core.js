(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreCore = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // This model is independent of any engraving engine or platform service.
  const LIMIT = Object.freeze({parts:32, measures:4096, events:100000, text:16384, input:8*1024*1024, timeline:32768});
  const SOURCE_IMAGE_LIMITS = Object.freeze({bytes:2*1024*1024,dimension:4096,pixels:4000000});
  // Retain only four validated immutable data URLs, never decoded byte buffers.
  const sourceImageValidationCache = new Map();
  const DENOMINATORS = [1,2,4,8,16,32,64];
  const NOTATIONS = ['stave','jianpu','tab','tab4','tab6','percussion'];
  const SPANS = ['slur','tie','pedal','crescendo','diminuendo','ottava','glissando'];
  const STEPS = {C:0,D:2,E:4,F:5,G:7,A:9,B:11};
  let serial = 0;
  const id = prefix => prefix+'-'+Date.now().toString(36)+'-'+(++serial).toString(36)+'-'+Math.random().toString(36).slice(2,9);
  const object = x => x!==null && typeof x==='object' && !Array.isArray(x);
  const integer = (x,a,b) => Number.isSafeInteger(x) && x>=a && x<=b;
  const numeric = (x,a,b) => typeof x==='number' && Number.isFinite(x) && x>=a && x<=b;
  const textValue = x => typeof x==='string' && x.length<=LIMIT.text && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x);
  function fail(message) { throw new Error(message); }
  function safeTree(x,depth,seen) {
    if(depth>64) fail('Data nesting exceeds limit');
    if(x===undefined || x===null || typeof x==='string' || typeof x==='boolean') return;
    if(typeof x==='number') { if(!Number.isFinite(x)) fail('Non-finite number');return; }
    if(typeof x!=='object') fail('Unsupported data value');
    if(seen.has(x)) fail('Cyclic data');seen.add(x);
    if(Array.isArray(x)&&x.length>LIMIT.events) fail('Array exceeds limit');
    const keys=Object.keys(x);if(keys.length>LIMIT.events) fail('Object exceeds limit');
    for(const k of keys) {if(k==='__proto__'||k==='constructor'||k==='prototype') fail('Unsafe property');safeTree(x[k],depth+1,seen);}
    seen.delete(x);
  }
  function clone(value) {
    safeTree(value,0,new Set());if(value===undefined)return undefined;
    // JSON parsing duplicates multi-megabyte image strings in every history
    // snapshot. A verified score attachment is flat data: copy its object while
    // sharing only the immutable string, and deeply clone the editable score.
    if(object(value)&&value.schemaVersion===1&&Array.isArray(value.parts)&&Object.hasOwn(value,'sourceImage')&&!validateSourceImage(value.sourceImage).length){
      const remainder=Object.assign({},value);delete remainder.sourceImage;
      const result=JSON.parse(JSON.stringify(remainder));result.sourceImage=Object.assign({},value.sourceImage);return result;
    }
    return JSON.parse(JSON.stringify(value));
  }
  // Attachments are inert raster data, never HTML, URLs, SVG or engraving data.
  // Check the encoded bytes as well as the declared MIME type and dimensions.
  function validateSourceImage(image) {
    try {
      if(!object(image)||Object.keys(image).some(key=>!['mime','width','height','dataUrl'].includes(key)))fail('Invalid source image fields');
      if(!['image/png','image/jpeg'].includes(image.mime)||!integer(image.width,1,SOURCE_IMAGE_LIMITS.dimension)||!integer(image.height,1,SOURCE_IMAGE_LIMITS.dimension)||image.width*image.height>SOURCE_IMAGE_LIMITS.pixels)fail('Invalid source image type or dimensions');
      const prefix='data:'+image.mime+';base64,';
      if(typeof image.dataUrl!=='string'||!image.dataUrl.startsWith(prefix)||image.dataUrl.length>prefix.length+4*Math.ceil(SOURCE_IMAGE_LIMITS.bytes/3))fail('Invalid source image data or size');
      const cached=sourceImageValidationCache.get(image.dataUrl);
      if(cached&&cached.mime===image.mime&&cached.width===image.width&&cached.height===image.height)return [];
      const encoded=image.dataUrl.slice(prefix.length),alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      if(!encoded.length||encoded.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))fail('Invalid source image base64');
      const padding=encoded.endsWith('==')?2:encoded.endsWith('=')?1:0,length=encoded.length/4*3-padding;
      if(length>SOURCE_IMAGE_LIMITS.bytes||(padding===2&&(alphabet.indexOf(encoded[encoded.length-3])&15))||(padding===1&&(alphabet.indexOf(encoded[encoded.length-2])&3)))fail('Invalid source image base64 or size');
      const bytes=new Uint8Array(length);let cursor=0;
      for(let at=0;at<encoded.length;at+=4){const value=(alphabet.indexOf(encoded[at])<<18)|(alphabet.indexOf(encoded[at+1])<<12)|((encoded[at+2]==='='?0:alphabet.indexOf(encoded[at+2]))<<6)|(encoded[at+3]==='='?0:alphabet.indexOf(encoded[at+3]));for(const shift of [16,8,0])if(cursor<length)bytes[cursor++]=(value>>>shift)&255;}
      const u32=at=>(bytes[at]*16777216+bytes[at+1]*65536+bytes[at+2]*256+bytes[at+3]);
      const u16=at=>bytes[at]*256+bytes[at+1];let width=0,height=0;
      if(image.mime==='image/png'){
        if(length<57||[137,80,78,71,13,10,26,10].some((value,at)=>bytes[at]!==value))fail('Invalid source image PNG signature');
        let at=8,header=false,data=false,end=false;
        while(at+12<=length){const count=u32(at),kind=String.fromCharCode(...bytes.subarray(at+4,at+8));if(count>length-at-12||!/^\w{4}$/.test(kind))fail('Invalid source image PNG chunk');
          if(!header){if(kind!=='IHDR'||count!==13)fail('Invalid source image PNG header');width=u32(at+8);height=u32(at+12);const depth=bytes[at+16],color=bytes[at+17],depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};if(!depths[color]||!depths[color].includes(depth)||bytes[at+18]!==0||bytes[at+19]!==0||bytes[at+20]>1)fail('Invalid source image PNG format');header=true;}
          else if(kind==='IHDR')fail('Invalid source image duplicate PNG header');
          if(kind==='IDAT'&&count)data=true;
          at+=count+12;if(kind==='IEND'){if(count!==0||at!==length)fail('Invalid source image PNG ending');end=true;break;}
        }
        if(!header||!data||!end)fail('Invalid source image incomplete PNG');
      }else{
        if(length<14||bytes[0]!==255||bytes[1]!==216||bytes[length-2]!==255||bytes[length-1]!==217)fail('Invalid source image JPEG signature');
        let at=2,scan=false;
        while(at<length-2){if(bytes[at++]!==255)fail('Invalid source image JPEG marker');while(bytes[at]===255)at++;const marker=bytes[at++];if(marker===0||marker===216||marker===217||marker>=208&&marker<=215)fail('Invalid source image JPEG structure');const count=u16(at);if(count<2||at+count>length-2)fail('Invalid source image JPEG segment');
          if([192,193,194].includes(marker)){if(width||count<11||bytes[at+2]!==8||![1,3,4].includes(bytes[at+7])||count!==8+3*bytes[at+7])fail('Invalid source image JPEG frame');height=u16(at+3);width=u16(at+5);}
          if(marker===218){if(!width||count<6)fail('Invalid source image JPEG scan');scan=true;break;}at+=count;
        }
        if(!scan)fail('Invalid source image incomplete JPEG');
      }
      if(width!==image.width||height!==image.height)fail('Source image dimensions disagree with encoded image');
      sourceImageValidationCache.set(image.dataUrl,{mime:image.mime,width,height});
      if(sourceImageValidationCache.size>4)sourceImageValidationCache.delete(sourceImageValidationCache.keys().next().value);
      return [];
    }catch(error){return [error.message];}
  }
  function gcd(a,b) {a=Math.abs(a);b=Math.abs(b);while(b){const t=a%b;a=b;b=t;}return a||1;}
  function fraction(n,d) {if(d===undefined)d=1;if(!Number.isSafeInteger(n)||!Number.isSafeInteger(d)||d===0)fail('Invalid rational number');if(d<0){n=-n;d=-d;}const g=gcd(n,d);return {n:n/g,d:d/g};}
  function add(a,b) {const g=gcd(a.d,b.d);return fraction(a.n*(b.d/g)+b.n*(a.d/g),a.d*(b.d/g));}
  function sub(a,b) {return add(a,{n:-b.n,d:b.d});}
  function mul(a,b) {const g=gcd(a.n,b.d),h=gcd(b.n,a.d);return fraction((a.n/g)*(b.n/h),(a.d/h)*(b.d/g));}
  function compare(a,b) {const d=sub(a,b);return d.n===0?0:d.n>0?1:-1;}
  function toNumber(a) {return a.n/a.d;}
  function durationOf(event) {
    if(event&&event.measureRest!==undefined){if(event.type!=='rest'||!validQuarterFraction(event.measureRest))fail('Invalid whole-measure rest duration');return fraction(event.measureRest.n,event.measureRest.d);}
    if(!event||!DENOMINATORS.includes(event.duration)||!integer(event.dots===undefined?0:event.dots,0,3))fail('Invalid event duration');
    let r=fraction(4,event.duration),f=fraction(1),v=fraction(1);
    for(let i=0;i<(event.dots||0);i++){v=mul(v,fraction(1,2));f=add(f,v);}r=mul(r,f);
    if(event.tuplet){if(!integer(event.tuplet.actual,1,64)||!integer(event.tuplet.normal,1,64))fail('Invalid tuplet');r=mul(r,fraction(event.tuplet.normal,event.tuplet.actual));}
    return r;
  }
  function validTime(t) {return object(t)&&integer(t.beats,1,32)&&DENOMINATORS.includes(t.beatType);}
  function measureDuration(time) {if(!validTime(time))fail('Invalid time signature');return fraction(time.beats*4,time.beatType);}
  function validQuarterFraction(value){return object(value)&&integer(value.n,1,1048576)&&integer(value.d,1,1048576)&&value.n/value.d<=128;}
  function meterAt(doc,part,index){let time=doc.time;for(let i=0;i<=index;i++)if(part.measures[i]&&part.measures[i].time)time=part.measures[i].time;return time;}
  function effectiveTime(doc,partId,measureId){const part=doc.parts.find(p=>p.id===partId);if(!part)fail('Part not found');const index=part.measures.findIndex(m=>m.id===measureId);if(index<0)fail('Measure not found in part');return clone(meterAt(doc,part,index));}
  function capacityAt(doc,part,index){const measure=part.measures[index];return measure&&measure.pickup!=null?fraction(measure.pickup.n,measure.pickup.d):measureDuration(meterAt(doc,part,index));}
  function measureCapacity(doc,partId,measureId){const part=doc.parts.find(p=>p.id===partId);if(!part)fail('Part not found');const index=part.measures.findIndex(m=>m.id===measureId);if(index<0)fail('Measure not found in part');return capacityAt(doc,part,index);}
  function laneLengths(measure){const lanes=new Map();for(const event of measure.events){const key=event.staff+':'+event.voice;lanes.set(key,add(lanes.get(key)||fraction(0),durationOf(event)));}return lanes;}
  function validateMeasureSemantics(doc,errors){
    for(const part of doc.parts){let covered=-1;
      for(let index=0;index<part.measures.length;index++){
        const measure=part.measures[index],normal=measureDuration(meterAt(doc,part,index));
        if(measure.pickup!=null&&(!validQuarterFraction(measure.pickup)||compare(measure.pickup,normal)>=0)){errors.push('Invalid pickup duration');continue;}
        const capacity=capacityAt(doc,part,index),lanes=laneLengths(measure);
        if(measure.pickup!=null&&Array.from(lanes.values()).some(length=>compare(length,capacity)>0))errors.push('Pickup would truncate existing notes');
        for(const event of measure.events)if(event.measureRest!==undefined){
          if(event.type!=='rest'||compare(durationOf(event),capacity)!==0||measure.events.filter(other=>other.staff===event.staff&&other.voice===event.voice).length!==1)errors.push('Whole-measure rest must fill its otherwise empty voice');
        }
        if(measure.multipleRest!==undefined){
          const count=measure.multipleRest;
          if(!integer(count,1,32)||index+count>part.measures.length||index<=covered){errors.push('Invalid or overlapping multiple-rest group');continue;}
          covered=index+count-1;
          const meter=meterAt(doc,part,index);
          for(let offset=0;offset<count;offset++){
            const member=part.measures[index+offset],memberMeter=meterAt(doc,part,index+offset);
            if(member.pickup!=null||member.events.some(event=>event.type!=='rest')||memberMeter.beats!==meter.beats||memberMeter.beatType!==meter.beatType||Array.from(laneLengths(member).values()).some(length=>compare(length,normal)!==0))errors.push('Multiple-rest group must contain complete silent measures of one meter');
            if(offset&&(member.time!==null||member.key!==null||member.bpm!==null||member.breakBefore||member.repeatStart||member.repeatEnd||member.ending||member.navigation||member.barline!=='single'))errors.push('Multiple-rest group hides a notation boundary');
          }
        }
      }
    }
    for(let index=0;index<doc.parts[0].measures.length;index++){
      const durations=doc.parts.map(part=>part.measures[index].pickup).filter(value=>value!=null);
      if(durations.length&&(durations.length!==doc.parts.length||durations.some(value=>validQuarterFraction(value)&&validQuarterFraction(durations[0])&&compare(value,durations[0])!==0)))errors.push('Pickup duration differs between parts');
    }
  }
  function dissolveRestGroups(doc,index){for(const part of doc.parts)for(let start=0;start<part.measures.length;start++){const measure=part.measures[start];if(measure.multipleRest!==undefined&&index>=start&&index<start+measure.multipleRest)delete measure.multipleRest;}}
  function refreshMeasureRests(doc){for(const part of doc.parts)part.measures.forEach((measure,index)=>{for(const event of measure.events)if(event.measureRest!==undefined)event.measureRest=capacityAt(doc,part,index);});}
  function fillRestMeasure(doc,part,measure,index){measure.events=Array.from({length:part.staves},(_,staff)=>makeRest({duration:1,dots:0,voice:1,staff:staff+1,tuplet:null,measureRest:capacityAt(doc,part,index)}));}
  // MusicXML 4.0 playback attributes and repeat policy:
  // https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/sound/
  // https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/repeat/
  const navigationToken=value=>typeof value==='string'&&/^\S{1,64}$/u.test(value)&&textValue(value);
  function validNavigation(navigation){
    if(!object(navigation)||!Object.keys(navigation).length||Object.keys(navigation).some(key=>!['segno','coda','toCoda','fine','jump'].includes(key)))return false;
    for(const key of ['segno','coda','toCoda'])if(navigation[key]!==undefined&&!navigationToken(navigation[key]))return false;
    if(navigation.fine!==undefined&&navigation.fine!==true)return false;
    if(navigation.jump!==undefined){const jump=navigation.jump;if(!object(jump)||Object.keys(jump).some(key=>!['kind','until','target','coda'].includes(key))||!['dc','ds'].includes(jump.kind)||!['auto','fine','coda'].includes(jump.until))return false;if(jump.kind==='ds'&&!navigationToken(jump.target))return false;if(jump.kind==='dc'&&jump.target!==undefined)return false;if(jump.coda!==undefined&&(!navigationToken(jump.coda)||jump.until!=='coda'))return false;}
    return true;
  }
  function validateNavigation(doc,errors){
    const markers={segno:new Set(),coda:new Set()};
    for(let index=0;index<doc.parts[0].measures.length;index++){
      const values=doc.parts.map(part=>part.measures[index].navigation),first=values[0];
      if(values.some(value=>value!==undefined&&!validNavigation(value))){errors.push('Invalid navigation fields');continue;}
      if(values.some(value=>JSON.stringify(value)!==JSON.stringify(first)))errors.push('Navigation differs between parts');
      if(first)for(const key of ['segno','coda'])if(first[key]){if(markers[key].has(first[key]))errors.push('Duplicate '+key+' marker: '+first[key]);markers[key].add(first[key]);}
      for(const part of doc.parts){const policy=part.measures[index].repeatAfterJump;if(policy!==undefined&&typeof policy!=='boolean')errors.push('Invalid after-jump repeat policy');}
    }
  }
  function navigationTargets(doc){
    const measures=doc.parts[0].measures,segno=new Map(),coda=new Map();
    measures.forEach((measure,index)=>{const navigation=measure.navigation||{};if(navigation.segno)segno.set(navigation.segno,index);if(navigation.coda)coda.set(navigation.coda,index);});
    measures.forEach((measure,index)=>{const navigation=measure.navigation||{},jump=navigation.jump;
      if(navigation.toCoda&&(!coda.has(navigation.toCoda)||coda.get(navigation.toCoda)<=index))fail('To Coda requires a matching forward coda target');
      if(!jump)return;const start=jump.kind==='dc'?0:segno.get(jump.target);
      if(start===undefined||start>index)fail('Dal Segno requires a matching earlier segno target');
      if(jump.until==='fine'&&!measures.some((candidate,at)=>at>=start&&at<=index&&candidate.navigation&&candidate.navigation.fine))fail('The requested return has no reachable Fine marker');
      if(jump.until==='coda'&&!measures.some((candidate,at)=>{const n=candidate.navigation;return at>=start&&at<=index&&n&&n.toCoda&&(!jump.coda||n.toCoda===jump.coda)&&coda.has(n.toCoda)&&coda.get(n.toCoda)>at;}))fail('The requested return has no reachable To Coda and coda target');
    });
    return {segno,coda};
  }
  function setNavigation(doc,command){
    const target=findMeasure(doc,command.measureId),mark=command.mark==='toCodaSign'?'toCoda':command.mark;
    if(mark!==null&&!['dc','dcFine','dcCoda','ds','dsFine','dsCoda','toCoda','coda','segno','fine'].includes(mark))fail('Unsupported navigation mark');
    const navigation=clone(target.measure.navigation||{});
    if(mark===null){for(const part of doc.parts)delete part.measures[target.index].navigation;return;}
    if(['segno','coda','toCoda'].includes(mark))navigation[mark]=command.label||(mark==='segno'?'segno':'coda');
    else if(mark==='fine')navigation.fine=true;
    else{const kind=mark.startsWith('dc')?'dc':'ds',until=mark.endsWith('Fine')?'fine':mark.endsWith('Coda')?'coda':'auto';navigation.jump={kind,until};if(kind==='ds')navigation.jump.target=command.target||'segno';if(command.coda!==undefined)navigation.jump.coda=command.coda;}
    if(!validNavigation(navigation))fail('Invalid navigation mark or label');dissolveRestGroups(doc,target.index);
    for(const part of doc.parts)part.measures[target.index].navigation=clone(navigation);
  }
  function midiToPitch(midi,preferFlats) {
    if(!integer(midi,0,127))fail('MIDI pitch must be 0–127');
    const sharp=[['C',0],['C',1],['D',0],['D',1],['E',0],['F',0],['F',1],['G',0],['G',1],['A',0],['A',1],['B',0]];
    const flat=[['C',0],['D',-1],['D',0],['E',-1],['E',0],['F',0],['G',-1],['G',0],['A',-1],['A',0],['B',-1],['B',0]];
    const p=(preferFlats?flat:sharp)[midi%12];return {midi,step:p[0],alter:p[1],octave:Math.floor(midi/12)-1,string:1,fret:0};
  }
  function pitchToMidi(pitch) {if(!object(pitch)||!Object.hasOwn(STEPS,pitch.step)||!integer(pitch.alter===undefined?0:pitch.alter,-2,2)||!integer(pitch.octave,-1,9))fail('Invalid spelled pitch');const n=(pitch.octave+1)*12+STEPS[pitch.step]+(pitch.alter||0);if(!integer(n,0,127))fail('Pitch outside MIDI range');return n;}
  function makeNote(midi,options) {
    if(midi===undefined)midi=60;const p=midiToPitch(midi);options=options||{};if(!object(options))fail('Invalid note options');
    const e=Object.assign({id:id('e'),type:'note',pitches:[p],duration:4,dots:0,voice:1,staff:1,tuplet:null,lyrics:[],fingering:'',chord:'',dynamic:'',articulations:[],ornaments:[],grace:'',tie:false,slur:false,text:''},clone(options));
    const errors=[];validateEvent(e,2,new Set(),errors);if(errors.length)fail(errors.join('; '));return e;
  }
  function makeRest(options) {const e=makeNote(60,Object.assign({},options||{},{type:'rest',pitches:[]}));return e;}
  const TEMPLATES = [
    {id:'guitar',name:'吉他谱',instrument:'guitar',notation:'tab6'},
    {id:'drum',name:'鼓谱',instrument:'drums',notation:'percussion',clef:'percussion'},
    {id:'vocal',name:'简谱',instrument:'vocal',notation:'jianpu'},
    {id:'ukulele',name:'尤克里里谱',instrument:'ukulele',notation:'tab4'},
    {id:'piano_vocal',name:'钢琴声乐谱',parts:[['钢琴','piano','treble',2],['声乐','vocal','treble',1]]},
    {id:'piano_jianpu',name:'钢琴简谱',parts:[['钢琴','piano','treble',2],['简谱','vocal','treble',1,'jianpu']]},
    {id:'guzheng',name:'古筝谱',instrument:'guzheng',notation:'jianpu'},
    {id:'bass_stave',name:'贝斯五线谱',instrument:'bass',clef:'bass'},
    {id:'piano_violin',name:'钢琴小提琴谱',parts:[['钢琴','piano','treble',2],['小提琴','violin','treble',1]]},
    {id:'piano',name:'钢琴谱',instrument:'piano',staves:2},
    {id:'guitar_vocal',name:'吉他声乐谱',parts:[['吉他','guitar','treble',1,'tab6'],['声乐','vocal','treble',1]]},
    {id:'bass_tab4',name:'贝斯四线谱',instrument:'bass',notation:'tab4'},
    {id:'guzheng_single',name:'古筝简谱',instrument:'guzheng',notation:'jianpu'},
    {id:'ukulele_vocal',name:'尤克里里声乐谱',parts:[['尤克里里','ukulele','treble',1,'tab4'],['声乐','vocal','treble',1]]},
    {id:'guzheng_piano',name:'古筝钢琴谱',parts:[['古筝','guzheng','treble',1,'jianpu'],['钢琴','piano','treble',2]]},
    {id:'vocal_vocal',name:'双声部简谱',parts:[['声部一','vocal','treble',1,'jianpu'],['声部二','vocal','treble',1,'jianpu']]},
    {id:'piano_piano',name:'双钢琴谱',parts:[['钢琴一','piano','treble',2],['钢琴二','piano','treble',2]]},
    {id:'violin',name:'小提琴谱',instrument:'violin'}
  ].map(t=>Object.freeze(t));Object.freeze(TEMPLATES);
  function newMeasure() {return {id:id('m'),time:null,key:null,bpm:null,barline:'single',repeatStart:false,repeatEnd:false,repeatCount:2,ending:'',breakBefore:false,events:[]};}
  function newPart(instrument,name,notation,staves,count,clef) {return {id:id('p'),name:name||instrument,instrument:instrument||'piano',notation:notation||'stave',clef:clef||'treble',staves:staves||1,volume:.8,muted:false,solo:false,measures:Array.from({length:count||4},newMeasure)};}
  function createScore(templateId) {
    const t=TEMPLATES.find(x=>x.id===(templateId===undefined?'piano':templateId));if(!t)fail('Unknown template');
    const parts=t.parts?t.parts.map(p=>newPart(p[1],p[0],p[4]||'stave',p[3]||1,4,p[2])):[newPart(t.instrument,t.name,t.notation,t.staves,4,t.clef)];
    return {schemaVersion:1,id:id('score'),title:'Untitled',subtitle:'',composer:'',lyricist:'',bpm:80,key:0,time:{beats:4,beatType:4},notation:t.notation||'stave',page:{paper:'A4',orientation:'portrait',measuresPerSystem:2,staffScale:1,lyricSize:16},parts,spanners:[]};
  }
  function checkId(value,ids,errors,label) {if(typeof value!=='string'||!value.length||value.length>160)errors.push(label+' invalid id');else if(ids.has(value))errors.push('Duplicate id: '+value);else ids.add(value);}
  function validateEvent(e,staves,ids,errors) {
    if(!object(e)){errors.push('Event must be an object');return;}checkId(e.id,ids,errors,'Event');
    if(!['note','rest'].includes(e.type))errors.push('Invalid event type');
    if(!Array.isArray(e.pitches)||e.pitches.length>32||(e.type==='note'&&!e.pitches.length)||(e.type==='rest'&&e.pitches.length))errors.push('Invalid event pitches');
    else for(const p of e.pitches){try{if(pitchToMidi(p)!==p.midi)errors.push('Pitch spelling disagrees with MIDI');if(!integer(p.string,1,12)||!integer(p.fret,0,36))errors.push('Invalid string/fret');}catch(_){errors.push('Invalid pitch');}}
    try{durationOf(e);}catch(_){errors.push('Invalid event duration or tuplet');}
    if(e.measureRest!==undefined&&(e.type!=='rest'||e.duration!==1||e.dots!==0||e.tuplet!==null))errors.push('Invalid whole-measure rest notation');
    if(!integer(e.voice,1,16)||!integer(e.staff,1,staves))errors.push('Invalid event voice/staff');
    for(const k of ['lyrics','articulations','ornaments'])if(!Array.isArray(e[k])||e[k].length>64||e[k].some(v=>!textValue(v)))errors.push('Invalid '+k);
    for(const k of ['fingering','chord','dynamic','grace'])if(!textValue(e[k]))errors.push('Invalid '+k);
    if(e.text!==undefined&&!textValue(e.text))errors.push('Invalid event text');
    if(typeof e.tie!=='boolean'||typeof e.slur!=='boolean')errors.push('Invalid tie/slur flags');
  }
  function validateScore(doc) {
    const errors=[];try{safeTree(doc,0,new Set());}catch(e){return [e.message];}
    if(!object(doc))return ['Score must be an object'];const ids=new Set(),eventIds=new Set();
    checkId(doc.id,ids,errors,'Score');if(doc.schemaVersion!==1)errors.push('Unsupported schema version');
    for(const k of ['title','subtitle','composer','lyricist'])if(!textValue(doc[k]))errors.push('Invalid '+k);
    if(doc.sourceImage!==undefined)errors.push(...validateSourceImage(doc.sourceImage));
    if(!numeric(doc.bpm,20,400))errors.push('Invalid bpm');if(!integer(doc.key,-7,7))errors.push('Invalid key');if(!validTime(doc.time))errors.push('Invalid time signature');if(!NOTATIONS.includes(doc.notation))errors.push('Invalid notation');
    const page=doc.page;if(!object(page)||!['A4','Letter','A3'].includes(page.paper)||!['portrait','landscape'].includes(page.orientation)||!integer(page.measuresPerSystem,1,16)||!numeric(page.staffScale,.4,3)||!numeric(page.lyricSize,6,48))errors.push('Invalid page settings');
    if(!Array.isArray(doc.parts)||!doc.parts.length||doc.parts.length>LIMIT.parts)return errors.concat('Invalid parts');
    let count=null,total=0;
    for(const p of doc.parts){
      if(!object(p)){errors.push('Invalid part');continue;}checkId(p.id,ids,errors,'Part');for(const k of ['name','instrument','clef'])if(!textValue(p[k]))errors.push('Invalid part '+k);
      if(!NOTATIONS.includes(p.notation)||!integer(p.staves,1,2)||!numeric(p.volume,0,1)||typeof p.muted!=='boolean'||typeof p.solo!=='boolean')errors.push('Invalid part properties');
      if(!Array.isArray(p.measures)||!p.measures.length||p.measures.length>LIMIT.measures){errors.push('Invalid measures');continue;}
      if(count!==null&&count!==p.measures.length)errors.push('Part measure counts differ');count=p.measures.length;
      for(const m of p.measures){
        if(!object(m)){errors.push('Invalid measure');continue;}checkId(m.id,ids,errors,'Measure');
        if(m.time!==null&&!validTime(m.time))errors.push('Invalid measure time');if(m.key!==null&&!integer(m.key,-7,7))errors.push('Invalid measure key');if(m.bpm!==null&&!numeric(m.bpm,20,400))errors.push('Invalid measure bpm');
        if(!['single','double','final','dashed','none','light-heavy','light-light'].includes(m.barline)||typeof m.repeatStart!=='boolean'||typeof m.repeatEnd!=='boolean'||typeof m.breakBefore!=='boolean'||!integer(m.repeatCount,2,16)||!textValue(m.ending)||!/^([1-9][0-9]?(\s*[-,]\s*[1-9][0-9]?)*)?$/.test(m.ending))errors.push('Invalid measure properties');
        if(!Array.isArray(m.events)){errors.push('Invalid events');continue;}total+=m.events.length;if(total>LIMIT.events)return errors.concat('Too many events');
        for(const e of m.events){validateEvent(e,p.staves,ids,errors);if(e&&typeof e.id==='string')eventIds.add(e.id);}
      }
    }
    if(!Array.isArray(doc.spanners)||doc.spanners.length>LIMIT.events)errors.push('Invalid spanners');
    else for(const s of doc.spanners){if(!object(s)){errors.push('Invalid span');continue;}checkId(s.id,ids,errors,'Span');if(!SPANS.includes(s.type)||!eventIds.has(s.fromId)||!eventIds.has(s.toId)||s.fromId===s.toId||!textValue(s.text))errors.push('Invalid span endpoints/type');}
    if(!errors.length)validateMeasureSemantics(doc,errors);
    if(!errors.length)validateNavigation(doc,errors);
    return errors;
  }
  function assertScore(doc){const e=validateScore(doc);if(e.length)fail(e.slice(0,12).join('; '));return doc;}
  function serialize(doc){assertScore(doc);const s=JSON.stringify(doc);if(s.length>LIMIT.input)fail('Document exceeds size limit');return s;}
  function deserialize(text){if(typeof text!=='string'||text.length>LIMIT.input)fail('Invalid document size');let d;try{d=JSON.parse(text);}catch(_){fail('Invalid JSON document');}return assertScore(d);}
  function patch(target,value,allowed) {if(!object(value))fail('Patch must be an object');for(const k of Object.keys(value)){if(!allowed.includes(k))fail('Unsupported patch field: '+k);target[k]=clone(value[k]);}}
  function findMeasure(doc,mid){for(const p of doc.parts){const index=p.measures.findIndex(m=>m.id===mid);if(index>=0)return {part:p,measure:p.measures[index],index};}fail('Measure not found');}
  function findEvent(doc,eid){for(const p of doc.parts)for(const m of p.measures){const index=m.events.findIndex(e=>e.id===eid);if(index>=0)return {part:p,measure:m,event:m.events[index],index};}fail('Event not found');}
  function cleanSpans(d){const ids=new Set(d.parts.flatMap(p=>p.measures.flatMap(m=>m.events.map(e=>e.id))));d.spanners=d.spanners.filter(s=>ids.has(s.fromId)&&ids.has(s.toId));}
  function applyCommand(doc,command) {
    assertScore(doc);if(!object(command)||typeof command.type!=='string')fail('Invalid command');safeTree(command,0,new Set());const d=clone(doc),c=command;
    switch(c.type){
      case 'batch':{if(!Array.isArray(c.commands)||!c.commands.length||c.commands.length>1000)fail('Invalid batch command');let result=d;for(const next of c.commands){if(!object(next)||next.type==='batch')fail('Nested batch commands are not supported');result=applyCommand(result,next);}return assertScore(result);}
      case 'insert':{const p=d.parts.find(x=>x.id===c.partId);if(!p)fail('Part not found');const mi=p.measures.findIndex(x=>x.id===c.measureId),m=p.measures[mi];if(!m)fail('Measure not found in part');const at=c.index===undefined?m.events.length:c.index;if(!integer(at,0,m.events.length))fail('Invalid event index');dissolveRestGroups(d,mi);m.events.splice(at,0,clone(c.event));break;}
      case 'delete':{const x=findEvent(d,c.eventId);dissolveRestGroups(d,findMeasure(d,x.measure.id).index);x.measure.events.splice(x.index,1);cleanSpans(d);break;}
      case 'update-event':{const x=findEvent(d,c.eventId);dissolveRestGroups(d,findMeasure(d,x.measure.id).index);patch(x.event,c.patch,['type','pitches','duration','dots','voice','staff','tuplet','lyrics','fingering','chord','dynamic','articulations','ornaments','grace','tie','slur','text','measureRest']);if(['type','duration','dots','tuplet'].some(key=>Object.hasOwn(c.patch,key))&&!Object.hasOwn(c.patch,'measureRest'))delete x.event.measureRest;break;}
      case 'add-measure':{const x=findMeasure(d,c.measureId);if(!['before','after'].includes(c.position))fail('Invalid measure position');dissolveRestGroups(d,x.index);for(const p of d.parts)p.measures.splice(x.index+(c.position==='after'?1:0),0,newMeasure());break;}
      case 'delete-measure':{const x=findMeasure(d,c.measureId);if(x.part.measures.length<=1)fail('At least one measure is required');dissolveRestGroups(d,x.index);for(const p of d.parts)p.measures.splice(x.index,1);cleanSpans(d);refreshMeasureRests(d);break;}
      case 'transpose':{if(!integer(c.semitones,-127,127))fail('Invalid transposition');const parts=c.partId?d.parts.filter(p=>p.id===c.partId):d.parts;if(!parts.length)fail('Part not found');for(const p of parts)for(const m of p.measures)for(const e of m.events)for(let i=0;i<e.pitches.length;i++){const old=e.pitches[i],next=midiToPitch(old.midi+c.semitones,d.key<0);e.pitches[i]=Object.assign(next,{string:old.string,fret:old.fret});}break;}
      case 'metadata':patch(d,c.patch,['title','subtitle','composer','lyricist','bpm','key','time','page']);if(Object.hasOwn(c.patch,'time'))refreshMeasureRests(d);break;
      case 'source-image':if(c.sourceImage===null)delete d.sourceImage;else{const errors=validateSourceImage(c.sourceImage);if(errors.length)fail(errors[0]);d.sourceImage=clone(c.sourceImage);}break;
      case 'update-measure':{const target=findMeasure(d,c.measureId);dissolveRestGroups(d,target.index);patch(target.measure,c.patch,['time','key','bpm','barline','repeatStart','repeatEnd','repeatCount','repeatAfterJump','ending','breakBefore']);if(Object.hasOwn(c.patch,'time'))refreshMeasureRests(d);break;}
      case 'set-navigation':setNavigation(d,c);break;
      case 'set-pickup':{
        const target=findMeasure(d,c.measureId);if(c.duration!==null&&!validQuarterFraction(c.duration))fail('Invalid pickup duration');dissolveRestGroups(d,target.index);
        for(const part of d.parts){const measure=part.measures[target.index];if(c.duration===null)delete measure.pickup;else measure.pickup=fraction(c.duration.n,c.duration.d);}
        refreshMeasureRests(d);break;
      }
      case 'insert-rest-measures':{
        const target=findMeasure(d,c.measureId),position=c.position||'after';if(!integer(c.count,1,32)||!['before','after','at'].includes(position))fail('Invalid rest-measure count or position');
        const index=target.index+(position==='after'?1:0),added=c.count-(position==='at'?1:0);
        if(d.parts[0].measures.length+added>LIMIT.measures)fail('Too many measures');
        if(position==='at'&&d.parts.some(part=>part.measures[index].pickup!=null||part.measures[index].events.some(event=>event.type!=='rest')))fail('Cannot overwrite an occupied or pickup measure with rests');
        dissolveRestGroups(d,target.index);
        for(const part of d.parts){
          if(position==='at'){delete part.measures[index].multipleRest;part.measures.splice(index+1,0,...Array.from({length:added},newMeasure));}
          else part.measures.splice(index,0,...Array.from({length:c.count},newMeasure));
          for(let offset=0;offset<c.count;offset++)fillRestMeasure(d,part,part.measures[index+offset],index+offset);
          part.measures[index].multipleRest=c.count;
        }
        cleanSpans(d);break;
      }
      case 'update-part':{const p=d.parts.find(x=>x.id===c.partId);if(!p)fail('Part not found');patch(p,c.patch,['name','instrument','notation','clef','staves','volume','muted','solo']);break;}
      case 'add-part':{const part=newPart(c.instrument||'piano',c.name||'Part',c.notation||'stave',c.staves||1,d.parts[0].measures.length);part.measures.forEach((measure,index)=>{const source=d.parts[0].measures[index];measure.time=clone(source.time);if(source.pickup!=null)measure.pickup=clone(source.pickup);if(source.navigation)measure.navigation=clone(source.navigation);});d.parts.push(part);break;}
      case 'remove-part':{const at=d.parts.findIndex(p=>p.id===c.partId);if(at<0)fail('Part not found');if(d.parts.length<=1)fail('At least one part is required');d.parts.splice(at,1);cleanSpans(d);break;}
      case 'notation':{if(!NOTATIONS.includes(c.notation))fail('Invalid notation');if(c.partId){const p=d.parts.find(p=>p.id===c.partId);if(!p)fail('Part not found');p.notation=c.notation;}else{d.notation=c.notation;d.parts.forEach(p=>p.notation=c.notation);}break;}
      case 'add-span':{const s=clone(c.span);if(s.id===undefined)s.id=id('span');if(s.text===undefined)s.text='';d.spanners.push(s);break;}
      case 'delete-span':{const i=d.spanners.findIndex(s=>s.id===c.spanId);if(i<0)fail('Span not found');d.spanners.splice(i,1);break;}
      default:fail('Unsupported command: '+c.type);
    }
    return assertScore(d);
  }
  class History {
    constructor(doc){assertScore(doc);this._score=clone(doc);this._past=[];this._future=[];}
    get score(){return clone(this._score);}get canUndo(){return this._past.length>0;}get canRedo(){return this._future.length>0;}
    execute(command){const next=applyCommand(this._score,command);this._past.push(this._score);if(this._past.length>200)this._past.shift();this._score=next;this._future=[];return this.score;}
    undo(){if(this.canUndo){this._future.push(this._score);this._score=this._past.pop();}return this.score;}
    redo(){if(this.canRedo){this._past.push(this._score);this._score=this._future.pop();}return this.score;}
  }
  function endingPass(text,pass){if(!text)return true;return text.split(',').some(x=>{const a=x.trim().split('-').map(Number);return a.length===1?a[0]===pass:pass>=a[0]&&pass<=a[1];});}
  function repeatOrder(doc){
    const ms=doc.parts[0].measures,out=[],stack=[],targets=navigationTargets(doc),taken=new Set(),repeatSpecs=new Map(),matching=[];
    ms.forEach((measure,index)=>{if(measure.repeatStart)matching.push(index);if(measure.repeatEnd){const start=matching.length?matching.pop():0;if(!repeatSpecs.has(start))repeatSpecs.set(start,{count:measure.repeatCount,afterJump:measure.repeatAfterJump===true});}});
    let i=0,lastPass=1,steps=0,returned=false,until='auto',codaTaken=false,requestedCoda=null,finishedAtFine=false;
    while(i<ms.length){if(++steps>LIMIT.timeline)fail('Repeat expansion exceeds playback limit');const m=ms[i];
      const spec=repeatSpecs.get(i);
      if((m.repeatStart||spec)&&(!stack.length||stack[stack.length-1].start!==i))stack.push({start:i,pass:returned&&!(spec&&spec.afterJump)?spec?spec.count:2:1,suppressed:returned&&!(spec&&spec.afterJump)});
      const frame=stack[stack.length-1],pass=frame?frame.pass:lastPass,played=endingPass(m.ending,pass),navigation=m.navigation||{};
      if(played)out.push(i);
      if(played&&returned&&navigation.fine&&until!=='coda'){finishedAtFine=true;break;}
      if(played&&returned&&!codaTaken&&until!=='fine'&&navigation.toCoda&&(!requestedCoda||requestedCoda===navigation.toCoda)){
        i=targets.coda.get(navigation.toCoda);codaTaken=true;stack.length=0;lastPass=2;continue;
      }
      if(played&&navigation.jump&&!taken.has(i)){
        const jump=navigation.jump;taken.add(i);returned=true;until=jump.until;codaTaken=false;requestedCoda=jump.coda||null;
        i=jump.kind==='dc'?0:targets.segno.get(jump.target);stack.length=0;lastPass=2;continue;
      }
      if(m.repeatEnd){let f=stack[stack.length-1];if(!f){f={start:0,pass:returned&&!m.repeatAfterJump?m.repeatCount:1,suppressed:returned&&!m.repeatAfterJump};stack.push(f);}if(!f.suppressed&&f.pass<m.repeatCount){f.pass++;i=f.start;continue;}lastPass=f.pass;stack.pop();}
      i++;
    }
    if(returned&&until==='fine'&&!finishedAtFine)fail('The requested Fine is unreachable on the return traversal');
    if(returned&&until==='coda'&&!codaTaken)fail('The requested To Coda is unreachable on the return traversal');
    return out;
  }
  function playbackMeasureOrder(doc){assertScore(doc);return repeatOrder(doc);}
  function octavePitchShifts(doc){
    const locations=new Map(),shifts=new Map();
    for(const part of doc.parts)part.measures.forEach((measure,mi)=>{
      const lanes=Object.create(null);
      for(const event of measure.events){
        const lane=event.staff+':'+event.voice,at=lanes[lane]||fraction(0);
        locations.set(event.id,{partId:part.id,staff:event.staff,measure:mi,at});
        lanes[lane]=add(at,durationOf(event));
      }
    });
    const positionCompare=(a,b)=>a.measure-b.measure||compare(a.at,b.at);
    const amounts={'8va':12,'8vb':-12,'15ma':24,'15mb':-24,'22ma':36,'22mb':-36};
    for(const span of doc.spanners){
      if(span.type!=='ottava')continue;
      const from=locations.get(span.fromId),to=locations.get(span.toId);
      if(!from||!to)continue;
      if(from.partId!==to.partId||from.staff!==to.staff)fail('An octave line must remain on one part and staff');
      const label=span.text||'8va',amount=amounts[label];
      if(amount===undefined)fail('Unsupported octave line: '+label);
      const start=positionCompare(from,to)<=0?from:to,end=start===from?to:from;
      for(const [eventId,location] of locations){
        if(location.partId===from.partId&&location.staff===from.staff&&positionCompare(location,start)>=0&&positionCompare(location,end)<=0)
          shifts.set(eventId,(shifts.get(eventId)||0)+amount);
      }
    }
    return shifts;
  }
  function metricTimeline(doc){
    assertScore(doc);const events=[],tempos=[{q:0,bpm:doc.bpm}],order=repeatOrder(doc),solo=doc.parts.some(p=>p.solo&&!p.muted),octaves=octavePitchShifts(doc),dynamics=new Map();let q=0,bpm=doc.bpm;
    const dynamicVelocity={pppp:8,ppp:16,pp:33,p:49,mp:64,mf:80,f:96,ff:112,fff:127,ffff:127};
    const signatures=[];let t=doc.time;for(let i=0;i<doc.parts[0].measures.length;i++){if(doc.parts[0].measures[i].time)t=doc.parts[0].measures[i].time;signatures[i]=t;}
    const sourceTempo=[];let bt=doc.bpm;for(let i=0;i<doc.parts[0].measures.length;i++){if(doc.parts[0].measures[i].bpm)bt=doc.parts[0].measures[i].bpm;sourceTempo[i]=bt;}
    for(const ordinal of order){if(sourceTempo[ordinal]!==bpm){bpm=sourceTempo[ordinal];tempos.push({q,bpm});}let span=toNumber(capacityAt(doc,doc.parts[0],ordinal));
      doc.parts.forEach((p,pi)=>{
        const m=p.measures[ordinal],lane=Object.create(null),scheduled=[];
        for(const e of m.events){
          const key=e.staff+':'+e.voice,at=lane[key]||fraction(0),length=durationOf(e);
          lane[key]=add(at,length);span=Math.max(span,toNumber(lane[key]));scheduled.push({e,at,length});
        }
        scheduled.sort((a,b)=>compare(a.at,b.at)||a.e.staff-b.e.staff||a.e.voice-b.e.voice);
        for(let start=0;start<scheduled.length;){
          let end=start+1;while(end<scheduled.length&&compare(scheduled[end].at,scheduled[start].at)===0)end++;
          // A direction at an onset applies to the staff, including a simultaneous
          // voice visited earlier in the event array. Resolve marks before notes.
          for(let index=start;index<end;index++){const e=scheduled[index].e;if(Object.hasOwn(dynamicVelocity,e.dynamic))dynamics.set(p.id+':'+e.staff,dynamicVelocity[e.dynamic]);}
          for(let index=start;index<end;index++){
            const {e,at,length}=scheduled[index],staffKey=p.id+':'+e.staff;
            if(e.type==='note'&&!p.muted&&(!solo||p.solo))for(const pitch of e.pitches){
              const midi=pitch.midi+(octaves.get(e.id)||0);
              if(!integer(midi,0,127))fail('Octave line moves a pitch outside MIDI range');
              events.push({q:q+toNumber(at),length:toNumber(length),midi,velocity:Math.round(p.volume*(dynamics.get(staffKey)||100)),partId:p.id,eventId:e.id,channel:(p.instrument==='drums'||p.instrument==='percussion')?9:(pi>=9?pi+1:pi)%16});
            }
          }
          start=end;
        }
      });
      q+=span;if(events.length>LIMIT.events*4)fail('Too many playback events');
    }
    events.sort((a,b)=>a.q-b.q||a.channel-b.channel||a.midi-b.midi);return {events,tempos,duration:q};
  }
  function secondsAt(q,tempos){let sec=0;for(let i=0;i<tempos.length;i++){const next=i+1<tempos.length?tempos[i+1].q:Infinity;if(q<=tempos[i].q)break;sec+=(Math.min(q,next)-tempos[i].q)*60/tempos[i].bpm;if(q<next)break;}return sec;}
  function buildTimeline(doc){
    const metric=metricTimeline(doc),events=[],spanByTo=new Map();doc.spanners.filter(s=>s.type==='tie').forEach(s=>spanByTo.set(s.toId,s.fromId));
    const previous=new Map();for(const e of metric.events){const time=secondsAt(e.q,metric.tempos),duration=secondsAt(e.q+e.length,metric.tempos)-time,key=e.partId+':'+e.midi,prev=previous.get(key),source=spanByTo.get(e.eventId);
      if(source&&prev&&prev.lastEvent===source&&Math.abs(prev.item.time+prev.item.duration-time)<1e-7){prev.item.duration+=duration;prev.lastEvent=e.eventId;}
      else {const item={time,duration,midi:e.midi,velocity:e.velocity,partId:e.partId,eventId:e.eventId,channel:e.channel};events.push(item);previous.set(key,{item,lastEvent:e.eventId});}}
    return {duration:secondsAt(metric.duration,metric.tempos),events,bpm:doc.bpm};
  }
  function escapeXML(text){return String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));}

  const XML_TYPES={1:'whole',2:'half',4:'quarter',8:'eighth',16:'16th',32:'32nd',64:'64th'};
  function xmlElement(name,value){return '<'+name+'>'+escapeXML(value)+'</'+name+'>';}
  function navigationDirectionXML(visual,attributes,offset){return '<direction placement="above"><direction-type>'+visual+'</direction-type>'+(offset?xmlElement('offset',offset):'')+'<sound '+attributes+'/></direction>';}
  function navigationStartXML(navigation,divisions){let xml='';if(navigation.segno)xml+=navigationDirectionXML('<segno/>','segno="'+escapeXML(navigation.segno)+'" divisions="'+divisions+'"',0);if(navigation.coda)xml+=navigationDirectionXML('<coda/>','coda="'+escapeXML(navigation.coda)+'" divisions="'+divisions+'"',0);return xml;}
  function navigationEndXML(navigation,offset){let xml='';if(navigation.fine)xml+=navigationDirectionXML(xmlElement('words','Fine'),'fine="yes"',offset);if(navigation.toCoda)xml+=navigationDirectionXML(xmlElement('words','To Coda'),'tocoda="'+escapeXML(navigation.toCoda)+'"',offset);if(navigation.jump){const jump=navigation.jump,label=(jump.kind==='dc'?'D.C.':'D.S.')+(jump.until==='fine'?' al Fine':jump.until==='coda'?' al Coda':'');xml+=navigationDirectionXML(xmlElement('words',label),jump.kind==='dc'?'dacapo="yes"':'dalsegno="'+escapeXML(jump.target)+'"',offset);}return xml;}
  function notationXML(doc,e,pitchIndex){
    let s='',t='';
    for(const span of doc.spanners){const state=span.fromId===e.id?'start':span.toId===e.id?'stop':null;if(!state)continue;
      if(span.type==='tie'){t+='<tie type="'+state+'"/>';s+='<tied type="'+state+'"/>';}
      if(span.type==='slur')s+='<slur type="'+state+'" number="'+(doc.spanners.indexOf(span)%6+1)+'"/>';
      if(span.type==='glissando')s+='<glissando type="'+state+'" number="'+(doc.spanners.indexOf(span)%6+1)+'">'+escapeXML(span.text)+'</glissando>';
    }
    if(e.tie&&!doc.spanners.some(x=>x.type==='tie'&&x.fromId===e.id)){t+='<tie type="start"/>';s+='<tied type="start"/>';}
    if(pitchIndex===0){if(e.fingering)s+='<technical>'+xmlElement('fingering',e.fingering)+'</technical>';const allowed=['staccato','accent','tenuto','strong-accent','detached-legato','staccatissimo','breath-mark'];if(e.articulations.length)s+='<articulations>'+e.articulations.map(a=>allowed.includes(a)?'<'+a+'/>':xmlElement('other-articulation',a)).join('')+'</articulations>';const ornaments=['trill-mark','turn','inverted-turn','mordent','inverted-mordent','tremolo'];if(e.ornaments.length)s+='<ornaments>'+e.ornaments.map(a=>ornaments.includes(a)?'<'+a+'/>':xmlElement('other-ornament',a)).join('')+'</ornaments>';}
    return t+(s?'<notations>'+s+'</notations>':'');
  }
  function exportMusicXML(doc){
    assertScore(doc);let divisions=1;for(const p of doc.parts)for(const [index,m] of p.measures.entries()){const lengths=m.events.map(durationOf);lengths.push(capacityAt(doc,p,index));for(const length of lengths){const d=length.d;divisions=divisions/gcd(divisions,d)*d;if(divisions>1048576)fail('Tuplet divisions exceed MusicXML export limit');}}
    let xml='<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work>'+xmlElement('work-title',doc.title)+'</work><movement-title>'+escapeXML(doc.subtitle)+'</movement-title><identification><creator type="composer">'+escapeXML(doc.composer)+'</creator><creator type="lyricist">'+escapeXML(doc.lyricist)+'</creator></identification><part-list>';
    doc.parts.forEach((p,i)=>xml+='<score-part id="P'+(i+1)+'">'+xmlElement('part-name',p.name)+'<score-instrument id="I'+(i+1)+'">'+xmlElement('instrument-name',p.instrument)+'</score-instrument></score-part>');xml+='</part-list>';
    doc.parts.forEach((p,pi)=>{xml+='<part id="P'+(pi+1)+'">';p.measures.forEach((m,mi)=>{
      xml+='<measure number="'+(mi+1)+'"'+(m.pickup?' implicit="yes"':'')+'>';if(m.breakBefore)xml+='<print new-system="yes"/>';
      xml+='<attributes>'+xmlElement('divisions',divisions);
      if(mi===0||m.key!==null)xml+='<key>'+xmlElement('fifths',m.key===null?doc.key:m.key)+'</key>';
      if(mi===0||m.time){const t=m.time||doc.time;xml+='<time>'+xmlElement('beats',t.beats)+xmlElement('beat-type',t.beatType)+'</time>';}
      if(mi===0){xml+=xmlElement('staves',p.staves);for(let n=1;n<=p.staves;n++){const bass=p.clef==='bass'||n===2,sign=p.clef==='percussion'?'percussion':p.clef==='alto'?'C':p.notation==='tab'?'TAB':bass?'F':'G';xml+='<clef number="'+n+'">'+xmlElement('sign',sign)+xmlElement('line',bass?4:p.clef==='alto'?3:2)+'</clef>';}}
      if(m.multipleRest>1)xml+='<measure-style>'+xmlElement('multiple-rest',m.multipleRest)+'</measure-style>';
      xml+='</attributes>';if(mi===0||m.bpm)xml+='<direction><direction-type><metronome><beat-unit>quarter</beat-unit>'+xmlElement('per-minute',m.bpm||doc.bpm)+'</metronome></direction-type><sound tempo="'+(m.bpm||doc.bpm)+'"/></direction>';
      if(m.navigation)xml+=navigationStartXML(m.navigation,divisions);
      if(m.repeatStart)xml+='<barline location="left"><repeat direction="forward"/></barline>';
      const lanes=new Map();for(const e of m.events){const k=e.staff+':'+e.voice;if(!lanes.has(k))lanes.set(k,[]);lanes.get(k).push(e);}let previous=0;
      for(const lane of lanes.values()){
        if(previous)xml+='<backup>'+xmlElement('duration',previous)+'</backup>';previous=0;
        for(const e of lane){const len=durationOf(e),ticks=len.n*divisions/len.d;if(!Number.isSafeInteger(ticks))fail('Inexact MusicXML duration');
          if(e.dynamic)xml+='<direction><direction-type><dynamics>'+(/^(pppp|ppp|pp|p|mp|mf|f|ff|fff|ffff|sfz|fp)$/.test(e.dynamic)?'<'+e.dynamic+'/>':xmlElement('other-dynamics',e.dynamic))+'</dynamics></direction-type>'+xmlElement('staff',e.staff)+'</direction>';
          if(e.chord)xml+='<harmony><root>'+xmlElement('root-step',/^[A-G]/.test(e.chord)?e.chord[0]:'C')+'</root><kind text="'+escapeXML(e.chord)+'">other</kind></harmony>';
          const pitches=e.type==='rest'?[null]:e.pitches;
          pitches.forEach((pitch,index)=>{xml+='<note>';if(e.grace)xml+='<grace slash="'+(e.grace==='acciaccatura'?'yes':'no')+'"/>';if(index)xml+='<chord/>';
            if(pitch)xml+='<pitch>'+xmlElement('step',pitch.step)+(pitch.alter?xmlElement('alter',pitch.alter):'')+xmlElement('octave',pitch.octave)+'</pitch>';else xml+=e.measureRest?'<rest measure="yes"/>':'<rest/>';
            if(!e.grace)xml+=xmlElement('duration',ticks);xml+=xmlElement('voice',e.voice);if(!e.measureRest){xml+=xmlElement('type',XML_TYPES[e.duration]);for(let i=0;i<e.dots;i++)xml+='<dot/>';}
            if(e.tuplet&&!e.measureRest)xml+='<time-modification>'+xmlElement('actual-notes',e.tuplet.actual)+xmlElement('normal-notes',e.tuplet.normal)+'</time-modification>';
            xml+=xmlElement('staff',e.staff)+notationXML(doc,e,index);if(index===0)e.lyrics.forEach((lyric,i)=>xml+='<lyric number="'+(i+1)+'">'+xmlElement('text',lyric)+'</lyric>');xml+='</note>';
          });previous+=ticks;
        }
      }
      if(m.pickup&&!m.events.length)xml+='<forward>'+xmlElement('duration',m.pickup.n*divisions/m.pickup.d)+'</forward>';
      if(m.navigation){const capacity=capacityAt(doc,p,mi),at=capacity.n*divisions/capacity.d;xml+=navigationEndXML(m.navigation,at-(m.pickup&&!m.events.length?at:previous));}
      if(m.repeatEnd||m.ending||m.barline!=='single')xml+='<barline location="right">'+(m.ending?'<ending number="'+escapeXML(m.ending)+'" type="stop"/>':'')+xmlElement('bar-style',({double:'light-light',final:'light-heavy'})[m.barline]||m.barline)+(m.repeatEnd?'<repeat direction="backward" times="'+m.repeatCount+'"'+(m.repeatAfterJump!==undefined?' after-jump="'+(m.repeatAfterJump?'yes':'no')+'"':'')+'/>':'')+'</barline>';
      xml+='</measure>';
    });xml+='</part>';});return xml+'</score-partwise>';
  }

  // A deliberately small XML tree reader: no DOM, external entities, DTD, URLs,
  // evaluation or network access. It accepts XML data, never instructions.
  function decodeXML(value){return value.replace(/&([^;]{1,32});/g,(all,name)=>{const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};if(Object.hasOwn(named,name))return named[name];if(/^#(x[0-9a-f]+|[0-9]+)$/i.test(name)){const n=name[1].toLowerCase()==='x'?parseInt(name.slice(2),16):Number(name.slice(1));if(n===9||n===10||n===13||(n>=32&&n<=0xd7ff)||(n>=0xe000&&n<=0xfffd)||(n>=0x10000&&n<=0x10ffff))return String.fromCodePoint(n);}fail('Invalid or unsupported XML entity');}).replace(/&(?!amp;|lt;|gt;|quot;|apos;|#[^;]+;)/g,(x,offset,whole)=>{ // All remaining ampersands from decoding are literal data.
      return x;
    });}
  function parseXML(text){
    if(typeof text!=='string'||text.length>LIMIT.input)fail('MusicXML exceeds size limit');if(/<!\s*(DOCTYPE|ENTITY)/i.test(text))fail('MusicXML DTD and entities are forbidden');
    const root={name:'#root',attrs:{},children:[],text:''},stack=[root];let pos=0,nodes=0;
    while(pos<text.length){if(text[pos]!=='<'){let end=text.indexOf('<',pos);if(end<0)end=text.length;const data=text.slice(pos,end);if(/&(?!amp;|lt;|gt;|quot;|apos;|#(?:x[0-9a-f]+|[0-9]+);)/i.test(data))fail('Invalid XML entity');stack[stack.length-1].text+=decodeXML(data);pos=end;continue;}
      if(text.startsWith('<!--',pos)){const end=text.indexOf('-->',pos+4);if(end<0)fail('Unterminated XML comment');pos=end+3;continue;}
      if(text.startsWith('<![CDATA[',pos)){const end=text.indexOf(']]>',pos+9);if(end<0)fail('Unterminated CDATA');stack[stack.length-1].text+=text.slice(pos+9,end);pos=end+3;continue;}
      if(text.startsWith('<?',pos)){const end=text.indexOf('?>',pos+2);if(end<0)fail('Unterminated processing instruction');pos=end+2;continue;}
      let end=pos+1,quote='';for(;end<text.length;end++){const c=text[end];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='>')break;}
      if(end===text.length)fail('Unterminated XML tag');let tag=text.slice(pos+1,end);pos=end+1;
      if(tag.startsWith('/')){const name=tag.slice(1).trim();if(stack.length===1||stack[stack.length-1].rawName!==name)fail('Mismatched XML closing tag');stack.pop();continue;}
      if(tag[0]==='!')fail('Unsupported XML declaration');const self=/\/\s*$/.test(tag);if(self)tag=tag.replace(/\/\s*$/,'');const match=/^([A-Za-z_][\w:.-]*)/.exec(tag);if(!match)fail('Invalid XML element');const rawName=match[1],attrs=Object.create(null);let rest=tag.slice(match[0].length),attributes=0;
      while(rest.trim()){const a=/^\s+([A-Za-z_][\w:.-]*)\s*=\s*(["'])([\s\S]*?)\2/.exec(rest);if(!a)fail('Invalid XML attribute');if(Object.hasOwn(attrs,a[1])||++attributes>100)fail('Duplicate or excessive XML attributes');if(/&(?!amp;|lt;|gt;|quot;|apos;|#(?:x[0-9a-f]+|[0-9]+);)/i.test(a[3]))fail('Invalid XML attribute entity');attrs[a[1]]=decodeXML(a[3]);rest=rest.slice(a[0].length);}
      if(++nodes>250000||stack.length>64)fail('MusicXML complexity exceeds limit');const node={name:rawName.split(':').pop(),rawName,attrs,children:[],text:''};stack[stack.length-1].children.push(node);if(!self)stack.push(node);
    }
    if(stack.length!==1||root.children.length!==1||root.text.trim())fail('Incomplete XML document');return root.children[0];
  }
  const children=(node,name)=>node?node.children.filter(n=>n.name===name):[];
  const child=(node,name)=>children(node,name)[0];
  const value=(node,name,def)=>{const c=child(node,name);return c?c.text.trim():(def===undefined?'':def);};
  function xmlNumber(node,name,def){const s=value(node,name,null);if(s===null)return def;if(!/^-?(\d+(\.\d*)?|\.\d+)$/.test(s))fail('Invalid XML number: '+name);const n=Number(s);if(!Number.isFinite(n))fail('Invalid XML number');return n;}
  function lengthOptions(q){
    for(const duration of DENOMINATORS)for(let dots=0;dots<=3;dots++){const o={duration,dots,tuplet:null};if(compare(durationOf(o),q)===0)return o;}
    if(integer(q.n,1,64)&&integer(q.d,1,64))return {duration:4,dots:0,tuplet:{actual:q.d,normal:q.n}};
    fail('Duration cannot be represented by supported note values');
  }
  function appendRests(events,length,voice,staff){let remaining=length;let n=0;while(compare(remaining,fraction(0))>0){if(++n>1024)fail('Rest expansion exceeds limit');const whole=toNumber(remaining)>=4?fraction(4):remaining,o=lengthOptions(whole);events.push(makeRest(Object.assign(o,{voice,staff})));remaining=sub(remaining,whole);}}
  function importNavigationSound(measure,sound,words,at,positions){
    if(!sound)return;const attributes=sound.attrs,patch={},hasJump=attributes.dacapo==='yes'||attributes.dalsegno!==undefined;
    if(!['dacapo','dalsegno','segno','coda','tocoda','fine'].some(key=>attributes[key]!==undefined))return;
    if(attributes.dacapo!==undefined&&!['yes','no'].includes(attributes.dacapo))fail('Unsupported navigation dacapo value');
    if(attributes['time-only']!==undefined&&attributes['time-only']!==(hasJump?'1':attributes.tocoda!==undefined?'2':''))fail('Unsupported navigation time-only policy');
    if(child(sound,'offset'))fail('Unsupported navigation sound offset; use measure-boundary direction offset');
    for(const key of ['segno','coda'])if(attributes[key]!==undefined){patch[key]=attributes[key];positions.push({start:true,at});}
    if(attributes.tocoda!==undefined){patch.toCoda=attributes.tocoda;positions.push({start:false,at});}
    if(attributes.fine!==undefined){if(attributes.fine!=='yes')fail('Unsupported numeric Fine final-duration override');patch.fine=true;positions.push({start:false,at});}
    if(hasJump){if(attributes.dacapo==='yes'&&attributes.dalsegno!==undefined)fail('Conflicting navigation jump types');const kind=attributes.dacapo==='yes'?'dc':'ds',until=/\bal\s+fine\b/i.test(words)?'fine':/\bal\s+coda\b/i.test(words)?'coda':'auto';patch.jump={kind,until};if(kind==='ds')patch.jump.target=attributes.dalsegno;positions.push({start:false,at});}
    if(!Object.keys(patch).length)return;const navigation=measure.navigation||{};for(const key of Object.keys(patch)){if(navigation[key]!==undefined&&JSON.stringify(navigation[key])!==JSON.stringify(patch[key]))fail('Conflicting navigation directions in one measure');navigation[key]=patch[key];}measure.navigation=navigation;
  }
  function importMusicXML(text){
    const root=parseXML(text);if(root.name!=='score-partwise')fail('Only partwise MusicXML is supported');const nodes=children(root,'part');if(!nodes.length||nodes.length>LIMIT.parts)fail('Invalid MusicXML parts');
    const d=createScore('piano');d.parts=[];d.title=value(child(root,'work'),'work-title',value(root,'movement-title','Untitled'));d.subtitle=value(root,'movement-title','');
    for(const creator of children(child(root,'identification'),'creator')){if(creator.attrs.type==='composer')d.composer=creator.text;if(creator.attrs.type==='lyricist')d.lyricist=creator.text;}
    const definitions=new Map(children(child(root,'part-list'),'score-part').map(x=>[x.attrs.id,x]));let globalTime=false,globalKey=false,globalTempo=false;const openSpans=new Map();
    for(let pi=0;pi<nodes.length;pi++){const pn=nodes[pi],def=definitions.get(pn.attrs.id),p=newPart(value(child(def,'score-instrument'),'instrument-name','piano'),value(def,'part-name','Part '+(pi+1)),'stave',1,1);p.measures=[];d.parts.push(p);let divisions=1;
      const ms=children(pn,'measure');if(!ms.length||ms.length>LIMIT.measures)fail('Invalid MusicXML measure count');
      for(let mi=0;mi<ms.length;mi++){const mn=ms[mi],m=newMeasure();p.measures.push(m);let cursor=fraction(0),previous=null;const laneEnds=new Map(),navigationPositions=[];let dynamic='',harmony='';
        for(const n of mn.children){
          if(n.name==='attributes'){
            if(child(n,'divisions')){divisions=xmlNumber(n,'divisions');if(!integer(divisions,1,1048576))fail('Invalid MusicXML divisions');}
            const time=child(n,'time');if(time){m.time={beats:xmlNumber(time,'beats'),beatType:xmlNumber(time,'beat-type')};if(!validTime(m.time))fail('Unsupported MusicXML time signature');if(!globalTime&&pi===0){d.time=clone(m.time);globalTime=true;if(mi===0)m.time=null;}}
            const key=child(n,'key');if(key){m.key=xmlNumber(key,'fifths');if(!globalKey&&pi===0){d.key=m.key;globalKey=true;if(mi===0)m.key=null;}}
            if(child(n,'staves'))p.staves=xmlNumber(n,'staves');const clefs=children(n,'clef');if(clefs.length){const sign=value(clefs[0],'sign');p.clef=({F:'bass',C:'alto',G:'treble',percussion:'percussion',TAB:'treble'})[sign]||'treble';if(sign==='TAB')p.notation='tab';if(sign==='percussion')p.notation='percussion';}
            const multiple=child(child(n,'measure-style'),'multiple-rest');if(multiple)m.multipleRest=xmlNumber(child(n,'measure-style'),'multiple-rest');
          }else if(n.name==='backup'||n.name==='forward'){const amount=xmlNumber(n,'duration');if(!integer(amount,0,2147483647))fail('Invalid MusicXML time movement');cursor=n.name==='backup'?sub(cursor,fraction(amount,divisions)):add(cursor,fraction(amount,divisions));if(cursor.n<0)fail('MusicXML backup before measure start');previous=null;
          }else if(n.name==='print'){m.breakBefore=n.attrs['new-system']==='yes';
          }else if(n.name==='direction'){
            const sound=child(n,'sound'),dtype=child(n,'direction-type'),metro=child(dtype,'metronome');let tempo=sound&&sound.attrs.tempo!==undefined?Number(sound.attrs.tempo):metro?xmlNumber(metro,'per-minute'):null;
            if(tempo!==null){if(!numeric(tempo,20,400))fail('Unsupported MusicXML tempo');m.bpm=tempo;if(!globalTempo&&pi===0){d.bpm=tempo;globalTempo=true;if(mi===0)m.bpm=null;}}
            const dyn=child(dtype,'dynamics');if(dyn&&dyn.children.length)dynamic=dyn.children[0].name==='other-dynamics'?dyn.children[0].text:dyn.children[0].name;
            const offset=xmlNumber(n,'offset',0);if(sound&&['dacapo','dalsegno','segno','coda','tocoda','fine'].some(key=>sound.attrs[key]!==undefined)){if(!integer(offset,-2147483647,2147483647))fail('Unsupported navigation position');importNavigationSound(m,sound,children(dtype,'words').map(word=>word.text).join(' '),add(cursor,fraction(offset,divisions)),navigationPositions);}
          }else if(n.name==='sound'){importNavigationSound(m,n,'',cursor,navigationPositions);
          }else if(n.name==='harmony'){const kind=child(n,'kind');harmony=kind&&kind.attrs.text?kind.attrs.text:value(child(n,'root'),'root-step')+value(n,'kind');
          }else if(n.name==='barline'){
            const rep=child(n,'repeat');if(rep){if(rep.attrs.direction==='forward')m.repeatStart=true;else if(rep.attrs.direction==='backward'){m.repeatEnd=true;m.repeatCount=rep.attrs.times===undefined?2:Number(rep.attrs.times);if(rep.attrs['after-jump']!==undefined){if(!['yes','no'].includes(rep.attrs['after-jump']))fail('Invalid after-jump repeat policy');m.repeatAfterJump=rep.attrs['after-jump']==='yes';}}}
            const ending=child(n,'ending');if(ending)m.ending=ending.attrs.number||'';const style=value(n,'bar-style','single');m.barline=({'regular':'single','light-light':'double','light-heavy':'final','dotted':'dashed'})[style]||style;
          }else if(n.name==='note'){
            if(m.events.length>LIMIT.events)fail('Too many MusicXML events');const voice=xmlNumber(n,'voice',1),staff=xmlNumber(n,'staff',1);p.staves=Math.max(p.staves,staff);const key=staff+':'+voice,isChord=!!child(n,'chord'),rest=!!child(n,'rest'),grace=child(n,'grace');
            let options={duration:4,dots:children(n,'dot').length,voice,staff};const type=value(n,'type','quarter'),den=Number(Object.keys(XML_TYPES).find(k=>XML_TYPES[k]===type));if(den)options.duration=den;
            const tm=child(n,'time-modification');if(tm)options.tuplet={actual:xmlNumber(tm,'actual-notes'),normal:xmlNumber(tm,'normal-notes')};
            const ticks=xmlNumber(n,'duration',null);let len;if(grace){len=fraction(0);options.grace=grace.attrs.slash==='yes'?'acciaccatura':'appoggiatura';}else{if(!integer(ticks,1,2147483647))fail('Invalid MusicXML note duration');len=fraction(ticks,divisions);if(rest&&child(n,'rest').attrs.measure==='yes')Object.assign(options,{duration:1,dots:0,tuplet:null,measureRest:len});else if(!child(n,'type'))Object.assign(options,lengthOptions(len));else if(compare(durationOf(options),len)!==0)fail('MusicXML duration disagrees with note type');}
            const pitchNode=child(n,'pitch'),unpitched=child(n,'unpitched');let midi=60,pitch=null;if(!rest){if(pitchNode){pitch={step:value(pitchNode,'step'),alter:xmlNumber(pitchNode,'alter',0),octave:xmlNumber(pitchNode,'octave')};midi=pitchToMidi(pitch);pitch=Object.assign(midiToPitch(midi),pitch);}else if(unpitched){midi=38;p.notation='percussion';p.instrument='percussion';}else fail('MusicXML note lacks pitch/rest');}
            if(isChord){if(!previous||rest||previous.event.type!=='note'||previous.key!==key||compare(previous.length,len)!==0)fail('Invalid MusicXML chord');previous.event.pitches.push(pitch||midiToPitch(midi));continue;}
            const expected=laneEnds.get(key)||fraction(0);if(compare(cursor,expected)<0)fail('Overlapping notes in one MusicXML voice');if(compare(cursor,expected)>0)appendRests(m.events,sub(cursor,expected),voice,staff);
            options.lyrics=children(n,'lyric').map(l=>value(l,'text'));options.dynamic=dynamic;options.chord=harmony;harmony='';const no=child(n,'notations');options.fingering=value(child(no,'technical'),'fingering');options.articulations=children(child(no,'articulations'),null);const arts=child(no,'articulations'),orns=child(no,'ornaments');options.articulations=arts?arts.children.map(x=>x.name==='other-articulation'?x.text:x.name):[];options.ornaments=orns?orns.children.map(x=>x.name==='other-ornament'?x.text:x.name):[];
            const e=rest?makeRest(options):makeNote(midi,options);if(pitch)e.pitches=[pitch];m.events.push(e);
            const tieNodes=children(n,'tie');for(const tn of tieNodes){const tk=pi+':tie:'+midi;if(tn.attrs.type==='stop'){const from=openSpans.get(tk);if(from)d.spanners.push({id:id('span'),type:'tie',fromId:from,toId:e.id,text:''});openSpans.delete(tk);}if(tn.attrs.type==='start'){openSpans.set(tk,e.id);e.tie=true;}}
            for(const sn of no?no.children:[]){if(!['slur','glissando'].includes(sn.name))continue;const sk=pi+':'+sn.name+':'+(sn.attrs.number||1);if(sn.attrs.type==='stop'){const from=openSpans.get(sk);if(from)d.spanners.push({id:id('span'),type:sn.name,fromId:from,toId:e.id,text:sn.text});openSpans.delete(sk);}if(sn.attrs.type==='start')openSpans.set(sk,e.id);}
            previous={event:e,key,length:len};cursor=add(cursor,len);laneEnds.set(key,cursor);
          }
        }
        if(mn.attrs.implicit==='yes'){
          let actual=cursor;for(const length of laneEnds.values())if(compare(length,actual)>0)actual=length;
          const nominal=measureDuration(meterAt(d,p,mi));if(compare(actual,fraction(0))>0&&compare(actual,nominal)<0)m.pickup=actual;
        }
        for(const position of navigationPositions)if(compare(position.at,position.start?fraction(0):capacityAt(d,p,mi))!==0)fail('Navigation position must be at its measure boundary');
      }
    }
    const count=Math.max(...d.parts.map(p=>p.measures.length));for(const p of d.parts)while(p.measures.length<count)p.measures.push(newMeasure());
    for(let index=0;index<count;index++){let pickup=null;for(const part of d.parts){const candidate=part.measures[index].pickup;if(candidate&&(!pickup||compare(candidate,pickup)>0))pickup=candidate;}if(pickup)for(const part of d.parts)part.measures[index].pickup=clone(pickup);}
    for(let index=0;index<count;index++){const navigation={};for(const part of d.parts)for(const [key,value] of Object.entries(part.measures[index].navigation||{})){if(navigation[key]!==undefined&&JSON.stringify(navigation[key])!==JSON.stringify(value))fail('Conflicting navigation across parts');navigation[key]=clone(value);}if(Object.keys(navigation).length)for(const part of d.parts)part.measures[index].navigation=clone(navigation);}
    d.notation=d.parts[0].notation;return assertScore(d);
  }

  // Standard MIDI File (format 1) interchange. Times are represented in
  // integer ticks at a bounded PPQ. Parsing accepts running status but keeps
  // all bytes data-only and rejects truncated/oversized chunks.
  const MIDI_PPQ=480;
  function midiVlq(n){if(!integer(n,0,0x0fffffff))fail('Invalid MIDI delta');let b=[n&127];n>>>=7;while(n){b.unshift((n&127)|128);n>>>=7;}return b;}
  function be16(n){return [(n>>8)&255,n&255];}
  function be32(n){return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];}
  function midiChunk(tag,data){return Array.from(tag).map(c=>c.charCodeAt(0)).concat(be32(data.length),data);}
  function tempoMapTicks(tempos){let ticks=0,prev=0,bpm=tempos[0]?tempos[0].bpm:120,out=[];for(const t of tempos){ticks+=Math.round((t.q-prev)*MIDI_PPQ);out.push({tick:Math.max(0,ticks),bpm:t.bpm});prev=t.q;bpm=t.bpm;}return out;}
  function exportMIDI(doc){
    assertScore(doc);const metric=metricTimeline(doc),tempoTicks=tempoMapTicks(metric.tempos),tracks=[];
    const tempoEvents=[];for(const t of tempoTicks)tempoEvents.push({tick:t.tick,data:[255,81,3,(60000000/t.bpm>>16)&255,(60000000/t.bpm>>8)&255,60000000/t.bpm&255]});tempoEvents.push({tick:0,data:[255,88,4,doc.time.beats,Math.round(Math.log2(doc.time.beatType)),24,8]});tempoEvents.push({tick:tempoEvents.length?tempoEvents[tempoEvents.length-1].tick:0,data:[255,47,0]});
    function trackBytes(events){events.sort((a,b)=>a.tick-b.tick);let out=[],at=0;for(const e of events){out.push(...midiVlq(Math.max(0,e.tick-at)),...e.data);at=e.tick;}return out;}
    tracks.push(trackBytes(tempoEvents));
    doc.parts.forEach((p,pi)=>{const ev=[];const chan=(p.instrument==='drums'||p.instrument==='percussion')?9:pi%16;for(const x of metric.events.filter(x=>x.partId===p.id)){const st=Math.max(0,Math.round(x.q*MIDI_PPQ)),en=Math.max(st+1,Math.round((x.q+x.length)*MIDI_PPQ));ev.push({tick:st,data:[0x90|chan,x.midi,Math.max(1,Math.min(127,x.velocity))]},{tick:en,data:[0x80|chan,x.midi,0]});}ev.push({tick:ev.length?Math.max(...ev.map(x=>x.tick)):0,data:[255,47,0]});tracks.push(trackBytes(ev));});
    let body=[...Array.from('MThd').map(c=>c.charCodeAt(0)),0,0,0,6,0,1,...be16(tracks.length),...be16(MIDI_PPQ)];for(const tr of tracks)body.push(...midiChunk('MTrk',tr));return Uint8Array.from(body);
  }
  function read32(a,i){if(i+4>a.length)fail('Truncated MIDI chunk');return a[i]*0x1000000+a[i+1]*0x10000+a[i+2]*256+a[i+3];}
  function readVlq(a,state,end){let n=0,count=0;while(state.i<end&&count++<4){const b=a[state.i++];n=(n<<7)|(b&127);if(!(b&128))return n;}fail('Invalid MIDI variable-length quantity');}
  function importMIDI(bytes){
    if(!(bytes instanceof Uint8Array))bytes=bytes instanceof ArrayBuffer?new Uint8Array(bytes):ArrayBuffer.isView(bytes)?new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength):fail('MIDI data must be bytes');if(bytes.length<14||bytes.length>LIMIT.input)fail('Invalid MIDI size');let a=bytes,off=0;
    if(String.fromCharCode(...a.slice(0,4))!=='MThd'||read32(a,4)!==6)fail('Invalid MIDI header');const format=a[8]*256+a[9],ntracks=a[10]*256+a[11],division=a[12]*256+a[13];if(format>1||ntracks<1||ntracks>32||(division&0x8000))fail('Unsupported MIDI format or division');const ppq=division;
    off=14;const tracks=[];for(let ti=0;ti<ntracks;ti++){if(off+8>a.length||String.fromCharCode(...a.slice(off,off+4))!=='MTrk')fail('Missing MIDI track');const len=read32(a,off+4);off+=8;if(len>LIMIT.input||off+len>a.length)fail('Invalid MIDI track length');tracks.push(a.slice(off,off+len));off+=len;}if(off!==a.length)fail('Trailing MIDI data');
    let bpm=120,meter={beats:4,beatType:4};const noteLists=[];for(const tr of tracks){let st={i:0},tick=0,last=0,active=new Map(),notes=[],tempo=[];while(st.i<tr.length){tick+=readVlq(tr,st,tr.length);if(st.i>=tr.length)fail('Truncated MIDI event');let status=tr[st.i];if(status<128){if(!last||last<0x80||last>=0xf0)fail('Invalid running status');status=last;}else{st.i++;if(status<0xf0)last=status;}
      if(status===0xff){if(st.i>=tr.length)fail('Truncated MIDI meta');const type=tr[st.i++],len=readVlq(tr,st,tr.length);if(st.i+len>tr.length)fail('Truncated MIDI meta payload');if(type===0x51&&len===3){const us=(tr[st.i]<<16)|(tr[st.i+1]<<8)|tr[st.i+2];if(us<150000||us>3000000)fail('Unsupported MIDI tempo');tempo.push({tick,bpm:60000000/us});if(tick===0)bpm=60000000/us;}if(type===0x58&&len>=2){const den=tr[st.i+1],num=tr[st.i];if(num<1||num>32||den>6)fail('Unsupported MIDI meter');meter={beats:num,beatType:2**den};}st.i+=len;continue;}
      if(status===0xf0||status===0xf7){const len=readVlq(tr,st,tr.length);if(st.i+len>tr.length)fail('Truncated MIDI sysex');st.i+=len;continue;}
      const kind=status&0xf0,ch=status&15;if(kind===0x80||kind===0x90){if(st.i+2>tr.length)fail('Truncated MIDI note');const note=tr[st.i++],vel=tr[st.i++],key=ch+':'+note;if(kind===0x90&&vel){active.set(key,{tick,note,vel,ch});}else{const on=active.get(key);if(on){notes.push({start:on.tick,end:tick,note,vel:on.vel,ch:on.ch});active.delete(key);}}}
      else if(kind===0xc0||kind===0xd0){if(st.i>=tr.length)fail('Truncated MIDI channel event');st.i++;}
      else {if(st.i+2>tr.length)fail('Truncated MIDI channel event');st.i+=2;}
    }for(const on of active.values())notes.push({start:on.tick,end:tick,note:on.note,vel:on.vel,ch:on.ch});noteLists.push({notes,tempo});}
    const d=createScore('piano');d.bpm=Math.round(bpm);d.parts=[];const musical=noteLists.slice(1).length?noteLists.slice(1):noteLists.slice(0,1);let maxTick=0;for(const lane of musical)for(const n of lane.notes)maxTick=Math.max(maxTick,n.end);const measureTicks=4*ppq,count=Math.max(1,Math.ceil(maxTick/measureTicks));for(let pi=0;pi<musical.length;pi++){const p=newPart('piano','Part '+(pi+1),'stave',1,count);const notes=musical[pi].notes.slice().sort((x,y)=>x.start-y.start||x.note-y.note);let laneCursor=0;for(const n of notes){if(n.note>127||n.note<0||n.end<=n.start)continue;const qStart=fraction(n.start,ppq),q=fraction(n.end-n.start,ppq),o=lengthOptions(q);o.voice=1;o.staff=1;const mi=Math.min(count-1,Math.floor(n.start/measureTicks));if(n.start>laneCursor){const gap=fraction(n.start-laneCursor,ppq);appendRests(p.measures[mi].events,gap,1,1);}const e=makeNote(n.note,o);e.pitches[0]=midiToPitch(n.note);p.measures[mi].events.push(e);laneCursor=Math.max(laneCursor,n.end);}d.parts.push(p);}
    if(!d.parts.length)d.parts.push(newPart('piano','Piano','stave',1,1));
    const allTempos=noteLists.flatMap(x=>x.tempo||[]).sort((x,y)=>x.tick-y.tick),meterTicks=meter.beats*4/meter.beatType*ppq;for(const t of allTempos){if(t.tick<=0||t.tick%meterTicks!==0)continue;const mi=Math.min(count-1,Math.floor(t.tick/meterTicks));d.parts[0].measures[mi].bpm=t.bpm;}
    d.time=meter;d.notation='stave';return assertScore(d);
  }

  return {TEMPLATES,SOURCE_IMAGE_LIMITS,createScore,makeNote,makeRest,midiToPitch,pitchToMidi,fraction,add,sub,mul,compare,toNumber,durationOf,measureDuration,effectiveTime,measureCapacity,playbackMeasureOrder,validateScore,validateSourceImage,serialize,deserialize,applyCommand,History,buildTimeline,escapeXML,clone,exportMusicXML,importMusicXML,exportMIDI,importMIDI};
}));
