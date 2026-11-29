import UIKit
import WebKit
import UniformTypeIdentifiers
import Security

final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

final class ScoreViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, UIDocumentPickerDelegate {
    private var webView: WKWebView!
    private let library = LibraryStore()
    private let midi = MIDIInput()
    private let webDAVSync = WebDAVSyncSettings()
    private var webDirectory: URL?
    private var pickerRequest: Any?
    private var pdfExporter: VectorPDFExporter?
    private static let maximumFileBytes = 32 * 1024 * 1024
    private static let maximumImportBytes = 16 * 1024 * 1024

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .light
        view.backgroundColor = .systemBackground
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController.add(WeakScriptHandler(self), name: "score")
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor), webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            // The web layout owns the status-bar and home-indicator spacing.
            webView.topAnchor.constraint(equalTo: view.topAnchor), webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        midi.onMessage = { [weak self] message in self?.sendCallback("midi", arguments: [message]) }
        guard let directory = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true),
              FileManager.default.fileExists(atPath: directory.appendingPathComponent("index.html").path) else {
            showFatal("应用离线资源缺失，请重新构建完整安装包。")
            return
        }
        webDirectory = directory.standardizedFileURL
        webView.loadFileURL(directory.appendingPathComponent("index.html"), allowingReadAccessTo: directory)
    }

    private func isTrusted(_ url: URL?) -> Bool {
        guard let url = url, url.isFileURL, let root = webDirectory else { return false }
        let path = url.standardizedFileURL.resolvingSymlinksInPath().path
        return path.hasPrefix(root.resolvingSymlinksInPath().path + "/")
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(isTrusted(navigationAction.request.url) ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "score", message.frameInfo.isMainFrame, isTrusted(message.frameInfo.request.url),
              let body = message.body as? [String: Any], let id = body["id"],
              (id is String || id is NSNumber), String(describing: id).count <= 100,
              let action = body["action"] as? String else { return }
        let payload = body["payload"] as? [String: Any] ?? [:]
        let done: (Result<Any, Error>) -> Void = { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success(let value): self.sendCallback("resolve", arguments: [id, value])
            case .failure(let error): self.sendCallback("reject", arguments: [id, error.localizedDescription])
            }
        }
        do {
            switch action {
            case "load": library.load(completion: done)
            case "save":
                guard let state = payload["state"] else { throw ScoreError.invalid("缺少曲库数据。") }
                library.save(state: state, completion: done)
            case "pick": try pick(id: id)
            case "share":
                guard let name = payload["name"] as? String, let mime = payload["mime"] as? String, mime.count <= 200,
                      let encoded = payload["base64"] as? String, encoded.utf8.count <= 45 * 1024 * 1024,
                      let data = Data(base64Encoded: encoded), data.count <= Self.maximumFileBytes else {
                    throw ScoreError.invalid("导出文件无效，或超过 32 MB 限制。")
                }
                try share(data: data, name: name, completion: done)
            case "pdf":
                guard pdfExporter == nil, let svg = payload["svg"] as? String,
                      let width = payload["width"] as? Double, let height = payload["height"] as? Double else {
                    throw ScoreError.invalid("PDF 参数无效，或已有导出任务。")
                }
                let title = payload["title"] as? String ?? "谱页"
                let exporter = VectorPDFExporter()
                pdfExporter = exporter
                do {
                    try exporter.export(svg: svg, width: width, height: height, title: title, parent: view) { [weak self] result in
                        guard let self = self else { return }
                        self.pdfExporter = nil
                        switch result {
                        case .failure(let error): done(.failure(error))
                        case .success(let data):
                            do { try self.share(data: data, name: title + ".pdf", completion: done) }
                            catch { done(.failure(error)) }
                        }
                    }
                } catch { pdfExporter = nil; throw error }
            case "play":
                // No bundled third-party sound bank. The editor handles this rejection with its WebAudio synthesizer.
                throw ScoreError.invalid("NATIVE_AUDIO_UNAVAILABLE: 请使用应用内 WebAudio 合成播放。")
            case "stop": done(.success(true))
            case "midi-devices": done(.success(midi.devices()))
            case "midi-connect":
                guard let identifier = payload["id"] else { throw ScoreError.invalid("缺少 MIDI 设备标识。") }
                try midi.connect(identifier: String(describing: identifier))
                done(.success(true))
            case "sync-config-get": done(.success(try webDAVSync.metadata()))
            case "sync-config-save":
                guard let endpoint = payload["endpoint"] as? String,
                      let username = payload["username"] as? String,
                      let password = payload["password"] as? String else {
                    throw ScoreError.invalid("请填写 HTTPS 地址、用户名和密码。")
                }
                try webDAVSync.save(endpoint: endpoint, username: username, password: password)
                done(.success(try webDAVSync.metadata()))
            case "sync-config-clear":
                try webDAVSync.clear()
                done(.success(true))
            case "webdav-load":
                webDAVSync.load(completion: done)
            case "webdav-save":
                guard let snapshot = payload["snapshot"] as? String,
                      snapshot.utf8.count <= Self.maximumImportBytes else {
                    throw ScoreError.invalid("同步数据无效，或超过 16 MB 限制。")
                }
                let etag: String?
                if payload["etag"] == nil || payload["etag"] is NSNull { etag = nil }
                else if let value = payload["etag"] as? String { etag = value }
                else { throw ScoreError.invalid("同步版本标记无效。") }
                webDAVSync.save(snapshot: snapshot, etag: etag, completion: done)
            default: throw ScoreError.invalid("不支持的原生操作：\(action)")
            }
        } catch { done(.failure(error)) }
    }

    private func sendCallback(_ method: String, arguments: [Any]) {
        guard Thread.isMainThread else { DispatchQueue.main.async { [weak self] in self?.sendCallback(method, arguments: arguments) }; return }
        guard let data = try? JSONSerialization.data(withJSONObject: arguments, options: [.fragmentsAllowed]),
              let json = String(data: data, encoding: .utf8) else { return }
        let script = "if(window.ScoreNative&&typeof window.ScoreNative.\(method)==='function'){window.ScoreNative.\(method).apply(window.ScoreNative,\(json));}"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private func pick(id: Any) throws {
        guard pickerRequest == nil, presentedViewController == nil else { throw ScoreError.invalid("请先关闭当前文件窗口。") }
        pickerRequest = id
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        picker.allowsMultipleSelection = false
        picker.delegate = self
        present(picker, animated: true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let id = pickerRequest else { return }
        pickerRequest = nil
        sendCallback("reject", arguments: [id, "已取消文件导入。"])
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let id = pickerRequest else { return }
        pickerRequest = nil
        guard let url = urls.first else { sendCallback("reject", arguments: [id, "未选择文件。"]); return }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let values = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
                guard values.isRegularFile == true, let size = values.fileSize, size <= Self.maximumImportBytes else {
                    throw ScoreError.invalid("请选择不超过 16 MB 的普通文件。")
                }
                let data = try Data(contentsOf: url, options: .mappedIfSafe)
                guard data.count <= Self.maximumImportBytes else { throw ScoreError.invalid("文件超过 16 MB 限制。") }
                self?.sendCallback("resolve", arguments: [id, ["name": url.lastPathComponent, "base64": data.base64EncodedString()]])
            } catch { self?.sendCallback("reject", arguments: [id, error.localizedDescription]) }
        }
    }

    private func share(data: Data, name: String, completion: @escaping (Result<Any, Error>) -> Void) throws {
        guard presentedViewController == nil else { throw ScoreError.invalid("请先关闭当前分享或文件窗口。") }
        guard data.count <= Self.maximumFileBytes else { throw ScoreError.invalid("导出文件超过 32 MB 限制。") }
        let invalid = CharacterSet(charactersIn: "/\\:\0").union(.controlCharacters)
        let clean = String(name.unicodeScalars.map { invalid.contains($0) ? "_" : String($0) }.joined().prefix(180))
        let safeName = clean.isEmpty || clean == "." || clean == ".." ? "ScoreLab-export" : clean
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = directory.appendingPathComponent(safeName)
        do { try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
        catch { try? FileManager.default.removeItem(at: directory); throw error }
        let activity = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        if let popover = activity.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        activity.completionWithItemsHandler = { _, completed, _, error in
            try? FileManager.default.removeItem(at: directory)
            if let error = error { completion(.failure(error)) }
            else if completed { completion(.success(true)) }
            else { completion(.failure(ScoreError.invalid("已取消分享。"))) }
        }
        present(activity, animated: true)
    }

    private func showFatal(_ text: String) {
        let label = UILabel(frame: view.bounds.insetBy(dx: 24, dy: 24))
        label.text = text
        label.numberOfLines = 0
        label.textAlignment = .center
        label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(label)
    }
}

/// Stores only the WebDAV password in Keychain. Endpoint and username are non-secret preferences.
private final class WebDAVSyncSettings {
    private let defaults = UserDefaults.standard
    private let endpointKey = "com.study.scorelab.webdav.endpoint"
    private let usernameKey = "com.study.scorelab.webdav.username"
    private let keychainService = Bundle.main.bundleIdentifier ?? "com.study.scorelab"
    private let keychainAccount = "webdav-password"
    private let maxBytes = 16 * 1024 * 1024

    func metadata() throws -> [String: Any] {
        return ["endpoint": defaults.string(forKey: endpointKey) ?? "",
                "username": defaults.string(forKey: usernameKey) ?? "",
                "hasPassword": try readPassword() != nil]
    }

    func save(endpoint: String, username: String, password: String) throws {
        _ = try validatedURL(endpoint)
        guard username.utf8.count > 0, username.utf8.count <= 256, !username.contains(":"),
              password.utf8.count <= 1024 else {
            throw ScoreError.invalid("WebDAV 用户名或密码长度无效。")
        }
        if password.isEmpty {
            guard try readPassword() != nil else { throw ScoreError.invalid("首次配置 NAS 时必须填写密码。") }
        } else {
            try writePassword(password)
        }
        defaults.set(endpoint, forKey: endpointKey)
        defaults.set(username, forKey: usernameKey)
    }

    func clear() throws {
        try deletePassword()
        defaults.removeObject(forKey: endpointKey)
        defaults.removeObject(forKey: usernameKey)
    }

    func load(completion: @escaping (Result<Any, Error>) -> Void) {
        do {
            let config = try requestConfiguration()
            var request = URLRequest(url: config.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
            request.httpMethod = "GET"
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            request.setValue(config.authorization, forHTTPHeaderField: "Authorization")
            perform(request) { result in
                do {
                    let (response, data) = try result.get()
                    if response.statusCode == 404 {
                        completion(.success(["snapshot": NSNull(), "etag": NSNull()]))
                        return
                    }
                    try self.requireSuccess(response, operation: "下载")
                    let envelope = try self.decodeSnapshot(data)
                    guard let etag = try self.responseETag(response) else {
                        throw ScoreError.invalid("NAS 未返回强 ETag 版本标记，无法安全同步。请检查 WebDAV 服务或反向代理设置。")
                    }
                    completion(.success(["snapshot": envelope, "etag": etag]))
                } catch { completion(.failure(error)) }
            }
        } catch { completion(.failure(error)) }
    }

    func save(snapshot: String, etag: String?, completion: @escaping (Result<Any, Error>) -> Void) {
        do {
            let config = try requestConfiguration()
            guard let body = snapshot.data(using: .utf8), body.count <= maxBytes else {
                throw ScoreError.invalid("同步数据超过 16 MB 限制。")
            }
            _ = try decodeSnapshot(body)
            if let etag = etag { try validateETag(etag) }
            var request = URLRequest(url: config.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
            request.httpMethod = "PUT"
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
            request.setValue(config.authorization, forHTTPHeaderField: "Authorization")
            request.setValue(etag ?? "*", forHTTPHeaderField: etag == nil ? "If-None-Match" : "If-Match")
            perform(request) { result in
                do {
                    let (response, _) = try result.get()
                    try self.requireSuccess(response, operation: "上传")
                    let returnedETag = try self.responseETag(response)
                    completion(.success(["saved": true, "etag": returnedETag as Any? ?? NSNull()]))
                } catch { completion(.failure(error)) }
            }
        } catch { completion(.failure(error)) }
    }

    private func requestConfiguration() throws -> (url: URL, authorization: String) {
        guard let endpoint = defaults.string(forKey: endpointKey),
              let username = defaults.string(forKey: usernameKey),
              let password = try readPassword() else {
            throw ScoreError.invalid("请先配置 NAS 同步地址和账号。")
        }
        guard username.utf8.count > 0, username.utf8.count <= 256, !username.contains(":"), password.utf8.count <= 1024 else {
            throw ScoreError.invalid("保存的 NAS 账号信息无效，请重新配置。")
        }
        let url = try validatedURL(endpoint)
        let token = Data((username + ":" + password).utf8).base64EncodedString()
        return (url, "Basic " + token)
    }

    private func validatedURL(_ endpoint: String) throws -> URL {
        guard endpoint.utf8.count <= 2048,
              let components = URLComponents(string: endpoint),
              components.scheme?.lowercased() == "https",
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil, components.fragment == nil,
              let url = components.url else {
            throw ScoreError.invalid("WebDAV 地址必须是有效的 HTTPS 地址，且不能包含账号或片段。")
        }
        return url
    }

    private func decodeSnapshot(_ data: Data) throws -> [String: Any] {
        guard data.count <= maxBytes,
              let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              json["format"] as? String == "scorelab-sync",
              json["version"] as? Int == 1,
              json["revision"] is NSNumber,
              json["updatedAt"] is String,
              json["library"] is [String: Any] else {
            throw ScoreError.invalid("NAS 返回的同步文件格式无效。")
        }
        return json
    }

    private func requireSuccess(_ response: HTTPURLResponse, operation: String) throws {
        if response.statusCode == 409 || response.statusCode == 412 {
            throw ScoreError.invalid("SYNC_CONFLICT: NAS 文件已被其他设备修改，请重新同步后再试。")
        }
        if response.statusCode == 401 { throw ScoreError.invalid("NAS 账号或密码错误（401）。") }
        if response.statusCode == 403 { throw ScoreError.invalid("NAS 拒绝了文件访问（403）。") }
        guard (200...299).contains(response.statusCode) else {
            throw ScoreError.invalid("NAS\(operation)失败（HTTP \(response.statusCode)）。")
        }
    }

    private func responseETag(_ response: HTTPURLResponse) throws -> String? {
        guard let value = response.value(forHTTPHeaderField: "ETag") else { return nil }
        try validateETag(value)
        return value
    }

    private func validateETag(_ value: String) throws {
        // RFC 9110 If-Match uses strong comparison. Never accept a wildcard,
        // weak validator, or list in place of the specific version we read.
        guard value.utf8.count <= 1024, value.count >= 2,
              value.first == "\"", value.last == "\"",
              value.dropFirst().dropLast().unicodeScalars.allSatisfy({ scalar in
                  scalar.value == 0x21 || (0x23...0x7e).contains(scalar.value) ||
                  (0x80...0xff).contains(scalar.value)
              }) else {
            throw ScoreError.invalid("NAS 返回的强 ETag 版本标记无效，无法安全同步。")
        }
    }

    private func baseQuery() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: keychainService,
         kSecAttrAccount as String: keychainAccount]
    }

    private func readPassword() throws -> String? {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              let value = String(data: data, encoding: .utf8) else {
            throw ScoreError.invalid("无法安全读取 NAS 密码（Keychain 错误 \(status)）。")
        }
        return value
    }

    private func writePassword(_ password: String) throws {
        let query = baseQuery()
        let attributes: [String: Any] = [kSecValueData as String: Data(password.utf8),
                                         kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            attributes.forEach { item[$0.key] = $0.value }
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw ScoreError.invalid("无法安全保存 NAS 密码（Keychain 错误 \(status)）。") }
    }

    private func deletePassword() throws {
        let status = SecItemDelete(baseQuery() as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw ScoreError.invalid("无法删除 NAS 密码（Keychain 错误 \(status)）。")
        }
    }

    private func perform(_ request: URLRequest, completion: @escaping (Result<(HTTPURLResponse, Data), Error>) -> Void) {
        let delegate = BoundedWebDAVTransport(maxBytes: maxBytes, completion: completion)
        delegate.start(request)
    }
}

/// Streams response bytes into a bounded buffer and refuses all redirects so Basic credentials stay scoped.
private final class BoundedWebDAVTransport: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate {
    private let maxBytes: Int
    private var completion: ((Result<(HTTPURLResponse, Data), Error>) -> Void)?
    private var response: HTTPURLResponse?
    private var data = Data()
    private var session: URLSession?
    private var task: URLSessionDataTask?

    init(maxBytes: Int, completion: @escaping (Result<(HTTPURLResponse, Data), Error>) -> Void) {
        self.maxBytes = maxBytes
        self.completion = completion
        super.init()
    }

    func start(_ request: URLRequest) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
        self.session = session
        let task = session.dataTask(with: request)
        self.task = task
        task.resume()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            finish(.failure(ScoreError.invalid("NAS 返回了无效的 HTTP 响应。")))
            return
        }
        if response.expectedContentLength > Int64(maxBytes) {
            completionHandler(.cancel)
            finish(.failure(ScoreError.invalid("NAS 响应超过 16 MB 限制。")))
            return
        }
        self.response = http
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive incoming: Data) {
        guard data.count <= maxBytes - incoming.count else {
            dataTask.cancel()
            finish(.failure(ScoreError.invalid("NAS 响应超过 16 MB 限制。")))
            return
        }
        data.append(incoming)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error = error {
            finish(.failure(error))
        } else if let response = response {
            finish(.success((response, data)))
        } else {
            finish(.failure(ScoreError.invalid("NAS 未返回响应。")))
        }
    }

    private func finish(_ result: Result<(HTTPURLResponse, Data), Error>) {
        guard let completion = completion else { return }
        self.completion = nil
        self.session?.invalidateAndCancel()
        self.session = nil
        self.task = nil
        completion(result)
    }
}
