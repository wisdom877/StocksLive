import Foundation

/// 原生端 API 层：复用现有服务器 /api/v1，令牌走共享钥匙串（与小组件同一通道，
/// LC 签名可用）。登录配对沿用 WidgetProvisioner 自动配对，不另造账号体系。
actor APIClient {
    static let shared = APIClient()
    private let base = URL(string: "https://api.wisdomhqq.top/stocks/api/v1")!

    enum APIError: Error { case noToken, http(Int), decode }

    func get<T: Decodable>(_ path: String, as type: T.Type) async throws -> T {
        guard let token = WidgetWorkAPI.sharedToken() else { throw APIError.noToken }
        var req = URLRequest(url: URL(string: base.absoluteString + "/" + path)!)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.timeoutInterval = 15
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 { WidgetWorkAPI.clearSharedToken() }
        guard code == 200 else { throw APIError.http(code) }
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { throw APIError.decode }
    }
}
