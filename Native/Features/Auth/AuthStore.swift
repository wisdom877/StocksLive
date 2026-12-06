import Foundation
import Combine

/// /api/v1/me 的最小映射：够设置页与账号管理判断「我是不是主人」。
struct MeInfo: Decodable, Equatable {
    let uid: String
    let username: String?
    let role: String?
    let owner: Bool?
}

@MainActor
final class AuthStore: ObservableObject {
    @Published private(set) var token: String?
    @Published var error: String?
    @Published var busy = false
    @Published private(set) var me: MeInfo?

    init() { token = TokenStore.read() }

    var isLoggedIn: Bool { token != nil }
    var isOwner: Bool { me?.owner == true }

    /// 登录后拉一次 /me：主人能看到账号管理，成员只看到自己是谁。
    func loadMe() async {
        guard let t = token else { me = nil; return }
        do { me = try await APIClient(token: t).get("api/v1/me", as: MeInfo.self) }
        catch { me = nil }
    }

    func login(username: String, password: String) async {
        guard !password.isEmpty else { error = "请输入密码"; return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            var body: [String: String] = ["password": password]
            let u = username.trimmingCharacters(in: .whitespacesAndNewlines)
            if !u.isEmpty { body["username"] = u }
            let resp: TokenResponse = try await APIClient(token: nil)
                .post("api/v1/token", body: body, as: TokenResponse.self)
            TokenStore.save(resp.token)
            token = resp.token
            await loadMe()
            Haptic.done()
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    func logout() {
        TokenStore.clear()
        token = nil
        me = nil
        Haptic.tap()
    }
}
