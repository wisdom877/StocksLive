import Foundation

extension APIClient {
    func post(_ path: String, body: [String: Any]) async throws -> JSONValue {
        guard let token = WidgetWorkAPI.sharedToken() else { throw APIError.noToken }
        var req = URLRequest(url: URL(string: "https://api.wisdomhqq.top/stocks/api/v1/\(path)")!)
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 30
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw APIError.http(code) }
        return (try? JSONDecoder().decode(JSONValue.self, from: data)) ?? .null
    }
    func getJSON(_ path: String) async throws -> JSONValue {
        try await get(path, as: JSONValue.self)
    }
}
