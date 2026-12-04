import Foundation
import Combine

struct StandbyHoldSnapshot: Decodable {
    let count: Int?
    let cost: Double?
    let marketValue: Double?
    let pnl: Double?
    let percent: Double?
    let today: Double?

    enum CodingKeys: String, CodingKey { case count = "n", cost, pnl, percent = "pct", today, marketValue = "mv" }
}

struct StandbyRankSnapshot: Decodable {
    let name: String
    let percent: Double?
}

struct StandbyDashboardSnapshot: Decodable {
    let hold: StandbyHoldSnapshot?
    let lead: StandbyRankSnapshot?
    let lag: StandbyRankSnapshot?
    let alertUnread: Int?

    enum CodingKeys: String, CodingKey { case hold, lead, lag, alertUnread = "alert_unread" }
}

@MainActor
final class StandbyDashboardStore: ObservableObject {
    @Published private(set) var snapshot: StandbyDashboardSnapshot?

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        snapshot = try? await APIClient(token: token).get("api/v1/dashboard", as: StandbyDashboardSnapshot.self)
    }
}
