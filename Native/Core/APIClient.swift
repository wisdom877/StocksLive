import Foundation

enum APIError: LocalizedError {
    case badURL
    case unauth
    case http(Int)
    case decode

    var errorDescription: String? {
        switch self {
        case .badURL: return "地址不合法"
        case .unauth: return "登录已过期，请重新登录"
        case .http(let c): return "服务返回 \(c)"
        case .decode: return "数据解析失败"
        }
    }
}

/// 一个薄客户端：GET/POST + Bearer，超时 15 秒，失败不重试（重试交给调用方的时钟）。
struct APIClient {
    static let base = URL(string: "https://api.wisdomhqq.top/stocks")!
    var token: String?

    private func request(_ path: String, method: String, body: Data?) throws -> URLRequest {
        let url: URL
        if path.hasPrefix("http"), let u = URL(string: path) {
            url = u
        } else if let qm = path.firstIndex(of: "?") {
            // 带查询串时不能走 appendingPathComponent，它会把 ? 转义掉
            let pure = String(path[path.startIndex..<qm])
            let query = String(path[path.index(after: qm)...])
            var comps = URLComponents(url: APIClient.base.appendingPathComponent(pure),
                                      resolvingAgainstBaseURL: false)
            comps?.percentEncodedQuery = query
            guard let u = comps?.url else { throw APIError.badURL }
            url = u
        } else {
            url = APIClient.base.appendingPathComponent(path)
        }
        var r = URLRequest(url: url)
        r.httpMethod = method
        r.timeoutInterval = 15
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        if let t = token, !t.isEmpty {
            r.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
        }
        if let b = body {
            r.httpBody = b
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return r
    }

    private func send(_ req: URLRequest) async throws -> Data {
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw APIError.http(-1) }
        if http.statusCode == 401 { throw APIError.unauth }
        guard (200..<300).contains(http.statusCode) else { throw APIError.http(http.statusCode) }
        return data
    }

    func get<T: Decodable>(_ path: String, as type: T.Type) async throws -> T {
        let data = try await send(try request(path, method: "GET", body: nil))
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw APIError.decode }
    }

    func patch<B: Encodable, T: Decodable>(_ path: String, body: B, as type: T.Type) async throws -> T {
        let payload = try JSONEncoder().encode(body)
        let data = try await send(try request(path, method: "PATCH", body: payload))
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw APIError.decode }
    }

    func put<B: Encodable, T: Decodable>(_ path: String, body: B, as type: T.Type) async throws -> T {
        let payload = try JSONEncoder().encode(body)
        let data = try await send(try request(path, method: "PUT", body: payload))
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw APIError.decode }
    }

    func post<B: Encodable, T: Decodable>(_ path: String, body: B, as type: T.Type) async throws -> T {
        let payload = try JSONEncoder().encode(body)
        let data = try await send(try request(path, method: "POST", body: payload))
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw APIError.decode }
    }

    func delete<T: Decodable>(_ path: String, as type: T.Type) async throws -> T {
        let data = try await send(try request(path, method: "DELETE", body: nil))
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw APIError.decode }
    }
}
