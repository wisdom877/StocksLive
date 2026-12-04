import SwiftUI

/// 价格图：分时走折线加面积，日/周 K 走蜡烛。
/// 用 Canvas 画，坐标只做一件事——把价映射到高度，其余交给系统合成。
struct PriceChart: View {
    enum Mode { case line, candle }

    let items: [KItem]
    let prevClose: Double?
    var mode: Mode = .line

    var body: some View {
        Canvas { ctx, size in
            guard items.count > 1, size.width > 0, size.height > 0 else { return }

            let closes = items.compactMap { $0.c }.filter { $0 > 0 }
            guard closes.count > 1 else { return }

            var lo = closes.min() ?? 0
            var hi = closes.max() ?? 0
            if mode == .candle {
                if let l = items.compactMap({ $0.l }).min() { lo = min(lo, l) }
                if let h = items.compactMap({ $0.h }).max() { hi = max(hi, h) }
            }
            if let p = prevClose, p > 0 { lo = min(lo, p); hi = max(hi, p) }
            guard hi > lo else { return }
            let pad = (hi - lo) * 0.06
            lo -= pad; hi += pad

            func y(_ v: Double) -> CGFloat {
                CGFloat((hi - v) / (hi - lo)) * size.height
            }

            // 昨收基准线
            if let p = prevClose, p > 0, p >= lo, p <= hi {
                var base = Path()
                base.move(to: CGPoint(x: 0, y: y(p)))
                base.addLine(to: CGPoint(x: size.width, y: y(p)))
                ctx.stroke(base, with: .color(.secondary.opacity(0.35)),
                           style: StrokeStyle(lineWidth: 0.5, dash: [3, 3]))
            }

            if mode == .line {
                var line = Path()
                var area = Path()
                let step = size.width / CGFloat(max(items.count - 1, 1))
                var started = false
                for (i, it) in items.enumerated() {
                    guard let c = it.c else { continue }
                    let pt = CGPoint(x: CGFloat(i) * step, y: y(c))
                    if started { line.addLine(to: pt) } else { line.move(to: pt); started = true }
                    if i == 0 { area.move(to: CGPoint(x: pt.x, y: size.height)) }
                    area.addLine(to: pt)
                }
                area.addLine(to: CGPoint(x: CGFloat(items.count - 1) * step, y: size.height))
                area.closeSubpath()
                ctx.fill(area, with: .linearGradient(
                    Gradient(colors: [Color.accentColor.opacity(0.22), Color.accentColor.opacity(0.01)]),
                    startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))
                ctx.stroke(line, with: .color(.accentColor), style: StrokeStyle(lineWidth: 1.6, lineJoin: .round))
                return
            }

            // 蜡烛：按根数自适应宽度，最细 1pt，最粗 12pt
            let step = size.width / CGFloat(items.count)
            let bodyW = max(min(step * 0.62, 12), 1)
            for (i, it) in items.enumerated() {
                guard let o = it.o, let c = it.c else { continue }
                let h = it.h ?? max(o, c)
                let l = it.l ?? min(o, c)
                let x = CGFloat(i) * step + step / 2
                let up = c >= o
                let color = up ? Tokens.up : Tokens.down

                var wick = Path()
                wick.move(to: CGPoint(x: x, y: y(h)))
                wick.addLine(to: CGPoint(x: x, y: y(l)))
                ctx.stroke(wick, with: .color(color), lineWidth: 0.8)

                let top = y(max(o, c))
                let bottom = y(min(o, c))
                let rect = CGRect(x: x - bodyW / 2, y: top,
                                  width: bodyW, height: max(bottom - top, 1))
                ctx.fill(Path(rect), with: .color(up ? color.opacity(0.22) : color))
                if up { ctx.stroke(Path(rect), with: .color(color), lineWidth: 0.8) }
            }
        }
    }
}
