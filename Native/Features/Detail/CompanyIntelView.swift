import SwiftUI

private struct CompanyProfile: Decodable {
    let name: String?
    let orgName: String?
    let intro: String?
    let industry: String?
    let industryCSRC: String?
    let listDate: String?
    let province: String?
    let employees: String?
    let website: String?
    let scope: String?
    let mainBusiness: String?
    let background: String?
    let advantages: String?
    enum CodingKeys: String, CodingKey {
        case name, intro, industry, province, employees, website, scope, advantages
        case orgName = "org_name"; case industryCSRC = "industry_csrc"; case listDate = "list_date"
        case mainBusiness = "main_business"; case background = "industry_background"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try? c.decode(String.self, forKey: .name)
        orgName = try? c.decode(String.self, forKey: .orgName)
        intro = try? c.decode(String.self, forKey: .intro)
        industry = try? c.decode(String.self, forKey: .industry)
        industryCSRC = try? c.decode(String.self, forKey: .industryCSRC)
        listDate = try? c.decode(String.self, forKey: .listDate)
        province = try? c.decode(String.self, forKey: .province)
        if let value = try? c.decode(String.self, forKey: .employees) { employees = value }
        else if let value = try? c.decode(Int.self, forKey: .employees) { employees = String(value) }
        else { employees = nil }
        website = try? c.decode(String.self, forKey: .website)
        scope = try? c.decode(String.self, forKey: .scope)
        mainBusiness = try? c.decode(String.self, forKey: .mainBusiness)
        background = try? c.decode(String.self, forKey: .background)
        advantages = try? c.decode(String.self, forKey: .advantages)
    }
}

private struct FlowItem: Decodable, Identifiable {
    let date: String; let main: Double?; let total: Double?; let close: Double?; let chg: Double?
    var id: String { date }
}
private struct FlowBucket: Decodable, Identifiable { let name: String; let net: Double; let pct: Double; var id: String { name } }
private struct FlowDetail: Decodable { let rows: [FlowBucket]; let main: Double?; let mainPct: Double?; let amount: Double?; let date: String?; enum CodingKeys: String, CodingKey { case rows, main, amount, date; case mainPct = "main_pct" } }
private struct FlowSums: Decodable { let one: Double?; let five: Double?; let ten: Double?; let twenty: Double?; enum CodingKeys: String, CodingKey { case one = "1"; case five = "5"; case ten = "10"; case twenty = "20" } }
private struct FlowResponse: Decodable { let source: String?; let items: [FlowItem]; let detail: FlowDetail?; let sum: FlowSums? }
private struct ChipBin: Decodable, Identifiable { let p: Double; let w: Double; var id: Double { p } }
private struct ChipResponse: Decodable { let ok: Bool?; let reason: String?; let current: Double?; let profitRatio: Double?; let averageCost: Double?; let low90: Double?; let high90: Double?; let bars: [ChipBin]; let days: Int?; let note: String?; enum CodingKeys: String, CodingKey { case ok, reason, current, bars, days, note; case profitRatio = "profit_ratio"; case averageCost = "avg_cost"; case low90 = "low90"; case high90 = "high90" } }

private enum IntelTab: String, CaseIterable, Identifiable { case company = "公司", flow = "资金流", chip = "筹码"; var id: String { rawValue } }

struct CompanyIntelView: View {
    let code: String
    @EnvironmentObject private var auth: AuthStore
    @State private var tab: IntelTab = .company
    @State private var profile: CompanyProfile?
    @State private var flow: FlowResponse?
    @State private var chip: ChipResponse?
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Picker("資料", selection: $tab) { ForEach(IntelTab.allCases) { Text($0.rawValue).tag($0) } }
                    .pickerStyle(.segmented)
                switch tab {
                case .company: companyContent
                case .flow: flowContent
                case .chip: chipContent
                }
                if loading { ProgressView().frame(maxWidth: .infinity) }
                if let error { Text(error).font(.footnote).foregroundStyle(.secondary) }
            }
            .padding(16)
        }
        .scrollContentBackground(.hidden)
        .navigationTitle("公司與筹码")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .onChange(of: tab) { _, _ in Task { await load() } }
        .refreshable { await load(force: true) }
    }

    @ViewBuilder private var companyContent: some View {
        if let profile {
            if let intro = profile.intro, !intro.isEmpty { textCard("公司简介", intro) }
            if let main = profile.mainBusiness, !main.isEmpty { textCard("主营业务", main) }
            if let background = profile.background, !background.isEmpty { textCard("行业背景", background) }
            if let advantages = profile.advantages, !advantages.isEmpty { textCard("核心竞争力", advantages) }
            if let scope = profile.scope, !scope.isEmpty { textCard("经营范围", scope) }
            VStack(spacing: 0) {
                infoRow("公司", profile.name ?? profile.orgName ?? "—")
                infoRow("行业", profile.industry ?? profile.industryCSRC ?? "—")
                infoRow("上市日期", profile.listDate ?? "—")
                infoRow("所在地", profile.province ?? "—")
                infoRow("员工", profile.employees ?? "—")
                infoRow("官网", profile.website ?? "—")
            }.padding(14).glassCard()
        }
    }

    @ViewBuilder private var flowContent: some View {
        if let flow {
            if let detail = flow.detail {
                VStack(spacing: 8) {
                    HStack { Text("主力净流入"); Spacer(); Text(money(detail.main)).foregroundStyle(color(detail.main)) }
                    HStack { Text("占成交额"); Spacer(); Text(percent(detail.mainPct)).foregroundStyle(color(detail.mainPct)) }
                    HStack { Text("成交额"); Spacer(); Text(money(detail.amount)) }
                }.font(.subheadline.monospacedDigit()).padding(14).glassCard()
                VStack(spacing: 0) {
                    ForEach(detail.rows) { row in HStack { Text(row.name); Spacer(); Text(money(row.net)).foregroundStyle(color(row.net)); Text(String(format: "%.2f%%", row.pct)).foregroundStyle(color(row.net)).frame(width: 68, alignment: .trailing) }.padding(.vertical, 10); if row.id != detail.rows.last?.id { Divider().opacity(0.4) } }
                }.padding(.horizontal, 14).glassCard()
            }
            VStack(spacing: 0) {
                flowRow("今日", flow.sum?.one); flowRow("近 5 日", flow.sum?.five); flowRow("近 10 日", flow.sum?.ten); flowRow("近 20 日", flow.sum?.twenty)
            }.padding(.horizontal, 14).glassCard()
            ForEach(flow.items.suffix(15).reversed()) { item in HStack { Text(String(item.date.suffix(5))).font(.caption.monospacedDigit()); Spacer(); Text(money(item.main)).foregroundStyle(color(item.main)); Text(percent(item.chg)).foregroundStyle(color(item.chg)).frame(width: 72, alignment: .trailing) }.padding(11).glassCard(.clear, corner: 14) }
        }
    }

    @ViewBuilder private var chipContent: some View {
        if let chip {
            if chip.ok == false {
                Text(chip.reason ?? "筹码数据暂不可用").font(.subheadline).foregroundStyle(.secondary).padding(16).glassCard()
            } else {
                HStack(spacing: 10) {
                    metric("获利比例", percent(chip.profitRatio))
                    metric("平均成本", money(chip.averageCost))
                    metric("当前价格", money(chip.current))
                }
                VStack(alignment: .leading, spacing: 10) {
                    Text("90% 成本区间").font(.headline)
                    HStack { Text(money(chip.low90)); GeometryReader { proxy in ZStack(alignment: .leading) { Capsule().fill(Color.secondary.opacity(0.12)); Capsule().fill(Color.accentColor.opacity(0.55)).frame(width: proxy.size.width * max(0.05, min(1, (chip.profitRatio ?? 50) / 100))) } }.frame(height: 10); Text(money(chip.high90)) }
                    Text("基于 \(chip.days ?? 0) 日 K 线估算 · \(chip.note ?? "")").font(.caption).foregroundStyle(.secondary)
                }.padding(14).glassCard()
                VStack(alignment: .leading, spacing: 8) {
                    Text("成本分布").font(.headline)
                    ForEach(chip.bars.filter { $0.w > 0.004 }.suffix(28)) { bin in
                        HStack(spacing: 8) { Text(String(format: "%.2f", bin.p)).font(.caption.monospacedDigit()).frame(width: 58, alignment: .trailing); GeometryReader { proxy in Capsule().fill(Color.accentColor.opacity(0.6)).frame(width: proxy.size.width * min(1, bin.w * 6)) }.frame(height: 7); Text(String(format: "%.1f%%", bin.w * 100)).font(.caption2.monospacedDigit()).frame(width: 42, alignment: .trailing) }
                    }
                }.padding(14).glassCard()
            }
        }
    }

    private func load(force: Bool = false) async {
        guard let token = auth.token else { return }
        loading = true; defer { loading = false }; error = nil
        do {
            switch tab {
            case .company:
                profile = try await APIClient(token: token).get("api/v1/profile/\(code)\(force ? "?force=true" : "")", as: CompanyProfile.self)
            case .flow:
                flow = try await APIClient(token: token).get("api/v1/fundflow/\(code)?days=30", as: FlowResponse.self)
            case .chip:
                chip = try await APIClient(token: token).get("api/v1/chip/\(code)?days=120", as: ChipResponse.self)
            }
        } catch { self.error = error.localizedDescription }
    }

    private func textCard(_ title: String, _ text: String) -> some View { VStack(alignment: .leading, spacing: 8) { Text(title).font(.headline); Text(text).font(.subheadline).foregroundStyle(.secondary).textSelection(.enabled) }.frame(maxWidth: .infinity, alignment: .leading).padding(14).glassCard() }
    private func infoRow(_ title: String, _ value: String) -> some View { HStack { Text(title).foregroundStyle(.secondary); Spacer(); Text(value).multilineTextAlignment(.trailing).textSelection(.enabled) }.font(.subheadline).padding(.vertical, 9) }
    private func metric(_ title: String, _ value: String) -> some View { VStack(alignment: .leading, spacing: 6) { Text(title).font(.caption).foregroundStyle(.secondary); Text(value).font(.subheadline.monospacedDigit()).lineLimit(1) }.frame(maxWidth: .infinity, alignment: .leading).padding(12).glassCard(.standard, corner: 16) }
    private func flowRow(_ title: String, _ value: Double?) -> some View { HStack { Text(title).foregroundStyle(.secondary); Spacer(); Text(money(value)).foregroundStyle(color(value)) }.font(.subheadline.monospacedDigit()).padding(.vertical, 10) }
    private func money(_ value: Double?) -> String { guard let value else { return "—" }; if abs(value) >= 10000 { return String(format: "%.2f 万", value / 10000) }; return String(format: "%.2f", value) }
    private func percent(_ value: Double?) -> String { value.map { String(format: "%.2f%%", $0) } ?? "—" }
    private func color(_ value: Double?) -> Color { guard let value else { return .secondary }; return value >= 0 ? Tokens.up : Tokens.down }
}
