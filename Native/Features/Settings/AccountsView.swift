import SwiftUI

/* 账号管理（原生）：和网页版同一套接口，主人建号 / 开关行情·新闻页 / 停用·启用 / 删除，
   成员在这里只看到自己是谁，不能改别人。 */
struct AccountRow: Decodable, Identifiable {
    let uid: String
    let username: String
    let role: String?
    let active: Int?
    let perm_quotes: Int?
    let perm_news: Int?
    let ai_has: Int?
    var id: String { uid }

    var isOwner: Bool { uid == "u0001" || (role ?? "") == "admin" }
    var isOn: Bool { (active ?? 1) != 0 }
    var quotesOn: Bool { (perm_quotes ?? 1) != 0 }
    var newsOn: Bool { (perm_news ?? 1) != 0 }
    var aiOn: Bool { (ai_has ?? 0) != 0 }

    var meta: String {
        var parts: [String] = []
        if isOwner { parts.append("主人") }
        if !isOn { parts.append("已停用") }
        parts.append("行情\(quotesOn ? "开" : "关")")
        parts.append("新闻\(newsOn ? "开" : "关")")
        parts.append(aiOn ? "AI 已配" : "AI 未配")
        return parts.joined(separator: " · ")
    }
}

private struct UsersResponse: Decodable { let users: [AccountRow] }
private struct OkOnly: Decodable { let ok: Bool? }

private struct NewUserBody: Encodable { let username: String; let password: String }
private struct PermBody: Encodable { let perm: String; let value: Int }
private struct ActiveBody: Encodable { let active: Int }

@MainActor
final class AccountsStore: ObservableObject {
    @Published var rows: [AccountRow] = []
    @Published var error: String?
    @Published var busy = false

    func token() -> String? { TokenStore.read() }

    func load() async {
        guard let t = token() else { return }
        do {
            let resp: UsersResponse = try await APIClient(token: t).get("api/v1/users", as: UsersResponse.self)
            rows = resp.users
            error = nil
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    func create(username: String, password: String) async -> Bool {
        guard let t = token() else { return false }
        let name = username.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty { error = "请填账号"; return false }
        if password.count < 8 { error = "密码至少 8 位"; return false }
        busy = true
        defer { busy = false }
        do {
            let _: OkOnly = try await APIClient(token: t)
                .post("api/v1/users", body: NewUserBody(username: name, password: password), as: OkOnly.self)
            await load()
            Haptic.done()
            return true
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            Haptic.rigid()
            return false
        }
    }

    func setPerm(_ uid: String, _ key: String, _ on: Bool) async {
        guard let t = token() else { return }
        do {
            let _: OkOnly = try await APIClient(token: t)
                .patch("api/v1/users/\(uid)", body: PermBody(perm: key, value: on ? 1 : 0), as: OkOnly.self)
            Haptic.select()
            await load()
        } catch { fail(error) }
    }

    func setActive(_ uid: String, _ on: Bool) async {
        guard let t = token() else { return }
        do {
            let _: OkOnly = try await APIClient(token: t)
                .patch("api/v1/users/\(uid)", body: ActiveBody(active: on ? 1 : 0), as: OkOnly.self)
            Haptic.select()
            await load()
        } catch { fail(error) }
    }

    func remove(_ uid: String) async {
        guard let t = token() else { return }
        do {
            let _: OkOnly = try await APIClient(token: t).delete("api/v1/users/\(uid)", as: OkOnly.self)
            Haptic.done()
            await load()
        } catch { fail(error) }
    }

    private func fail(_ e: Error) {
        error = (e as? LocalizedError)?.errorDescription ?? e.localizedDescription
        Haptic.rigid()
    }
}

struct AccountsView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = AccountsStore()
    @State private var showNew = false
    @State private var newName = ""
    @State private var newPass = ""

    var body: some View {
        List {
            if !auth.isOwner {
                Section {
                    HStack {
                        Text(auth.me?.username ?? "当前账号")
                        Spacer()
                        Text("本账号").foregroundStyle(.secondary).font(.system(size: 13))
                    }
                } footer: {
                    Text("只有主人能新建、停用和分配页面权限。")
                }
            } else {
                Section {
                    ForEach(store.rows) { row in
                        if row.isOwner {
                            HStack {
                                avatar(row)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(row.username).font(.body)
                                    Text(row.meta).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        } else {
                            NavigationLink { AccountDetailView(row: row, store: store) } label: {
                                HStack {
                                    avatar(row)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(row.username).font(.body)
                                        Text(row.meta).font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }
                } footer: {
                    if let e = store.error { Text(e).foregroundStyle(Tokens.down) }
                }
            }
        }
        .navigationTitle("账号")
        .toolbar {
            if auth.isOwner {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showNew = true } label: { Image(systemName: "plus") }
                }
            }
        }
        .sheet(isPresented: $showNew) { newSheet }
        .task {
            await auth.loadMe()
            if auth.isOwner { await store.load() }
        }
        .refreshable { if auth.isOwner { await store.load() } }
    }

    private func avatar(_ row: AccountRow) -> some View {
        Text(String(row.username.prefix(1)).uppercased())
            .font(.system(size: 15, weight: .semibold))
            .frame(width: 34, height: 34)
            .background(.quaternary, in: Circle())
            .foregroundStyle(.secondary)
    }

    private var newSheet: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("账号", text: $newName)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("初始密码（至少 8 位）", text: $newPass)
                } footer: {
                    Text("建好后把账号密码给他，首次登录会要求改密码。")
                }
            }
            .navigationTitle("新建账号")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { resetNew() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(store.busy ? "创建中…" : "创建") {
                        Task {
                            if await store.create(username: newName, password: newPass) { resetNew() }
                        }
                    }
                    .disabled(store.busy || newName.isEmpty || newPass.count < 8)
                }
            }
        }
        .presentationDetents([.medium])
    }

    private func resetNew() {
        showNew = false
        newName = ""
        newPass = ""
    }
}

private struct AccountDetailView: View {
    let row: AccountRow
    @ObservedObject var store: AccountsStore

    @State private var quotes: Bool
    @State private var news: Bool
    @State private var active: Bool
    @State private var confirmDelete = false

    init(row: AccountRow, store: AccountsStore) {
        self.row = row
        self.store = store
        _quotes = State(initialValue: row.quotesOn)
        _news = State(initialValue: row.newsOn)
        _active = State(initialValue: row.isOn)
    }

    var body: some View {
        Form {
            Section {
                Toggle("行情页", isOn: $quotes)
                    .onChange(of: quotes) { _, v in Task { await store.setPerm(row.uid, "quotes", v) } }
                Toggle("新闻页", isOn: $news)
                    .onChange(of: news) { _, v in Task { await store.setPerm(row.uid, "news", v) } }
            } footer: {
                Text("关掉只是不给这个账号看对应页面；自选、标签、搜索、日历、工作记录不受影响，数据也不会断。")
            }

            Section {
                Toggle("账号启用", isOn: $active)
                    .onChange(of: active) { _, v in Task { await store.setActive(row.uid, v) } }
            } footer: {
                Text("停用后该账号无法登录，历史数据保留；重新启用即可恢复。")
            }

            Section {
                Button(role: .destructive) {
                    confirmDelete = true
                } label: {
                    Text("删除账号")
                }
            } footer: {
                if let e = store.error { Text(e).foregroundStyle(Tokens.down) }
            }
        }
        .navigationTitle(row.username)
        .confirmationDialog("删除后该账号的数据不再可用，确认删除？",
                            isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("删除账号", role: .destructive) { Task { await store.remove(row.uid) } }
            Button("取消", role: .cancel) {}
        }
    }
}
