import SwiftUI

struct LoginView: View {
    @EnvironmentObject private var auth: AuthStore
    @State private var username = ""
    @State private var password = ""
    @FocusState private var focus: Field?

    private enum Field { case user, pass }

    var body: some View {
        ZStack {
            Color(.systemBackground).ignoresSafeArea()
            VStack(spacing: 18) {
                VStack(spacing: 6) {
                    Text("黄杨工作台").font(.system(size: 26, weight: .semibold))
                    Text("原生端 · 行情").font(.footnote).foregroundStyle(.secondary)
                }
                .padding(.bottom, 8)

                VStack(spacing: 0) {
                    TextField("用户名（留空为单口令）", text: $username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focus, equals: .user)
                        .padding(.horizontal, 16).frame(height: 52)
                    Divider().padding(.leading, 16)
                    SecureField("口令", text: $password)
                        .focused($focus, equals: .pass)
                        .padding(.horizontal, 16).frame(height: 52)
                }
                .glassCard(.standard)

                if let e = auth.error {
                    Text(e).font(.footnote).foregroundStyle(Tokens.up)
                }

                Button {
                    focus = nil
                    Task { await auth.login(username: username, password: password) }
                } label: {
                    HStack {
                        if auth.busy { ProgressView().tint(.white) }
                        Text(auth.busy ? "登录中" : "登录")
                            .font(.system(size: 16, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity).frame(height: 50)
                }
                .buttonStyle(.borderedProminent)
                .disabled(auth.busy)
            }
            .padding(.horizontal, 24)
        }
    }
}
