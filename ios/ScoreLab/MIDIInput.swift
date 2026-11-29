import Foundation
import CoreMIDI

/// CoreMIDI's MIDI 1.0 input works with wired or already-paired system MIDI endpoints.
final class MIDIInput {
    private var client = MIDIClientRef()
    private var port = MIDIPortRef()
    private var source = MIDIEndpointRef()
    private var runningStatus: UInt8 = 0
    private var messageBytes: [UInt8] = []
    private var inSystemExclusive = false
    var onMessage: (([String: Int]) -> Void)?

    init() {
        let status = MIDIClientCreateWithBlock("谱页 MIDI" as CFString, &client) { _ in }
        guard status == noErr else { return }
        let result = MIDIInputPortCreateWithBlock(client, "谱页输入" as CFString, &port) { [weak self] packets, _ in
            // Copy bounded packet bytes while CoreMIDI owns the pointer, then parse on the main queue.
            var bytes: [UInt8] = []
            let offset = MemoryLayout<MIDIPacketList>.offset(of: \.packet)!
            var packet = UnsafeRawPointer(packets).advanced(by: offset).assumingMemoryBound(to: MIDIPacket.self)
            for _ in 0..<min(Int(packets.pointee.numPackets), 1024) {
                let length = min(Int(packet.pointee.length), 256)
                withUnsafeBytes(of: packet.pointee.data) { bytes.append(contentsOf: $0.prefix(length)) }
                if bytes.count > 65536 { break }
                packet = UnsafePointer(MIDIPacketNext(packet))
            }
            DispatchQueue.main.async { [weak self] in self?.consume(bytes) }
        }
        if result != noErr { port = 0 }
    }

    deinit {
        if port != 0 { MIDIPortDispose(port) }
        if client != 0 { MIDIClientDispose(client) }
    }

    func devices() -> [[String: Any]] {
        (0..<MIDIGetNumberOfSources()).map { index in
            let endpoint = MIDIGetSource(index)
            var identifier: Int32 = 0
            MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyUniqueID, &identifier)
            var display: Unmanaged<CFString>?
            MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &display)
            return ["id": String(identifier), "name": display?.takeRetainedValue() as String? ?? "MIDI \(index + 1)",
                    "connected": endpoint == source]
        }
    }

    func connect(identifier: String) throws {
        guard port != 0 else { throw ScoreError.invalid("无法建立系统 MIDI 输入端口。") }
        if identifier.isEmpty || identifier == "none" {
            if source != 0 { MIDIPortDisconnectSource(port, source) }
            source = 0
            reset()
            return
        }
        guard let uniqueID = Int32(identifier) else { throw ScoreError.invalid("MIDI 设备标识无效。") }
        var found: MIDIEndpointRef = 0
        for index in 0..<MIDIGetNumberOfSources() {
            let endpoint = MIDIGetSource(index)
            var candidate: Int32 = 0
            MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyUniqueID, &candidate)
            if candidate == uniqueID { found = endpoint; break }
        }
        guard found != 0 else { throw ScoreError.invalid("MIDI 设备已断开，请刷新设备列表。") }
        if found == source { return }
        let status = MIDIPortConnectSource(port, found, nil)
        guard status == noErr else { throw ScoreError.invalid("MIDI 连接失败（\(status)）。") }
        if source != 0 { MIDIPortDisconnectSource(port, source) }
        source = found
        reset()
    }

    private func reset() { runningStatus = 0; messageBytes.removeAll(); inSystemExclusive = false }

    private func consume(_ bytes: [UInt8]) {
        for byte in bytes {
            if byte == 0xFF {
                reset()
                onMessage?(["status": 0xFF])
                continue
            }
            if byte >= 0xF8 { continue } // Realtime messages may occur inside channel messages.
            if byte == 0xF0 { reset(); inSystemExclusive = true; continue }
            if byte == 0xF7 { inSystemExclusive = false; continue }
            if inSystemExclusive { continue }
            if byte & 0x80 != 0 {
                messageBytes.removeAll(keepingCapacity: true)
                runningStatus = byte < 0xF0 ? byte : 0
                continue
            }
            guard runningStatus != 0 else { continue }
            messageBytes.append(byte)
            let kind = runningStatus & 0xF0
            let count = (kind == 0xC0 || kind == 0xD0) ? 1 : 2
            if messageBytes.count == count {
                if kind == 0x80 || kind == 0x90 {
                    onMessage?(["status": Int(runningStatus), "note": Int(messageBytes[0]), "velocity": Int(messageBytes[1])])
                } else if kind == 0xB0 && (messageBytes[0] == 120 || messageBytes[0] >= 123) {
                    onMessage?(["status": Int(runningStatus), "controller": Int(messageBytes[0]), "value": Int(messageBytes[1])])
                }
                messageBytes.removeAll(keepingCapacity: true)
            }
        }
    }
}
