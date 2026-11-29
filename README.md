# 谱页（ScoreLab）

一个供个人学习、离线运行的 iPhone 乐谱编辑项目，由本地 JavaScript 乐谱引擎和原生 Swift 容器组成。为比对界面，六个导航图标使用用户提供 IPA 内的 SVG 几何，出处见 `web/reference-ui-assets.NOTICE.md`；这部分资源不纳入本项目 MIT 授权。工程不连接原产品服务，不包含原音色库、账号服务或私有 SDK。

## 当前功能与范围

- iOS 容器以 `WKWebView` 加载应用包内 `web/` 的静态文件，运行时不请求外部网站。曲库由 JavaScript 管理，原生层在应用支持目录保存经过大小和结构检查的 JSON，原子替换并保留一份可恢复的上一版。
- 原生导入支持最大 16 MB 的单文件，系统分享和导出支持最大 32 MB。PDF 从传入的 SVG 谱面生成矢量 PDF，再由 Core Graphics 按 A4 页面缩放和分页；不会把谱面截图后嵌入 PDF。导出限制为 8 MB 的 SVG、最高 120 页。
- 支持 CoreMIDI 可见的 MIDI 1.0 输入设备，并把音符消息回送给页面。原生播放器没有随包音色库，`play` 会明确拒绝并交给编辑器的 WebAudio 合成播放；不会假报原生播放成功。
- 图片识谱提供了本机五线谱图片原型：输入会被缩放为灰度像素，寻找五条谱线和清晰音符头，并把带可信度的音符送进编辑器校对。它适合清晰、单页、单谱表图片，不等同于复杂拍照页面的 AI OCR。
- 图片识谱会关联本地生成的 JPEG 原谱预览，已有乐谱也可在设置中关联或移除原谱。顶部“原谱”可切换查看，并在 25%–400% 范围缩放和滚动。附件随曲库、JSON 备份和同步保存；预览受 2 MiB、400 万像素及单边 4096 像素限制，经过压缩，原始输入文件请另行保留。
- 音频转谱提供了本机单旋律原型：PCM16 单声道 WAV 可直接读取；MP3、M4A、AAC、CAF 等格式会尝试通过 iOS `WKWebView` 的 `AudioContext` 解码并混为单声道 PCM16。解码依赖系统支持，输入限制为 32 MB、60 秒和最多 8 声道。识别用自相关估计稳定音高和时值，再生成可编辑音符；不支持可靠的多声部、伴奏或人声混音转谱。
- “同步文件”是版本化的 JSON 曲库快照，能通过 iCloud Drive、文件 App 或其他云盘保存和导入，并在两份副本同时编辑时保留冲突副本。iOS 版本另提供可配置的 WebDAV/NAS 同步：地址和用户名保存在 iOS 偏好设置，密码仅存入 Keychain；传输限定 HTTPS，使用 ETag 条件写入并检测并发冲突。目标 Synology D423+ 尚未实机验收；NAS 端需要启用受设备信任的 HTTPS 证书并允许 WebDAV 访问。
- MP3 导出使用独立打包的 `lamejs` 1.2.1 浏览器构建，在设备本地把合成 PCM 编码为 MP3，不需要网络服务。该编码器按上游声明采用 LGPL-3.0，完整许可证和来源说明随 `web/vendor/lamejs/` 分发。
- 视频导出在浏览器提供 `canvas.captureStream`、WebAudio MediaStream 和 `MediaRecorder` 时生成受限时长的 WebM/MP4；当前 iOS WebView 是否提供兼容编码器要以真机运行时为准。

Synology D423+ 的 WebDAV 配置和逐项验收步骤见 [`docs/synology-d423plus.md`](docs/synology-d423plus.md)。

## 在 Mac 上构建

需要安装 Xcode（包含 iOS SDK）。打开 `ios/ScoreLab.xcodeproj`，选择 `ScoreLab` scheme 和 iPhone 模拟器即可本地编译调试。部署目标为 iOS 16.0，应用显示名为“谱页”，Bundle ID 为 `com.study.scorelab`。真机调试须在 Xcode 中选择自己的开发团队并完成签名。

也可在项目根目录运行前端测试：

```sh
npm test
python3 -m unittest -v tests/package_test.py
```

## GitHub Actions 安装包

`.github/workflows/ios.yml` 会在推送至 `main` 或手动运行时，使用 macOS runner 执行 JavaScript 测试、IPA 检查器测试和 arm64 iPhoneOS 构建。成功后上传 `ScoreLab.ipa` 与 `SHA256SUMS.txt`，保留 30 天。Workflow 不需要 Apple 开发者付费证书或密钥。

工作流将生成**未签名的 Xcode 构建产物**。已有 TrollStore 环境可按其支持的包格式自行处理和安装；本项目不包含 TrollStore，也不提供未经验证的安装步骤。能否接受该产物、安装成功并在目标 iPhone 上正常运行，仍须由使用者在自己的设备和现有 TrollStore 环境中实际验证。CI 的结构检查不等同于 Xcode 在本文环境完成编译，也不保证安装或真机运行；目前没有可报告的 CI 运行或实机验证结果。

解压 IPA 后应包含 `Payload/ScoreLab.app`。标准库检查器会限制 ZIP 路径和体积，并验证 Info.plist、设备最低系统版本、arm64 可执行文件以及必需的离线 Web 资源。它不验证代码签名、安装、运行行为或 App Store 兼容性。

## 独立实现声明

乐谱模型、SVG 排版和编辑器代码为独立实现。用于界面对照的六个导航 SVG 来源及使用范围见 `web/reference-ui-assets.NOTICE.md`；Bravura 音乐字体的来源、未修改字节校验和 SIL Open Font License 1.1 见 `web/fonts/`；MP3 编码器的许可证见 `web/vendor/lamejs/`。工程不含原应用曲库、私有 SDK 或私有音源。需要原始服务或原始文件格式的功能仍是明确范围缺口。

2026-11-29 续作状态与尚未完成的验收见 [`docs/continuation-status.md`](docs/continuation-status.md)。
