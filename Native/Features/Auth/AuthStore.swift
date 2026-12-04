import Foundation
import Combine

@MainActor
final class AuthStore: ObservableObject {
    @Published private(set) var token: String?
    @Published var error: String?
    @Published var busy = false

    init() { token = TokenStore.read() }

    var isLoggedIn: Bool { token != nil }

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
            Haptic.done()
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    func logout() {
        TokenStore.clear()
        token = nil
        Haptic.tap()
    }
}
