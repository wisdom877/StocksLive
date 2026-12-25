import SwiftUI
// 一比一复刻 Web 壳：顶栏左 日历/记录/搜索 玻璃胶囊，右 更多；底栏悬浮胶囊 行情/工作/新闻(84px/11.5px)
struct NativeRootView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var tab = 0
    @State private var showNotes = false
    @State private var showSearch = false
    @State private var showMore = false
    @State private var showStandby = false
    var body: some View {
        ZStack(alignment:.bottom) {
            DS.background(scheme).ignoresSafeArea()
            Group {
                if tab == 0 { MarketView() }
                else if tab == 1 { WorkView() }
                else { NewsView() }
            }.padding(.top, 54).padding(.bottom, 76)
            topbar.frame(maxHeight:.infinity, alignment:.top)
            tabbar.padding(.bottom, 9)
        }
        .sheet(isPresented:$showNotes) { NotesView().presentationDragIndicator(.visible) }
        .sheet(isPresented:$showSearch) { SearchView().presentationDragIndicator(.visible) }
        .sheet(isPresented:$showMore) { SettingsView().presentationDragIndicator(.visible) }
        .fullScreenCover(isPresented:$showStandby) { StandbyView() }
    }
    private var topbar: some View {
        HStack {
            HStack(spacing:0) {
                icon("calendar") { tab = 1 }
                icon("list.bullet") { showNotes = true }
                icon("magnifyingglass") { showSearch = true }
            }.padding(3).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius:13))
             .overlay(RoundedRectangle(cornerRadius:13).stroke(.white.opacity(scheme == .dark ? 0.14 : 0.55), lineWidth:0.5))
            Spacer()
            HStack(spacing:0) { icon("ellipsis") { showMore = true } }
                .padding(3).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius:13))
                .overlay(RoundedRectangle(cornerRadius:13).stroke(.white.opacity(scheme == .dark ? 0.14 : 0.55), lineWidth:0.5))
        }.padding(.horizontal,16).padding(.top,8)
    }
    private func icon(_ name:String, _ act:@escaping ()->Void) -> some View {
        Button(action:act) { Image(systemName:name).font(.system(size:17)).foregroundStyle(DS.muted(scheme))
            .frame(width:36,height:32) }.buttonStyle(.plain)
    }
    private var tabbar: some View {
        HStack(spacing:2) {
            tabBtn(0,"chart.line.uptrend.xyaxis","行情")
            tabBtn(1,"briefcase","工作")
            tabBtn(2,"newspaper","新闻")
        }.padding(.vertical,5).padding(.horizontal,7)
         .background(.ultraThinMaterial, in: Capsule())
         .overlay(Capsule().stroke(.white.opacity(scheme == .dark ? 0.14 : 0.58), lineWidth:0.5))
         .shadow(color:.black.opacity(0.10), radius:14, y:5)
    }
    private func tabBtn(_ i:Int,_ img:String,_ t:String) -> some View {
        Button { withAnimation(.snappy(duration:0.2)) { tab=i } } label: {
            VStack(spacing:2) {
                Image(systemName:img).font(.system(size:20))
                Text(t).font(.system(size:11.5, weight: tab==i ? .semibold : .regular))
            }.foregroundStyle(tab==i ? DS.text(scheme) : DS.muted(scheme))
             .frame(width:84).padding(.vertical,5).padding(.bottom,-1)
             .background(tab==i ? Color.white.opacity(scheme == .dark ? 0.16 : 0.60) : .clear, in: Capsule())
        }.buttonStyle(.plain)
    }
}
