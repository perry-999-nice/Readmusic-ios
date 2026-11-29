# ScoreLab frozen shared interfaces

Root: C:/Users/7280/Documents/Codex/2026-11-27/new-chat/outputs/ScoreLab
Browser scripts are classic UMD exposing globals; Node uses module.exports, package.json has no type module. No import statements in browser assets.

Document JSON:
```
{schemaVersion:1,id,title,subtitle,composer,lyricist,bpm:80,key:0,
 time:{beats:4,beatType:4},notation:'stave',
 page:{paper:'A4',orientation:'portrait',measuresPerSystem:2,staffScale:1,lyricSize:16},
 parts:[{id,name,instrument:'piano',notation:'stave',clef:'treble',staves:2,volume:0.8,muted:false,solo:false,
 measures:[{id,time:null,key:null,bpm:null,barline:'single',repeatStart:false,repeatEnd:false,repeatCount:2,ending:'',breakBefore:false,events:[]}]}],
 spanners:[{id,type:'slur'|'tie'|'pedal'|'crescendo'|'diminuendo'|'ottava'|'glissando',fromId,toId,text:''}]
}
```
Event JSON: `{id,type:'note'|'rest',pitches:[{midi:60,step:'C',alter:0,octave:4,string:1,fret:0}],duration:4,dots:0,voice:1,staff:1,tuplet:null|{actual:3,normal:2},lyrics:[],fingering:'',chord:'',dynamic:'',articulations:[],ornaments:[],grace:'',tie:false,slur:false}`.
duration is denominator (1 whole,2 half,4 quarter,...64). All event lengths/start arithmetic uses rational quarter-note units `{n,d}`. Measure events interleave voices/staves; within each voice+staff their array order determines time. IDs unique across doc.

ScoreCore API:
- `TEMPLATES`:18 `{id,name,...}` entries.
- `createScore(templateId='piano')` returns fresh document with4empty measures.
- `makeNote(midi=60,options={})`, `makeRest(options={})`, `midiToPitch(midi,preferFlats=false)`, `pitchToMidi(pitch)`.
- `fraction(n,d=1)`, `add(a,b)`, `sub(a,b)`, `mul(a,b)`, `compare(a,b)`, `toNumber(a)`, `durationOf(event)` and `measureDuration(time)`.
- `validateScore(doc)` returns string[]; `serialize(doc)` string; `deserialize(text)` validated doc or throws Error.
- `applyCommand(doc,command)` returns cloned newdoc, never mutates input. Commands:
 `{type:'insert',partId,measureId,index?,event}` index is index into measure.events;
 `{type:'delete',eventId}`;
 `{type:'update-event',eventId,patch}`;
 `{type:'add-measure',measureId,position:'before'|'after'}` across allparts by corresponding ordinal;
 `{type:'delete-measure',measureId}` across allparts, retain minimum1;
 `{type:'transpose',semitones,partId?}`;
 `{type:'metadata',patch}` allow title,subtitle,composer,lyricist,bpm,key,time,page;
 `{type:'update-measure',measureId,patch}`;
 `{type:'update-part',partId,patch}`;
 `{type:'add-part',instrument,name,notation,staves}`;
 `{type:'remove-part',partId}` retain minimum1;
 `{type:'notation',notation,partId?}`;
 `{type:'add-span',span}`;
 `{type:'delete-span',spanId}`.
- `History(doc)` exposes `.score`,`.canUndo`,`.canRedo`, `.execute(command)` returns score, `.undo()`/`.redo()` return score.
- `exportMusicXML(doc)` string; `importMusicXML(text)` doc or throws; import must reject DTD; `exportMIDI(doc)`Uint8Array; `importMIDI(bytes)`doc.
- `buildTimeline(doc)` returns `{duration:number(seconds),events:[{time,duration,midi,velocity,partId,eventId,channel}],bpm}`; repeat expansion bounded. Event times/durations seconds, velocity0..127.
- `escapeXML(text)` string; `clone(value)` structured JSON copy.

ScoreNotation API: `renderSVG(doc,options={width:1000,selectedEventId:null,selectedMeasureId:null,selectedPartId:null,voice:1,playbackEventId:null,viewNotation:null})` returns `{svg,width,height,hitMap:[{eventId?,measureId,partId,x,y,width,height}],systems:[],pageHeight:number}`. All event groups have `data-event`, all measure groups `data-measure` and `data-part` attributes. No external assets. Expose `ScoreNotation` browser and CommonJS require. Require core via `require('./core.js')` only in Node. Root UI uses innerHTML only for this escaped SVG and safe static markup.

Native bridge actions: `load`→libraryState or null; `save`{state}→true; `share`{name,mime,base64}→true; `pick`→{name,base64}; `pdf`{svg,width,height,title}→true(systemshare); `play`{timeline}→true; `stop`→true; `midi-devices`→array; `midi-connect`{id}→true, MIDI input callback `window.ScoreNative.midi({status,note,velocity})`. NAS sync: `sync-config-get`→{endpoint,username,hasPassword}; `sync-config-save`{endpoint,username,password} stores the password only in Keychain and returns non-secret metadata; `sync-config-clear`→true; `webdav-load`→{snapshot,etag} where snapshot is a parsed envelope or null; `webdav-save`{snapshot:string,etag:string|null}→{saved,etag}. A 409/412 rejection uses `SYNC_CONFLICT:` prefix. All bridge calls async; library also autosaves localStorage and browser supports file picker/download fallback. Swift uses .atomic plus backup for saved library.

UI-owned state library: `{version:1,folders:[],documents:[doc+{folderId?,updatedAt}],activeId:null}`. Native owns only persistence not model. Root may add APIs only after telling agents, no silent interface changes.

