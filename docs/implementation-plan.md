# ScoreLab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** Build an independent, offline iOS score editor with tested music semantics, usable editing UI and GitHub IPA build workflow; keep unresolved original-service functions explicitly unimplemented.

**Architecture:** Implementation ruling after user's direct instruction to implement: use a native Swift/WKWebView iOS container and an independent local JavaScript score engine, renderer and editor. This makes actual core/renderer behavior testable with the installed Node runtime on Windows and packages every editor asset offline; no remote page or original SDK dependency. This supersedes the earlier proposed Flutter choice, which was not a user requirement.

**Tech Stack:** JavaScript (UMD/CommonJS, no packages), SVG, HTML/CSS, Swift UIKit/WebKit/AVFoundation/CoreMIDI, Xcode project, GitHub Actions macOS.

**Spec:** `docs/parity-evidence.md` preserves the full F01–F34 target and historical evidence; `docs/continuation-status.md` records subsequent implementation and remaining acceptance gates. Do not claim service parity without evidence.

## Global Constraints
- Device: iPhone14 / iOS16.3; deployment target16.0; standalone Bundle ID com.study.scorelab.
- Output project: outputs/ScoreLab. No original code, artwork, songs, private SDK or sound bank copied.
- Native bridge: JS posts `{id,action,payload}` to `window.webkit.messageHandlers.score`; Swift invokes `window.ScoreNative.resolve(id,result)` / `reject(id,message)`.
- Core document schema shared by all workers: see `docs/interfaces.md`.
- No external service or paid API; unknown recognition/cloud capabilities must be explicit limitations, not false-success controls.
- JavaScript tested through `node --test tests/*.test.js`; native compile only GitHub macOS, report unrun honestly.

## Review Focus
- Fractional tuplets and multiple voices must not accumulate time errors.
- JSON/XML/MIDI imported from files must be validated, bounded and never execute content.
- Removing events/parts must not leave silently corrupt cross-event links.
- Text and metadata must be escaped in HTML/SVG/XML.
- Saved library and interrupted playback must not silently lose data or keep notes sounding.

### Task1: Independent music core and interchange
Files: web/core.js; tests/core.test.js; tests/interchange.test.js. Consumes exact schema. Produces ScoreCore APIs in interfaces.
- [ ] Write behavior tests for fraction time, commands/history, validation, transpose, XML/MIDI roundtrips and timeline; run RED.
- [ ] Implement rational model,18templates,commands,validation,XML/MIDI and timeline; run GREEN and full suite.
- [ ] Self-review and report test evidence; root arranges separate review.

### Task2: Score engraving and hit targets
Files: web/notation.js; tests/notation.test.js. Consumes document and ScoreCore. Produces ScoreNotation.renderSVG and renderJianpu with actual geometry/hitMap.
- [ ] Test escaping, event/measure hit regions, multiple parts/staves, view modes, lyrics, symbols and empty/long documents; run RED.
- [ ] Implement own SVG notation for staff/jianpu/TAB/percussion with durations/rests/beams/signatures/annotations; run GREEN.
- [ ] Review layout browser screenshots and repair defects.

### Task3: Native host and reproducible packaging
Files: ios/ScoreLab/*.swift,Info.plist,ScoreLab.xcodeproj; .github/workflows/ios.yml; scripts/verify_package.py; README.md.
- [ ] Implement bridge for atomic library persistence, file picker/share and vector PDF; playback and MIDI as feasible.
- [ ] Create iOS16 project and manual Actions build, upload IPA, hash/log artifacts; run independent package verifier against good/bad synthetic fixtures.
- [ ] Validate plist/project/workflow structurally; disclose absence of local Xcode/cloud execution.

### Task4: Functional editor UI and integration
Files: web/index.html,style.css,app.js,audio.js; tests/audio.test.js; tests/integration.test.js.
- [ ] Implement library/folders/search/create18templates; editor cursor/notes/chords/voices, metadata/signatures/transposition, all known symbol panels and lyrics.
- [ ] Implement undo/redo,measure edits,save/reopen,layout,playback and file exports/imports using core; graceful explicit limitations for unavailable recognition/cloud.
- [ ] Test audio/WAV scheduling behavior; browser input→edit→undo→reopen→render/export flow.
- [ ] Run full tests,visual QA,iOS archive verifier,source zip and final independent review; repair important findings.

## Deferred without false completion
General-purpose OMR/AI recognition quality, an account-based cloud synchronization service, exact proprietary project interoperability, commercial sound-bank identity, iOS video codec behavior, and device/NAS acceptance are tracked scope gaps until independently implemented and verified. The project has a limited local recognizer and WebDAV sync implementation; these do not imply parity with a general AI recognizer or verified NAS deployment.

