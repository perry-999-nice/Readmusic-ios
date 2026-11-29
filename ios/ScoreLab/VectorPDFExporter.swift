import UIKit
import WebKit
import CoreGraphics

/// WebKit creates PDF drawing commands from SVG; CoreGraphics scales/crops those commands.
/// There is deliberately no screenshot, bitmap context, UIImage, or raster PDF conversion.
final class VectorPDFExporter: NSObject, WKNavigationDelegate {
    private var webView: WKWebView?
    private var completion: ((Result<Data, Error>) -> Void)?
    private var timeout: DispatchWorkItem?
    private var dimensions = CGSize.zero
    private var documentTitle = "谱页"
    private var requiresMusicFont = false

    func export(svg: String, width: Double, height: Double, title: String, parent: UIView,
                completion: @escaping (Result<Data, Error>) -> Void) throws {
        guard svg.utf8.count <= 8 * 1024 * 1024, width.isFinite, height.isFinite,
              width >= 100, width <= 4000, height >= 1, height <= 60000 else {
            throw ScoreError.invalid("谱面尺寸无效，或超过 PDF 导出限制。")
        }
        let usesMusicFont = try validateSVG(svg)
        self.completion = completion
        requiresMusicFont = usesMusicFont
        dimensions = CGSize(width: width, height: height)
        documentTitle = String(title.prefix(200))
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        let webView = WKWebView(frame: CGRect(x: -10000, y: 0, width: width, height: height), configuration: configuration)
        webView.isUserInteractionEnabled = false
        webView.navigationDelegate = self
        self.webView = webView
        parent.addSubview(webView)
        let fontPolicy = usesMusicFont ? "data:" : "'none'"
        let html = """
        <!doctype html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src 'none'; font-src \(fontPolicy)">
        <meta name="viewport" content="width=\(width), initial-scale=1">
        <style>html,body{margin:0;padding:0;width:\(width)px;height:\(height)px;background:white}svg{display:block;width:\(width)px;height:\(height)px}</style>
        </head><body>\(svg)</body></html>
        """
        let task = DispatchWorkItem { [weak self] in self?.finish(.failure(ScoreError.invalid("PDF 导出超时，请缩短谱面后重试。"))) }
        timeout = task
        DispatchQueue.main.asyncAfter(deadline: .now() + 60, execute: task)
        webView.loadHTMLString(html, baseURL: nil)
    }

    /// Only the exact generated url("data:font/otf;base64,...") expression for
    /// the bundled font is exempted. A matching prefix or URI substring is not.
    private func validateSVG(_ svg: String) throws -> Bool {
        var inspected = svg
        var usesMusicFont = false
        if svg.range(of: "(?i)url\\s*\\(", options: .regularExpression) != nil {
            guard let fontURL = Bundle.main.url(forResource: "Bravura", withExtension: "otf", subdirectory: "web/fonts") else {
                throw ScoreError.invalid("PDF 导出的音乐字体资源缺失，请重新构建完整安装包。")
            }
            let data = try Data(contentsOf: fontURL)
            guard !data.isEmpty, data.count <= 2 * 1024 * 1024 else {
                throw ScoreError.invalid("PDF 导出的音乐字体资源无效。")
            }
            let allowed = "url(\"data:font/otf;base64," + data.base64EncodedString() + "\")"
            let expression = try NSRegularExpression(pattern: "(?is)(?<![\\w-])url\\s*\\([^)]*\\)")
            while let match = expression.firstMatch(in: inspected, range: NSRange(inspected.startIndex..., in: inspected)) {
                guard let range = Range(match.range, in: inspected), String(inspected[range]) == allowed else {
                    throw ScoreError.invalid("PDF 仅允许安装包内的音乐字体，不接受其他 URL 或内嵌字体。")
                }
                inspected.removeSubrange(range)
                usesMusicFont = true
            }
        }
        let forbidden = "(?is)<!DOCTYPE|<!ENTITY|<(?:script|foreignObject|iframe|object|embed|image|audio|video|link|animate|animateMotion|animateTransform|set|font|font-face|font-face-src|font-face-uri)\\b|\\bon[a-z]+\\s*=|(?:href|src)\\s*=\\s*[\"'](?!#)"
        guard inspected.range(of: forbidden, options: .regularExpression) == nil,
              inspected.range(of: "(?i)@import|url\\s*\\(", options: .regularExpression) == nil,
              inspected.range(of: "(?is)^\\s*<svg\\b", options: .regularExpression) != nil,
              inspected.range(of: "(?is)</svg>\\s*$", options: .regularExpression) != nil else {
            throw ScoreError.invalid("PDF 只接受不含脚本或外部资源的 SVG 谱面。")
        }
        // The renderer emits literal CSS. Reject CSS escapes/entities rather
        // than letting an encoded url()/@import bypass the exact font policy.
        let styles = try NSRegularExpression(pattern: "(?is)<style\\b[^>]*>(.*?)</style\\s*>|\\bstyle\\s*=\\s*([\"'])(.*?)\\2")
        for match in styles.matches(in: inspected, range: NSRange(inspected.startIndex..., in: inspected)) {
            let candidate = match.range(at: 1).location == NSNotFound ? match.range(at: 3) : match.range(at: 1)
            guard let range = Range(candidate, in: inspected) else { continue }
            let css = inspected[range]
            guard !css.contains("\\"), !css.contains("&") else {
                throw ScoreError.invalid("PDF 不接受含转义外部资源的样式。")
            }
        }
        return usesMusicFont
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard self.webView === webView, completion != nil else { return }
        let readiness = """
        if (!document.fonts) throw new Error('PDF font loading is unavailable');
        const font = '32px "Bravura"';
        const sample = String.fromCodePoint(0xe050, 0xe0a4);
        if (requiresMusicFont) {
            const faces = await document.fonts.load(font, sample);
            if (!faces.length || faces.some(face => face.status !== 'loaded'))
                throw new Error('The bundled music font could not be loaded');
        }
        await document.fonts.ready;
        return !requiresMusicFont || document.fonts.check(font, sample);
        """
        // The completion-handler overload uses two `in:` labels. App-injected
        // isolated-world code waits for font loading; page scripts stay disabled.
        webView.callAsyncJavaScript(readiness, arguments: ["requiresMusicFont": requiresMusicFont],
                                    in: nil, in: WKContentWorld.defaultClient) { [weak self, weak webView] result in
            guard let self = self, let webView = webView, self.webView === webView, self.completion != nil else { return }
            switch result {
            case .failure(let error): self.finish(.failure(error))
            case .success(let ready):
                guard ready as? Bool == true else {
                    self.finish(.failure(ScoreError.invalid("音乐字体尚未就绪，PDF 导出已停止。")))
                    return
                }
                self.createPDF(webView)
            }
        }
    }

    private func createPDF(_ webView: WKWebView) {
        let configuration = WKPDFConfiguration()
        configuration.rect = CGRect(origin: .zero, size: dimensions)
        webView.createPDF(configuration: configuration) { [weak self] result in
            guard let self = self, self.completion != nil else { return }
            switch result {
            case .failure(let error): self.finish(.failure(error))
            case .success(let data):
                do { self.finish(.success(try self.paginate(data))) }
                catch { self.finish(.failure(error)) }
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.scheme == "about" ? .allow : .cancel)
    }

    private func paginate(_ data: Data) throws -> Data {
        guard let provider = CGDataProvider(data: data as CFData), let source = CGPDFDocument(provider),
              source.numberOfPages > 0 else { throw ScoreError.invalid("WebKit 未生成有效 PDF。") }
        let output = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".pdf")
        defer { try? FileManager.default.removeItem(at: output) }
        var paper = CGRect(x: 0, y: 0, width: 595.276, height: 841.89) // A4 points
        let margin: CGFloat = 28
        let usableWidth = paper.width - 2 * margin
        let usableHeight = paper.height - 2 * margin
        let metadata = [kCGPDFContextTitle as String: documentTitle,
                        kCGPDFContextCreator as String: "谱页 / ScoreLab"] as CFDictionary
        guard let context = CGContext(output as CFURL, mediaBox: &paper, metadata) else {
            throw ScoreError.invalid("无法创建 PDF 输出文件。")
        }
        var totalPages = 0
        for pageIndex in 1...source.numberOfPages {
            guard let page = source.page(at: pageIndex) else { continue }
            let bounds = page.getBoxRect(.mediaBox)
            guard bounds.width > 0, bounds.height > 0 else { context.closePDF(); throw ScoreError.invalid("PDF 页面尺寸无效。") }
            let scale = usableWidth / bounds.width
            let scaledHeight = bounds.height * scale
            let slices = max(1, Int(ceil(scaledHeight / usableHeight)))
            totalPages += slices
            guard totalPages <= 120 else { context.closePDF(); throw ScoreError.invalid("PDF 超过 120 页限制。") }
            for slice in 0..<slices {
                context.beginPDFPage(nil)
                context.setFillColor(UIColor.white.cgColor)
                context.fill(paper)
                context.saveGState()
                context.clip(to: CGRect(x: margin, y: margin, width: usableWidth, height: usableHeight))
                context.translateBy(x: margin, y: paper.height - margin + CGFloat(slice) * usableHeight - scaledHeight)
                context.scaleBy(x: scale, y: scale)
                context.translateBy(x: -bounds.minX, y: -bounds.minY)
                context.drawPDFPage(page)
                context.restoreGState()
                context.endPDFPage()
            }
        }
        context.closePDF()
        return try Data(contentsOf: output)
    }

    private func finish(_ result: Result<Data, Error>) {
        guard let callback = completion else { return }
        completion = nil
        timeout?.cancel()
        timeout = nil
        webView?.stopLoading()
        webView?.removeFromSuperview()
        webView = nil
        requiresMusicFont = false
        callback(result)
    }
}
