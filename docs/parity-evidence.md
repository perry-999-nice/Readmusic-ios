# 完整复现证据矩阵

> 本表保留前一轮静态审计快照及完整目标。之后实施的保存、同步、原谱和桥接修复，以 [2026-11-29 续作状态](continuation-status.md) 及相应用例为准；旧行中的“未实现”不自动代表当前源码仍缺失，新增实现也不代表已通过原版或真机验收。

审计日期：2026-11-29。审计对象：本目录中的 ScoreLab 源码，而不是旧聊天中对完成度的描述。根代理正在并行修改工程，本表记录本轮检查到的实现与尚需证明的结果；修复不能由旧缺口描述否定，也不能由新增测试名称自动认定通过。

## 目标与判定规则

用户要求完整复刻所提供 IPA 的功能，并特别要求界面布局、按钮大小、字体和颜色一模一样；个人使用，经现有巨魔安装流程安装，并结合用户称为“D423+、16 GB 内存”的群晖 NAS。旧设计中“暂不承诺逐像素一致”的建议不是用户接受的范围缩减；本轮以用户的严格要求为准。

“有入口”“模型有字段”“SVG 能显示”“自动化测试通过”“IPA 结构通过”分别只证明各自范围。完整验收还必须有原版可访问行为的对照、编辑与历史、保存恢复、渲染/播放/导出，以及目标设备上的证据。尚不能确认的原版能力保留为待核实，不静默删除。没有任何一项仅凭本次静态审计就宣告与原版完全一致。

## 本轮直接核验的输入

- 原包：用户提供的 `来音制谱-3.8.0.ipa`。直接以 ZIP 只读打开；`Info.plist` 为版本 `3.8.0`、build `116`、Bundle ID `com.laiyin.editscore`；文件大小 149,246,901 字节。
- 直接读取模板目录，存在 18 个模板 JSON：guitar、drum、vocal、ukulele、piano_vocal、piano_jianpu、guzheng、bass_stave、piano_violin、piano、guitar_vocal、bass_tab4、guzheng_single、ukulele_vocal、guzheng_piano、vocal_vocal、piano_piano、violin。这证明资源存在，不证明每个入口都可达。
- 直接读取 `FontManifest.json`、`symbol_hint_config.json`、`ai_symbol_desc.json` 的结构；未全包解压、未执行原包、未调用原服务。
- 截图来源与测量依据：旧工作目录 `work/screenshot-analysis.md`、`work/ui-fidelity-current-audit.md`、`work/ipa-ui-geometry-evidence.md`。S01–S11 为同一乐谱的不同底部面板状态；它们没有给出全部页面和按钮操作前后结果。
- 当前实现实际检查：`web/app.js`、`core.js`、`notation.js`、`recognition.js`，以及原生 `ScoreViewController.swift`、`LibraryStore.swift`、`MIDIInput.swift`、`VectorPDFExporter.swift`、IPA 工作流和结构检查器。
- 本轮做了内存内的直接诊断：C4 点击降号得到 `step:C, alter:-1, octave:4, midi:59`，说明同时进行的临时记号修复已进入当前源码；两音 `ppp/fff` 加 `15ma` 八度线的播放诊断仍输出音高 `60/62`、力度 `80/80`。后者仅证明检查时的播放语义缺口，不代表后续修复未生效。
- 根代理迁移后的初始回归日志为本次工作区 `work/baseline-js-tests.log`（126/126）和 `work/baseline-package-tests.log`（16/16）。本审计没有重复执行全量测试，也不把这些日志当作本轮后续修改的最终回归。

## F01–F34：范围、当前实现、所缺证据

“部分”表示确有实现但仍有具体缺口；“未闭环”表示存在组件但没有完整可操作链；“待真机”不等于功能已对齐。

| ID | 必须保持的完整要求 | 当前源码证据 | 当前缺口与完成所需证据 |
|---|---|---|---|
| F01 曲库/文件/文件夹 | 新建、打开、重命名、复制、删除、移动、搜索，以及原版对应的恢复行为 | `createDocument/openDocument/createFolder/moveDocument/searchLibrary`；曲库卡片可打开并选择文件夹 | **部分。** 卡片和 API 未形成文档复制/删除、文件夹重命名/删除/恢复链。须逐项操作并保存重开；曲库页面本身还没有原版截图用于严格 UI 对照。 |
| F02 18 类模板 | 每个模板的谱种、乐器、谱表正确，可编辑、保存重开、回放 | `ScoreCore.TEMPLATES/createScore` 含 18 项；模板回归存在 | **部分。** 名单吻合不证明与原模板几何、调弦、打击乐映射和音色一致；需对每类新建结果与原版比对及真机运行。 |
| F03 元信息 | 标题、副标题、作曲、作词可编辑、持久化，屏幕和导出一致 | `updateMetadata`、metadata-card、SVG 元信息、XML work/creator | **部分/待真机。** 需要实际输入长短文本、撤销、重开和各导出格式的版面证据，且字体与原版逐项比对。 |
| F04 乐器/谱表/声部 | 多 part、多 staff、同谱表多 voice 独立编辑，增删锚点稳定 | core 的 add/remove-part、update-part；UI 声部选择、`addPart`；独立 staff/voice 时值 | **部分。** 手机侧乐器配置/删除路径未完整呈现；“括号分组”实际上修改 staves，且弹窗允许 1–4、core 仅允许 1–2。分组不能等同于任意改变谱表数。 |
| F05 音符/休止/附点 | 至少全音符至 64 分，正确音高、时值、附点、改音、删除与拍数校验 | 有理数 `durationOf`；`insertEvent/changeDuration`；7 类音符和休止弹窗 | **部分。** 需覆盖中途变拍后的继承、小节满时输入策略、已有音符改时值后的超拍处理与原版选择/拖动规则。 |
| F06 和弦 | 同拍多个音高、名称和图形分开建模并正确导出 | event.pitches、`addChordTone`、chord 文本、SVG chord-symbol | **部分。** 尚无独立和弦图/指板布局模型或编辑器；名称和实际叠音可以独立不一致；移调未同步和弦标签。 |
| F07 谱号/调号/临时记号 | 保持音名拼写；起始/中途变化和继承；升降/重升/重降/还原准确 | part.clef、score/measure key；临时记号修复已保留 step/octave/alter，XML 使用 pitch spelling | **部分。** core measure 尚无中途 clef；UI 调号/拍号主要改 score 级元数据而非所选位置。需证明调号/临时记号绘制继承与导出结果正确。 |
| F08 节拍/速度/表情文字 | 起始及中途变拍变速；文字和回放语义对应 | score 和 measure time/key/bpm；`signatureState/metricTimeline`；文字标记 | **部分。** accel./rit./a tempo 仅 event.text，没有速度曲线；UI 拍号/BPM 弹窗改全曲字段。表情文字可显示但不能据此宣称速度语义完整。 |
| F09 小节/弱起/连桁 | 跨 part 同步增删；弱起正确；连桁有明确组/拆规则，不丢音 | core add/delete-measure 同 ordinal；新增 set-pickup、insert-rest-measures、effectiveTime/measureCapacity；SVG 按组折叠多休止 | **部分，弱起/多休止语义已补。** 弱起用独立有理数容量，不污染后续拍号；多休止按继承拍号精确填满每staff、同步所有part、一次撤销，支持MusicXML implicit/multiple-rest往返并保留底层点击区。14项专门用例通过；连桁按钮仍没有显式分组模型，原版细节与真机待验。 |
| F10 五线谱/简谱转换 | 音高、八度、节奏、歌词、声部共享语义且不丢数据 | `setNotation` 仅改 notation；renderer 从实际 pitch 生成简谱 | **部分。** 不同调性、变音、复杂节奏、复声部、弦谱/鼓谱切换的保真和原版约定需要外部样本对照。 |
| F11 移调 | 范围和音程可选；音高、调号、拼写、和弦、回放一致 | core.transpose 改 pitches；顶部按钮执行所选 part +1 半音 | **部分。** 不是完整移调设置；key 和 chord 文本不随动，调性/等音策略不完整，调弦/品位也未重算。须有跨调/升降号/多 part/和弦组合用例。 |
| F12 多段歌词 | 1–N 段增删、逐音对齐、多字/连字符/延音，撤销保存导出 | event.lyrics[0..63]；`addLyric/addLyricVerse/removeLyricVerse`；renderer 多行布局 | **部分。** 当前摄影面板只固定前四段加号，新增后编辑路径需验；纯字符串没有 syllabic/extend 的结构，XML 仅 lyric/text，尚不保真表达歌词连字符与延音。 |
| F13 指法/左右手 | 1–5、L.H./R.H.，位置、删除、历史、导出正确 | fingering 字段和面板；annotations；XML technical/fingering | **部分/待真机。** 需对照准确字形、垂直位置、复声部和和弦单音指法；当前 event 级单字符串不能给和弦每个音单独指法。 |
| F14 装饰音/倚音 | 原截图所有符号；有独立音高和数量的前/后倚音、回放、导出 | ornaments 字符串数组；grace 为单字符串；renderer 画一个固定附属小音符 | **部分。** 多种倚音按钮落到同一 appoggiatura；不能存每个倚音的 pitch/时值/方向；某些 ornament 回退为英文名称。MusicXML/播放中的倚音计时还需统一，不能把主音标成 grace 来替代真正附属音组。 |
| F15 奏法 | 截图各奏法符号的刻画及适用的回放/导出解释 | articulations 数组；部分符号映射到 >、^、横线、fermata 等 | **部分。** detached-legato、legato、arpeggiate 等未知映射回退显示内部英文；slurTwo/slurThree 都只加 legato 字符串；playback 忽略奏法。 |
| F16 力度及渐变 | ppp–fff、fp/sf/sfz/rfz、dim./cresc.、发夹线的锚点/回放范围一致 | dynamic 字符串、crescendo/diminuendo span、SVG、部分 XML direction；常量力度已影响时间线并跨小节继承 | **部分，基本力度已补。** ppp–fff的强弱与同staff继承有回归证据；新增同拍多voice用例先解析该onset全部staff力度，再发音，避免声部遍历顺序导致同时音符强弱不同。发夹渐变、fp/sf/sfz/rfz的音头解释和原版听感仍待实现/对照。 |
| F17 各种跨音符线 | 区分 tie/slur/pedal/ottava/gliss；8/15/22 上下；跨行/页和端点维护 | 7 类 span、ID 锚定、跨系统 renderer；explicit tie 可合并声音 | **部分。** 检查时六种八度按钮丢方向/数值（统一 ottava、text 空）；root 正在修复。播放只处理 explicit tie，踏板、八度、滑奏尚不作用音频；缺少可操作的端点移动/删除。 |
| F18 2–15 连音组 | 分子/分母及基准时值明确；总时值、编辑、保存、回放/导出一致 | 有理数 actual/normal；UI 2–15；XML time-modification | **部分。** 摄影面板统一 normal=2（2 连音为3），大数组比例未对照原版；主要设置后续输入，未形成组级选择/编辑/删除/嵌套。不可仅凭“有14个按钮”验收。 |
| F19 反复/房子/跳转 | 左右/双向反复、遍数、结尾、D.C./D.S./Fine/Coda，有终止保护 | `repeatOrder` 支持 repeatStart/End、repeatCount、ending，设有展开上限 | **部分。** D.C./D.S./Fine/Coda/Segno 当前仅 event.text；播放不解释跳转，MusicXML 无相应 sound 指令；需明确第二次跳转与 To Coda/Fine 启用规则。 |
| F20 光标/手势/键盘/选区/历史 | 点选、移动、自动后移、删除、撤销重做；复制粘贴/多选/拖动按原版核实 | 稳定 event ID、hitMap、选择、半音增减、钢琴键盘、History | **部分。** moveSelection 跨所有 part/voice 扫描而非当前 lane；没有范围选区/剪贴板/拖动模型；移动对话框把和弦 pitches 重写成一个音。手势与原版仍需录像对照。 |
| F21 自动保存与恢复 | 已确认编辑可恢复；原子写盘、最后有效副本、强退/损坏/满盘可诊断 | localStorage+350ms原生保存；LibraryStore 临时/原子写盘和可读备份 | **部分/待真机。** `requestSave` 吞原生保存失败，`save()` native 失败 catch 后返回true；页面仍恒定显示“自动保存在本地”。需真实错误提示与进入后台/强退恢复验收。 |
| F22 版式和设置 | 原版纸张、方向、缩放、每行/页小节、间距、歌词字体及碰撞规则 | page 模型 A4/Letter/A3、orientation、measuresPerSystem、staffScale、lyricSize；renderer 使用布局参数 | **部分。** 手机“设置”仅切到谱调拍速面板；无完整版式设置界面；原生 PDF 固定A4 portrait，而非服从 page.paper/orientation；分页按图像切片可能切到谱表。 |
| F23 播放/试听 | 音高时值/休止、多部、反复、变速、力度、踏板、暂停/停止/定位及音色 | JS WebAudio、WAV合成；buildTimeline 基本时序、静音/solo、repeat、explicit tie；stop | **部分。** 无 pause/resume、循环区、跟随/定位；力度/踏板/奏法/八度等解释缺失；使用合成声音不证明原商业音色听感一致；原生后台音频/真机延迟未验。 |
| F24 MusicXML/MXL | 明确支持范围、语义往返、未知扩展报告，MXL可达性待核实 | 自有 MusicXML parser/exporter；标准 voice/staff/dots/tuplet/tie 等 | **部分。** 导入分支无压缩 MXL 解包；大量扩展未保存/报告；grace、TAB、percussion、歌词结构等语义需独立软件互操作样本，不能仅自导自入。 |
| F25 MIDI 文件 | 多轨、节奏、速度和控制信息映射，可核对量化 | importMIDI/exportMIDI，PPQ，声部/tempo 基础模型 | **部分。** 控制器/音色/踏板和量化设置未完整形成；现有简化音乐模型无法保真保留所有 MIDI 事件；需独立播放器和真实文件验收。 |
| F26 PDF/图片 | 真多页；纸张、裁切、分页、字体/符号和系统分享正确 | SVG 导出；iOS WKWebView.createPDF 后 CGContext 多页切片；原生share | **部分/待真机。** 无 PNG/JPEG 导出入口；PDF固定A4且按高切片，不按音乐系统分页；WKWebView中字体资源与长曲切片实际打开打印未验。 |
| F27 MP3/视频 | 可播放编码、时长/质量、尺寸/同步、取消和失败处理 | bundled lamejs、media.exportMp3、MediaRecorder/canvas 视频管线 | **部分/待真机。** 浏览器条件和mock不证明iOS16.3 WKWebView真实编码可用；视频当前使用静态全谱图，不等价于已验证的逐音跟随；需真实输出检查同步、码率与中断。 |
| F28 TAB4/TAB6/弦乐技法 | 弦/品/调弦/节奏/和弦图及击勾弦、滑音等原版可达能力 | pitch.string/fret、TAB 4/6线绘制 | **部分。** 无可操作弦/品/调弦编辑器；换音高不据调弦重算fret；无独立击勾弦/推弦结构及和弦图。 |
| F29 鼓谱/古筝等 | 鼓件音头、谱位、声部、MIDI映射，乐器技法和音色逐项对照 | drum/guzheng 模板；固定若干 MIDI note 使用 x 音头；其他类型合成 | **部分。** 鼓件映射不可配置；古筝等专属技法未建模；专属音色未对照。模板和 generic note renderer 不能证明乐器行为等效。 |
| F30 外接 MIDI/蓝牙 | 可连接/断开/重连；NoteOn/Off、和弦输入、量化、录入规则 | MIDIInput.swift 读取系统 MIDI sources，bridge 有 midi-devices/midi-connect，发 ScoreNative.midi | **未闭环/待真机。** JS 没有 devices/connect UI、ScoreNative.midi 处理器；尚无从外设到编辑事件的可用链。也未实现应用内蓝牙配对入口或验证已配对设备。 |
| F31 图片/拍照/PDF识谱 | 核实输入/输出、准确率测试集、原图关联、可编辑校正 | 灰度五线扫描/符头启发式，导入普通score模型；图片 file input | **部分原型。** 所识别音符固定四分音符；不解析拍号/调号/休止/节奏/复声部等；无PDF输入/摄影校正和原图持久化；真实照片精度未测，不能称同原版OMR。 |
| F32 录音/音频转谱 | 原版单/复音范围核实；实际录音、节奏量化、可编辑输出 | PCM16 WAV读取、系统压缩音频解码到单声道、单音分段估计 | **部分原型。** 无实时录音/多音检测/复杂节奏链；60秒/单声道等限制须对照需求；真实录音与iOS解码没有验收。 |
| F33 个人云端/NAS同步 | 原版账号/云端可达能力核实；独立个人端、离线与冲突恢复、凭据保护 | versioned snapshot、三方合并/冲突副本、WebDAV适配和Keychain桥、NAS设置 | **部分/待NAS。** 只能确认同步组件；用户NAS实际型号/DSM/WebDAV路径、证书、账户、并发、断网恢复和设备端均未实测。NAS worker 正在增加真实HTTP传输fixture；fixture不是用户NAS。账号体系和其他原云功能尚待可达性对照。 |
| F34 原谱/分享/导入流程 | 原图关联、原谱切换、缩放/移动、系统文件/分享、中断恢复 | pick/share原生桥与JSON/XML/MIDI导入；顶部原谱按钮 | **部分。** 原谱按钮仅提示成功，没有关联附件或切换视图；实际识谱原图未存回工程。需持久化附件和切换/缩放/返回行为，系统取消/重新选择也须验。 |

## 严格界面、巨魔安装与 NAS 的额外验收门

| 范围 | 目前证据 | 尚缺的决定性证据 |
|---|---|---|
| 每个页面、弹层与状态 | 已有编辑器 S01–S11 的有限参考；手工矢量符号及相关顺序/数量测试 | 原版曲库、新建、设置、移调、分享、识谱结果等截图与操作录像；同机同视口、同状态下的叠图/像素与几何对照。不能拿另一种自行设计页面当作严格复刻。 |
| 按钮大小、字体、颜色与安全区 | 1170×2532 @3x 截图量得390×844逻辑尺寸；顶栏约93pt、类别行约48pt、8列工具、约47pt符号键等 | iPhone14/iOS16.3的实际系统字体、字重、音乐字体、行高、内外边距、safe-area、状态栏与所有面板截图。人工近似SVG不自动等于原资源轮廓。 |
| IPA构建 | 存在arm64/iphoneos unsigned工作流和结构检查器；结构fixture测试通过 | 一次真实macOS Xcode成功构建的日志、产物SHA256和独立结构检查；现在没有已构建可安装产物的证据。 |
| 现有巨魔安装流程 | 用户已声明使用该流程；项目deployment target16.0及独立BundleID | 在用户iPhone14/iOS16.3上安装、首次冷启动、离线、保存重开、导入导出、音频、外设/NAS的实际结果；不把未签名构建配置当作已安装。 |
| 群晖NAS/16GB | WebDAV设计和原生Keychain配置已存在 | 实际型号和DSM/软件包版本、HTTPS/文件路径、账户权限与成功/失败恢复测试；内存大小本身不能证明服务可用，也不应据此虚构OMR/音频服务已部署。 |

## 后续修复优先顺序（不代替完整目标）

1. 让已显示按钮具备相符的真实语义：临时记号拼写、八度方向/数量、弱起、多小节休止、跳转、原谱附件；为修复建立真实编辑→撤销→保存→渲染/播放/导出证据。
2. 补齐已存在原生组件的接线：MIDI输入、保存失败、NAS错误/冲突；不能只新增界面入口。
3. 补齐完整编辑与文件生命周期、版式设置、独立互操作，以及各音乐技法的语义模型。
4. 在统一状态下逐截图校准，同时收集未覆盖页面和原版行为证据。
5. 真实Xcode构建、巨魔安装和目标NAS/设备的端到端验收。识谱与音频转换另以真实测试集衡量，与局部合成fixture回归分别报告。

本矩阵保留完整 F01–F34 及严格界面目标；当前没有足够证据标记全目标完成。

## 本轮后续实现验证：弱起与多休止

审计后已实施 `set-pickup`、`insert-rest-measures` 与精确全小节休止事件；目标仍是原完整功能，而非仅新增API。`tests/pickup_rest_semantics.test.js` 的14项验证覆盖了4/4弱起后续拍号/播放位置、6/8分数弱起、多part与历史、无效/截断拒绝、3/4与5/8及大拍号全休止、插入保留后续音乐、标准XML implicit/多休止往返、折叠显示与命中区、分组非法数据、编辑解组、新part和删变拍小节后的稳定性。另修复同拍不同voice的staff力度方向应用顺序。

该实现交接时，专门小节/回放回归23/23、当前全量JS181/181通过，日志为本次工作区 `work/measure-performance-final.log`、`work/measure-final-suite.log`。后续字体/UI/其他并行修改仍须新的最终回归与真机对照；这些结果不证明原版全部行为或严格视觉目标已完成。
