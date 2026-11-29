# Reference navigation SVG provenance

Six navigation graphics embedded in `editor-visuals.js` are derived from the user-supplied `来音制谱-3.8.0.ipa`, for the requested private-study visual comparison. They are reference resources, not original ScoreLab artwork. The project's MIT grant for its own code does not assert a license for these reference graphics.

Only the entries listed below were used. No binary code, private SDK, music font, or complete archive was extracted. The inspected SVG entries contained no standalone license notice. Hidden canvas rectangles, IDs and unreadable titles were removed; source path geometry and transforms were retained. The source's malformed Chinese text nodes in the notation and transposition icons were replaced with the screenshot-observed labels `五`, `简` and `移调`; explicit `#333333` values become `currentColor`.

Base archive directory: `Payload/Runner.app/Frameworks/App.framework/flutter_assets/assets/svg/`.

| Action | Entry | SHA-256 of original SVG bytes |
|---|---|---|
| back | `navi_back.svg` | `ca0012e9cfb6f489c3d282f55c68f24f29600646a23285967d43c589ca7f0158` |
| original | `score_icon_original_off.svg` | `2957f56b68c071dee3839cb125bf38bb8683be8bc4bb5f49d6cbe2a3c352df9d` |
| notation | `translate_score_type_btn.svg` | `16cc77b43e451b576739549d900c511f2ddda5175479499ed371286e88eb3f68` |
| transpose | `score_icon_transposition.svg` | `4353401950223702da482a2d7983b79159fed497f3e2e57d4f3f590ac146fe35` |
| settings | `score_icon_setting.svg` | `88162d59018cae005030a320749bbd422f22fe510863b78aba7cfe2b85beea71` |
| share | `score_icon_share.svg` | `baf1a769bee1df3dacf42eccae5df7a5388ebb3fa4facea453173ee6c9a1ecc2` |
