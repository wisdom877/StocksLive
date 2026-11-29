import Foundation

/// 局域网「谁在等连」发现：iPhone 广播一句询问，iPad 接收端用自己真实的局域网地址原路回一句。
///
/// 只解决一件事：iPhone 设置页里那个「iPad 地址」不用人抄。
/// 热点/路由器重启一次，DHCP 就可能把 iPad 从 .97 换成 .67；人抄错的代价是两端
/// 各等各的（iPhone 等确认、iPad 等连接），而且从界面上看不出任何异常。
enum PeerDiscoveryPacket {
    static let queryPrefix = "STOCKSCP4"
    static let answerPrefix = "STOCKSCP3"
    static let port: UInt16 = 7001

    static func query() -> Data {
        Data("\(queryPrefix)|who|\(Int(Date().timeIntervalSince1970))".utf8)
    }

    static func answer(ip: String, port: UInt16) -> Data {
        Data("\(answerPrefix)|\(ip)|\(port)|\(Int(Date().timeIntervalSince1970))".utf8)
    }

    static func parseAnswer(_ data: Data) -> (ip: String, port: UInt16)? {
        let text = String(data: data, encoding: .utf8) ?? ""
        let parts = text.split(separator: "|", maxSplits: 3).map(String.init)
        guard parts.count >= 3, parts[0] == answerPrefix else { return nil }
        let ip = parts[1]
        guard let port = UInt16(parts[2]), port > 0 else { return nil }
        return (ip, port)
    }
}

/// iPad 接收端：在 7001 上收广播询问，把「本机地址 + 接收端口」按来源地址回过去。
/// 用 BSD socket 而不是 NWListener：广播包的来源地址在 Network.framework 里拿不到，
/// 而这里有源地址才知道往哪儿回。
final class PeerAnnouncer {
    private let queue = DispatchQueue(label: "StocksLive.peer.announcer")
    private var fd: Int32 = -1
    private var source: DispatchSourceRead?
    private var address = ""
    private var port: UInt16 = 7000
    private(set) var listening = false

    func start(address: String, port: UInt16 = 7000) {
        stop()
        guard !address.isEmpty else { return }
        self.address = address
        self.port = port
        fd = socket(AF_INET, SOCK_DGRAM, 0)
        guard fd >= 0 else { return }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(PeerDiscoveryPacket.port).bigEndian
        addr.sin_addr = in_addr(s_addr: 0)
        let bound = withUnsafePointer(to: &addr) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if bound != 0 { close(fd); fd = -1; return }
        let src = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        src.setEventHandler { [weak self] in self?.drain() }
        src.resume()
        source = src
        listening = true
    }

    /// 地址变了（换网、热点重启）时只换回包内容，socket 不动。
    func update(address: String, port: UInt16 = 7000) {
        guard !address.isEmpty else { return }
        self.address = address
        self.port = port
    }

    func stop() {
        source?.cancel(); source = nil
        if fd >= 0 { close(fd); fd = -1 }
        listening = false
    }

    private func drain() {
        guard fd >= 0 else { return }
        var buffer = [UInt8](repeating: 0, count: 512)
        for _ in 0..<8 {
            var from = sockaddr_in()
            var fromLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let n = withUnsafeMutablePointer(to: &from) { pointer in
                pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    recvfrom(fd, &buffer, buffer.count, 0, $0, &fromLen)
                }
            }
            guard n > 0 else { return }
            let text = String(data: Data(buffer[0..<Int(n)]), encoding: .utf8) ?? ""
            guard text.hasPrefix(PeerDiscoveryPacket.queryPrefix) else { continue }
            var to = from
            let payload = PeerDiscoveryPacket.answer(ip: address, port: port)
            payload.withUnsafeBytes { raw in
                _ = withUnsafePointer(to: &to) { pointer in
                    pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        sendto(fd, raw.baseAddress, payload.count, 0, $0, fromLen)
                    }
                }
            }
        }
    }
}

/// iPhone 远程主机：起一个临时端口，每 2 秒往 255.255.255.255:7001 问一句「谁在等连」。
/// 只收单播回复，不占 7001 —— 7001 已经被 RemoteStatusListener 用来收心跳。
final class PeerFinder {
    private let queue = DispatchQueue(label: "StocksLive.peer.finder")
    private var fd: Int32 = -1
    private var source: DispatchSourceRead?
    private var timer: DispatchSourceTimer?
    var onPeer: ((String, UInt16) -> Void)?

    /// `interval` 是一次询问的间隔：投屏握手中要快（2 秒），断线守护常驻时要慢一点省电。
    func start(interval: TimeInterval = 2) {
        stop()
        fd = socket(AF_INET, SOCK_DGRAM, 0)
        guard fd >= 0 else { return }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = 0
        addr.sin_addr = in_addr(s_addr: 0)
        let bound = withUnsafePointer(to: &addr) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if bound != 0 { close(fd); fd = -1; return }
        let src = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        src.setEventHandler { [weak self] in self?.drain() }
        src.resume()
        source = src
        let beat = DispatchSource.makeTimerSource(queue: queue)
        beat.schedule(deadline: .now() + 0.1, repeating: max(1, interval))
        beat.setEventHandler { [weak self] in self?.ask() }
        beat.resume()
        timer = beat
        ask()
    }

    func stop() {
        timer?.cancel(); timer = nil
        source?.cancel(); source = nil
        if fd >= 0 { close(fd); fd = -1 }
    }

    private func ask() {
        guard fd >= 0 else { return }
        let payload = PeerDiscoveryPacket.query()
        // 只发 255.255.255.255 时，部分路由器/AP 会把有限广播丢掉，iPad 就永远不应答。
        // 补一发「按掩码算出的子网广播」（如 192.168.1.255），命中率明显更高。
        for target in Self.broadcastAddresses() {
            var to = sockaddr_in()
            to.sin_family = sa_family_t(AF_INET)
            to.sin_port = in_port_t(PeerDiscoveryPacket.port).bigEndian
            to.sin_addr = in_addr(s_addr: inet_addr(target))
            payload.withUnsafeBytes { raw in
                _ = withUnsafePointer(to: &to) { pointer in
                    pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        sendto(fd, raw.baseAddress, payload.count, 0, $0,
                               socklen_t(MemoryLayout<sockaddr_in>.size))
                    }
                }
            }
        }
    }

    /// 有限广播 + 每个在用 IPv4 接口的子网广播。
    private static func broadcastAddresses() -> [String] {
        var out = ["255.255.255.255"]
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return out }
        defer { freeifaddrs(ifaddr) }
        var ptr: UnsafeMutablePointer<ifaddrs>? = first
        while let cur = ptr {
            let flags = Int32(cur.pointee.ifa_flags)
            if flags & IFF_UP != 0, flags & IFF_LOOPBACK == 0,
               let sa = cur.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET),
               let mask = cur.pointee.ifa_netmask {
                let addr = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr }
                let m = mask.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr }
                var value: UInt32 = (addr & m) | ~m
                let text = withUnsafePointer(to: &value) { p in
                    String(cString: inet_ntoa(in_addr(s_addr: p.pointee)))
                }
                if !out.contains(text) { out.append(text) }
            }
            ptr = cur.pointee.ifa_next
        }
        return out
    }

    private func drain() {
        guard fd >= 0 else { return }
        var buffer = [UInt8](repeating: 0, count: 512)
        for _ in 0..<8 {
            var from = sockaddr_in()
            var fromLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let n = withUnsafeMutablePointer(to: &from) { pointer in
                pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    recvfrom(fd, &buffer, buffer.count, 0, $0, &fromLen)
                }
            }
            guard n > 0 else { return }
            let data = Data(buffer[0..<Int(n)])
            guard let hit = PeerDiscoveryPacket.parseAnswer(data) else { continue }
            DispatchQueue.main.async { [weak self] in self?.onPeer?(hit.ip, hit.port) }
        }
    }
}
