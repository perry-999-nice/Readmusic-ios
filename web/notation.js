/* ScoreLab SVG engraving with the unchanged OFL-licensed Bravura font embedded for offline portability. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./music-font.js'));
  else root.ScoreNotation = factory(root.ScoreMusicFont);
}(typeof globalThis !== 'undefined' ? globalThis : this, function (MusicFont) {
  'use strict';
  var STEP = {C:0,D:1,E:2,F:3,G:4,A:5,B:6};
  var SHARPS = ['F','C','G','D','A','E','B'];
  var FLATS = ['B','E','A','D','G','C','F'];
  var NATURAL = [0,2,4,5,7,9,11];
  var BLACK = '#20272d';
  function number(value, fallback, min, max) {
    var n = Number(value); if (!Number.isFinite(n)) n = fallback;
    return Math.max(min == null ? -1e7 : min, Math.min(max == null ? 1e7 : max, n));
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
  }
  function f(n) { return String(Math.round(number(n,0)*100)/100); }
  function arr(value) { return Array.isArray(value) ? value : []; }
  function gcd(a,b) { while(b) { var t=a%b;a=b;b=t; } return a||1; }
  function frac(n,d) { var g=gcd(Math.abs(n),Math.abs(d));return {n:n/g,d:d/g}; }
  function plus(a,b) { return frac(a.n*b.d+b.n*a.d,a.d*b.d); }
  function length(event) {
    if(event.measureRest&&Number.isSafeInteger(event.measureRest.n)&&Number.isSafeInteger(event.measureRest.d)&&event.measureRest.n>0&&event.measureRest.d>0)return frac(event.measureRest.n,event.measureRest.d);
    var den=number(event.duration,4,1,64),dots=Math.floor(number(event.dots,0,0,3));
    var n=4*(Math.pow(2,dots+1)-1),d=den*Math.pow(2,dots);
    if(event.tuplet) {n*=number(event.tuplet.normal,2,1,32);d*=number(event.tuplet.actual,3,1,32);}
    return frac(n,d);
  }
  function onsetKey(q) { return q.n+'/'+q.d; }
  function modeOf(doc,part,options) {
    var mode=String(options.viewNotation||part.notation||doc.notation||'stave').toLowerCase();
    if(mode==='staff'||mode==='standard'||mode==='grandstaff')return 'stave';
    if(mode==='tab'||mode==='guitar-tab')return 'tab6';
    if(mode==='number'||mode==='numbered')return 'jianpu';
    return ['stave','jianpu','tab4','tab6','percussion'].indexOf(mode)<0?'stave':mode;
  }
  function pitchInfo(pitch) {
    pitch=pitch||{};
    var midi=Math.round(number(pitch.midi,60,0,127));
    var step=String(pitch.step||'').toUpperCase();
    if(STEP[step]==null)step=['C','C','D','D','E','F','F','G','G','A','A','B'][midi%12];
    var octave=Math.round(number(pitch.octave,Math.floor(midi/12)-1,-1,9));
    var alter=Math.round(number(pitch.alter,0,-2,2));
    return {midi:midi,step:step,octave:octave,alter:alter,string:Math.round(number(pitch.string,1,1,6)),fret:String(pitch.fret==null?0:pitch.fret).slice(0,5)};
  }
  function clefOf(part,staff,mode) {
    if(mode==='percussion')return 'percussion';
    if(staff>1&&part.staves>1)return 'bass';
    var c=String(part.clef||'treble').toLowerCase();
    return ['bass','alto','tenor','percussion','treble'].indexOf(c)>=0?c:'treble';
  }
  function pitchOffset(pitch,clef,mode) {
    var p=pitchInfo(pitch);
    if(mode==='percussion') {
      var slots={35:45,36:45,38:25,40:25,41:40,43:35,45:30,47:15,48:10,50:5,42:-5,44:45,46:-5,49:-10,51:0,53:-5,57:-10};
      return slots[p.midi]==null?20:slots[p.midi];
    }
    var bottom=clef==='bass'?2*7+STEP.G:clef==='alto'?3*7+STEP.F:clef==='tenor'?3*7+STEP.D:4*7+STEP.E;
    return 40-(p.octave*7+STEP[p.step]-bottom)*5;
  }
  function timing(measure,staffCount) {
    var counters={}, list=[];
    arr(measure&&measure.events).forEach(function(event,index) {
      if(!event||typeof event!=='object')return;
      var staff=Math.round(number(event.staff,1,1,staffCount)),voice=Math.round(number(event.voice,1,1,16));
      var lane=staff+':'+voice,start=counters[lane]||{n:0,d:1},dur=length(event);
      list.push({event:event,index:index,staff:staff,voice:voice,start:start,key:onsetKey(start),time:start.n/start.d,duration:dur.n/dur.d});
      counters[lane]=plus(start,dur);
    });
    return list;
  }
  function timeValue(time) { return number(time&&time.beats,4,1,32)*4/number(time&&time.beatType,4,1,64); }
  function signatureState(doc,part) {
    var key=Math.round(number(doc.key,0,-7,7)),time=doc.time||{beats:4,beatType:4};
    return arr(part.measures).map(function(measure){
      if(measure.key!=null)key=Math.round(number(measure.key,0,-7,7));
      if(measure.time)time=measure.time;
      return {key:key,time:time};
    });
  }
  function text(value,x,y,size,klass,extra) {
    return '<text class="'+esc(klass||'')+'" x="'+f(x)+'" y="'+f(y)+'" font-size="'+f(size)+'"'+(extra||'')+'>'+esc(value)+'</text>';
  }
  function musicText(value,x,y,size,klass,extra) {
    return text(value,x,y,size,klass,' font-family="Bravura" font-weight="400" font-style="normal"'+(extra||''));
  }
  function line(x1,y1,x2,y2,klass,width,extra) {
    return '<line class="'+esc(klass||'')+'" x1="'+f(x1)+'" y1="'+f(y1)+'" x2="'+f(x2)+'" y2="'+f(y2)+'" stroke="currentColor" stroke-width="'+f(width||1)+'"'+(extra||'')+'/>';
  }
  function path(d,klass,extra) {return '<path class="'+esc(klass||'')+'" d="'+d+'"'+(extra||'')+'/>';}
  function dot(x,y,r,klass) {return '<circle class="'+esc(klass||'')+'" cx="'+f(x)+'" cy="'+f(y)+'" r="'+f(r)+'" fill="currentColor"/>';}
  function rect(x,y,w,h,klass,extra) {return '<rect class="'+esc(klass||'')+'" x="'+f(x)+'" y="'+f(y)+'" width="'+f(w)+'" height="'+f(h)+'"'+(extra||'')+'/>';}
  function notehead(x,y,open,klass,scale) {
    var s=scale||1;
    return '<ellipse class="'+esc(klass||'notehead')+'" cx="'+f(x)+'" cy="'+f(y)+'" rx="'+f(5.8*s)+'" ry="'+f(4*s)+'" transform="rotate(-20 '+f(x)+' '+f(y)+')" fill="'+(open?'white':'currentColor')+'" stroke="currentColor" stroke-width="1.25"/>';
  }
  function keyAlter(key,step) {var order=key>0?SHARPS:FLATS;return order.slice(0,Math.abs(key)).indexOf(step)>=0?(key>0?1:-1):0;}
  function accidental(value) {return value===2?'𝄪':value===-2?'𝄫':value>0?'♯':value<0?'♭':'♮';}
  function accidentalGlyph(value) {return value===2?'\uE263':value===-2?'\uE264':value>0?'\uE262':value<0?'\uE260':'\uE261';}
  function drawClef(clef,x,y,scale,mode) {
    var s=scale,out='';
    if(mode==='jianpu')return text('1 =',x,y+24*s,15*s,'jianpu-key');
    if(mode==='tab4'||mode==='tab6')return text('TAB',x,y+27*s,15*s,'tab-clef',' font-weight="700"');
    // Bravura's em spans four staff spaces. SMuFL clef origins are the
    // corresponding G, F or C line, not an ordinary text baseline.
    if(clef==='percussion')return musicText('\uE069',x,y+20*s,40*s,'percussion-clef');
    if(clef==='bass')return musicText('\uE062',x,y+10*s,40*s,'bass-clef');
    if(clef==='alto'||clef==='tenor') {
      var cy=y+(clef==='alto'?20:10)*s;
      return musicText('\uE05C',x,cy,40*s,clef+'-clef');
    }
    return musicText('\uE050',x,y+30*s,40*s,'treble-clef');
  }
  function drawSignature(key,time,clef,mode,x,y,scale,showKey,showTime) {
    var s=scale,out='',cursor=x;
    if(mode==='jianpu') {
      if(showKey) {var tonic=(key*7%12+12)%12;out+=text(['C','D♭','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][tonic],cursor,y+24*s,15*s,'key-signature');cursor+=24*s;}
    } else if(mode==='stave'&&showKey&&key) {
      var ys=key>0?[0,15,-5,10,25,5,20]:[20,5,25,10,30,15,35];
      if(clef==='bass')ys=ys.map(function(v){return v+10;});
      if(clef==='alto'||clef==='tenor')ys=ys.map(function(v){return v+5;});
      out+='<g class="key-signature">';for(var i=0;i<Math.abs(key);i++)out+=musicText(accidentalGlyph(key>0?1:-1),cursor+i*8*s,y+ys[i]*s,40*s,'key-accidental');out+='</g>';cursor+=Math.abs(key)*8*s+7*s;
    } else if(mode==='stave'&&showKey&&key===0)cursor+=0;
    if(showTime) {
      out+='<g class="time-signature">'+text(Math.round(number(time.beats,4,1,32)),cursor+9*s,y+17*s,20*s,'',' text-anchor="middle" font-weight="700"')+text(Math.round(number(time.beatType,4,1,64)),cursor+9*s,y+36*s,20*s,'',' text-anchor="middle" font-weight="700"')+'</g>';cursor+=25*s;
    }
    return {svg:out,end:cursor};
  }
  function restSVG(event,x,y,scale,mode) {
    var s=scale,d=number(event.duration,4,1,64),out='';
    if(mode==='jianpu')return text('0',x,y+25*s,24*s,'jianpu-rest',' text-anchor="middle"');
    var symbols={1:'\uE4E3',2:'\uE4E4',4:'\uE4E5',8:'\uE4E6',16:'\uE4E7',32:'\uE4E8',64:'\uE4E9'};
    var baseline=d===1||d===16||d===64?10:20;
    out+=musicText(symbols[d]||symbols[4],x,y+baseline*s,40*s,'rest-symbol',' text-anchor="middle"');
    for(var j=0;j<number(event.dots,0,0,3);j++)out+=dot(x+(12+j*5)*s,y+20*s,1.6*s,'augmentation-dot');
    return out;
  }
  function jianpuPitch(pitch,key) {
    var p=pitchInfo(pitch),tonic=(key*7%12+12)%12,relative=(p.midi-tonic+120)%12,degree=1,alter=0;
    for(var i=0;i<NATURAL.length;i++)if(relative===NATURAL[i]||relative===NATURAL[i]+1){degree=i+1;alter=relative-NATURAL[i];}
    var tonicMidi=60+tonic,octave=Math.floor((p.midi-tonicMidi)/12);
    return {degree:degree,alter:alter,octave:octave};
  }
  function annotations(event,x,staffTop,noteTop,noteBottom,staffBottom,scale,lyricSize,verseNumbers) {
    var s=scale,out='',top=Math.min(staffTop-13*s,noteTop-12*s),below=Math.max(staffBottom+22*s,noteBottom+17*s);
    if(event.fingering){out+=text(event.fingering,x,top,12*s,'fingering',' text-anchor="middle"');top-=18*s;}
    arr(event.articulations).forEach(function(mark,index) {
      var y=top-index*13*s,known={accent:'>',marcato:'^',tenuto:'—',fermata:'𝄐',staccatissimo:'▾',breath:'ʽ'};
      if(mark==='staccato')out+=dot(x,y-3*s,1.8*s,'articulation');
      else out+=text(known[mark]||String(mark),x,y,15*s,'articulation',' text-anchor="middle"');
    });
    top-=arr(event.articulations).length*13*s;
    arr(event.ornaments).forEach(function(mark,index){var map={trill:'tr',mordent:'𝆝','inverted-mordent':'𝆞',turn:'𝆗','inverted-turn':'𝆘',tremolo:'≋'};out+=text(map[mark]||String(mark),x,top-index*17*s,17*s,'ornament',' text-anchor="middle" font-style="italic"');});
    top-=arr(event.ornaments).length*17*s;
    if(event.chord)out+=text(event.chord,x,top-3*s,15*s,'chord-symbol',' text-anchor="middle" font-family="sans-serif" font-weight="600"');
    if(event.text)out+=text(event.text,x,top-23*s,12*s,'event-text',' text-anchor="middle" font-family="Arial,sans-serif"');
    if(event.dynamic){out+=text(event.dynamic,x,below,18*s,'dynamic',' text-anchor="middle" font-style="italic" font-weight="700"');below+=21*s;}
    arr(event.lyrics).forEach(function(lyric,index) {
      var value=typeof lyric==='object'&&lyric!==null?(lyric.text||''):lyric;
      out+=text(value,x,below+(index+1)*lyricSize*1.25,lyricSize,'lyric',' text-anchor="middle"');
      if(verseNumbers)out+=text((index+1)+'.',x-lyricSize*.68,below+(index+1)*lyricSize*1.25,lyricSize,'verse-number',' text-anchor="end" fill="#4b7ff6"');
    });
    return out;
  }
  function beamSVG(beams,scale) {
    var out='',s=scale;
    beams.forEach(function(group){
      if(group.length<2)return;
      var up=group[0].up,stemY=up?Math.min.apply(null,group.map(function(n){return n.minY-30*s;})):Math.max.apply(null,group.map(function(n){return n.maxY+30*s;}));
      var minFlags=Math.min.apply(null,group.map(function(n){return n.flags;}));
      group.forEach(function(n){out+=line(n.stemX,n.up?n.maxY:n.minY,n.stemX,stemY,'stem',1.25*s);n.beamed=true;});
      for(var b=0;b<minFlags;b++) {var by=stemY+(up?1:-1)*b*6*s;out+=path('M '+f(group[0].stemX)+' '+f(by)+' L '+f(group[group.length-1].stemX)+' '+f(by)+' l 0 '+f((up?1:-1)*4*s)+' L '+f(group[0].stemX)+' '+f(by+(up?1:-1)*4*s)+' Z','beam',' fill="currentColor"');}
      group.forEach(function(n,i){for(var b=minFlags;b<n.flags;b++){var by=stemY+(up?1:-1)*b*6*s,end=n.stemX+(i===group.length-1?-9:9)*s;out+=path('M '+f(n.stemX)+' '+f(by)+' L '+f(end)+' '+f(by)+' l 0 '+f((up?1:-1)*4*s)+' L '+f(n.stemX)+' '+f(by+(up?1:-1)*4*s)+' Z','beam',' fill="currentColor"');}});
    });return out;
  }
  function renderSVG(document,options) {
    var doc=document&&typeof document==='object'?document:{},opts=options||{},page=doc.page||{};
    var editorLayout=opts.editorLayout===true;
    // The phone editor displays a 1000-unit score at 358px: ten staff units become four pixels.
    var width=number(opts.width,1000,260,8000),s=number(page.staffScale,1,.65,1.8)*(editorLayout?1000/895:1),lyricSize=number(page.lyricSize,16,9,30)*s;
    var margin=Math.max(22,Math.min(44,width*.045)),parts=arr(doc.parts),metas=[],count=0;
    var labelWidth=editorLayout?0:parts.length>1?Math.min(94,width*.12):Math.min(72,width*.1);
    function staffGeometry(meta,measureIndices) {
      var staffs=[],mode=meta.mode,eventsByMeasure=measureIndices?measureIndices.map(function(index){return meta.times[index];}):meta.times;
      for(var st=1;st<=meta.count;st++) {
        var clef=clefOf(meta.part,st,mode),staffHeight=(mode==='tab6'?50:mode==='tab4'?30:40)*s;
        var top=37*s,bottom=38*s,lyrics=0;
        eventsByMeasure.forEach(function(events){arr(events).filter(function(e){return e.staff===st;}).forEach(function(item){
          var e=item.event;
          arr(e.pitches).forEach(function(p){if(mode==='stave'||mode==='percussion'){var off=pitchOffset(p,clef,mode)*s;top=Math.max(top,35*s-off);bottom=Math.max(bottom,off-staffHeight+23*s);}});
          var annotationHeight=(e.chord?22:0)+(e.fingering?18:0)+arr(e.articulations).length*13+arr(e.ornaments).length*17;
          top=Math.max(top,(annotationHeight+34)*s);
          lyrics=Math.max(lyrics,arr(e.lyrics).length);
          if(e.dynamic)bottom=Math.max(bottom,60*s);
        });});
        bottom+=lyrics*lyricSize*1.25;
        staffs.push({number:st,clef:clef,height:staffHeight,top:top,bottom:bottom,lyrics:lyrics});
      }
      return staffs;
    }
    function placeStaffs(layoutMetas) {
      var height=0;
      layoutMetas.forEach(function(meta){
        meta.offset=height;
        var previousStaff=null;
        meta.staffs.forEach(function(staff){
          // A single verse fits the 70px reference gap; further verses each need
          // another 11px of breathing room in the phone editor.
          if(editorLayout&&previousStaff)height=Math.max(height,previousStaff.offset+(175+Math.max(0,previousStaff.lyrics-1)*27.5)*s-staff.top);
          staff.offset=height+staff.top;
          height+=staff.top+staff.height+staff.bottom;
          previousStaff=staff;
        });
        height+=14*s;
      });
      return Math.max(90*s,height+17*s);
    }
    parts.forEach(function(part,partIndex) {
      var mode=modeOf(doc,part,opts),staffCount=Math.round(number(part.staves,1,1,4));
      if(mode==='tab4'||mode==='tab6')staffCount=1;
      var meta={part:part,index:partIndex,mode:mode,count:staffCount,times:[],states:signatureState(doc,part),staffs:[]};
      arr(part.measures).forEach(function(measure){meta.times.push(timing(measure,staffCount));});
      meta.staffs=staffGeometry(meta);
      metas.push(meta);count=Math.max(count,arr(part.measures).length);
    });
    var restGroups=[];
    for(var groupIndex=0;groupIndex<count;groupIndex++){
      var requested=Math.max.apply(null,[1].concat(metas.map(function(meta){return number(meta.part.measures[groupIndex]&&meta.part.measures[groupIndex].multipleRest,1,1,32);}))),canCompact=requested>1&&groupIndex+requested<=count;
      if(canCompact)metas.forEach(function(meta){for(var offset=0;offset<requested;offset++){
        var measure=meta.part.measures[groupIndex+offset];
        if(!measure||measure.pickup||arr(measure.events).some(function(event){return event.type!=='rest'||event.text||event.dynamic||event.chord||event.fingering||arr(event.lyrics).some(Boolean)||arr(event.articulations).length||arr(event.ornaments).length;})||(offset&&(measure.time||measure.key!=null||measure.bpm||measure.breakBefore||measure.repeatStart||measure.repeatEnd||measure.ending||measure.barline!=='single')))canCompact=false;
      }});
      restGroups[groupIndex]=canCompact?requested:1;
    }
    var columns=[];
    for(var mi=0;mi<count;mi++) {
      var onset={},lengthMax=0,footprint=(editorLayout?20:25)*s;
      metas.forEach(function(meta){
        var state=meta.states[mi],measure=meta.part.measures[mi];if(state)lengthMax=Math.max(lengthMax,measure&&measure.pickup?measure.pickup.n/measure.pickup.d:timeValue(state.time));
        arr(meta.times[mi]).forEach(function(item){onset[item.key]=item.time;lengthMax=Math.max(lengthMax,item.time+item.duration);var e=item.event;
          var longest=Math.max(String(e.chord||'').length, String(e.fingering||'').length,0);
          arr(e.lyrics).forEach(function(l){longest=Math.max(longest,String(typeof l==='object'&&l?l.text||'':l).length);});
          footprint=Math.max(footprint,editorLayout&&longest<=4?20*s:Math.min(100*s,longest*lyricSize*.52+10*s));
        });
      });
      var onsets=Object.keys(onset).map(function(key){return {key:key,time:onset[key]};}).sort(function(a,b){return a.time-b.time;});
      columns.push({onsets:onsets,duration:lengthMax,minWidth:Math.max(145*s,(editorLayout?55:95)*s+Math.max(1,onsets.length)*footprint),footprint:footprint});
    }
    var widest=Math.max.apply(null,[0].concat(columns.map(function(c){return c.minWidth;})));
    width=Math.max(width,widest+(editorLayout?173:margin*2+labelWidth));
    var paperRatio=String(page.paper||'A4').toLowerCase()==='letter'?11/8.5:297/210;
    if(page.orientation==='landscape')paperRatio=1/paperRatio;
    var pageHeight=width*paperRatio,available=editorLayout?width-120:width-margin*2-labelWidth;
    var systems=[],maxMeasures=Math.round(number(page.measuresPerSystem,2,1,16)),next=0;
    while(next<count) {
      var indices=[],sum=0,packingWidth=available-(editorLayout&&systems.length===0?53:0);
      while(next<count&&indices.length<maxMeasures) {
        var forced=metas.some(function(meta){return meta.part.measures&&meta.part.measures[next]&&meta.part.measures[next].breakBefore;});
        if(indices.length&&(forced||sum+columns[next].minWidth>packingWidth))break;
        indices.push(next);sum+=columns[next].minWidth;next+=restGroups[next]||1;
      }
      systems.push({index:systems.length,indices:indices,minWidth:sum});
    }
    var systemHeight=editorLayout?0:placeStaffs(metas);
    // An exceptionally tall ensemble gets a taller page rather than clipped staves.
    if(!editorLayout)pageHeight=Math.max(pageHeight,systemHeight+margin*2+110*s);
    var headerHeight=editorLayout?24*s:doc.title?104*s:70*s,top=headerHeight+margin*.3,pageIndex=0,previousLastStaff=null;
    systems.forEach(function(system){
      var height=systemHeight;
      if(editorLayout) {
        // Each system measures only its own notes and lyrics. The editor is a
        // continuous score strip and never inserts printable-page whitespace.
        system.metas=metas.map(function(meta){return Object.assign({},meta,{staffs:staffGeometry(meta,system.indices)});});
        height=placeStaffs(system.metas);
        var firstStaff=system.metas[0].staffs[0],lastMeta=system.metas[system.metas.length-1],lastStaff=lastMeta.staffs[lastMeta.staffs.length-1];
        var firstTop=previousLastStaff?previousLastStaff.y+Math.max(130*s,previousLastStaff.height+previousLastStaff.bottom+firstStaff.top):Math.max(70*s,firstStaff.offset);
        top=firstTop-firstStaff.offset;
        previousLastStaff={y:top+lastStaff.offset,height:lastStaff.height,bottom:lastStaff.bottom};
      } else if(top+height>(pageIndex+1)*pageHeight-margin){pageIndex++;top=pageIndex*pageHeight+margin+25*s;}
      system.x=editorLayout?70+(system.index===0?53:0):margin+labelWidth;system.y=top;system.width=available-(editorLayout&&system.index===0?53:0);system.height=height;system.pageIndex=pageIndex;
      system.startMeasure=system.indices[0];var last=system.indices[system.indices.length-1];system.endMeasure=last+(restGroups[last]||1)-1;
      system.measureIds=[];system.indices.forEach(function(i){for(var offset=0;offset<(restGroups[i]||1);offset++)system.measureIds.push(parts[0]&&parts[0].measures&&parts[0].measures[i+offset]?parts[0].measures[i+offset].id:'');});
      top+=height+25*s;
    });
    var pages=Math.max(1,pageIndex+1),height=editorLayout?Math.max(180*s,systems.length?systems[systems.length-1].y+systems[systems.length-1].height+20*s:0):pages*pageHeight,hitMap=[],anchors={},body=[],spanLayer=[];
    if(editorLayout)pageHeight=height;
    if(!MusicFont||typeof MusicFont.svgStyle!=='function')throw new Error('The offline Bravura music-font module is not loaded');
    body.push(MusicFont.svgStyle());
    body.push('<style>.score-text{font-family:Georgia,"Times New Roman",serif}.event{cursor:pointer}.event.selected{color:#1168bb}.event.playing{color:#b95800}.measure.selected>.measure-hit{fill:'+(editorLayout?'transparent':'#edf5ff')+'}.event-hit{fill:transparent;stroke:none}.event.selected>.event-hit{fill:#d6ebff;fill-opacity:.65;stroke:#78b6ef;stroke-width:.75}.event.playing>.event-hit{fill:#fff0c2;fill-opacity:.8}.staff-line,.tab-string{stroke:'+(editorLayout?'#000':'#56606a')+';stroke-width:.8}.lyric,.chord-symbol,.part-label{font-family:Arial,sans-serif}.page-number{fill:#66717b}@media print{.measure-hit,.event-hit{fill:none!important;stroke:none!important}.event{color:inherit!important}}</style>');
    for(var pg=0;pg<pages;pg++) {
      body.push(rect(0,pg*pageHeight,width,pageHeight,'score-page',' fill="white"'));
      if(pg>0)body.push(line(margin,pg*pageHeight+18,width-margin,pg*pageHeight+18,'page-rule',.5,' stroke="#ccd2d8"'));
      if(!editorLayout)body.push(text(pg+1,width-margin,(pg+1)*pageHeight-19,11*s,'page-number',' text-anchor="end"'));
    }
    if(!editorLayout) {
      body.push(text(doc.title||'Untitled score',width/2,42*s,27*s,'score-title',' text-anchor="middle" font-weight="700"'));
      if(doc.subtitle)body.push(text(doc.subtitle,width/2,66*s,15*s,'score-subtitle',' text-anchor="middle" font-style="italic"'));
      if(doc.composer)body.push(text(doc.composer,width-margin,88*s,13*s,'score-composer',' text-anchor="end"'));
      if(doc.lyricist)body.push(text(doc.lyricist,margin,88*s,13*s,'score-lyricist'));
    }
    var tempoX=editorLayout&&systems.length?systems[0].x+(36+Math.abs(number(doc.key,0,-7,7))*8+7+25+17)*s:margin+labelWidth+3*s;
    body.push(text('♩ = '+Math.round(number(doc.bpm,80,10,400)),tempoX,editorLayout?20*s:headerHeight-6*s,editorLayout?18*s:13*s,'tempo'));
    systems.forEach(function(system){
      body.push('<g class="score-system" data-system="'+system.index+'">');
      var widths=[],cursor=system.x;
      var leadingSignature=editorLayout?(36+Math.abs(number(doc.key,0,-7,7))*8+7+25)*s:0;
      system.indices.forEach(function(index,ordinal){var w=columns[index].minWidth+(system.width-system.minWidth-leadingSignature)/system.indices.length+(ordinal===0?leadingSignature:0);widths.push({index:index,x:cursor,width:w});cursor+=w;});
      (editorLayout?system.metas:metas).forEach(function(meta){
        var part=meta.part,partTop=system.y+meta.staffs[0].offset,partBottom=system.y+meta.staffs[meta.staffs.length-1].offset+meta.staffs[meta.staffs.length-1].height;
        if(!editorLayout)body.push(text(part.name||('Part '+(meta.index+1)),margin+labelWidth-15*s,partTop+24*s,Math.min(13*s,labelWidth/Math.max(4,String(part.name||'Part').length)*1.5),'part-label',' text-anchor="end"'));
        if(meta.count>1)body.push(path('M '+f(system.x-11*s)+' '+f(partTop-4*s)+' C '+f(system.x-30*s)+' '+f(partTop+15*s)+' '+f(system.x-6*s)+' '+f((partTop+partBottom)/2-15*s)+' '+f(system.x-21*s)+' '+f((partTop+partBottom)/2)+' C '+f(system.x-6*s)+' '+f((partTop+partBottom)/2+15*s)+' '+f(system.x-30*s)+' '+f(partBottom-15*s)+' '+f(system.x-11*s)+' '+f(partBottom+4*s),'grand-brace',' fill="none" stroke="currentColor" stroke-width="2"'));
        widths.forEach(function(cell,localIndex){
          var m=part.measures&&part.measures[cell.index];if(!m)return;
          var restCount=restGroups[cell.index]||1,restBlock=restCount>1||m.multipleRest===1;
          var state=meta.states[cell.index]||{key:0,time:doc.time||{beats:4,beatType:4}},previous=meta.states[cell.index-1],first=localIndex===0;
          var showKey=first||m.key!=null,showTime=first||!!m.time;
          var signatureWidth=(first?36:0)*s+(showKey&&meta.mode==='stave'?Math.abs(state.key)*8*s+7*s:showKey&&meta.mode==='jianpu'?24*s:0)+(showTime?25*s:0);
          var contentStart=cell.x+signatureWidth+17*s,contentEnd=cell.x+cell.width-17*s;
          // Every part shares the largest signature inset for this measure.
          var sharedInset=0;
          metas.forEach(function(other){var om=other.part.measures&&other.part.measures[cell.index],os=other.states[cell.index];if(!om||!os)return;var sk=first||om.key!=null,st=first||!!om.time;sharedInset=Math.max(sharedInset,(first?36:0)*s+(sk&&other.mode==='stave'?Math.abs(os.key)*8*s+7*s:sk&&other.mode==='jianpu'?24*s:0)+(st?25*s:0));});
          contentStart=cell.x+sharedInset+17*s;
          var col=columns[cell.index],position={};
          col.onsets.forEach(function(onset,oi){position[onset.key]=contentStart+(contentEnd-contentStart)*onset.time/Math.max(col.duration,onset.time+.5);});
          var selected=m.id===opts.selectedMeasureId&&(!opts.selectedPartId||part.id===opts.selectedPartId);
          var measureY=system.y+meta.offset,measureH=meta.staffs[meta.staffs.length-1].offset+meta.staffs[meta.staffs.length-1].height+meta.staffs[meta.staffs.length-1].bottom-meta.offset;
          body.push('<g class="measure'+(selected?' selected':'')+'" data-measure="'+esc(m.id)+'" data-part="'+esc(part.id)+'">');
          body.push(rect(cell.x,measureY,cell.width,measureH,'measure-hit',' fill="transparent"'));
          hitMap.push({measureId:m.id,partId:part.id,x:cell.x,y:measureY,width:cell.width,height:measureH});
          if(restCount>1)for(var covered=0;covered<restCount;covered++){
            var member=part.measures[cell.index+covered],memberX=cell.x+cell.width*covered/restCount,memberWidth=cell.width/restCount;
            body.push('<g data-measure="'+esc(member.id)+'" data-part="'+esc(part.id)+'">'+rect(memberX,measureY,memberWidth,measureH,'measure-hit',' fill="transparent"')+'</g>');
            if(covered)hitMap.push({measureId:member.id,partId:part.id,x:memberX,y:measureY,width:memberWidth,height:measureH});
          }
          if(editorLayout&&meta.count>1){
            body.push(line(cell.x+cell.width,partTop,cell.x+cell.width,partBottom,'grand-barline',1*s));
            if(first)body.push(line(cell.x,partTop,cell.x,partBottom,'grand-barline',1*s));
          }
          if(meta.index===0)body.push(text(restCount>1?(cell.index+1)+'–'+(cell.index+restCount):cell.index+1,cell.x+2*s,system.y+9*s,10*s,'measure-number',' fill="#66717b"'));
          meta.staffs.forEach(function(staff){
            var y=system.y+staff.offset,mode=meta.mode;
            var strings=mode==='tab6'?6:mode==='tab4'?4:5;
            if(mode!=='jianpu')for(var li=0;li<strings;li++)body.push(line(cell.x,y+li*10*s,cell.x+cell.width,y+li*10*s,mode==='tab4'||mode==='tab6'?'tab-string':'staff-line',.8));
            if(first)body.push(drawClef(staff.clef,cell.x+4*s,y,s,mode));
            var sig=drawSignature(state.key,state.time,staff.clef,mode,cell.x+(first?36:5)*s,y,s,showKey,showTime&&!opts.hideTimeSignature);body.push(sig.svg);
            if(m.key===0&&previous&&previous.key&&mode==='stave'&&!first)body.push(text('♮',cell.x+3*s,y+16*s,21*s,'key-signature'));
            if(first)body.push(line(cell.x,y,cell.x,y+staff.height,'barline',1.15*s));
            var endX=cell.x+cell.width;
            body.push(line(endX,y,endX,y+staff.height,'barline',m.barline==='final'||m.repeatEnd?2.8*s:1*s));
            if(m.barline==='double'||m.barline==='final'||m.repeatEnd)body.push(line(endX-5*s,y,endX-5*s,y+staff.height,'barline',1*s));
            if(m.repeatStart){body.push(line(cell.x+4*s,y,cell.x+4*s,y+staff.height,'barline',2.8*s));body.push(dot(cell.x+11*s,y+15*s,1.7*s,'repeat-dot')+dot(cell.x+11*s,y+25*s,1.7*s,'repeat-dot'));}
            if(m.repeatEnd)body.push(dot(endX-12*s,y+15*s,1.7*s,'repeat-dot')+dot(endX-12*s,y+25*s,1.7*s,'repeat-dot'));
            var events=restBlock?[]:arr(meta.times[cell.index]).filter(function(item){return item.staff===staff.number;}),accidentals={},beams=[],beamGroup=[],lastLane='',stems=[];
            function flushBeam(){if(beamGroup.length>1)beams.push(beamGroup);beamGroup=[];}
            events.forEach(function(item,eventIndex){
              var event=item.event,x=position[item.key],pitches=arr(event.pitches),isRest=event.type==='rest'||!pitches.length;
              if(!Number.isFinite(x))x=contentStart;
              var ys=pitches.map(function(p){return y+pitchOffset(p,staff.clef,mode)*s;}),minY=isRest?y+10*s:Math.min.apply(null,ys),maxY=isRest?y+32*s:Math.max.apply(null,ys);
              if(mode==='jianpu'){minY=y+7*s;maxY=y+35*s;}if(mode==='tab4'||mode==='tab6'){minY=y-4*s;maxY=y+staff.height+5*s;}
              var hX=Math.max(cell.x,x-13*s),hY=Math.max(measureY,Math.min(y-7*s,minY-6*s)),hW=Math.min(26*s,cell.x+cell.width-hX),hH=Math.min(measureY+measureH-hY,Math.max(54*s,maxY-hY+12*s));
              var classes='event'+(event.id===opts.selectedEventId?' selected':'')+(event.id===opts.playbackEventId?' playing':'');
              body.push('<g class="'+classes+'" data-event="'+esc(event.id)+'" data-measure="'+esc(m.id)+'" data-part="'+esc(part.id)+'" data-voice="'+item.voice+'" data-staff="'+item.staff+'">');
              body.push('<title>'+esc(isRest?'Rest':pitches.map(function(p){var pi=pitchInfo(p);return pi.step+(pi.alter?accidental(pi.alter):'')+pi.octave;}).join(' '))+'</title>');
              body.push(rect(hX,hY,hW,hH,'event-hit',' rx="4"'));
              hitMap.push({eventId:event.id,measureId:m.id,partId:part.id,x:hX,y:hY,width:hW,height:hH});
              var up=item.voice>1?item.voice%2===1:(minY+maxY)/2>=y+20*s;
              var stem={x:x,stemX:x+(up?5:-5)*s,minY:minY,maxY:maxY,up:up,flags:Math.max(0,Math.round(Math.log(number(event.duration,4,1,64)/4)/Math.LN2)),beamed:false,event:event,lane:item.voice+':'+item.staff};
              if(isRest){body.push(restSVG(event,x,y,s,mode));flushBeam();}
              else if(mode==='jianpu') {
                pitches.forEach(function(p,pi){var jp=jianpuPitch(p,state.key),ny=y+25*s-pi*24*s;body.push(text(jp.degree,x,ny,24*s,'jianpu-degree',' text-anchor="middle" font-weight="600"'));if(jp.alter)body.push(musicText(accidentalGlyph(jp.alter),x-13*s,ny-10*s,24*s,'accidental'));for(var od=0;od<Math.abs(jp.octave);od++)body.push(dot(x,ny+(jp.octave>0?-27-od*5:9+od*5)*s,1.6*s,'jianpu-octave'));});
                if(event.duration<4)for(var dash=0;dash<4/event.duration-1;dash++)body.push(line(x+(16+dash*16)*s,y+17*s,x+(26+dash*16)*s,y+17*s,'jianpu-duration',1.4*s));
                if(event.duration>4)for(var ul=0;ul<Math.log(event.duration/4)/Math.LN2;ul++)body.push(line(x-7*s,y+(32+ul*5)*s,x+7*s,y+(32+ul*5)*s,'jianpu-duration',1.5*s));
                for(var jd=0;jd<number(event.dots,0,0,3);jd++)body.push(dot(x+(13+jd*6)*s,y+18*s,1.6*s,'augmentation-dot'));
                flushBeam();
              } else if(mode==='tab4'||mode==='tab6') {
                pitches.forEach(function(p){var pitch=pitchInfo(p),string=Math.min(strings,pitch.string),ty=y+(string-1)*10*s;body.push(rect(x-8*s,ty-7*s,16*s,14*s,'tab-erase',' fill="white"'));body.push(text(pitch.fret,x,ty+4*s,13*s,'tab-fret',' text-anchor="middle" data-string="'+string+'"'));});
                stem.minY=y+staff.height+8*s;stem.maxY=stem.minY;stem.up=false;stem.stemX=x;
                if(event.duration>=2)stems.push(stem);
                flushBeam();
              } else {
                var pitchYs=[];
                pitches.forEach(function(p,pi){var pitch=pitchInfo(p),py=ys[pi],nx=x;
                  // Seconds in a chord alternate head side while retaining a common stem.
                  if(pi&&Math.abs(py-ys[pi-1])<=5*s)nx+=(up?9:-9)*s;
                  pitchYs.push(py);
                  if(mode==='stave')for(var ledger=y-10*s;ledger>=py-1*s;ledger-=10*s)body.push(line(nx-9*s,ledger,nx+9*s,ledger,'ledger-line',1*s));
                  if(mode==='stave')for(var low=y+50*s;low<=py+1*s;low+=10*s)body.push(line(nx-9*s,low,nx+9*s,low,'ledger-line',1*s));
                  var accKey=pitch.step+pitch.octave,expected=Object.prototype.hasOwnProperty.call(accidentals,accKey)?accidentals[accKey]:keyAlter(state.key,pitch.step);
                  if(mode==='stave'&&pitch.alter!==expected){body.push(musicText(accidentalGlyph(pitch.alter),x-(17+pi*3)*s,py,40*s,'accidental',' text-anchor="middle"'));accidentals[accKey]=pitch.alter;}
                  if(mode==='percussion'&&[42,44,46,49,51,53,57].indexOf(pitch.midi)>=0)body.push(path('M '+f(nx-5*s)+' '+f(py-5*s)+' l '+f(10*s)+' '+f(10*s)+' M '+f(nx-5*s)+' '+f(py+5*s)+' l '+f(10*s)+' '+f(-10*s),'percussion-head cross',' fill="none" stroke="currentColor" stroke-width="1.6"'));
                  else body.push(notehead(nx,py,event.duration<=2,mode==='percussion'?'percussion-head notehead':'notehead',s));
                  for(var nd=0;nd<number(event.dots,0,0,3);nd++)body.push(dot(x+(13+nd*5)*s,py-(Math.round((py-y)/(5*s))%2===0?5*s:0),1.6*s,'augmentation-dot'));
                });
                if(event.duration!==1) {
                  stems.push(stem);
                  var lane=stem.lane,beat=Math.floor(item.time/(state.time&&state.time.beatType===8&&state.time.beats%3===0?1.5:1));
                  if(stem.flags>0&&(!beamGroup.length||lastLane===lane+':'+beat)&&(!beamGroup.length||beamGroup[0].up===up)){beamGroup.push(stem);lastLane=lane+':'+beat;}
                  else {flushBeam();if(stem.flags>0){beamGroup.push(stem);lastLane=lane+':'+beat;}}
                }else flushBeam();
                if(event.grace){var gx=x-28*s,gy=minY-8*s;body.push('<g class="grace-note">'+notehead(gx,gy,false,'',.65*s)+line(gx+3*s,gy,gx+3*s,gy-22*s,'',1*s)+path('M '+f(gx+3*s)+' '+f(gy-22*s)+' q '+f(12*s)+' '+f(5*s)+' '+f(3*s)+' '+f(14*s),'',' fill="none" stroke="currentColor" stroke-width="1"')+(String(event.grace).indexOf('acci')>=0?line(gx-3*s,gy-6*s,gx+10*s,gy-19*s,'',1*s):'')+'</g>');}
              }
              if(event.tuplet)body.push(text(Math.round(number(event.tuplet.actual,3,1,32)),x,Math.min(y-8*s,minY-39*s),12*s,'tuplet',' text-anchor="middle" font-style="italic"'));
              body.push(annotations(event,x,y,minY,maxY,y+staff.height,s,lyricSize,editorLayout&&opts.showVerseNumbers&&cell.index===0&&meta.index===0&&staff.number===1&&eventIndex===0));
              body.push('</g>');
              anchors[event.id]={x:x,y:(minY+maxY)/2,minY:minY,maxY:maxY,staffTop:y,staffBottom:y+staff.height,system:system.index,part:meta.index,staff:staff.number,measure:cell.index};
            });
            flushBeam();body.push(beamSVG(beams,s));
            stems.forEach(function(stem){if(stem.beamed)return;var sy=stem.up?stem.minY-31*s:stem.maxY+31*s;body.push(line(stem.stemX,stem.up?stem.maxY:stem.minY,stem.stemX,sy,'stem',1.25*s));for(var fl=0;fl<stem.flags;fl++){var fy=sy+(stem.up?1:-1)*fl*6*s,dir=stem.up?1:-1;body.push(path('M '+f(stem.stemX)+' '+f(fy)+' q '+f(16*s)+' '+f(8*dir*s)+' '+f(4*s)+' '+f(21*dir*s)+' q '+f(5*s)+' '+f(-11*dir*s)+' '+f(-4*s)+' '+f(-15*dir*s),'flag',' fill="currentColor"'));}});
            if(!events.length) {
              if(restCount>1){var restLeft=contentStart+12*s,restRight=contentEnd-12*s,restY=y+20*s;body.push('<g class="multiple-rest">'+line(restLeft,restY,restRight,restY,'',7*s)+line(restLeft,restY-9*s,restLeft,restY+9*s,'',1.8*s)+line(restRight,restY-9*s,restRight,restY+9*s,'',1.8*s)+text(restCount,(restLeft+restRight)/2,y-9*s,17*s,'multiple-rest-count',' text-anchor="middle" font-weight="600"')+'</g>');}
              else if(m.barline==='repeat'||m.barline==='measure-repeat')body.push('<g class="measure-repeat">'+line((contentStart+contentEnd)/2-8*s,y+30*s,(contentStart+contentEnd)/2+8*s,y+10*s,'',3*s)+dot((contentStart+contentEnd)/2-8*s,y+10*s,2*s,'')+dot((contentStart+contentEnd)/2+8*s,y+30*s,2*s,'')+'</g>');
              else body.push(restSVG({duration:1},(contentStart+contentEnd)/2,y,s,mode));
              if(restBlock)for(var memberIndex=0;memberIndex<restCount;memberIndex++){
                var restMeasure=part.measures[cell.index+memberIndex],rx=cell.x+cell.width*memberIndex/restCount,rw=cell.width/restCount;
                arr(restMeasure.events).filter(function(event){return event.staff===staff.number;}).forEach(function(event){
                  body.push('<g class="event'+(event.id===opts.selectedEventId?' selected':'')+'" data-event="'+esc(event.id)+'" data-measure="'+esc(restMeasure.id)+'" data-part="'+esc(part.id)+'" data-staff="'+staff.number+'"><title>Whole-measure rest</title>'+rect(rx,y-10*s,rw,60*s,'event-hit')+'</g>');
                  hitMap.push({eventId:event.id,measureId:restMeasure.id,partId:part.id,x:rx,y:y-10*s,width:rw,height:60*s});
                });
              }
            }
          });
          if(m.ending)body.push('<g class="volta-ending">'+line(cell.x+3*s,partTop-25*s,cell.x+cell.width-3*s,partTop-25*s,'',1*s)+line(cell.x+3*s,partTop-25*s,cell.x+3*s,partTop-14*s,'',1*s)+text(m.ending,cell.x+9*s,partTop-29*s,12*s,'')+'</g>');
          if(m.repeatEnd&&number(m.repeatCount,2,2,16)!==2)body.push(text(Math.round(number(m.repeatCount,2,2,16))+'×',cell.x+cell.width-5*s,partTop-13*s,11*s,'repeat-count',' text-anchor="end"'));
          if(m.bpm)body.push(text('♩ = '+Math.round(number(m.bpm,80,10,400)),cell.x+5*s,partTop-14*s,12*s,'tempo-change'));
          body.push('</g>');
        });
      });body.push('</g>');
    });
    var spans=arr(doc.spanners).slice();
    // Boolean legacy ties/slurs are displayed between the next same-voice event.
    metas.forEach(function(meta){meta.times.forEach(function(events,measureIndex){events.forEach(function(item,index){if(!item.event.tie&&!item.event.slur)return;var nextEvent=events.slice(index+1).find(function(other){return other.staff===item.staff&&other.voice===item.voice;});if(!nextEvent&&meta.times[measureIndex+1])nextEvent=meta.times[measureIndex+1].find(function(other){return other.staff===item.staff&&other.voice===item.voice;});if(nextEvent)spans.push({id:'event-span-'+item.event.id,type:item.event.tie?'tie':'slur',fromId:item.event.id,toId:nextEvent.event.id});});});});
    spans.forEach(function(span){
      var from=anchors[span.fromId],to=anchors[span.toId],type=String(span.type||'');
      if(!from||!to||['slur','tie','pedal','crescendo','diminuendo','ottava','glissando'].indexOf(type)<0)return;
      if(from.system>to.system){var tmp=from;from=to;to=tmp;}
      for(var si=from.system;si<=to.system;si++) {
        var sys=systems[si];if(!sys)continue;
        var partMeta=(editorLayout?sys.metas:metas)[from.part],st=partMeta.staffs[Math.min(from.staff-1,partMeta.staffs.length-1)];
        var sy=sys.y+st.offset,sb=sy+st.height,x1=si===from.system?from.x+7*s:sys.x+12*s,x2=si===to.system?to.x-7*s:sys.x+sys.width-10*s;
        if(x2<=x1)x2=x1+12*s;
        var draw='',attrs=' data-span="'+esc(span.id)+'" data-span-type="'+esc(type)+'"';
        if(type==='tie'||type==='slur') {
          var below=type==='tie',y1=below?Math.max(sb+9*s,si===from.system?from.maxY+10*s:sb+9*s):Math.min(sy-17*s,si===from.system?from.minY-17*s:sy-17*s);
          var y2=below?Math.max(sb+9*s,si===to.system?to.maxY+10*s:sb+9*s):Math.min(sy-17*s,si===to.system?to.minY-17*s:sy-17*s);
          var arc=Math.min(27*s,(x2-x1)*.13)*(below?1:-1);
          draw=path('M '+f(x1)+' '+f(y1)+' C '+f(x1+(x2-x1)*.25)+' '+f(y1+arc)+' '+f(x2-(x2-x1)*.25)+' '+f(y2+arc)+' '+f(x2)+' '+f(y2),type,' fill="none" stroke="currentColor" stroke-width="1.6"');
        } else if(type==='crescendo'||type==='diminuendo') {
          var hy=sb+39*s,open=6*s;
          draw=path(type==='crescendo'?'M '+f(x2)+' '+f(hy-open)+' L '+f(x1)+' '+f(hy)+' L '+f(x2)+' '+f(hy+open):'M '+f(x1)+' '+f(hy-open)+' L '+f(x2)+' '+f(hy)+' L '+f(x1)+' '+f(hy+open),'hairpin',' fill="none" stroke="currentColor" stroke-width="1.1"');
        } else if(type==='pedal') {
          var py=sb+61*s;draw=(si===from.system?text(span.text||'Ped.',x1,py,15*s,'pedal-text',' font-style="italic"'):'')+line(x1+(si===from.system?31*s:0),py,x2,py,'pedal-line',1*s)+line(x2,py,x2,py-8*s,'pedal-line',1*s);
        } else if(type==='ottava') {
          var oy=sy-32*s;draw=(si===from.system?text(span.text||'8va',x1,oy,14*s,'ottava-text',' font-style="italic"'):'')+line(x1+(si===from.system?27*s:0),oy-3*s,x2,oy-3*s,'ottava-line',1*s,' stroke-dasharray="5 4"')+line(x2,oy-3*s,x2,oy+4*s,'ottava-line',1*s);
        } else if(type==='glissando') {
          var gy1=si===from.system?from.y:sy+20*s,gy2=si===to.system?to.y:sy+20*s;draw=line(x1,gy1,x2,gy2,'glissando-line',1*s)+(span.text?text(span.text,(x1+x2)/2,(gy1+gy2)/2-5*s,11*s,'glissando-text',' text-anchor="middle"'):text('gliss.',(x1+x2)/2,(gy1+gy2)/2-5*s,10*s,'glissando-text',' text-anchor="middle" font-style="italic"'));
        }
        spanLayer.push('<g class="spanner"'+attrs+'>'+draw+'</g>');
      }
    });
    if(!parts.length)body.push(text('Add a part to begin',width/2,160*s,16*s,'empty-score',' text-anchor="middle" fill="#66717b"'));
    var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+f(width)+'" height="'+f(height)+'" viewBox="0 0 '+f(width)+' '+f(height)+'" role="img" aria-label="'+esc(doc.title||'Music score')+'" class="score-text" style="color:'+(editorLayout?'#000':BLACK)+';background:white">'+body.join('')+spanLayer.join('')+'</svg>';
    return {svg:svg,width:width,height:height,hitMap:hitMap,systems:systems.map(function(sys){return {index:sys.index,x:sys.x,y:sys.y,width:sys.width,height:sys.height,pageIndex:sys.pageIndex,startMeasure:sys.startMeasure,endMeasure:sys.endMeasure,measureIds:sys.measureIds};}),pageHeight:pageHeight};
  }
  function renderJianpu(doc,options) {var opts={};Object.keys(options||{}).forEach(function(key){opts[key]=options[key];});opts.viewNotation='jianpu';return renderSVG(doc,opts);}
  return {renderSVG:renderSVG,renderJianpu:renderJianpu};
}));
