# Feature completion and acceptance

This is an implementation tracker for the independent ScoreLab project. Static inspection of the reference IPA and screenshots provides design and data-model clues; it does not establish runtime behavior. The project uses original code and assets.

## Current baseline

| Area | Current state | Evidence / acceptance still needed |
|---|---|---|
| iOS editor shell and local library | Implemented | Swift/WKWebView host; local JSON save/restore tests pass. Build and launch on iPhone 14 / iOS 16.3 remain unverified. |
| Score model, engraving, editing, templates, undo/redo | Implemented in part | Core and engraving tests cover supported operations; screenshot tools are not yet all equivalent semantic commands. |
| Screenshot-matched editor panels | Improved from the supplied screenshots | The iPhone layout now uses a 93 px icon header, full-width score canvas, fixed 300 px editing dock, eight-column symbol grid, and 44–48 px touch controls. SVG symbols are hand-drawn approximations; compare on device for fonts, safe areas, and touch targets. |
| Image recognition | Limited offline prototype | Detects clear staff lines and noteheads, including a synthetic piano grand staff with bass-staff assignment, and imports the result into the editor. Needs rhythm, key signature, voices, and difficult-image handling. |
| Audio to score | Limited offline prototype | PCM16 mono WAV is read directly; MP3/M4A/AAC/CAF and other browser-decodable formats are converted to bounded mono PCM16 with `AudioContext`. Recognition estimates stable monophonic pitch segments and imports editable events. Node tests cover WAV analysis, a synthetic sustained tone, malformed/unsupported data, and mocked compressed-audio decoding; real recordings, decoder support on iOS, polyphonic input, and recognition quality still need device acceptance. |
| MusicXML and MIDI | Implemented | Import/export and malformed-input tests pass; broaden independent interoperability fixtures. |
| WAV export and synthesized playback | Implemented | Automated signal and media tests pass. |
| PDF export | Implemented in iOS host | Requires Xcode build and a real PDF open/print check on iOS. |
| Video export | Conditional | Browser feature and mock tests exist. Verify supported codecs, playback, and audio/video sync in iOS WKWebView. |
| MP3 export | Implemented with bundled lamejs 1.2.1 (LGPL-3.0) | Encodes local PCM to MPEG Layer III; verify playback and latency on iOS. |
| Sync | File snapshots, conflict-preserving merge, WebDAV adapter, native Keychain bridge, settings UI, and sync orchestration are present | Run Swift/Xcode build and test against the user's D423+; verify concurrency and credentials on iOS. |
| GitHub unsigned IPA workflow | Prepared | `.github/workflows/ios.yml` runs tests, builds arm64 for iPhoneOS without signing, verifies IPA structure, and publishes an artifact. Must run on GitHub macOS runner before claiming the build works. |

## Active work

1. Broaden image recognition with rhythm, key signatures, voices, and difficult-photo handling; add real score-photo fixtures when available.
2. Validate the native Keychain/WebDAV bridge in an Xcode build and on the target iPhone; exercise NAS behavior against the user's D423+.
3. Run the GitHub Actions workflow after the source is placed in the user's chosen repository; then install and exercise the resulting IPA on iPhone 14 / iOS 16.3.
4. Continue a screenshot-by-screenshot editor command audit, separating visible symbol fidelity from actual score-model behavior.

## Release checks

- `node --test tests/*.test.js`
- `python tests/package_test.py -v` (run with the bundled workspace Python when the system Python launcher is unavailable)
- GitHub Actions on a macOS runner: build arm64 iPhoneOS IPA, structural verification, and artifact upload.
- Device acceptance: launch, edit/save/reopen, import/export, offline use, recognition, and sync against the configured NAS.

The release is not considered function-complete until each supported operation has an acceptance test and the iOS-specific behavior has been checked on the target device. Reference-only backend services or missing credentials are tracked as constraints, not simulated as successful features.
