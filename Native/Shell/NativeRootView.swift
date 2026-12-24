import SwiftUI

struct NativeRootView: View {
    @StateObject private var auth = AuthStore()
    @StateObject private var app = AppState()
    @AppStorage("ui.glass") private var glassRaw = "standard"
    @AppStorage("ui.theme") private var themeRaw = "system"
    @State private var lastContentTab: MainTab = .market
    @State private var showNewsPanel = false
    @State private var topOverlay: TopOverlay?

    private enum TopOverlay: String, Identifiable {
        case search, select, tags, settings
        var id: String { rawValue }
    }

    var body: some View {
        Group {
            if auth.isLoggedIn {
                VStack(spacing: 0) {
                    rootToolbar
                    if UIDevice.current.userInterfaceIdiom == .pad {
                        TabView(selection: $app.tab) {
                            Tab(MainTab.market.title, systemImage: MainTab.market.icon, value: MainTab.market) { selectedContent(for: .market) }
                            Tab(MainTab.work.title, systemImage: MainTab.work.icon, value: MainTab.work) { selectedContent(for: .work) }
                            Tab(MainTab.news.title, systemImage: MainTab.news.icon, value: MainTab.news) { selectedContent(for: .news) }
                        }
                        .tabViewStyle(.sidebarAdaptable)
                        .tint(.primary)
                    } else {
                        TabView(selection: $app.tab) {
                            Tab(MainTab.market.title, systemImage: MainTab.market.icon, value: MainTab.market) { selectedContent(for: .market) }
                            Tab(MainTab.work.title, systemImage: MainTab.work.icon, value: MainTab.work) { selectedContent(for: .work) }
                            Tab(MainTab.news.title, systemImage: MainTab.news.icon, value: MainTab.news) { selectedContent(for: .news) }
                        }
                        .tint(.primary)
                    }
                }
            } else {
                LoginView()
            }
        }
        .background(AppBackground())
        .environmentObject(auth)
        .environmentObject(app)
        .preferredColorScheme(colorScheme)
        .fullScreenCover(isPresented: $app.standby) {
            StandbyView().environmentObject(auth)
        }
        .onReceive(NotificationCenter.default.publisher(for: AlarmRouter.alarmNote)) { _ in
            app.standby = false
            app.tab = .work
        }
        // F3/F5：快捷指令 / 专注模式联动的落点（热启动走通知，冷启动走 UserDefaults flag）
        .onReceive(NotificationCenter.default.publisher(for: Notification.Name("intent.standby"))) { _ in
            app.standby = true
        }
        .onReceive(NotificationCenter.default.publisher(for: Notification.Name("intent.startFocus"))) { _ in
            app.tab = .work
        }
        .onAppear { consumeIntentFlags() }
        .onChange(of: app.tab) { _, selected in
            Haptic.select()   // D3：底栏切换补触感（原来只有按钮/列表有）
            if selected == .news {
                if !showNewsPanel { showNewsPanel = true }
            } else {
                lastContentTab = selected
                app.closeTopPages()
            }
        }
        .sheet(isPresented: $showNewsPanel, onDismiss: {
            app.tab = lastContentTab
        }) {
            NewsView()
                .environmentObject(auth)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
        .sheet(item: $topOverlay) { overlay in
            topOverlayContent(overlay)
                .environmentObject(auth)
                .environmentObject(app)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
    }

    /// 冷启动时快捷指令先于界面把 flag 写好，这里消费一次并清掉，避免每次进 App 都触发。
    private func consumeIntentFlags() {
        let d = UserDefaults.standard
        if d.bool(forKey: "intent.pendingStandby") {
            d.removeObject(forKey: "intent.pendingStandby")
            app.standby = true
        }
        if d.bool(forKey: "intent.pendingFocus") {
            d.removeObject(forKey: "intent.pendingFocus")
            app.tab = .work
        }
    }

    @ViewBuilder
    private func selectedContent(for tab: MainTab) -> some View {
        if let page = app.topPage {
            switch page {
            case .calendar: CalendarView()
            case .notes: NotesView()
            }
        } else {
            switch tab {
            case .market: MarketView()
            case .work: WorkView()
            case .news: NewsView()
            }
        }
    }

    private var rootToolbar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 0) {
                toolbarButton("calendar", label: "日程", active: app.topPage == .calendar) { app.toggleTopPage(.calendar) }
                toolbarButton("list.bullet", label: "记录", active: app.topPage == .notes) { app.toggleTopPage(.notes) }
                toolbarButton("magnifyingglass", label: "全局搜索") { topOverlay = .search }
            }
            Spacer(minLength: 0)
            Menu {
                Button("选股", systemImage: "chart.xyaxis.line") { topOverlay = .select }
                Button("标签与板块", systemImage: "tag") { topOverlay = .tags }
                Button("我的", systemImage: "person.crop.circle") { topOverlay = .settings }
                Divider()
                Button("退出登录", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { auth.logout() }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(.primary)
                    .frame(width: 42, height: 38)
                    .glassSurface(RoundedRectangle(cornerRadius: 15, style: .continuous), level: .standard)
            }
            .accessibilityLabel("更多")
        }
        .padding(.horizontal, 16)
        // D5：顶栏与灵动岛/状态栏留 8pt 呼吸距（安全区已由系统让开，这里只补视觉间距）
        .padding(.top, 8)
        .padding(.bottom, 7)
    }

    private func toolbarButton(_ symbol: String, label: String, active: Bool = false, action: @escaping () -> Void) -> some View {
        Button { Haptic.tap(); action() } label: {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(active ? Color.accentColor : Color.primary)
                .frame(width: 42, height: 38)
                .contentShape(Rectangle())
                .glassSurface(RoundedRectangle(cornerRadius: 15, style: .continuous), level: .standard)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private func topOverlayContent(_ overlay: TopOverlay) -> some View {
        switch overlay {
        case .search: GlobalSearchView()
        case .select: SelectView()
        case .tags: TagsView()
        case .settings: SettingsView()
        }
    }

    private var colorScheme: ColorScheme? {
        switch themeRaw {
        case "light": return .light
        case "dark": return .dark
        default: return nil
        }
    }

}

enum NativeHost {
    static func make() -> UIViewController {
        let host = UIHostingController(rootView: NativeRootView())
        host.view.backgroundColor = .systemBackground
        return host
    }
}
