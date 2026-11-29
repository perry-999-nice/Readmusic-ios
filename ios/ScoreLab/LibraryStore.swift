import Foundation

enum ScoreError: LocalizedError {
    case invalid(String)
    var errorDescription: String? { if case .invalid(let message) = self { return message }; return nil }
}

/// The native host stores opaque editor JSON, never model objects or imported source URLs.
final class LibraryStore {
    static let maximumBytes = 20 * 1024 * 1024
    private let queue = DispatchQueue(label: "com.study.scorelab.library", qos: .utility)
    private let directory: URL
    private var primary: URL { directory.appendingPathComponent("library.json") }
    private var backup: URL { directory.appendingPathComponent("library.backup.json") }

    init() {
        directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ScoreLab", isDirectory: true)
    }

    private func decode(_ data: Data) throws -> [String: Any] {
        guard data.count <= Self.maximumBytes,
              let state = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              state["version"] as? Int == 1,
              state["documents"] is [Any], state["folders"] is [Any] else {
            throw ScoreError.invalid("曲库格式无效，或超过 20 MB 限制。")
        }
        return state
    }

    func load(completion: @escaping (Result<Any, Error>) -> Void) {
        queue.async {
            let result: Result<Any, Error>
            do {
                if !FileManager.default.fileExists(atPath: self.primary.path) &&
                    !FileManager.default.fileExists(atPath: self.backup.path) {
                    result = .success(NSNull())
                } else {
                    do { result = .success(try self.read(self.primary)) }
                    catch { result = .success(try self.read(self.backup)) }
                }
            } catch { result = .failure(ScoreError.invalid("曲库和备份均无法读取：\(error.localizedDescription)")) }
            DispatchQueue.main.async { completion(result) }
        }
    }

    private func read(_ url: URL) throws -> [String: Any] {
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size <= Self.maximumBytes else { throw ScoreError.invalid("曲库文件过大。") }
        return try decode(Data(contentsOf: url))
    }

    func save(state: Any, completion: @escaping (Result<Any, Error>) -> Void) {
        queue.async {
            let result: Result<Any, Error>
            do {
                guard JSONSerialization.isValidJSONObject(state) else { throw ScoreError.invalid("曲库不是有效 JSON。") }
                let data = try JSONSerialization.data(withJSONObject: state, options: [.sortedKeys])
                _ = try self.decode(data)
                try FileManager.default.createDirectory(at: self.directory, withIntermediateDirectories: true,
                    attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
                // Preserve only a known-readable last version. A corrupt primary never overwrites a valid backup.
                if FileManager.default.fileExists(atPath: self.primary.path),
                   let previous = try? Data(contentsOf: self.primary), (try? self.decode(previous)) != nil {
                    try previous.write(to: self.backup, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                }
                try data.write(to: self.primary, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                result = .success(true)
            } catch { result = .failure(error) }
            DispatchQueue.main.async { completion(result) }
        }
    }
}
