(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreReferenceScore = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Transcribed from the user-supplied 1170 x 2532 editor screenshot. This is
  // ordinary editable score data, not an image or an engraving-engine fixture.
  // The original's empty third and fourth lyric verses are intentional.
  var TRANSCRIPTION_NOTES = Object.freeze([
    Object.freeze({measures: Object.freeze([1, 2]), staff: 1, detail: '第二行中的1、2、21等是截图原有歌词内容，不是新增指法；第3、4歌词行保留为空。'}),
    Object.freeze({measures: Object.freeze([5]), staff: 2, detail: '工具栏遮住大部分低音；依据可见D4、E4及与第3小节相同的分解和弦轮廓恢复，遮挡处音高及指法不确定。'}),
    Object.freeze({measures: Object.freeze([6]), staff: 2, detail: '第一组仅最高D4及弧线可见，G2–D3–G3–B3–D4是暂定恢复；后半小节无法辨认，以二分休止占位，非原谱确认休止。'}),
    Object.freeze({measures: Object.freeze([5, 6]), staff: 1, detail: '保留截图可见的“您:人”“手中楼花草春在”；这些输入内容不按猜测改写成其他歌词。'})
  ]);

  function create(core) {
    if (!core || typeof core.createScore !== 'function' || typeof core.makeNote !== 'function') {
      throw new TypeError('ScoreReferenceScore.create requires ScoreCore');
    }
    var score = core.createScore('piano');
    while (score.parts[0].measures.length < 6) {
      var last = score.parts[0].measures[score.parts[0].measures.length - 1];
      score = core.applyCommand(score, {type: 'add-measure', measureId: last.id, position: 'after'});
    }
    score.title = '';
    score.subtitle = '';
    score.composer = '';
    score.lyricist = '';
    score.bpm = 75;
    score.key = 2;
    score.time = {beats: 4, beatType: 4};
    score.page.measuresPerSystem = 2;
    score.page.lyricSize = 24;
    score.parts[0].name = '';
    var measures = score.parts[0].measures;
    var spanNumber = 0;

    function note(staff, midi, duration, fingering, lyrics, dots, extra) {
      var options = {staff: staff, voice: 1, duration: duration, dots: dots || 0,
        fingering: fingering || '', lyrics: lyrics || []};
      Object.keys(extra || {}).forEach(function (key) { options[key] = extra[key]; });
      return midi === null ? core.makeRest(options) : core.makeNote(midi, options);
    }
    function upper(index, midi, duration, fingering, lyric, secondLyric, dots) {
      var rows = index < 2 ? [lyric || '', secondLyric || '', '', ''] : [lyric || ''];
      return note(1, midi, duration, fingering, midi === null ? [] : rows, dots);
    }
    function lower(midi, duration, fingering, dots, extra) {
      return note(2, midi, duration, fingering, [], dots, extra);
    }
    function setMeasure(index, treble, bass) {
      measures[index].events = treble.concat(bass);
      measures[index].breakBefore = index === 2 || index === 4;
      return {treble: treble, bass: bass};
    }
    function span(type, from, to) {
      score.spanners.push({id: score.id + '-reference-span-' + (++spanNumber),
        type: type, fromId: from.id, toId: to.id, text: ''});
    }
    function slur(from, to) { span('slur', from, to); }

    var m1 = setMeasure(0, [
      upper(0,79,8,'5','浪','爱'), upper(0,78,8,'','漫','恋'),
      upper(0,76,8,'','的','的'), upper(0,74,16,'','神','1'),
      upper(0,78,16,'','',''), upper(0,76,4,'3','话','望'),
      upper(0,null,8), upper(0,76,16,'3','流',''), upper(0,78,16)
    ], [
      lower(40,8), lower(47,8,'5'), lower(55,8,'3'), lower(47,8,'5'),
      lower(45,16,'5'), lower(52,16,'2'), lower(57,16,'1'), lower(59,16,'3'), lower(61,4,'2')
    ]);
    var m2 = setMeasure(1, [
      upper(1,74,4,'1','水','2',1), upper(1,74,16,'4','走','21'),
      upper(1,76,16,'','','2'), upper(1,74,4,'','过','1'),
      upper(1,null,8), upper(1,73,16,'3','种',''), upper(1,71,16,'2','下','')
    ], [
      lower(47,16,'5'), lower(54,16,'2'), lower(59,16,'1'), lower(61,16,'3'), lower(62,16,'2'), lower(66,8,'1',1),
      lower(43,16,'',0,{articulations:['staccatissimo']}), lower(50,16,'2'), lower(55,16,'1'), lower(57,16,'3'), lower(59,16,'2'), lower(62,8,'1',1)
    ]);
    var m3 = setMeasure(2, [
      upper(2,69,8,'1','四'), upper(2,74,8,'2','季'), upper(2,78,8,'4','的'), upper(2,79,8,'5','变'),
      upper(2,76,4,'3','换'), upper(2,null,8), upper(2,76,16,'3'), upper(2,78,16)
    ], [
      lower(38,16,'5'), lower(45,16,'2'), lower(50,16,'1'), lower(54,16,'3'), lower(57,16,'2'), lower(62,8,'1',1),
      lower(45,16,'5'), lower(52,16,'2'), lower(57,16,'1'), lower(61,16,'3'), lower(64,4,'2')
    ]);
    var m4 = setMeasure(3, [
      upper(3,74,4,'1','福'), upper(3,74,16), upper(3,74,16,'4','在'), upper(3,76,8,'5','蔓'),
      upper(3,74,4,'','延'), upper(3,null,8), upper(3,73,16,'3','爱'), upper(3,71,16,'2','你')
    ], [
      lower(47,16,'5'), lower(54,16,'2'), lower(59,16,'1'), lower(61,16,'3'), lower(62,16,'2'), lower(66,8,'1',1),
      lower(43,16,'',0,{articulations:['staccatissimo']}), lower(50,16,'2'), lower(55,16,'1'), lower(57,16,'3'), lower(59,16,'2'), lower(62,8,'1',1)
    ]);
    var m5 = setMeasure(4, [
      upper(4,69,8,'1','永'), upper(4,74,8,'2','远'), upper(4,78,8,'4','不'), upper(4,79,8,'5','孤'),
      upper(4,76,4,'3','单'), upper(4,83,8,'5','您:',null,1), upper(4,81,16,'4','人')
    ], [
      // Lower positions are partially hidden; see TRANSCRIPTION_NOTES.
      lower(38,16,'5'), lower(45,16,'2'), lower(50,16,'1'), lower(54,16,'3'), lower(57,16,'2'), lower(62,8,'1',1),
      lower(45,16,'5'), lower(52,16,'2'), lower(57,16,'1'), lower(61,16,'3'), lower(64,4,'2')
    ]);
    var m6 = setMeasure(5, [
      upper(5,78,8,'2','手'), upper(5,78,16,'','中'), upper(5,81,16,'4'), upper(5,81,8,'','楼'),
      upper(5,78,16,'','花'), upper(5,76,16), upper(5,76,4,'1','草'), upper(5,83,8,'5','春',null,1), upper(5,81,16,'4','在')
    ], [
      // Only the high D4 is visible. A half-rest explicitly marks the unknown
      // second half instead of presenting made-up pitches as a transcription.
      lower(43,16), lower(50,16), lower(55,16), lower(59,16), lower(62,4), lower(null,2)
    ]);
    m6.treble[m6.treble.length - 1].dynamic = 'f';

    slur(m1.treble[3], m1.treble[4]);
    slur(m2.treble[1], m2.treble[2]);
    slur(m2.treble[5], m2.treble[6]);
    slur(m3.treble[6], m4.treble[4]);
    span('tie', m4.treble[0], m4.treble[1]);
    slur(m6.treble[1], m6.treble[5]);
    slur(m1.bass[0], m1.bass[3]);
    slur(m1.bass[4], m1.bass[8]);
    [m2,m4].forEach(function (measure) {
      slur(measure.bass[0], measure.bass[5]);
      slur(measure.bass[6], measure.bass[7]);
      slur(measure.bass[7], measure.bass[11]);
    });
    [m3,m5].forEach(function (measure) {
      slur(measure.bass[0], measure.bass[5]);
      slur(measure.bass[6], measure.bass[10]);
    });
    slur(m6.bass[0], m6.bass[4]);

    var errors = core.validateScore(score);
    if (errors.length) throw new Error('Invalid reference score: ' + errors.join('; '));
    return score;
  }
  return {create: create, TRANSCRIPTION_NOTES: TRANSCRIPTION_NOTES};
}));
