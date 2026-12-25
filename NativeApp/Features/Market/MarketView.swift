
import SwiftUI
import Charts
struct MarketView: View {
 @Environment(\.colorScheme) private var scheme
 @State private var seg = 0; @State private var board: JSONValue = .null
 @State private var rank: [JSONValue] = []; @State private var heat: [JSONValue] = []
 @State private var err:String?; @State private var sel:IdentifiedJSON?
 var stocks:[JSONValue]{board["stocks"].arr}
 var rows:[JSONValue]{stocks.filter{seg == 1 ? $0["bucket"].str != "hold" : $0["bucket"].str == "hold"}}
 var body:some View{
  ScrollView{VStack(spacing:10){
   WebSeg(items:["我的持仓","自选","市场"],sel:$seg)
   if seg==0{summary}
   if seg<2{
    GlassCard{VStack(spacing:0){ForEach(Array(rows.enumerated()),id:\.offset){_,r in
     Button { sel = IdentifiedJSON(value: r) } label: { row(r) }.buttonStyle(.plain)
     Divider().opacity(0.35)}}}
    if rows.isEmpty{Text(err ?? "暂无数据，下拉刷新").font(.system(size:13)).foregroundStyle(DS.muted(scheme))}
   } else { market }
  }.padding(.horizontal,16).padding(.top,4)}
  .refreshable{await load()}.task{await load()}
  .sheet(item:$sel){KlineSheet(item:$0.value).presentationDragIndicator(.visible)}
 }
 private var summary:some View{let s=board["sum"];return GlassCard{VStack(alignment:.leading,spacing:8){
  HStack{Text("持仓汇总").font(.system(size:13,weight:.semibold)).foregroundStyle(DS.muted(scheme));Spacer()
   if let l=board["lead"]["name"].str{Text("领涨 \(l) \(pctText(board["lead"]["pct"].num))").font(.system(size:12)).foregroundStyle(pctColor(board["lead"]["pct"].num))}}
  HStack(spacing:0){cell("市值",money(s["mv"].num));cell("浮动",money(s["pnl"].num),s["pnl"].num);cell("今日",money(s["today"].num),s["today"].num);cell("收益率",pctText(s["pct"].num),s["pct"].num)}
 }}}
 private func cell(_ t:String,_ v:String,_ n: Double? = nil)->some View{VStack(alignment:.leading,spacing:2){
  Text(t).font(.system(size:11)).foregroundStyle(DS.muted(scheme))
  Text(v).font(.system(size:15,weight:.semibold).monospacedDigit()).foregroundStyle(n==nil ? DS.text(scheme):pctColor(n)).lineLimit(1).minimumScaleFactor(0.7)
 }.frame(maxWidth:.infinity,alignment:.leading)}
 private func money(_ n:Double?)->String{guard let n else{return "—"};return String(format:"%+.0f",n)}
 private func row(_ r:JSONValue)->some View{HStack{
  VStack(alignment:.leading,spacing:2){Text(r["name"].str ?? "—").font(.system(size:15,weight:.medium)).lineLimit(1)
   Text(r["code"].str ?? "").font(.system(size:12)).foregroundStyle(DS.muted(scheme))}
  Spacer();VStack(alignment:.trailing,spacing:2){
   Text(r["price"].num.map{String(format:"%.2f",$0)} ?? "—").font(.system(size:15).monospacedDigit())
   Text(pctText(r["pct"].num)).font(.system(size:13).monospacedDigit()).foregroundStyle(pctColor(r["pct"].num))}
 }.padding(.vertical,7).contentShape(Rectangle())}
 private var market:some View{VStack(spacing:10){
  GlassCard{VStack(alignment:.leading,spacing:0){Text("ETF 排行").font(.system(size:13,weight:.semibold)).foregroundStyle(DS.muted(scheme)).padding(.bottom,6)
   ForEach(Array(rank.enumerated()),id:\.offset){i,r in Button { sel = IdentifiedJSON(value: r) } label: {
    HStack{Text("\(i+1)").font(.system(size:12).monospacedDigit()).foregroundStyle(DS.muted(scheme)).frame(width:24)
     VStack(alignment:.leading,spacing:1){Text(r["name"].str ?? "—").font(.system(size:14)).lineLimit(1)
      Text(r["code"].str ?? "").font(.system(size:11)).foregroundStyle(DS.muted(scheme))}
     Spacer();Text(pctText(r["pct"].num)).font(.system(size:14).monospacedDigit()).foregroundStyle(pctColor(r["pct"].num))}
    .padding(.vertical,6)}.buttonStyle(.plain);Divider().opacity(0.35)}}}
  GlassCard{VStack(alignment:.leading,spacing:0){Text("热度板块").font(.system(size:13,weight:.semibold)).foregroundStyle(DS.muted(scheme)).padding(.bottom,6)
   ForEach(Array(heat.enumerated()),id:\.offset){_,r in HStack{
    Text(r["name"].str ?? r["title"].str ?? r["plate"].str ?? "—").font(.system(size:14)).lineLimit(1);Spacer()
    Text(pctText(r["pct"].num ?? r["change"].num)).font(.system(size:13).monospacedDigit()).foregroundStyle(pctColor(r["pct"].num ?? r["change"].num))}
    .padding(.vertical,6);Divider().opacity(0.35)}}}
 }}
 private func load()async{
  do{board=try await APIClient.shared.getJSON("board");err=nil}catch{err="加载失败，打开 Web 版登录配对后下拉重试"}
  if let v=try? await APIClient.shared.getJSON("rank?limit=30"){rank=v.firstArray(["items","rows","list","data"])}
  if let v=try? await APIClient.shared.getJSON("heat?limit=30"){heat=v.firstArray(["items","rows","list","data"])}
 }
}
struct KlineSheet:View{
 let item:JSONValue;@State private var bars: [JSONValue] = []; @State private var period = "day"
 var body:some View{NavigationStack{ScrollView{VStack(alignment:.leading,spacing:12){
  HStack{Text(item["price"].num.map{String(format:"%.2f",$0)} ?? "—").font(.system(size:28,weight:.semibold).monospacedDigit())
   Text(pctText(item["pct"].num)).foregroundStyle(pctColor(item["pct"].num));Spacer()}
  Picker("周期",selection:$period){Text("日K").tag("day");Text("周K").tag("week");Text("月K").tag("month")}.pickerStyle(.segmented)
  if bars.count>1{Chart(Array(bars.enumerated()),id:\.offset){i,b in
   LineMark(x:.value("i",i),y:.value("c",b["c"].num ?? b["close"].num ?? 0)).foregroundStyle(DS.accent)
   AreaMark(x:.value("i",i),y:.value("c",b["c"].num ?? b["close"].num ?? 0)).foregroundStyle(DS.accent.opacity(0.12))}
   .chartYScale(domain:.automatic(includesZero:false)).frame(height:240)}
  else{Text("K线加载中…").foregroundStyle(.secondary)}
  if let f=item["focus"].str,!f.isEmpty{Text(f).font(.system(size:13)).foregroundStyle(.secondary)}
 }.padding(16)}.navigationTitle(item["name"].str ?? "详情").navigationBarTitleDisplayMode(.inline)
 .task(id:period){await load()}}}
 private func load()async{guard let c=item["code"].str else{return}
  if let v=try? await APIClient.shared.getJSON("kline/\(c)?period=\(period)&limit=120"){
   bars=v.firstArray(["bars","items","kline","data","list"])}}
}
