/* 网页模式 · 主脚本（只挂 window.WEB，不读写 iPhone / iPad 的全局）
   桌面化：左侧导航 + 顶栏 + 多栏内容；指针 hover / 右键 / 键盘 / 多选 / 拖拽按桌面口径。 */
window.WEB = window.WEB || {};
(function (W) {
  "use strict";

  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  // 日历天数差用 UTC 算，DST 不会差一天；「今天」统一北京时间墙钟
  function dayDiff(a, b) {
    var pa = String(a || "").slice(0, 10).split("-"), pb = String(b || "").slice(0, 10).split("-");
    if (pa.length !== 3 || pb.length !== 3) return null;
    var ta = Date.UTC(+pa[0], +pa[1] - 1, +pa[2]), tb = Date.UTC(+pb[0], +pb[1] - 1, +pb[2]);
    if (isNaN(ta) || isNaN(tb)) return null;
    return Math.round((ta - tb) / 86400000);
  }
  function bjTodayKey() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
  function bjTodayDate() { var p = bjTodayKey().split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };
  // URL 协议白名单：新闻原文等外部 URL 进 href 前统一过这里，javascript:/data: 一律丢弃
  var safeUrl = function (u) {
    var s = String(u == null ? "" : u).trim();
    if (!s) return "";
    try { var url = new URL(s, location.href); return (url.protocol === "http:" || url.protocol === "https:") ? url.href : ""; }
    catch (e) { return ""; }
  };
  var num = function (v, d) { var n = Number(v); return isNaN(n) ? (d == null ? 0 : d) : n; };
  var pad = function (n) { return (n < 10 ? "0" : "") + n; };
  var DAY = 864e5;

  var S = W.state = {
    view: "quotes",
    quotes: { rows: [], sel: null, sort: "pct", dir: -1, filter: "all", q: "", order: read("web:order", []), mode: "watch", dtab: "overview",
      wtab: "feed", trend: null, trendDays: 5, trendSort: "streak", trendDir: -1,
      market: null, mktTab: "quote", hot: null, hotDay: "latest", analysis: null, xmkt: "a",
      rank: null, rankBy: "pct", rankFilters: {}, holdSel: null },
    // 持仓与自选 K 线状态分离，互不改周期/数据（C-08）
    klineWatch: { code: null, period: "day", items: [] },
    klineHold: { code: null, period: "day", items: [] },
    work: { data: null, filter: "all", type: null, sel: new Set(), local: [], day: "", mode: "sch", month: 0, schMonth: 0, edit: null, aiTurns: [], notify: read("web:notify", false), notified: new Set(), focusDone: {} },
    note: { items: [], tags: [], loaded: false, q: "", tag: "", kind: "note", stage: "", dateFrom: "", dateTo: "", sel: null },
news: { items: [], filter: "all", read: new Set(read("web:read", [])), page: 0, pages: 1, total: 0,
      digest: { items: [], total: 0, loaded: false, busy: false, shown: 10 } },
  };

  function read(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  // 个人本地键（已读/排序/通知/容量位置等）：退出或换账号时清掉，不串给下一个人
  function clearPersonalKeys() {
    try {
      ["web:read", "web:order", "web:capPos", "web:notify"].forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
    S.quotes.order = []; S.news.read = new Set(); S.work.notify = false;
  }

  /* ---------------- 通用：toast / 右键菜单 / 帮助 ---------------- */
  var toastT = 0, toastMsg = "", failToastAt = 0;
  function toast(msg, ms) {
    var t = $("#w-toast");
    ms = Number(ms) || 1900;
    if (t.getAttribute("data-on") === "true" && msg === toastMsg) return;
    clearTimeout(toastT);
    toastMsg = msg; t.textContent = msg; t.setAttribute("data-on", "true");
    toastT = setTimeout(function () { t.setAttribute("data-on", "false"); }, ms);
  }
  W.toast = toast;

  function askConfirm(message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var mask = document.createElement("div");
      mask.className = "w-confirm-mask";
      var pop = document.createElement("div");
      pop.className = "w-confirm-pop";
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-modal", "true");
      pop.setAttribute("aria-label", opts.title || "确认操作");
      pop.innerHTML = '<p class="w-confirm-t">' + esc(opts.title || "确认操作") + '</p>' +
        '<p class="w-confirm-m">' + esc(message) + '</p>' +
        '<div class="w-confirm-a"><button class="w-btn" type="button" data-no>' + esc(opts.cancel || "取消") + '</button>' +
        '<button class="w-btn w-primary" type="button" data-yes>' + esc(opts.ok || "确定") + '</button></div>';
      var last = document.activeElement;
      var hidden = [];
      $$(".w-dlg").forEach(function (el) {
        if (el === pop || el.contains(pop)) return;
        if (!el.getClientRects().length) return;
        hidden.push({ el: el, v: el.style.visibility });
        el.style.visibility = "hidden";
      });
      var done = function (v) {
        document.removeEventListener("keydown", onKey, true);
        document.documentElement.classList.remove("w-confirm-lock");
        mask.classList.remove("in"); pop.classList.remove("in");
        setTimeout(function () {
          mask.remove(); pop.remove();
          hidden.forEach(function (h) { if (h.el.isConnected) h.el.style.visibility = h.v; });
          if (last && last.focus) last.focus();
          resolve(v);
        }, 140);
      };
      var danger = !!opts.danger || /删除|清空|不可恢复/.test((opts.title || "") + message + (opts.ok || ""));
      var onKey = function (e) {
        if (e.key === "Escape") { e.preventDefault(); done(false); }
        // 危险操作不许 Enter 直达确认，必须明确点按钮
        if (e.key === "Enter" && !danger) { e.preventDefault(); done(true); }
        else if (e.key === "Enter" && danger) { e.preventDefault(); }
      };
      document.addEventListener("keydown", onKey, true);
      mask.addEventListener("click", function () { done(false); });
      pop.querySelector("[data-no]").addEventListener("click", function () { done(false); });
      pop.querySelector("[data-yes]").addEventListener("click", function () { done(true); });
      document.documentElement.classList.add("w-confirm-lock");
      document.body.appendChild(mask); document.body.appendChild(pop);
      requestAnimationFrame(function () { mask.classList.add("in"); pop.classList.add("in"); });
      setTimeout(function () { var y = pop.querySelector(danger ? "[data-no]" : "[data-yes]"); if (y) y.focus(); }, 30);
    });
  }
  W.askConfirm = askConfirm;

  function closeMenu() { var m = $("#w-menu"); m.hidden = true; m.innerHTML = ""; }

  function openMenu(x, y, items, cap) {
    var m = $("#w-menu");
    m.innerHTML = (cap ? '<div class="cap">' + esc(cap) + "</div>" : "") +
      items.map(function (it, i) {
        if (it === "-") return '<div class="sep"></div>';
        return '<button type="button" role="menuitem" data-i="' + i + '">' + esc(it.label) + "</button>";
      }).join("");
    m.hidden = false;
    m.style.left = "0px"; m.style.top = "0px";
    var w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.min(x, innerWidth - w - 8) + "px";
    m.style.top = Math.min(y, innerHeight - h - 8) + "px";
    $$("button", m).forEach(function (b) {
      var it = items[Number(b.dataset.i)];
      b.addEventListener("click", function () { closeMenu(); it && it.run && it.run(); });
    });
  }
  document.addEventListener("click", function (e) { if (!e.target.closest(".w-menu")) closeMenu(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenu(); });

  var SHORTCUTS = [
    ["⌘K / /", "聚焦全局搜索"],
    ["⌘R", "刷新当前页数据"],
    ["⌘+ / ⌘-", "切换密度档"],
    ["F", "行情图表全屏 / 退出"],
    ["Esc", "关闭浮层 / 退出全屏"],
    ["右键", "行情行：复制代码 / 置顶 / 复制名称"],
    ["⌘ / Shift 点击", "多选行，批量操作条吸底"],
    ["Enter / Space", "输入框新建 / 行上勾选"]
  ];

  /* ---------------- 新闻原文（HD 版 openNewsSource 的网页版） ---------------- */
  function openNewsReader(raw) {
    var ids = String(raw || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    if (!ids.length) return;
    var box = $("#nw-reader"), body = $("#nw-reader-body");
    $("#nw-reader-t").textContent = ids.length > 1 ? "来源 · " + ids.length + " 条" : "新闻原文";
    $("#nw-reader-s").textContent = "正在读取…";
    body.innerHTML = '<div class="w-empty" style="min-height:120px">正在读取原文…</div>';
    box.hidden = false;
    Promise.all(ids.map(function (id) {
      return W.api.get("news/" + encodeURIComponent(id), { ttl: 0 }).catch(function () { return null; });
    })).then(function (arr) {
      var found = arr.filter(Boolean), missing = ids.length - found.length;
      $("#nw-reader-s").textContent = found.length ? found.length + " 条" + (missing ? " · " + missing + " 条已删除" : "") : "原文已删除";
      if (!found.length) {
        body.innerHTML = '<div class="w-empty" style="min-height:120px"><strong>原文已删除</strong><span>这条消息可能已从源站撤回</span></div>';
        return;
      }
      body.innerHTML = found.map(function (n, i) {
        var when = String(n.published_at || n.created_at || "").slice(0, 16);
        var meta = [when, n.source, n.level ? n.level + " 级" : ""].filter(Boolean).map(esc).join(" · ");
        var bd = String(n.body || "").trim();
        var showBody = bd && bd !== n.title && bd !== n.source;
        var su = safeUrl(n.url); var link = su ? '<a class="w-reader-link" href="' + esc(su) + '" target="_blank" rel="noopener">打开原文 ↗</a>' : "";
        return '<article class="w-reader-item"><div class="w-reader-meta">' + (i + 1) + ". " + meta + '</div><h3>' + esc(n.title || "") + "</h3>" +
          (showBody ? '<div class="w-reader-text">' + esc(bd) + "</div>" : '<div class="w-reader-note">实时电报，站点只保存标题与发布时间。</div>') +
          '<div class="w-reader-foot">' + link + "</div></article>";
      }).join("") + (missing ? '<div class="w-reader-note">另有 ' + missing + " 条原文已删除</div>" : "");
    });
  }
  function closeNewsReader() { $("#nw-reader").hidden = true; $("#nw-reader-body").innerHTML = ""; }

  /* ---------------- 登录门 ---------------- */
  function loginGate() {
    if (W.__loginGateOn) return; // 已在登录门：别被轮询 401 反复重建表单清掉输入
    W.__loginGateOn = true;
    W.__mustChangeOn = false; // 改密门内会话过期回登录门：复位，否则再登录进不了改密门
    W.__authed = false;
    if (typeof stopPoll === "function") stopPoll();
    clearPersonalKeys();
    document.body.className = "w-login";
    document.body.innerHTML =
      '<div class="w-login-card"><h1>黄杨工作台</h1><p>网页模式 · 桌面版</p>' +
      '<input id="w-user" type="text" placeholder="账号（主人留空）" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<input id="w-pw" type="password" placeholder="访问密码" autocomplete="current-password" style="margin-top:10px">' +
      '<button class="w-btn" data-tone="primary" id="w-go" type="button">进入</button>' +
      '<div class="w-login-err" id="w-pwerr"></div></div>';
    var user = $("#w-user");
    var pw = $("#w-pw");
    pw.focus();
    function go() {
      W.api.login(pw.value, user.value).then(function (d) {
        // 临时口令：先改密再进站，reload 后 boot 接口会被后端 403 拦下
        if (d && d.must_change) return mustChangeGate();
        location.reload();
      }).catch(function () { $("#w-pwerr").textContent = "账号或密码不正确"; });
    }
    $("#w-go").addEventListener("click", go);
    pw.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
  }
  W.needLogin = loginGate;

  /* A-09 前端接线：must_change 临时口令强制改密门。
     登录响应 / me.must_change / 任一接口 403 code=must_change 都进这里；
     改密成功后 reload 正常进站。__mustChangeOn 期间接口层不弹 fail 门。 */
  function mustChangeGate() {
    if (W.__mustChangeOn) return;
    W.__mustChangeOn = true;
    W.__loginGateOn = false;
    if (typeof stopPoll === "function") stopPoll();
    document.body.className = "w-login";
    document.body.innerHTML =
      '<div class="w-login-card"><h1>首次登录请修改密码</h1><p>这是临时密码，改完才能继续使用</p>' +
      '<input id="w-pw-old" type="password" placeholder="临时密码" autocomplete="current-password">' +
      '<input id="w-pw-new" type="password" placeholder="新密码（至少 8 位）" autocomplete="new-password" style="margin-top:10px">' +
      '<input id="w-pw-confirm" type="password" placeholder="再输一次新密码" autocomplete="new-password" style="margin-top:10px">' +
      '<button class="w-btn" data-tone="primary" id="w-pw-go" type="button">保存并进入</button>' +
      '<div class="w-login-err" id="w-pwerr"></div></div>';
    var oldPw = $("#w-pw-old"), newPw = $("#w-pw-new"), confirmPw = $("#w-pw-confirm");
    oldPw.focus();
    function go() {
      var err = $("#w-pwerr");
      err.textContent = "";
      if (newPw.value.length < 8) { err.textContent = "新密码至少 8 位"; return; }
      if (newPw.value !== confirmPw.value) { err.textContent = "两次输入的新密码不一致"; return; }
      var btn = $("#w-pw-go");
      btn.disabled = true;
      W.api.post("password", { old: oldPw.value, new: newPw.value }).then(function () {
        location.reload();
      }).catch(function (e) {
        err.textContent = (e && e.message) || "修改失败";
        btn.disabled = false;
      });
    }
    $("#w-pw-go").addEventListener("click", go);
    confirmPw.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
  }
  W.mustChange = mustChangeGate;

  function netGate() {
    document.body.className = "w-login";
    document.body.innerHTML =
      '<div class="w-login-card"><h1>连不上服务器</h1><p>网页模式 · 桌面版</p>' +
      '<div class="w-login-err">网络或服务异常，未加载到数据。检查网络后重试；本页不会显示过期缓存。</div>' +
      '<button class="w-btn" data-tone="primary" id="w-retry" type="button">重新加载</button></div>';
    $("#w-retry").addEventListener("click", function () { location.reload(); });
  }
  W.fail = function () {
    if (!W.__ok) return netGate();
    if (Date.now() - failToastAt < 15000) return;
    failToastAt = Date.now();
    if (W.toast) W.toast("数据暂不可用，稍后自动重试", 2600);
  };

  /* ---------------- 导航与路由 ---------------- */
  var NAV = [
    { v: "quotes", label: "行情", hint: "自选 / K 线 / 详情" },
    { v: "work", label: "工作", hint: "班表 / 日程 / 专注" },
    { v: "news", label: "新闻", hint: "资讯 / 话题" },
    { v: "note", label: "记录", hint: "笔记 / 标签" }
  ];

  /* 页面级权限：行情 / 新闻可由主人在账号管理里按账号关掉。
     关了就不给入口、也不去拉数据，避免成员点进去一片 403。 */
  function canView(v) {
    var p = W.perms || {};
    if (v === "quotes") return p.quotes !== 0;
    if (v === "news") return p.news !== 0;
    return true;
  }

  function renderNav() {
    var nav = $("#w-nav");
    nav.innerHTML = NAV.filter(function (n) { return canView(n.v); }).map(function (n) {
      return '<button type="button" data-view="' + n.v + '" aria-current="' + (S.view === n.v ? "page" : "false") + '">' +
        n.label + '</button>';
    }).join("");
    $$("button", nav).forEach(function (b) {
      b.addEventListener("click", function () { go(b.dataset.view); });
    });
  }

  /* 页面分区不再各占一整行：搬到顶栏同一行；非活动页的分区放进池子，
     切回来时原样取回，事件与动态计数都不会丢。 */
  function mountViewTabs() {
    var host = $("#w-viewtabs"), pool = $("#w-tabpool");
    if (!host || !pool) return;
    var keep = [];
    if (S.view === "quotes") {
      keep.push($("#q-mode"));
      if (S.quotes.mode === "market") keep.push($("#mk-sub"));
    } else if (S.view === "work") {
      keep.push($("#wk-mode")); keep.push($("#wk-ai"));
    } else if (S.view === "news") {
      keep.push($("#nw-chips"));
    } else if (S.view === "note") {
      keep.push($("#nt-kind"));
    }
    Array.prototype.slice.call(host.children).forEach(function (el) {
      if (keep.indexOf(el) < 0) pool.appendChild(el);
    });
    keep.forEach(function (el) { if (el && el.parentNode !== host) host.appendChild(el); });
    host.hidden = !keep.length;
  }

  function go(view) {
    if (S.view === view) return;
    if (!canView(view)) return;
    S.view = view;
    document.body.dataset.wView = view;
    $$(".w-page").forEach(function (p) { p.dataset.active = String(p.dataset.page === view); });
    $$("#w-nav button").forEach(function (b) { b.setAttribute("aria-current", b.dataset.view === view ? "page" : "false"); });
    mountViewTabs();
    $("#w-main").scrollTop = 0;
    if (view === "quotes") ensureQuotes();
    if (view === "work") ensureWork();
    if (view === "news") ensureNews();
    if (view === "note") ensureNote();
  }

  /* ---------------- 行情 ---------------- */
  var qRows = [];
  var _srcStatusMsg = "";

  function ensureQuotes() {
    if (qRows.length) return;
    loadQuotes();
  }

  function loadQuotes(force) {
    var current = W.poll.guard("quotes");
    return Promise.all([W.api.get("stocks", { ttl: force ? 0 : 5000 }), W.api.get("quotes", { ttl: force ? 0 : 2500 })]).then(function (res) {
      if (!current()) return;   // 已有更新一轮在途/完成：旧响应丢弃，不回滚列表
      var list = res[0] || [], q = (res[1] && res[1].quotes) || {};
      qRows = list.map(function (s) {
        var x = q[s.code] || {};
        return {
          code: s.code, name: s.name || x.name || s.code, price: x.price, pct: x.pct, raw: x,
          bucket: s.bucket || "watch", shares: num(s.shares), cost: s.cost == null ? null : num(s.cost),
          group: s.group_name || ""
        };
      });
      var mk = res[1] && res[1].market;
      paintMarket(mk);
      // 数据源降级提示：同文案只 toast 一次（轮询不刷屏），恢复正常后重置
      var _ss = res[1] && res[1].source_status;
      if (_ss && _ss.degraded && _ss.message) {
        if (_srcStatusMsg !== _ss.message) { _srcStatusMsg = _ss.message; toast(_ss.message); }
      } else { _srcStatusMsg = ""; }
      if (!S.quotes.sel && qRows[0]) S.quotes.sel = qRows[0].code;
      // 只刷当前子页：轮询时别连带拉持仓图+自选详情一整套（C-16）
      if (S.quotes.mode === "hold") renderHold();
      else if (S.quotes.mode === "watch" && S.quotes.wtab !== "trend") { renderWatch(); return loadDetail(S.quotes.sel); }
      else if (S.quotes.mode === "watch") renderWatch();
    }).catch(function () {});
  }


  function money(v) {
    var n = num(v);
    if (!isFinite(n)) return "—";
    var a = Math.abs(n);
    if (a >= 1e8) return (n / 1e8).toFixed(2) + "亿";
    if (a >= 1e4) return (n / 1e4).toFixed(1) + "万";
    return n.toFixed(0);
  }
  function signedMoney(v) {
    if (v == null) return "—";
    var n = num(v);
    if (!isFinite(n)) return "—";
    return (n > 0 ? "+" : n < 0 ? "-" : "") + money(Math.abs(n));
  }
  function clsOf(v) { return num(v) > 0 ? "w-up" : num(v) < 0 ? "w-down" : "w-flat"; }

  function setQuoteMode(m) {
    S.quotes.mode = m;
    $$("#q-mode button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.m === m)); });
    var q = document.querySelector(".w-quotes");
    if (q) q.hidden = m !== "watch";
    var h = $("#q-hold"); if (h) h.hidden = m !== "hold";
    var k = $("#q-market"); if (k) k.hidden = m !== "market";
    if (m === "hold") renderHold();
    if (m === "market") setMktTab(S.quotes.mktTab || "quote");
    if (m === "watch") {
      if (S.quotes.wtab === "trend") loadTrend();
      else renderWatch();
      if (S.quotes.sel) loadDetail(S.quotes.sel);
    }
    mountViewTabs();
  }

  function setWatchTab(t) {
    S.quotes.wtab = t === "trend" ? "trend" : "feed";
    $$("#q-wsub button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.wt === S.quotes.wtab)); });
    var q = document.querySelector(".w-quotes"); if (q) q.dataset.wsub = S.quotes.wtab;
    if (q) q.hidden = S.quotes.mode !== "watch";
    if (S.quotes.wtab === "trend") { $("#q-filters").hidden = true; loadTrend(); }
    else { $("#q-filters").hidden = false; renderWatch(); if (S.quotes.sel) loadDetail(S.quotes.sel); }
  }

  function renderHold() {
    var host = $("#q-hold"); if (!host) return;
    var holds = qRows.filter(function (r) { return r.bucket === "hold"; });
    if (!holds.length) {
      host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>还没有持仓</strong><span>在 iPhone / iPad 端添加持仓后，这里会同步显示</span></div>';
      return;
    }
    var mv = 0, cost = 0, dayPnl = 0, costed = 0, dayCounted = 0, qty = 0, win = 0, lose = 0;
    holds.forEach(function (r) {
      var sh = num(r.shares);
      if (!sh) return;
      qty++;
      if (r.price != null && isFinite(num(r.price))) {
        mv += num(r.price) * sh;
        if (r.raw && r.raw.prev_close != null) { dayPnl += (num(r.price) - num(r.raw.prev_close)) * sh; dayCounted++; }
      }
      if (r.cost != null && isFinite(num(r.cost))) { cost += num(r.cost) * sh; costed += sh; }
      var p = num(r.price), c = num(r.cost);
      if (isFinite(p) && isFinite(c) && p >= c) win++; else if (isFinite(p) && isFinite(c)) lose++;
    });
    var pnl = costed ? mv - cost : null;
    var pnlPct = (pnl != null && cost) ? pnl / cost * 100 : null;
    var tiles = [
      { k: "总市值", v: qty ? money(mv) : "—", s: qty ? holds.length + " 只持仓" : "数量未填" },
      { k: "浮动盈亏", v: signedMoney(pnl), s: pnlPct == null ? "成本待补" : W.fmt.pct(pnlPct), cls: pnl == null ? "" : clsOf(pnl) },
      { k: "今日盈亏", v: dayCounted ? signedMoney(dayPnl) : "—", s: dayCounted ? dayCounted + " 只有昨收" : "待行情" , cls: dayCounted ? clsOf(dayPnl) : "" },
      { k: "盈亏分布", v: win + " / " + lose, s: "盈 / 亏" }
    ];
    var sel = holds.some(function (r) { return r.code === S.quotes.holdSel; }) ? S.quotes.holdSel : holds[0].code;
    S.quotes.holdSel = sel;
    host.innerHTML = '<div class="w-hold-sum">' + tiles.map(function (t) {
      return '<div class="w-tile"><div class="k">' + esc(t.k) + '</div><div class="v ' + (t.cls || "") + '">' + esc(t.v) + '</div><div class="s">' + esc(t.s) + "</div></div>";
    }).join("") + "</div>" +
      '<div class="w-hold-main">' +
      '<section class="w-panel w-hold-panel"><div class="w-panel-head"><h3>持仓明细</h3><span class="w-sub">' + holds.length + ' 只</span><div class="w-spacer"></div><span class="w-sub">点一行看走势</span></div>' +
      '<div class="w-panel-body w-scroll"><table class="w-table w-hold-table"><thead><tr><th>代码</th><th>名称</th><th class="num">现价</th><th class="num">涨跌</th><th class="num">持仓</th><th class="num">成本</th><th class="num">市值</th><th class="num">浮动盈亏</th><th class="num">盈亏率</th></tr></thead><tbody>' +
      holds.map(function (r) {
        var sh = num(r.shares), c = r.cost == null ? null : num(r.cost), p = r.price == null ? null : num(r.price);
        var val = (p != null && sh) ? p * sh : null;
        var pn = (p != null && c != null && sh) ? (p - c) * sh : null;
        var pnPct = (p != null && c) ? (p - c) / c * 100 : null;
        return '<tr data-code="' + esc(r.code) + '"' + (r.code === sel ? ' class="on"' : '') + '>' +
          '<td class="muted num">' + esc(r.code) + "</td><td>" + esc(r.name) + "</td>" +
          '<td class="num">' + W.fmt.price(p) + "</td>" +
          '<td class="num ' + clsOf(r.pct) + '">' + W.fmt.pct(r.pct) + "</td>" +
          '<td class="num">' + (sh ? sh.toLocaleString() : "—") + "</td>" +
          '<td class="num">' + (c == null ? "—" : W.fmt.price(c)) + "</td>" +
          '<td class="num">' + (val == null ? "—" : money(val)) + "</td>" +
          '<td class="num ' + clsOf(pn) + '">' + (pn == null ? "—" : signedMoney(pn)) + "</td>" +
          '<td class="num ' + clsOf(pn) + '">' + (pnPct == null ? "—" : W.fmt.pct(pnPct)) + "</td></tr>";
      }).join("") + "</tbody></table></div></section>" +
      '<section class="w-panel w-chart-panel w-hold-chart"><div class="w-chart-head" id="h-head"></div>' +
      '<div class="w-chart-wrap" id="h-wrap"><svg class="w-chart" id="h-chart" role="img" aria-label="持仓走势"></svg><div class="w-chart-tip" id="h-tip"></div></div>' +
      '<div class="w-chart-legend" id="h-legend"></div><div class="w-chart-strip" id="h-strip"></div></section>' +
      '</div>';
    $$("#q-hold .w-hold-table tbody tr").forEach(function (tr) {
      tr.addEventListener("click", function () {
        var code = tr.dataset.code;
        if (!code || code === S.quotes.holdSel) return;
        S.quotes.holdSel = code;
        $$("#q-hold .w-hold-table tbody tr").forEach(function (x) { x.classList.toggle("on", x === tr); });
        loadHoldDetail(code);
      });
    });
    loadHoldDetail(sel);
    if (chartObs) chartObs.observe($("#h-wrap"));
  }

  function renderHoldHead(q, code) {
    q = q || {};
    var pct = num(q.pct);
    var head = $("#h-head"); if (!head) return;
    head.innerHTML = '<span class="nm">' + esc(q.name || code) + '</span><span class="cd">' + esc(code) + '</span>' +
      '<span class="px ' + (pct > 0 ? "w-up" : pct < 0 ? "w-down" : "") + '">' + W.fmt.price(q.price) + '</span>' +
      '<span class="chg ' + (pct > 0 ? "w-up" : pct < 0 ? "w-down" : "w-flat") + '">' + W.fmt.pct(q.pct) + '</span>' +
      '<div class="w-chart-tools"><div class="w-seg" role="group" aria-label="周期">' +
      [["min", "分时"], ["day", "日"], ["week", "周"], ["month", "月"]].map(function (p) {
        return '<button type="button" data-p="' + p[0] + '" aria-pressed="' + (S.klineHold.period === p[0]) + '">' + p[1] + "</button>";
      }).join("") + "</div></div>";
    $$("#h-head .w-seg button").forEach(function (b) {
      b.addEventListener("click", function () {
        if (S.klineHold.period === b.dataset.p) return;
        S.klineHold.period = b.dataset.p;
        $$("#h-head .w-seg button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        loadHoldDetail(S.quotes.holdSel);
      });
    });
  }

  function fundSeries(fd) {
    fd = fd || {};
    var nav = num(fd.nav); if (!(nav > 0)) return [];
    var pts = [[1095, fd.y3], [730, fd.y2], [365, fd.y1], [180, fd.m6], [90, fd.m3], [30, fd.m1], [7, fd.w1], [0, 0]];
    var now = Date.now();
    return pts.map(function (x) {
      var ret = num(x[1]);
      var c = x[0] === 0 ? nav : nav / (1 + ret / 100);
      return { d: ymd(new Date(now - x[0] * 86400000)), o: c, h: c, l: c, c: c, v: 0 };
    }).filter(function (x) { return x.c > 0; });
  }
  function paintHoldChart(q0, kl, code) {
    renderHoldHead(q0, code);
    drawChart("h");
    var legend = $("#h-legend");
    if (legend && S.klineHold.fundSeries) {
      legend.innerHTML = '<span><i style="background:var(--w-down)"></i>单位净值</span><span><i style="background:var(--w-accent)"></i>阶段节点</span><span>' + S.klineHold.items.length + ' 个节点 · ' + (S.klineHold.items[0] ? S.klineHold.items[0].d : "") + " → " + (S.klineHold.items.length ? S.klineHold.items[S.klineHold.items.length - 1].d : "") + '</span>';
    }
    var strip = $("#h-strip");
    if (!strip) return;
    var fund = isFundQuote(q0);
    strip.innerHTML = fund
      ? '<div><span>单位净值</span><b>' + W.fmt.price(q0.price) + '</b></div>' +
        '<div><span>净值日期</span><b>' + esc(q0.time || "—") + '</b></div>' +
        '<div><span>阶段</span><b>' + (S.klineHold.items.length > 1 ? esc(S.klineHold.items[0].d + " → " + S.klineHold.items[S.klineHold.items.length - 1].d) : "—") + '</b></div>' +
        '<div class="src">基金阶段收益曲线 · 数据源 ' + esc(q0.source || "fund") + '</div>'
      : '<div><span>开盘</span><b>' + W.fmt.price(q0.open) + '</b></div>' +
        '<div><span>最高</span><b class="w-up">' + W.fmt.price(q0.high) + '</b></div>' +
        '<div><span>最低</span><b class="w-down">' + W.fmt.price(q0.low) + '</b></div>' +
        '<div><span>成交额</span><b>' + W.fmt.money(q0.amount) + '</b></div>' +
        '<div><span>换手</span><b>' + (num(q0.turnover) ? num(q0.turnover).toFixed(2) + "%" : "—") + '</b></div>' +
        '<div class="src">' + ((kl && kl.source === "fixture") ? "本地样例数据" : "数据源 " + ((kl && kl.source) || "—")) + ((kl && kl.stale) ? " · 可能延迟" : "") + '</div>';
  }
  function loadHoldDetail(code) {
    if (!code) return Promise.resolve();
    var seq = S.quotes.holdSeq = (S.quotes.holdSeq || 0) + 1;
    var period = S.klineHold.period;
    return Promise.all([
      W.api.get("quote/" + encodeURIComponent(code), { ttl: 2000 }),
      W.api.get("kline/" + encodeURIComponent(code) + "?period=" + period + "&limit=160&ind=" + (period === "min" ? 0 : 1), { ttl: 20000 })
    ]).then(function (r) {
      if (seq !== S.quotes.holdSeq) return;
      var q0 = r[0] || {}, kl = r[1] || {}, items = normalizeK(kl);
      S.klineHold.code = code;
      S.klineHold.candle = !isFundQuote(q0);
      S.klineHold.fundSeries = false;
      if (!items.length && isFundQuote(q0)) {
        return W.api.get("fund/" + encodeURIComponent(code), { ttl: 300000 }).then(function (fd) {
          if (seq !== S.quotes.holdSeq) return;
          S.klineHold.items = fundSeries(fd);
          S.klineHold.fundSeries = true;
          // 不改 period：基金阶段曲线只是数据兜底，周期标签保持用户选择
          paintHoldChart(q0, kl, code);
        }).catch(function () {
          if (seq !== S.quotes.holdSeq) return;
          S.klineHold.items = [];
          paintHoldChart(q0, kl, code);
        });
      }
      S.klineHold.items = items;
      paintHoldChart(q0, kl, code);
    }).catch(function () {
      var svg = $("#h-chart");
      if (svg && seq === S.quotes.holdSeq) svg.innerHTML = '<text x="50%" y="50%" text-anchor="middle" fill="var(--w-text-3)" font-size="12">该标的暂无走势数据</text>';
    });
  }

  function setMktTab(mt) {
    S.quotes.mktTab = ["hot", "analysis"].indexOf(mt) >= 0 ? mt : "quote";
    $$("#mk-sub button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.mt === S.quotes.mktTab)); });
    ["quote", "hot", "analysis"].forEach(function (k) { var e = $("#mk-" + k); if (e) e.hidden = k !== S.quotes.mktTab; });
    if (S.quotes.mktTab === "hot") loadHot();
    if (S.quotes.mktTab === "analysis") loadAnalysis();
    if (S.quotes.mktTab === "quote") loadMarket();
  }

  function loadMarket() {
    var host = $("#mk-quote"); if (!host) return;
    if (S.quotes.market) { renderMarket(S.quotes.market); return; }
    host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>正在取市场数据</strong><span>指数、成交额、全球与商品</span></div>';
    var current = W.poll.guard("market");
    W.api.get("market", { ttl: 15000 }).then(function (d) {
      if (!current()) return;
      S.quotes.market = d || {}; renderMarket(S.quotes.market);
    }).catch(function () {
      if (!current()) return;
      host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>市场数据没取到</strong><span>点这里重试</span></div>';
      var e = host.querySelector(".w-empty"); if (e) { e.style.cursor = "pointer"; e.addEventListener("click", function () { S.quotes.market = null; loadMarket(); }); }
    });
  }

  function xmktRows(d) {
    if (S.quotes.xmkt === "a") return d.a || [];
    var all = d.global || [];
    if (S.quotes.xmkt === "hk") return all.filter(function (x) { return /恒生|国企|H股|香港/.test(x.name || ""); });
    if (S.quotes.xmkt === "us") return all.filter(function (x) { return /纳指|标普|道琼斯|道指|美股/.test(x.name || ""); });
    return all;
  }

  function renderMarket(d) {
    var host = $("#mk-quote"); if (!host) return;
    d = d || {};
    var b = d.breadth || {}, t = d.turnover || {};
    var tiles = [
      { k: "两市成交", v: t.text || "—", s: t.prev_text ? "昨 " + t.prev_text + " · " + (t.tag || "") : "" },
      { k: "上涨", v: b.up != null ? String(b.up) : "—", s: b.total ? "共 " + b.total + " 只" : "", cls: "w-up" },
      { k: "下跌", v: b.down != null ? String(b.down) : "—", s: b.at ? b.at + " 更新" : "", cls: "w-down" },
      { k: "平盘", v: b.flat != null ? String(b.flat) : "—", s: d.market && d.market.text ? d.market.text : "" }
    ];
    var mk = S.quotes.xmkt || "a";
    var rows = xmktRows(d);
    var idx = rows.map(function (x) {
      return '<div class="w-idx"><div class="nm"><span>' + esc(x.name) + '</span><span class="muted">' + esc(x.time || "") + '</span></div>' +
        '<div class="px">' + W.fmt.price(x.price) + '</div><div class="pc ' + clsOf(x.pct) + '">' + W.fmt.pct(x.pct) + (x.chg != null ? " · " + (num(x.chg) > 0 ? "+" : "") + W.fmt.price(x.chg) : "") + "</div></div>";
    }).join("");
    var groups = (d.commodity_groups || []).map(function (g) {
      var items = (g.items || []).map(function (x) {
        return '<div class="w-cmd"><span class="nm">' + esc(x.name) + '</span><span class="q"><b class="px">' + W.fmt.price(x.price) + '</b><em class="pc ' + clsOf(x.pct) + '">' + W.fmt.pct(x.pct) + "</em></span></div>";
      }).join("");
      return '<section class="w-cmd-group"><div class="w-cmd-head"><h4>' + esc(g.name) + "</h4><span>" + (g.items || []).length + " 个</span></div>" +
        '<div class="w-cmd-grid">' + items + "</div></section>";
    }).join("");
    host.innerHTML = '<div class="w-hold-sum">' + tiles.map(function (x) {
      return '<div class="w-tile"><div class="k">' + esc(x.k) + '</div><div class="v ' + (x.cls || "") + '">' + esc(x.v) + '</div><div class="s">' + esc(x.s) + "</div></div>";
    }).join("") + "</div>" +
      '<div class="w-mkbar"><div class="w-chips" id="xmkt">' + [["a", "A股"], ["hk", "港股"], ["us", "美股"], ["global", "全球"]].map(function (x) {
        return '<button class="w-chip" type="button" data-mk="' + x[0] + '" aria-pressed="' + (mk === x[0]) + '">' + x[1] + "</button>";
      }).join("") + '</div><span class="w-sub">' + esc(mk === "a" ? d.quotes_at : d.global_at) +
        ((d.source_status && d.source_status.degraded && d.source_status.message)
          ? " · " + esc(d.source_status.message) : "") + "</span></div>" +
      '<section class="w-panel"><div class="w-panel-head"><h3>' + (mk === "a" ? "A 股指数" : mk === "hk" ? "港股指数" : mk === "us" ? "美股指数" : "全球指数") + '</h3><span class="w-sub">' + rows.length + ' 个</span></div><div class="w-panel-pad"><div class="w-mkt-grid">' + (idx || '<div class="w-empty">暂无指数</div>') + "</div></div></section>" +
      '<section class="w-panel"><div class="w-panel-head"><h3>排行</h3><span class="w-sub">' + (mk === "a" ? "A股 ETF 全场" : mk === "global" ? "仅指数快照" : "跨市场") + '</span><div class="w-spacer"></div><span class="w-sub" id="rank-at"></span></div>' +
      '<div class="w-rankbar"><div class="w-chips" id="rank-seg">' + [["pct", "涨幅"], ["amount", "成交额"], ["turnover", "换手"]].map(function (x) {
        return '<button class="w-chip" type="button" data-by="' + x[0] + '" aria-pressed="' + (S.quotes.rankBy === x[0]) + '"' + (((mk !== "a") && x[0] === "turnover") ? " hidden" : "") + '>' + x[1] + "</button>";
      }).join("") + '</div><div class="w-chips" id="rank-filter"' + (mk !== "a" ? " hidden" : "") + '>' + [["pct3", "涨幅 ≥3%"], ["amt1", "成交额 ≥1亿"], ["pe20", "PE ≤20"]].map(function (x) {
        return '<button class="w-chip" type="button" data-f="' + x[0] + '" aria-pressed="' + !!((S.quotes.rankFilters || {})[x[0]]) + '">' + x[1] + "</button>";
      }).join("") + '</div></div><div class="w-panel-body w-rank" id="rank-list"></div></section>' +
      '<section class="w-panel"><div class="w-panel-head"><h3>期货商品</h3><span class="w-sub">' + esc(d.commodity_at || "") + '</span></div><div class="w-panel-pad"><div class="w-cmd-groups">' + (groups || '<div class="w-empty">暂无商品数据</div>') + "</div></div></section>";
    loadRank();
  }

  function loadRank() {
    var host = $("#rank-list"); if (!host) return;
    var mk = S.quotes.xmkt === "hk" || S.quotes.xmkt === "us" ? S.quotes.xmkt : "a";
    if (S.quotes.xmkt === "global") {
      host.innerHTML = '<div class="w-empty" style="min-height:120px">全球只有指数快照，没有个股榜单</div>'; return;
    }
    var qs = "rank?market=" + mk + "&by=" + encodeURIComponent(S.quotes.rankBy || "pct") + "&limit=25";
    var f = S.quotes.rankFilters || {};
    if (f.pct3) qs += "&min_pct=3";
    if (f.amt1) qs += "&min_amount=100000000";
    if (f.pe20) qs += "&max_pe=20";
    host.innerHTML = '<div class="w-empty" style="min-height:120px">读取中…</div>';
    var current = W.poll.guard("rank");
    W.api.get(qs, { ttl: 10000 }).then(function (d) {
      if (!current()) return;
      S.quotes.rank = d;
      renderRank(d, mk);
    }).catch(function () {
      if (!current()) return;
      host.innerHTML = '<div class="w-empty" style="min-height:120px"><strong>排行没有取到</strong><span>收盘后榜单由夜间任务生成</span></div>';
    });
  }

  function renderRank(d, mk) {
    var host = $("#rank-list"); if (!host) return;
    var items = (d && d.items) || [];
    var at = $("#rank-at"); if (at) at.textContent = d && d.date ? String(d.date).slice(5) + " · " + (d.total || items.length) + " 只" : "";
    if (!items.length) { host.innerHTML = '<div class="w-empty" style="min-height:120px">' + (d ? "这一组条件下没有标的" : "排行数据还没有生成") + "</div>"; return; }
    var cur = mk === "hk" ? "HK$" : mk === "us" ? "$" : "";
    host.innerHTML = '<table class="w-table w-rank-table"><thead><tr><th>#</th><th>名称</th><th class="num">涨幅</th><th class="num">价格</th><th class="num">' + (S.quotes.rankBy === "amount" ? "成交额" : S.quotes.rankBy === "turnover" ? "换手" : "成交额") + "</th></tr></thead><tbody>" +
      items.map(function (x, i) {
        var val = S.quotes.rankBy === "turnover" ? (x.turnover ? num(x.turnover).toFixed(2) + "%" : "—") : x.amount ? money(num(x.amount) / 1e8 * 1e8) : "—";
        if (S.quotes.rankBy === "amount" && x.amount != null) val = (num(x.amount) / 1e8).toFixed(2) + "亿";
        return '<tr data-code="' + esc(x.code) + '" data-name="' + esc(x.name) + '"><td class="muted">' + (i + 1) + '</td><td><span class="nm">' + esc(x.name) + '</span><span class="cd">' + esc(x.code) + '</span></td><td class="num ' + clsOf(x.pct) + '">' + W.fmt.pct(x.pct) + '</td><td class="num">' + (x.price == null ? "—" : cur + W.fmt.price(x.price)) + '</td><td class="num">' + val + "</td></tr>";
      }).join("") + "</tbody></table>";
    $$("#rank-list tr[data-code]").forEach(function (tr) {
      tr.addEventListener("click", function () {
        var code = tr.dataset.code;
        var row = qRows.filter(function (x) { return x.code === code; })[0];
        if (!row) { S.quotes.sel = code; toast("已选中，行情图在「自选」页"); setQuoteMode("watch"); loadDetail(code); return; }
        S.quotes.sel = code; setQuoteMode("watch"); loadDetail(code);
      });
    });
  }

  function loadHot() {
    var host = $("#mk-hot"); if (!host) return;
    if (S.quotes.hot) { renderHot(S.quotes.hot); return; }
    host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>正在取板块数据</strong><span>涨停分布与主线</span></div>';
    var current = W.poll.guard("hot");
    W.api.get("hot", { ttl: 30000 }).then(function (d) { if (!current()) return; S.quotes.hot = d || {}; renderHot(S.quotes.hot); })
      .catch(function () { if (!current()) return; host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>板块数据没取到</strong><span>点这里重试</span></div>'; });
  }

  function renderHot(d) {
    var host = $("#mk-hot"); if (!host) return;
    var day = S.quotes.hotDay === "yesterday" ? "yesterday" : "latest";
    var x = (d && d[day]) || {};
    var tt = x.totals || {}, secs = x.sectors || [];
    var tiles = [
      { k: "涨停", v: tt.total != null ? tt.total : "—", s: "首板 " + (tt.first != null ? tt.first : "—") + " · 连板 " + (tt.lian != null ? tt.lian : "—"), cls: "w-up" },
      { k: "最高板", v: tt.max_board != null ? tt.max_board + " 板" : "—", s: tt.max_name || "" },
      { k: "炸板率", v: tt.zhaban_rate != null ? tt.zhaban_rate + "%" : "—", s: "炸板 " + (tt.zhaban != null ? tt.zhaban : "—") },
      { k: "跌停", v: tt.dieting != null ? tt.dieting : "—", s: x.day || "" , cls: "w-down" }
    ];
    host.innerHTML = '<div class="w-mkbar"><div class="w-chips" id="hot-seg"><button class="w-chip" data-hd="latest" aria-pressed="' + (day === "latest") + '" type="button">今日</button><button class="w-chip" data-hd="yesterday" aria-pressed="' + (day === "yesterday") + '" type="button">昨日</button></div><span class="w-sub">' + esc((x.day || "") + " " + (x.weekday || "") + " " + (x.at || "")) + "</span></div>" +
      '<div class="w-hold-sum">' + tiles.map(function (t) { return '<div class="w-tile"><div class="k">' + esc(t.k) + '</div><div class="v ' + (t.cls || "") + '">' + esc(t.v) + '</div><div class="s">' + esc(t.s) + "</div></div>"; }).join("") + "</div>" +
      '<section class="w-panel"><div class="w-panel-head"><h3>涨停板块</h3><span class="w-sub">' + secs.length + ' 个题材</span></div><div class="w-panel-body w-scroll">' +
      (secs.length ? '<table class="w-table w-hot-table"><thead><tr><th>板块</th><th class="num">涨停</th><th class="num">最高板</th><th>龙头</th><th class="num">涨幅</th><th class="num">主力(亿)</th><th>逻辑</th></tr></thead><tbody>' +
        secs.map(function (s) {
          return '<tr><td><b>' + esc(s.name) + '</b>' + (s.tier ? '<span class="tag">' + esc(s.tier) + '</span>' : "") + '</td><td class="num">' + (s.count == null ? "—" : Number(s.count) || 0) + '</td><td class="num">' + (s.max_board == null ? "—" : Number(s.max_board) || 0) + '</td><td>' + esc(s.leader || s.max_name || "—") + '</td><td class="num ' + clsOf(s.pct) + '">' + (s.pct == null ? "—" : W.fmt.pct(s.pct)) + '</td><td class="num">' + (s.fund == null ? "—" : num(s.fund).toFixed(1)) + '</td><td class="why">' + esc(s.why || "") + "</td></tr>";
        }).join("") + "</tbody></table>" : '<div class="w-empty">今天没有板块数据</div>') + "</div></section>";
    $$("#hot-seg button").forEach(function (b) { b.addEventListener("click", function () { S.quotes.hotDay = b.dataset.hd; renderHot(S.quotes.hot); }); });
  }

  function loadAnalysis() {
    var host = $("#mk-analysis"); if (!host) return;
    if (S.quotes.analysis) { renderAnalysis(S.quotes.analysis); return; }
    host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>正在取分析</strong><span>大盘 / 宏观 / 热门板块</span></div>';
    var current = W.poll.guard("analysis");
    W.api.get("analysis?limit=3", { ttl: 30000 }).then(function (d) { if (!current()) return; S.quotes.analysis = d || {}; renderAnalysis(S.quotes.analysis); })
      .catch(function () { if (!current()) return; host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>分析没取到</strong><span>点这里重试</span></div>'; });
  }

  function anaHtml(text) {
    var lines = String(text).split("\n"), out = [], tbl = [];
    function flush() {
      if (!tbl.length) return;
      var rows = tbl.filter(function (x) { return !/^\|?\s*:?-{2,}/.test(x.replace(/\s/g, "")); });
      var cells = function (x) { return x.replace(/^\||\|$/g, "").split("|").map(function (c) { return c.trim(); }); };
      out.push('<div class="w-ana-tblwrap"><table class="w-table w-ana-table">' + rows.map(function (x, i) {
        var tag = i === 0 ? "th" : "td";
        return "<tr>" + cells(x).map(function (c) { return "<" + tag + ">" + esc(c) + "</" + tag + ">"; }).join("") + "</tr>";
      }).join("") + "</table></div>");
      tbl = [];
    }
    lines.forEach(function (line) {
      if (/^\s*\|/.test(line)) tbl.push(line.trim());
      else { flush(); if (line.trim()) out.push('<p class="w-ana-p">' + esc(line) + "</p>"); else out.push('<div class="w-ana-gap"></div>'); }
    });
    flush();
    return out.join("");
  }

  function renderAnalysis(d) {
    var host = $("#mk-analysis"); if (!host) return;
    var secs = [["market", "大盘行情"], ["macro", "宏观政策"], ["hot", "热门板块"]];
    host.innerHTML = secs.map(function (s) {
      var items = (d && d[s[0]]) || [];
      var latest = items.slice().sort(function (a, b) { return String(b.day || "").localeCompare(String(a.day || "")); })[0];
      if (!latest) return '<section class="w-panel"><div class="w-panel-head"><h3>' + s[1] + '</h3><span class="w-sub">暂无</span></div></section>';
      return '<section class="w-panel"><div class="w-panel-head"><h3>' + s[1] + '</h3><span class="w-sub">' + esc(latest.label || latest.day || "") + '</span></div><div class="w-panel-body w-ana"><h4>' + esc(latest.title || s[1]) + '</h4><div class="w-ana-text">' + anaHtml(latest.content || "") + "</div></div></section>";
    }).join("");
  }

  function paintMarket(mk) {
    if (!mk) return;
    var p = $("#w-market");
    p.dataset.state = mk.state === "open" ? "open" : "closed";
    $("span", p).textContent = mk.text || (mk.state === "open" ? "交易中" : "已收盘");
    $("#w-stamp").textContent = (mk.server_time || "").replace(/^\d{4}-\d{2}-\d{2} /, "") || "--:--:--";
  }

  function orderedRows() {
    var arr = qRows.filter(function (r) { return r.bucket !== "hold"; });
    var order = S.quotes.order;
    if (order.length) {
      arr.sort(function (a, b) {
        var ia = order.indexOf(a.code), ib = order.indexOf(b.code);
        if (ia < 0 && ib < 0) return 0;
        if (ia < 0) return 1; if (ib < 0) return -1;
        return ia - ib;
      });
    }
    if (S.quotes.sort) {
      var k = S.quotes.sort, dir = S.quotes.dir;
      arr.sort(function (a, b) {
        var va = k === "code" ? a.code : num(a[k]); var vb = k === "code" ? b.code : num(b[k]);
        if (va < vb) return -1 * dir; if (va > vb) return 1 * dir; return 0;
      });
    }
    var f = S.quotes.filter;
    if (f === "up") arr = arr.filter(function (r) { return num(r.pct) > 0; });
    if (f === "down") arr = arr.filter(function (r) { return num(r.pct) < 0; });
    var q = (S.quotes.q || "").trim().toLowerCase();
    if (q) arr = arr.filter(function (r) { return (r.code + " " + r.name).toLowerCase().indexOf(q) >= 0; });
    return arr;
  }

  function loadTrend() {
    var host = $("#q-list"); if (!host) return;
    if (S.quotes.trend && S.quotes.trend._days === S.quotes.trendDays) { renderTrend(S.quotes.trend); return; }
    host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>正在算趋势</strong><span>连涨、站上 MA20、多头排列</span></div>';
    var days = S.quotes.trendDays;
    var current = W.poll.guard("trend");
    W.api.get("trend?days=" + days, { ttl: 10000 }).then(function (d) {
      if (!current()) return;
      d._days = days; S.quotes.trend = d; renderTrend(d);
    }).catch(function () {
      if (!current()) return;
      host.innerHTML = '<div class="w-empty" style="min-height:240px"><strong>趋势数据没取到</strong><span>点这里重试</span></div>';
      var e = host.querySelector(".w-empty"); if (e) { e.style.cursor = "pointer"; e.addEventListener("click", function () { S.quotes.trend = null; loadTrend(); }); }
    });
  }

  function renderTrend(d) {
    var host = $("#q-list"); if (!host) return;
    var days = [3, 5, 10, 20], sorts = [["streak", "连涨"], ["pct", "涨幅"], ["total", "累计"], ["amount", "成交额"]];
    var bar = '<div class="w-trendbar"><div class="w-chips" id="trend-days">' + days.map(function (n) {
      return '<button class="w-chip" data-days="' + n + '" aria-pressed="' + (S.quotes.trendDays === n) + '" type="button">' + n + " 日</button>";
    }).join("") + '</div><div class="w-chips" id="trend-sort">' + sorts.map(function (x) {
      return '<button class="w-chip" data-ts="' + x[0] + '" aria-pressed="' + (S.quotes.trendSort === x[0]) + '" type="button">' + x[1] + (S.quotes.trendSort === x[0] ? (S.quotes.trendDir > 0 ? " ↑" : " ↓") : "") + "</button>";
    }).join("") + "</div></div>";
    d = d || {};
    if (d.available === false) {
      host.innerHTML = bar + '<div class="w-empty" style="min-height:200px"><strong>这一档还没有历史</strong><span>' + esc(d.note || "等夜间任务生成后再看") + "</span></div>";
      bindTrendBar(); return;
    }
    var items = (d.items || []).slice();
    var k = S.quotes.trendSort, dir = S.quotes.trendDir;
    items.sort(function (a, b) { var va = num(a[k]), vb = num(b[k]); return va === vb ? 0 : (va < vb ? -1 : 1) * dir; });
    host.innerHTML = bar + '<div class="w-trend-note">' + esc((d.date || "") + " · 通过 " + (d.passed != null ? d.passed : items.length) + " / 评估 " + (d.evaluated != null ? d.evaluated : "—") + " · " + (d.asset === "etf" ? "ETF 池" : "股票池")) + "</div>" +
      (items.length ? '<table class="w-table w-trend-table"><thead><tr><th>名称</th><th class="num">连涨</th><th class="num">累计</th></tr></thead><tbody>' +
        items.map(function (x) {
          return '<tr data-code="' + esc(x.code) + '"><td><span class="nm">' + esc(x.name) + '</span><span class="cd">' + esc(x.code) + '</span></td><td class="num">' + (x.streak != null ? x.streak + " 天" : "—") + '</td><td class="num ' + clsOf(x.streak_total) + '">' + (x.streak_total == null ? "—" : W.fmt.pct(x.streak_total)) + "</td></tr>";
        }).join("") + "</tbody></table>" : '<div class="w-empty" style="min-height:200px">今天没有同时满足条件的 ETF</div>');
    bindTrendBar();
    $$("#q-list tr[data-code]").forEach(function (tr) {
      tr.addEventListener("click", function () { S.quotes.sel = tr.dataset.code; toast("切换到「关注」查看这只的 K 线"); setWatchTab("feed"); });
    });
  }

  function bindTrendBar() {
    $$("#trend-days button").forEach(function (b) {
      b.addEventListener("click", function () { S.quotes.trendDays = Number(b.dataset.days) || 5; S.quotes.trend = null; loadTrend(); });
    });
    $$("#trend-sort button").forEach(function (b) {
      b.addEventListener("click", function () {
        var k = b.dataset.ts;
        if (S.quotes.trendSort === k) S.quotes.trendDir = -S.quotes.trendDir; else { S.quotes.trendSort = k; S.quotes.trendDir = -1; }
        renderTrend(S.quotes.trend);
      });
    });
  }

  function renderWatch() {
    var rows = orderedRows();
    $("#q-count").textContent = qRows.filter(function (r) { return r.bucket !== "hold"; }).length + " 只";
    var host = $("#q-list");
    if (!rows.length) {
      host.innerHTML = '<div class="w-empty"><strong>没有匹配的自选</strong><span>清空搜索或换一个筛选试试</span></div>';
      return;
    }
    host.innerHTML = '<table class="w-table w-watch-table"><thead><tr>' +
      '<th data-sort="code">代码<span class="ar">' + (S.quotes.sort === "code" ? (S.quotes.dir > 0 ? "↑" : "↓") : "") + "</th>" +
      '<th>名称</th><th class="num" data-sort="price">价格<span class="ar">' + (S.quotes.sort === "price" ? (S.quotes.dir > 0 ? "↑" : "↓") : "") + "</th>" +
      '<th class="num" data-sort="pct">涨跌<span class="ar">' + (S.quotes.sort === "pct" ? (S.quotes.dir > 0 ? "↑" : "↓") : "") + "</th></tr></thead><tbody>" +
      rows.map(function (r) {
        return '<tr data-code="' + esc(r.code) + '" aria-selected="' + (S.quotes.sel === r.code) + '" draggable="true">' +
          '<td class="muted">' + esc(r.code) + "</td>" +
          "<td>" + esc(r.name) + "</td>" +
          '<td class="num">' + W.fmt.price(r.price) + "</td>" +
          '<td class="num ' + (num(r.pct) > 0 ? "w-up" : num(r.pct) < 0 ? "w-down" : "w-flat") + '">' + W.fmt.pct(r.pct) + "</td></tr>";
      }).join("") + "</tbody></table>";
    $$("tbody tr", host).forEach(function (tr) {
      tr.addEventListener("click", function () {
        S.quotes.sel = tr.dataset.code;
        $$("tbody tr", host).forEach(function (x) { x.setAttribute("aria-selected", String(x === tr)); });
        loadDetail(tr.dataset.code);
      });
      tr.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        var r = qRows.filter(function (x) { return x.code === tr.dataset.code; })[0];
        openMenu(e.clientX, e.clientY, [
          { label: "复制代码 " + r.code, run: function () { copy(r.code); } },
          { label: "复制名称 " + r.name, run: function () { copy(r.name); } },
          "-",
          { label: "置顶到最前", run: function () { toTop(r.code); } }
        ], "自选行");
      });
      tr.addEventListener("dragstart", function (e) {
        e.dataTransfer.setData("text/plain", tr.dataset.code);
        tr.style.opacity = ".55";
      });
      tr.addEventListener("dragend", function () { tr.style.opacity = ""; $$("tbody tr", host).forEach(function (x) { x.style.borderTop = ""; }); });
      tr.addEventListener("dragover", function (e) {
        e.preventDefault();
        $$("tbody tr", host).forEach(function (x) { x.style.borderTop = ""; });
        tr.style.borderTop = "2px solid var(--w-accent)";
      });
      tr.addEventListener("drop", function (e) {
        e.preventDefault();
        var from = e.dataTransfer.getData("text/plain");
        if (!from || from === tr.dataset.code) return;
        if (S.quotes.filter !== "all" || (S.quotes.q || "").trim()) { toast("筛选/搜索时不能拖拽排序，先清空筛选"); return; }
        var codes = fullWatchCodes().filter(function (c) { return c !== from; });
        var at = codes.indexOf(tr.dataset.code);
        codes.splice(at, 0, from);
        S.quotes.order = codes; write("web:order", codes);
        S.quotes.sort = null; // 切手动顺序，否则默认涨幅排序把拖拽盖掉
        renderWatch();
        toast("顺序已调整（本地）");
      });
    });
    $$("th[data-sort]", host).forEach(function (th) {
      th.addEventListener("click", function () {
        var k = th.dataset.sort;
        if (S.quotes.sort === k) S.quotes.dir = -S.quotes.dir; else { S.quotes.sort = k; S.quotes.dir = k === "code" ? 1 : -1; }
        renderWatch();
      });
    });
  }

  function fullWatchCodes() {
    var order = S.quotes.order || [];
    var codes = qRows.filter(function (r) { return r.bucket !== "hold"; }).map(function (r) { return r.code; });
    codes.sort(function (a, b) {
      var ia = order.indexOf(a), ib = order.indexOf(b);
      if (ia < 0 && ib < 0) return 0; if (ia < 0) return 1; if (ib < 0) return -1; return ia - ib;
    });
    return codes;
  }
  function toTop(code) {
    var codes = fullWatchCodes().filter(function (c) { return c !== code; });
    codes.unshift(code);
    S.quotes.order = codes; write("web:order", codes);
    S.quotes.sort = null;
    renderWatch(); toast("已置顶");
  }

  function copy(txt) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) { toast("复制失败，请手动复制：" + txt); return; }
    navigator.clipboard.writeText(txt).then(function () { toast("已复制：" + txt); },
      function () { toast("复制失败，请手动复制：" + txt); });
  }

  function loadExtra(q) {
    q = q || {};
    var code = q.code;
    var fail = function () { return null; };
    if (isFundQuote(q)) {
      return Promise.all([
        W.api.get("fund/" + encodeURIComponent(code), { ttl: 300000 }).catch(fail),
        W.api.get("fund/" + encodeURIComponent(code) + "/news?limit=24", { ttl: 120000 }).catch(fail)
      ]).then(function (r) { return { kind: "fund", fund: r[0], news: r[1] }; });
    }
    if (isEtfQuote(q)) {
      return Promise.all([
        W.api.get("etf/perf/" + encodeURIComponent(code), { ttl: 300000 }).catch(fail),
        W.api.get("etf/holdings/" + encodeURIComponent(code), { ttl: 600000 }).catch(fail),
        W.api.get("etf/news/" + encodeURIComponent(code) + "?hours=72", { ttl: 120000 }).catch(fail)
      ]).then(function (r) { return { kind: "etf", perf: r[0], holdings: r[1], news: r[2] }; });
    }
    return Promise.all([
      W.api.get("stocks/" + encodeURIComponent(code) + "/live-news?hours=24", { ttl: 120000 }).catch(fail),
      W.api.get("wind/fundamentals?code=" + encodeURIComponent(code), { ttl: 300000 }).catch(fail),
      W.api.get("chip/" + encodeURIComponent(code) + "?days=120", { ttl: 300000 }).catch(fail)
    ]).then(function (r) { return { kind: "stock", news: r[0], wind: r[1], chip: r[2] }; });
  }

  function loadDetail(code) {
    if (!code) return Promise.resolve();
    var seq = S.quotes.detailSeq = (S.quotes.detailSeq || 0) + 1;
    var period = S.klineWatch.period;
    return Promise.all([
      W.api.get("quote/" + encodeURIComponent(code), { ttl: 2000 }),
      W.api.get("kline/" + encodeURIComponent(code) + "?period=" + period + "&limit=160&ind=" + (period === "min" ? 0 : 1), { ttl: 20000 }),
      W.api.get("fundflow/" + encodeURIComponent(code), { ttl: 30000 })
    ]).then(function (r) {
      if (seq !== S.quotes.detailSeq) return;
      var q0 = r[0] || {};
      return loadExtra(q0).then(function (ex) {
      if (seq !== S.quotes.detailSeq) return;
      renderHead(q0, code);
      S.klineWatch.items = normalizeK(r[1]);
      S.klineWatch.code = code;
      S.klineWatch.candle = !isFundQuote(q0);
      drawChart();
      renderSide(q0, r[2], ex);
      var d0 = r[0] || {}, kl = r[1] || {};
      if ($("#q-strip")) $("#q-strip").innerHTML =
        '<div><span>开盘</span><b>' + W.fmt.price(d0.open) + '</b></div>' +
        '<div><span>最高</span><b class="w-up">' + W.fmt.price(d0.high) + '</b></div>' +
        '<div><span>最低</span><b class="w-down">' + W.fmt.price(d0.low) + '</b></div>' +
        '<div><span>成交额</span><b>' + W.fmt.money(d0.amount) + '</b></div>' +
        '<div><span>换手</span><b>' + (num(d0.turnover) ? num(d0.turnover).toFixed(2) + "%" : "—") + '</b></div>' +
        '<div class="src">' + (kl.source === "fixture" ? "本地样例数据" : "数据源 " + (kl.source || "—")) + (kl.stale ? " · 可能延迟" : "") + '</div>';
      if ($("#q-foot")) $("#q-foot").innerHTML = '<span>' + (kl.source === "fixture" ? "本地样例数据" : "数据源 " + (kl.source || "—") ) + ' · ' + (kl.stale ? "可能延迟" : "已更新") + '</span><span>F 全屏 · Esc 退出</span>';
      });
    }).catch(function () {});
  }

  function normalizeK(res) {
    var items = (res && res.items) || [];
    return items.map(function (x) {
      return {
        d: String(x.date || x.d || x.day || x.t || ""),
        o: num(x.open != null ? x.open : x.o),
        h: num(x.high != null ? x.high : x.h),
        l: num(x.low != null ? x.low : x.l),
        c: num(x.close != null ? x.close : x.c),
        v: num(x.volume != null ? x.volume : (x.v != null ? x.v : x.vol))
      };
    }).filter(function (x) { return x.c > 0; });
  }

  function renderHead(q, code) {
    q = q || {};
    var pct = num(q.pct);
    $("#q-head").innerHTML =
      '<span class="nm">' + esc(q.name || code) + '</span><span class="cd">' + esc(code) + "</span>" +
      '<span class="px ' + (pct > 0 ? "w-up" : pct < 0 ? "w-down" : "") + '">' + W.fmt.price(q.price) + "</span>" +
      '<span class="chg ' + (pct > 0 ? "w-up" : pct < 0 ? "w-down" : "w-flat") + '">' + W.fmt.pct(q.pct) + "</span>" +
      '<div class="w-chart-tools"><div class="w-seg" role="group" aria-label="周期">' +
      [["min", "分时"], ["day", "日"], ["week", "周"], ["month", "月"]].map(function (p) {
        return '<button type="button" data-p="' + p[0] + '" aria-pressed="' + (S.klineWatch.period === p[0]) + '">' + p[1] + "</button>";
      }).join("") + "</div>" +
      '<button type="button" class="w-btn w-sidebtn" data-act="side" aria-label="盘口与资金">盘口</button></div>';
    var sb = $("#q-head .w-sidebtn");
    if (sb) sb.addEventListener("click", function () {
      var side = $("#q-side"), on = side.dataset.open === "true";
      side.dataset.open = String(!on);
      sb.setAttribute("aria-pressed", String(!on));
    });
    $$("#q-head .w-seg button").forEach(function (b) {
      b.addEventListener("click", function () {
        if (S.klineWatch.period === b.dataset.p) return;
        S.klineWatch.period = b.dataset.p;
        $$("#q-head .w-seg button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        loadDetail(S.quotes.sel);
      });
    });
  }

  function sidePct(v, digits) {
    var n = Number(v);
    if (v === null || v === undefined || v === "" || !Number.isFinite(n)) return "—";
    return (n > 0 ? "+" : "") + n.toFixed(digits == null ? 2 : digits) + "%";
  }
  function isFundQuote(q) { return (q && q.source === "fund_nav") || (q && q.kind === "fund"); }
  function isEtfQuote(q) { return /^(?:15|16|51|56|58)\d{4}$/.test(String((q && q.code) || "")); }

  function sideOverviewHtml(q, flow, ex) {
    var fund = isFundQuote(q);
    var rows = fund ? [
      ["净值日期", q.time || "—"], ["累计净值", ex && ex.fund && ex.fund.accnav != null ? Number(ex.fund.accnav).toFixed(4) : "—"],
      ["日增长率", sidePct(q.pct)], ["申购状态", (ex && ex.fund && ex.fund.sgzt) || "—"],
      ["基金规模", ex && ex.fund && ex.fund.scale != null ? Number(ex.fund.scale).toFixed(2) + " 亿" : "—"]
    ] : [
      ["今开", W.fmt.price(q.open)], ["昨收", W.fmt.price(q.prev_close)],
      ["最高", W.fmt.price(q.high)], ["最低", W.fmt.price(q.low)],
      ["成交额", W.fmt.money(q.amount)], ["换手", (q.turnover_rate != null ? num(q.turnover_rate).toFixed(2) : "—") + "%"],
      ["量比", q.vol_ratio != null ? num(q.vol_ratio).toFixed(2) : "—"], ["市盈率", q.pe != null ? num(q.pe).toFixed(1) : "—"],
      ["流通市值", q.float_cap != null ? num(q.float_cap).toFixed(0) + "亿" : "—"], ["总市值", q.total_cap != null ? num(q.total_cap).toFixed(0) + "亿" : "—"]
    ];
    var items = (flow && flow.items) || [];
    var last5 = items.slice(-5).reverse();
    var mx = 1; last5.forEach(function (y) { mx = Math.max(mx, Math.abs(num(y.main))); });
    // B-26 前端接线：东财兜底 total=null（无总净额口径），显示 — 不拿主力冒充
    var todayTotal = flow && flow.today ? flow.today.total : null;
    var totalTxt = todayTotal == null || isNaN(Number(todayTotal)) ? "—" : (Number(todayTotal) / 1e4).toFixed(1) + "亿";
    return '<section class="w-panel"><div class="w-panel-head"><h3>概览</h3><span class="w-sub">' + esc(q.source || "—") + '</span></div><div class="w-kv">' +
      rows.map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</div></section>" +
      (fund ? "" : '<section class="w-panel"><div class="w-panel-head"><h3>资金流</h3><span class="w-sub">近 5 日主力 · 今日总净额 ' + totalTxt + '</span></div>' +
      '<div class="w-flow-rows">' + (last5.length ? last5.map(function (x) {
        var hasMain = x.main != null && !isNaN(Number(x.main));
        var main = hasMain ? Number(x.main) : 0;
        var w = Math.abs(main) / mx * 100;
        var up = main >= 0;
        return '<div class="w-flow-row"><span class="d">' + esc(String(x.date || "").slice(5)) + '</span>' +
          '<span class="bar"><i style="' + (up ? "left:0;" : "right:0;") + "width:" + w.toFixed(0) + "%;background:" + (up ? "var(--w-up)" : "var(--w-down)") + '"></i></span>' +
          '<span class="v ' + (hasMain ? (up ? "w-up" : "w-down") : "") + '">' + (hasMain ? (main / 1e4).toFixed(1) + "亿" : "—") + "</span></div>";
      }).join("") : '<div class="w-empty" style="min-height:80px">暂无资金流数据</div>') + "</div></section>") +
      (fund ? "" : (function () {
        var pc = num(q.prev_close), hi = num(q.high), lo = num(q.low), px = num(q.price);
        var amp = pc ? (hi - lo) / pc * 100 : null;
        var pos = (hi - lo) ? (px - lo) / (hi - lo) * 100 : null;
        var vsOpen = q.open ? (px - num(q.open)) / num(q.open) * 100 : null;
        var vsPrev = pc ? (px - pc) / pc * 100 : null;
        return '<section class="w-panel"><div class="w-panel-head"><h3>日内结构</h3><span class="w-sub">区间位置</span></div>' +
          '<div class="w-kv"><div><dt>振幅</dt><dd>' + (amp == null ? "—" : amp.toFixed(2) + "%") + '</dd></div>' +
          '<div><dt>区间位置</dt><dd>' + (pos == null ? "—" : pos.toFixed(0) + "%") + '</dd></div>' +
          '<div><dt>较开盘</dt><dd class="' + (vsOpen > 0 ? "w-up" : vsOpen < 0 ? "w-down" : "") + '">' + (vsOpen == null ? "—" : sidePct(vsOpen)) + '</dd></div>' +
          '<div><dt>较昨收</dt><dd class="' + (vsPrev > 0 ? "w-up" : vsPrev < 0 ? "w-down" : "") + '">' + (vsPrev == null ? "—" : sidePct(vsPrev)) + '</dd></div>' +
          '<div><dt>距最高</dt><dd>' + (hi ? "-" + ((hi - px) / hi * 100).toFixed(2) + "%" : "—") + '</dd></div>' +
          '<div><dt>距最低</dt><dd>' + (px ? "+" + ((px - lo) / px * 100).toFixed(2) + "%" : "—") + '</dd></div></div>' +
          '<div class="w-pos"><i style="left:' + (pos == null ? 50 : Math.max(0, Math.min(100, pos))) + '%"></i></div>' +
          '<div class="w-pos-cap"><span>' + esc(W.fmt.price(q.low)) + '</span><span>日内区间</span><span>' + esc(W.fmt.price(q.high)) + '</span></div></section>';
      })());
  }

  function sideFileHtml(q, ex) {
    ex = ex || {};
    var box = function (title, rows) {
      return '<section class="w-panel"><div class="w-panel-head"><h3>' + title + '</h3></div><div class="w-kv">' +
        rows.map(function (r) { return "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</div></section>";
    };
    if (ex.fund) {
      var f = ex.fund;
      var periods = (f.periods || []).map(function (p) {
        var v = Number(p.syl);
        return '<div class="w-perf-cell"><span>' + esc(p.label || "") + '</span><b class="' + (v > 0 ? "w-up" : v < 0 ? "w-down" : "") + '">' + esc(sidePct(p.syl)) + '</b>' +
          '<i>' + (p.rank != null ? "同类 " + Number(p.rank).toFixed(0) + "%" : "") + '</i></div>';
      }).join("");
      return box("档案", [["基金类型", f.ftype || "—"], ["基金经理", f.manager || "—"], ["基金公司", f.company || "—"],
        ["成立日", f.found || "—"], ["风险等级", f.risk ? "R" + f.risk : "—"], ["申购状态", f.sgzt || "—"],
        ["赎回状态", f.shzt || "—"], ["最新规模", f.scale != null ? Number(f.scale).toFixed(2) + " 亿" : "—"]]) +
        '<section class="w-panel"><div class="w-panel-head"><h3>阶段涨幅</h3><span class="w-sub">同类排名百分位</span></div><div class="w-perfs">' + (periods || '<div class="w-empty" style="min-height:60px">暂无阶段数据</div>') + "</div></section>";
    }
    if (ex.perf) {
      var p = ex.perf, y = p.ytd || {}, s = p.since || {};
      var holds = (ex.holdings && (ex.holdings.stocks || []).length) ? ex.holdings.stocks : ((ex.holdings && ex.holdings.bonds) || []);
      return box("ETF 档案", [["统计截止", p.as_of || "—"], ["成立日", p.inception || "—"],
        ["今年以来", sidePct(y.return)], ["成立以来", sidePct(s.return)],
        ["今年以来最大回撤", sidePct(y.max_drawdown)], ["成立以来最大回撤", sidePct(s.max_drawdown)],
        ["今年以来波动率", y.volatility != null ? Number(y.volatility).toFixed(2) + "%" : "—"]]) +
        '<section class="w-panel"><div class="w-panel-head"><h3>持仓 · 权重</h3><span class="w-sub">' + esc((ex.holdings && ex.holdings.report_date) || "") + '</span></div>' +
        '<div class="w-holdrows">' + (holds.length ? holds.map(function (h, i) {
          return '<div class="w-holdrow"><span class="r">' + (i + 1) + '</span><span class="nm">' + esc(h.name || h.code || "") + '<i>' + esc(h.code || "") + '</i></span><b>' + (h.weight != null ? Number(h.weight).toFixed(2) + "%" : "—") + '</b></div>';
        }).join("") : '<div class="w-empty" style="min-height:60px">暂无持仓披露</div>') + "</div></section>";
    }
    var wind = ex.wind;
    if (wind && wind.ok && wind.trend && (wind.trend.series || []).length) {
      var series = wind.trend.series.slice().sort(function (a, b) {
        var key = function (p) {
          var m = String(p || "").match(/^Q([1-4])\s*FY(\d{4})$/) || String(p || "").match(/^(\d{4})Q([1-4])$/);
          if (!m) return 0;
          return String(p).charAt(0) === "Q" ? Number(m[2]) * 10 + Number(m[1]) : Number(m[1]) * 10 + Number(m[2]);
        };
        return key(b.period) - key(a.period);
      });
      var pct1 = function (v) { var n = Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return isNaN(n) ? "" : "(" + (n >= 0 ? "+" : "") + n.toFixed(1) + "%)"; };
      var money = function (v) {
        var raw = String(v == null ? "" : v).replace(/元$/, "");
        var m = raw.match(/^(-?[\d.]+)(.*)$/);
        return m ? Number(m[1]).toFixed(1) + esc(m[2] || "") : esc(raw);
      };
      var period = function (v) { var m = String(v || "").match(/^Q(\d)\s*FY(\d{4})$/); return m ? m[2] + "Q" + m[1] : String(v || "—"); };
      return '<section class="w-panel"><div class="w-panel-head"><h3>财务 · 多期</h3><span class="w-sub">Wind 财务</span></div><div class="w-finrows">' +
        series.slice(0, 8).map(function (it) {
          return '<div class="w-finrow"><b>' + esc(period(it.period)) + '</b><span>营收 <i>' + (it.rev ? money(it.rev) + '<em>' + pct1(it.rev_yoy) + '</em>' : "—") + '</i></span>' +
            '<span>净利 <i>' + (it.np ? money(it.np) + '<em>' + pct1(it.np_yoy) + '</em>' : "—") + '</i></span>' +
            '<span>ROE <i>' + (it.roe != null ? Number(String(it.roe).replace(/[^0-9.\-]/g, "")).toFixed(1) + "%" : "—") + '</i></span></div>';
        }).join("") + "</div></section>";
    }
    return '<section class="w-panel"><div class="w-panel-head"><h3>档案</h3></div><div class="w-empty" style="min-height:120px"><strong>暂无档案数据</strong><span>该标的暂未接入财务档案</span></div></section>';
  }

  /* 筹码分布：HD 版 chip/{code} 的网页直出，价格轴 + 权重横向条 */
  function sideChipHtml(q, ex) {
    var d = ex && ex.chip;
    if (!d || !d.ok || !(d.bars || []).length) {
      return '<section class="w-panel"><div class="w-panel-head"><h3>筹码分布</h3><span class="w-sub">近 120 日</span></div><div class="w-empty" style="min-height:120px"><strong>暂无筹码数据</strong><span>该标的没有可用的成本分布</span></div></section>';
    }
    var bars = d.bars, lo = Math.min.apply(null, bars.map(function (x) { return num(x.p); })), hi = Math.max.apply(null, bars.map(function (x) { return num(x.p); }));
    lo = Math.min(lo, num(d.low90, lo), num(d.current, lo));
    hi = Math.max(hi, num(d.high90, hi), num(d.current, hi));
    if (hi <= lo) hi = lo + 1;
    var bins = 80, agg = [];
    for (var i = 0; i < bins; i++) agg.push(0);
    bars.forEach(function (x) { var k = Math.max(0, Math.min(bins - 1, Math.floor((num(x.p) - lo) / (hi - lo) * bins))); agg[k] += num(x.w); });
    var mx = Math.max.apply(null, agg) || 1;
    var vw = 260, vh = 176, left = 4, right = 42, top = 8, bottom = 18, iw = vw - left - right, ih = vh - top - bottom;
    var bw = iw * 0.88;
    var rows = agg.map(function (w, i) {
      var y = top + ih - (i + 1) * ih / bins;
      var ww = w / mx * bw;
      return '<rect x="' + left + '" y="' + y.toFixed(1) + '" width="' + Math.max(0.5, ww).toFixed(1) + '" height="' + Math.max(1.2, ih / bins - 0.6).toFixed(1) + '" fill="var(--w-accent)" opacity="' + (0.25 + 0.55 * (w / mx)).toFixed(2) + '"/>';
    }).join("");
    var curY = top + ih - (num(d.current) - lo) / (hi - lo) * ih;
    var cur = Number.isFinite(curY) && curY >= top && curY <= top + ih
      ? '<line x1="' + left + '" y1="' + curY.toFixed(1) + '" x2="' + (left + iw) + '" y2="' + curY.toFixed(1) + '" stroke="var(--w-text)" stroke-width="1" stroke-dasharray="4 4" opacity=".65"/>' +
        '<text x="' + (left + iw + 3) + '" y="' + (curY + 4).toFixed(1) + '" fill="var(--w-text-2)" font-size="10">' + num(d.current).toFixed(2) + '</text>'
      : "";
    var summary = '<div class="w-chip-sum">' +
      '<div><span>获利比例</span><b>' + (d.profit_ratio != null ? Number(d.profit_ratio).toFixed(1) + "%" : "—") + '</b></div>' +
      '<div><span>平均成本</span><b>' + (d.avg_cost != null ? Number(d.avg_cost).toFixed(2) : "—") + '</b></div>' +
      '<div><span>90% 区间</span><b>' + (d.low90 != null ? Number(d.low90).toFixed(2) : "—") + " – " + (d.high90 != null ? Number(d.high90).toFixed(2) : "—") + '</b></div></div>';
    return '<section class="w-panel"><div class="w-panel-head"><h3>筹码分布</h3><span class="w-sub">近 ' + num(d.days, 120) + ' 日 · 估算</span></div>' +
      summary + '<div class="w-chipsvg"><svg viewBox="0 0 ' + vw + " " + vh + '" role="img" aria-label="筹码成本分布">' + rows +
      '<line x1="' + left + '" y1="' + top + '" x2="' + left + '" y2="' + (top + ih) + '" stroke="var(--w-line)" stroke-width="1"/>' + cur +
      '<text x="' + left + '" y="' + (top + ih + 13) + '" fill="var(--w-chart-axis)" font-size="10">' + lo.toFixed(0) + '</text>' +
      '<text x="' + (left + iw - 28) + '" y="' + (top + ih + 13) + '" fill="var(--w-chart-axis)" font-size="10">' + hi.toFixed(0) + '</text></svg></div>' +
      '<div class="w-chip-note">' + esc((d.note || "按成交量估算的成本分布，仅供参考") + " · 现价 " + (d.current != null ? Number(d.current).toFixed(2) : "—")) + '</div></section>';
  }

  function sideNewsHtml(ex) {
    ex = ex || {};
    var items = (ex.news && ex.news.items) || [];
    var based = (ex.news && ex.news.based_on) || [];
    return '<section class="w-panel"><div class="w-panel-head"><h3>最新消息</h3><span class="w-sub">' + items.length + ' 条</span></div>' +
      (based.length ? '<div class="w-baseline">' + based.slice(0, 8).map(function (b) { return '<span>' + esc(b.name || b.code) + (b.weight != null ? " " + Number(b.weight).toFixed(1) + "%" : "") + '</span>'; }).join("") + "</div>" : "") +
      '<div class="w-newslist">' + (items.length ? items.map(function (n) {
        var su = safeUrl(n.url); return '<a class="w-newrow" href="' + esc(su || "#") + '"' + (su ? ' target="_blank" rel="noopener"' : "") + '><b>' + esc(n.title || "") + '</b><span><em>' + esc(String(n.time || "").slice(5, 16)) + '</em>' + esc(n.name || "") + '</span></a>';
      }).join("") : '<div class="w-empty" style="min-height:100px"><strong>暂无消息</strong><span>近 24 小时没有相关新闻</span></div>') + "</div></section>";
  }

  function renderSide(q, flow, ex) {
    q = q || {};
    var tabs = [["overview", "概览"], ["file", "档案"], ["news", "新闻"]];
    if (!isFundQuote(q) && !isEtfQuote(q)) tabs.push(["chip", "筹码"]);
    var dt = S.quotes.dtab || "overview";
    if (!tabs.some(function (x) { return x[0] === dt; })) dt = "overview";
    var body = dt === "file" ? sideFileHtml(q, ex) : dt === "news" ? sideNewsHtml(ex) : dt === "chip" ? sideChipHtml(q, ex) : sideOverviewHtml(q, flow, ex);
    $("#q-side").innerHTML =
      '<button type="button" class="w-sideclose" id="q-sidex" aria-label="关闭盘口">✕</button>' +
      '<div class="w-dtabs" id="q-dtabs" role="tablist">' + tabs.map(function (t) {
        return '<button data-dt="' + t[0] + '" aria-pressed="' + (dt === t[0]) + '" type="button">' + t[1] + "</button>";
      }).join("") + '</div>' +
      '<div class="w-sidebody">' + body + "</div>";
    $$("#q-dtabs button").forEach(function (b) {
      b.addEventListener("click", function () {
        S.quotes.dtab = b.dataset.dt;
        renderSide(q, flow, ex);
      });
    });
  }

  /* ---- K 线 SVG ---- */
  function drawChart(root) {
    root = root || "q";
    var svg = $("#" + root + "-chart"), wrap = $("#" + root + "-wrap");
    if (!svg || !wrap) return;
    var wpx = wrap.clientWidth || 600, hpx = wrap.clientHeight || 380;
    svg.setAttribute("viewBox", "0 0 " + wpx + " " + hpx);
    var KL = root === "h" ? S.klineHold : S.klineWatch;
    var items = KL.items;
    var candle = KL.candle && KL.period !== "min" && !KL.fundSeries;
    if (!items.length) {
      svg.innerHTML = '<text x="' + (wpx / 2) + '" y="' + (hpx / 2) + '" text-anchor="middle" fill="var(--w-text-3)" font-size="12">该周期暂无 K 线数据（本地库为空时属正常）</text>';
      svg.dataset.n = "0";
      return;
    }
    var pl = 8, pr = 56, pt = 14, pb = 22;
    var hasVol = items.some(function (x) { return num(x.v) > 0; });
    var volH = hasVol ? Math.min(88, Math.max(42, hpx * 0.14)) : 0;
    var iw = wpx - pl - pr, ih = hpx - pt - pb - (hasVol ? volH + 10 : 0);
    var hi = Math.max.apply(null, items.map(function (x) { return x.h || x.c; }));
    var lo = Math.min.apply(null, items.map(function (x) { return x.l || x.c; }));
    if (hi === lo) { hi += 1; lo -= 1; }
    var X = function (i) { return pl + (items.length <= 1 ? iw / 2 : i * iw / (items.length - 1)); };
    var Y = function (v) { return pt + ih - (v - lo) / (hi - lo) * ih; };

    var grid = "", k;
    for (k = 0; k <= 4; k++) {
      var gy = pt + ih * k / 4, gv = hi - (hi - lo) * k / 4;
      grid += '<line x1="' + pl + '" y1="' + gy + '" x2="' + (pl + iw) + '" y2="' + gy + '" stroke="var(--w-line)" stroke-width="1"/>';
      grid += '<text x="' + (pl + iw + 6) + '" y="' + (gy + 4) + '" fill="var(--w-chart-axis)" font-size="11" font-family="SF Mono,monospace">' + gv.toFixed(2) + "</text>";
    }
    var xs = 4, labelY = hasVol ? hpx - 6 : pt + ih + 14;
    for (k = 0; k <= xs; k++) {
      var idx = Math.round((items.length - 1) * k / xs);
      var gx = X(idx);
      grid += '<line x1="' + gx + '" y1="' + pt + '" x2="' + gx + '" y2="' + (pt + ih) + '" stroke="var(--w-line)" stroke-width="1" stroke-dasharray="2 4"/>';
      grid += '<text x="' + Math.min(gx + 3, pl + iw - 30) + '" y="' + labelY + '" fill="var(--w-chart-axis)" font-size="11">' + esc(String(items[idx].d).slice(5)) + "</text>";
    }

    var body = "", last = items[items.length - 1].c, first = items[0].c;
    var tone = last >= first ? "var(--w-up)" : "var(--w-down)";
    if (candle) {
      var bw = Math.max(1.4, Math.min(9, iw / items.length * 0.72));
      body = items.map(function (x, i) {
        var up = num(x.c) >= num(x.o);
        var col = up ? "var(--w-up)" : "var(--w-down)";
        return '<line x1="' + X(i) + '" y1="' + Y(x.h) + '" x2="' + X(i) + '" y2="' + Y(x.l) + '" stroke="' + col + '" stroke-width="1"/>' +
          '<rect x="' + (X(i) - bw / 2) + '" y="' + Math.min(Y(x.o), Y(x.c)) + '" width="' + bw + '" height="' + Math.max(1, Math.abs(Y(x.o) - Y(x.c))) + '" fill="' + col + '"/>';
      }).join("");
    } else {
      var line = "M" + items.map(function (x, i) { return X(i) + " " + Y(x.c); }).join(" L");
      body = '<path d="' + line + '" fill="none" stroke="' + tone + '" stroke-width="1.6" stroke-linejoin="round"/>' +
        '<circle cx="' + X(items.length - 1) + '" cy="' + Y(last) + '" r="3" fill="' + tone + '"/>';
      /* 分时均价：按每分钟成交量加权累计，HD 的分时图同一条口径 */
      if (KL.period === "min") {
        var pv = 0, vv = 0, am = [], hasAvg = false;
        items.forEach(function (x, i) {
          var v = num(x.v);
          if (v > 0) { pv += num(x.c) * v; vv += v; hasAvg = true; am.push(pv / vv); }
          else am.push(am.length ? am[am.length - 1] : num(x.c));
        });
        if (hasAvg) {
          var avgD = "M" + am.map(function (v, i) { return X(i) + " " + Y(v); }).join(" L");
          body += '<path d="' + avgD + '" fill="none" stroke="#d9a300" stroke-width="1.1" opacity=".9"/>';
          KL.avg = am[am.length - 1];
        } else KL.avg = null;
      }
    }

    if (candle) {
      [5, 10, 20].forEach(function (n, oi) {
        var cols = ["var(--w-accent)", "#d9a300", "#7f8cff"];
        var pts = [], started = false, d = "";
        items.forEach(function (x, i) {
          if (i < n - 1) return;
          var sum = 0;
          for (var j = i - n + 1; j <= i; j++) sum += num(items[j].c);
          var v = sum / n;
          if (!started) { started = true; d += "M" + X(i) + " " + Y(v); }
          else d += " L" + X(i) + " " + Y(v);
        });
        if (d) body += '<path d="' + d + '" fill="none" stroke="' + cols[oi] + '" stroke-width="1" opacity="0.9"/>';
      });
    }

    if (hasVol) {
      var vmax = Math.max.apply(null, items.map(function (x) { return num(x.v); })) || 1;
      var vb = Math.max(1, Math.min(8, iw / items.length * 0.8)), vtop = pt + ih + 10, vbot = hpx - pb;
      body += items.map(function (x, i) {
        var v = num(x.v), h = v / vmax * (vbot - vtop);
        if (h <= 0) return "";
        var up = candle ? num(x.c) >= num(x.o) : num(x.c) >= (i ? num(items[i - 1].c) : num(x.c));
        return '<rect x="' + (X(i) - vb / 2) + '" y="' + (vbot - h) + '" width="' + vb + '" height="' + h + '" fill="' + (up ? "var(--w-up)" : "var(--w-down)") + '" opacity="0.35"/>';
      }).join("");
      body += '<text x="' + (pl + iw + 6) + '" y="' + (vtop + 10) + '" fill="var(--w-chart-axis)" font-size="10">量</text>';
    }

    svg.innerHTML = grid + body +
      '<line id="' + root + '-cross" x1="0" y1="' + pt + '" x2="0" y2="' + (pt + ih) + '" stroke="var(--w-line-strong)" stroke-width="1" opacity="0"/>' +
      '<rect id="' + root + '-hit" x="' + pl + '" y="' + pt + '" width="' + iw + '" height="' + (hasVol ? vbot - pt : ih) + '" fill="transparent"/>';
    svg.dataset.n = String(items.length);
    if ($("#" + root + "-legend")) $("#" + root + "-legend").innerHTML = candle
      ? '<span><i style="background:var(--w-up)"></i>阳线</span><span><i style="background:var(--w-down)"></i>阴线</span><span><i style="background:var(--w-accent)"></i>MA5</span><span><i style="background:#d9a300"></i>MA10</span><span><i style="background:#7f8cff"></i>MA20</span><span id="' + root + '-range"></span>'
      : KL.period === "min"
        ? '<span><i style="background:var(--w-accent)"></i>收盘</span><span><i style="background:#d9a300"></i>均价</span><span><i style="background:var(--w-up)"></i>量</span><span id="' + root + '-range"></span>'
        : '<span><i style="background:var(--w-accent)"></i>收盘</span><span><i style="background:var(--w-up)"></i>当日涨</span><span><i style="background:var(--w-down)"></i>当日跌</span><span id="' + root + '-range"></span>';
    if (root === "h" && KL.fundSeries) {
      $("#h-legend").innerHTML = '<span><i style="background:var(--w-down)"></i>单位净值</span><span><i style="background:var(--w-accent)"></i>阶段节点</span><span>' + items.length + ' 个节点 · ' + String(items[0].d).slice(0, 10) + " → " + String(items[items.length - 1].d).slice(0, 10) + '</span>';
    }
    var range = $("#" + root + "-range");
    if (range) range.textContent = items.length + " 根 · " + String(items[0].d).slice(0, 10) + " → " + String(items[items.length - 1].d).slice(0, 10);

    var hit = $("#" + root + "-hit"), cross = $("#" + root + "-cross"), tip = $("#" + root + "-tip");
    if (!hit || !cross || !tip) return;
    hit.addEventListener("mousemove", function (e) {
      var r = svg.getBoundingClientRect();
      var mx = e.clientX - r.left;
      var i = Math.round((mx - pl) / iw * (items.length - 1));
      i = Math.max(0, Math.min(items.length - 1, i));
      var x = X(i), y = Y(items[i].c);
      cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.setAttribute("opacity", "1");
      tip.dataset.on = "true";
      tip.innerHTML = esc(items[i].d) + " · 收 " + items[i].c.toFixed(2) +
        (KL.period === "min" && KL.avg != null ? " · 均 " + num(KL.avg).toFixed(2) : "") +
        " · 量 " + (items[i].v ? (items[i].v / 1e4).toFixed(1) + "万" : "—");
      tip.style.left = x + "px";
      tip.style.top = (y - 10) + "px";
    });
    hit.addEventListener("mouseleave", function () { cross.setAttribute("opacity", "0"); tip.dataset.on = "false"; });
  }

  var chartObs = window.ResizeObserver ? new ResizeObserver(function () { if (S.view === "quotes") { drawChart(); if (S.quotes.mode === "hold") drawChart("h"); } }) : null;

  /* ---------------- 工作 ---------------- */
  function ensureWork() { if (!S.work.data) loadWork(); }

  function loadWork() {
    var current = W.poll.guard("work");
    return W.api.get("work", { ttl: 4000 }).then(function (d) {
      if (!current()) return;   // 旧一轮响应不许盖掉新一轮的工作台数据
      S.work.data = d;
      renderWeek(); renderMonthbar(); renderTypes(); renderTasks(); renderNext(); syncFocusRun();
      if (S.work.mode === "shift") renderShift();
      if (S.work.mode === "focus") renderFocusPage();
      var tasks = d.tasks || [];
      var todayKey = bjtStamp().slice(0, 10);
      var todayN = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === todayKey; }).length;
      var todo = tasks.filter(function (t) { return !t.done && String(t.due_at || "").slice(0, 10) === todayKey; }).length;
      updateWorkSum();
      checkDueTasks();
      loadFocusDone();
    }).catch(function (e) { console.error("loadWork failed", e); });
  }

  function loadFocusDone() {
    var day = bjtStamp().slice(0, 10);
    var current = W.poll.guard("focusDone");
    return W.api.get("work/focus/done?day=" + day, { ttl: 0 }).then(function (d) {
      if (!current()) return;
      var m = {};
      ((d && d.items) || []).forEach(function (x) { if (String(x.day).slice(0, 10) === day) m[x.mode_id + "|" + x.step_idx] = 1; });
      S.work.focusDone = m;
      if (S.work.mode === "focus") renderFocusPage();
    }).catch(function () {});
  }

  function pickRoster(key) {
    var sh = (S.work.data && S.work.data.shift) || {};
    var rosters = sh.rosters || [];
    return rosters.filter(function (ro) {
      var from = String(ro.effective_from || ro.start_date || "").slice(0, 10);
      var to = String(ro.end_date || "").slice(0, 10);
      return (!from || from <= key) && (!to || to >= key);
    }).sort(function (a, b) {
      return String(b.effective_from || b.start_date || "").localeCompare(String(a.effective_from || a.start_date || ""));
    })[0];
  }

  function rosterShift(day) {
    var sh = (S.work.data && S.work.data.shift) || {};
    var types = sh.types || [], over = sh.overrides || {};
    var key = ymd(day), ro = pickRoster(key);
    if (over[key] != null) {
      var o = over[key];
      var t0 = types.filter(function (x) { return x.id === o; })[0];
      if (t0) return { id: t0.id, name: t0.name, short: t0.short, kind: t0.kind, start: t0.start, end: t0.end, rest: t0.kind === "off", ro: ro && ro.name };
      return { name: "休息", rest: true, ro: ro && ro.name };
    }
    if (!ro) return { name: "—" };
    var pat = ro.pattern || [];
    if (!pat.length) return { name: "—", ro: ro.name };
    var days = dayDiff(key, String(ro.start_date || "").slice(0, 10));
    if (days == null) return { name: "—" };
    var idx = ((days % pat.length) + pat.length) % pat.length;
    var sid = pat[idx];
    if (!sid) return { name: "休息", rest: true, ro: ro.name };
    var t = types.filter(function (x) { return x.id === sid; })[0];
    return t ? { id: t.id, name: t.name, short: t.short, kind: t.kind, start: t.start, end: t.end, rest: t.kind === "off", ro: ro.name } : { name: "—" };
  }

  function shiftSpanName(days) {
    var names = {}, order = [], unassigned = 0, rest = 0;
    days.forEach(function (d) {
      var sf = rosterShift(d) || {};
      if (sf.rest) { rest++; return; }
      if (!sf.name || sf.name === "—") { unassigned++; return; }
      if (!names[sf.name]) { names[sf.name] = 0; order.push(sf.name); }
      names[sf.name]++;
    });
    if (!order.length) return { name: "", mixed: false, unassigned: unassigned, rest: rest };
    if (order.length === 1) return { name: order[0], mixed: false, unassigned: unassigned, rest: rest };
    var ro = pickRoster(ymd(days[days.length - 1]));
    return { name: ro ? ro.name : "混合班次", mixed: true, unassigned: unassigned, rest: rest };
  }

  /* 轻点 = 选那天；按住 480ms = 看/改那天的班次（与手机版同一套手势） */
  function bindHold(host, sel, onTap, onHold) {
    if (!host || host.dataset.holdbound) return;
    host.dataset.holdbound = "1";
    var timer = null, fired = false, downKey = "";
    host.addEventListener("pointerdown", function (e) {
      var el = e.target.closest && e.target.closest(sel);
      if (!el || !el.dataset.day) return;
      downKey = el.dataset.day; fired = false;
      clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null; fired = true;
        if (onHold) onHold(downKey, el);
      }, 480);
    });
    var cancel = function () { if (timer) { clearTimeout(timer); timer = null; } };
    host.addEventListener("pointerup", cancel);
    host.addEventListener("pointercancel", cancel);
    host.addEventListener("pointerleave", cancel);
    host.addEventListener("click", function (e) {
      var el = e.target.closest && e.target.closest(sel);
      if (!el || !el.dataset.day) return;
      if (fired) { fired = false; return; }
      if (onTap) onTap(el.dataset.day, el);
    });
  }

  function dayLabel(day) {
    var d = new Date(String(day || "").slice(0, 10) + "T00:00:00");
    if (isNaN(d.getTime())) return String(day || "");
    return (d.getMonth() + 1) + " 月 " + d.getDate() + " 日 周" + "日一二三四五六".charAt(d.getDay());
  }

  function openDaySheet(day) {
    var host = $("#wk-daysheet"); if (!host || !day) return;
    var sh = skShift(), types = sh.types || [], over = sh.overrides || {};
    var ro = pickRoster(day), sf = rosterShift(new Date(day + "T00:00:00"));
    var t = sf.id ? types.filter(function (x) { return Number(x.id) === Number(sf.id); })[0] : null;
    var ov = over[day] != null;
    var isRest = !t || t.kind === "off";
    var seq = 0;
    if (ro && sf.id && t) {
      var pat = ro.pattern || [];
      var dd = dayDiff(day, String(ro.start_date || "").slice(0, 10));
      if (dd != null && pat.length) seq = (((dd % pat.length) + pat.length) % pat.length) + 1;
    }
    var timeLine = "";
    if (t && t.kind !== "off") {
      var cross = !!t.cross_day || (t.end && t.start && t.end < t.start);
      timeLine = esc(t.start || "") + " → " + (cross ? "次日 " : "") + esc(t.end || "") +
        (t.kind === "long" ? " · " + skDurCN(t.dur_min) : "") + (skBreakText(t) ? " · 休 " + esc(skBreakText(t)) : "");
    } else if (t) timeLine = "不值班 · 不用到岗";
    var meta = ro && !ov ? esc(ro.name) + (isRest ? "" : " · 本班第 " + seq + " 天") : (ov ? "手调过这一天" : "这一天没有排班");
    var chips = types.map(function (x) {
      return '<button class="w-chip" type="button" data-ov="' + x.id + '" aria-pressed="' + ((ov && t && Number(t.id) === Number(x.id)) || (isRest && x.kind === "off")) + '">' + esc(x.short || x.name) + "</button>";
    }).join("") + (types.some(function (x) { return x.kind === "off" || String(x.short) === "休"; }) ? "" : '<button class="w-chip" type="button" data-ov="0" aria-pressed="' + (ov && isRest) + '">休</button>') +
      (ov ? '<button class="w-chip" type="button" data-ov="-1">恢复轮转</button>' : "");
    $("#wk-ds-t").textContent = dayLabel(day);
    $("#wk-ds-body").innerHTML =
      '<div class="w-ds-main">' + (isRest ? "休息" : esc(t.name || "休息")) + "</div>" +
      (timeLine ? '<div class="w-ds-time">' + timeLine + "</div>" : "") +
      '<div class="w-ds-meta">' + meta + "</div>" +
      '<div class="w-ds-field"><span>调整这天</span><div class="w-chips">' + chips + "</div></div>" +
      '<div class="w-ds-sec">这一天的工作 <span id="wk-ds-at" class="w-sub"></span></div>' +
      '<div id="wk-ds-work" class="w-ds-work"><div class="w-ds-empty">读取中…</div></div>' +
      '<div class="w-ds-tip">调班只影响这一天，不改轮转表；改过的日子在日历上带一个小点。</div>';
    host.hidden = false;
    $$("#wk-ds-body [data-ov]").forEach(function (b) {
      b.addEventListener("click", function () {
        var v = Number(b.dataset.ov);
        $$("#wk-ds-body [data-ov]").forEach(function (x) { x.disabled = true; });
        W.api.put("work/shift/overrides/" + day, { shift_id: v < 0 ? null : v }).then(function () {
          toast(v < 0 ? "已恢复轮转" : "已调整");
          host.hidden = true;
          return loadWork();
        }).then(function () { if (S.work.mode === "shift") renderShift(); }).catch(function (e) {
          $$("#wk-ds-body [data-ov]").forEach(function (x) { x.disabled = false; });
          toast("调整失败：" + errText(e));
        });
      });
    });
    loadDayWork(day);
  }

  function closeDaySheet() { var h = $("#wk-daysheet"); if (h) h.hidden = true; }

  function loadDayWork(day) {
    var box = $("#wk-ds-work"); if (!box) return;
    W.api.get("work/day?day=" + encodeURIComponent(day), { ttl: 0 }).then(function (d) {
      if (!$("#wk-ds-work")) return;
      var types = (S.work.data && S.work.data.types) || [];
      var tname = function (id) { var t = types.filter(function (x) { return Number(x.id) === Number(id); })[0]; return t ? t.name : ""; };
      var tasks = (d && d.tasks) || [], runs = (d && d.focus) || [];
      var groups = [], by = {};
      runs.forEach(function (r) {
        var key = String(r.mode_name || "专注"), g = by[key];
        if (!g) { by[key] = { key: key, first: r.started_at, last: r.ended_at || "", status: r.status, idx: Number(r.step_idx) || 0, steps: (r.snapshot || []).map(function (x) { return x.title; }).filter(Boolean), count: 1 }; groups.push(by[key]); return; }
        g.count++;
        if (String(r.started_at) < String(g.first)) g.first = r.started_at;
        if (r.ended_at && String(r.ended_at) > String(g.last)) g.last = r.ended_at;
        if (r.status === "running") g.status = "running";
        else if (g.status !== "running" && r.status === "done") g.status = "done";
        if ((r.snapshot || []).length) g.steps = (r.snapshot || []).map(function (x) { return x.title; }).filter(Boolean);
      });
      var taskHtml = tasks.length ? tasks.map(function (t) {
        return '<div class="w-ds-row' + (t.done ? " done" : "") + '"><span class="tm">' + esc(String(t.due_at || "").slice(11, 16)) + '</span><span class="tx">' + esc(t.title) + '</span><span class="mt">' + esc(tname(t.type_id)) + (t.done ? " · 已完成" : "") + "</span></div>";
      }).join("") : '<div class="w-ds-empty">这天没有日程</div>';
      var runHtml = groups.length ? groups.map(function (g) {
        var total = g.steps.length || 1, idx = Math.min(Math.max(g.idx, 0), total - 1);
        var st = g.status === "running" ? "进行中" : g.status === "done" ? "已完成" : "已结束";
        var end = g.status === "running" ? "现在" : (g.last ? String(g.last).slice(11, 16) : "—");
        return '<div class="w-ds-run"><div class="w-ds-row"><span class="tm">' + esc(String(g.first).slice(11, 16)) + '</span><span class="tx">' + esc(g.key) + '</span><span class="mt">' + st + " · 第 " + (idx + 1) + "/" + total + " 步" + (g.count > 1 ? " · 分 " + g.count + " 段" : "") + "</span></div>" +
          '<div class="w-ds-sub">' + esc(g.steps.join(" › ")) + (g.steps.length ? " · " : "") + (g.status === "running" ? "进行中" : "到 " + end) + "</div></div>";
      }).join("") : '<div class="w-ds-empty">这天没有专注记录</div>';
      var at = $("#wk-ds-at"); if (at) at.textContent = tasks.length + " 项日程 · " + groups.length + " 次专注";
      box.innerHTML = taskHtml + '<div class="w-ds-cap">专注</div>' + runHtml;
    }).catch(function () {
      if (box) box.innerHTML = '<div class="w-ds-empty">没读到这一天的记录</div>';
    });
  }

  function renderWeek() {
    var today = bjTodayDate();
    var dow = (today.getDay() + 6) % 7;
    var mon = new Date(today.getTime() - dow * DAY);
    var tasks = (S.work.data && S.work.data.tasks) || [];
    var ro = rosterShift(today).ro;
    var weekDays = Array.from({ length: 7 }).map(function (_, i) { return new Date(mon.getTime() + i * DAY); });
    var span = shiftSpanName(weekDays);
    $("#wk-roster").textContent = span.name ? (span.mixed ? "轮转 · " + span.name : span.name) : "—";
    $("#wk-week").innerHTML = Array.from({ length: 7 }).map(function (_, i) {
      var d = new Date(mon.getTime() + i * DAY);
      var key = ymd(d);
      var sh = rosterShift(d);
      var cnt = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === key; }).length;
      var isToday = key === ymd(today);
      var prog = cnt ? 60 : 8;
      var on = key === S.work.day;
      return '<div class="w-day" role="button" tabindex="0" aria-pressed="' + on + '" data-on="' + on + '" data-today="' + isToday + '" data-day="' + key + '" title="' + (on ? "再点一次回到全月" : "只看 " + key + " 的日程") + '">' +
        '<div class="dt"><b>' + (d.getMonth() + 1) + "/" + d.getDate() + "</b>" + "周" + "日一二三四五六"[d.getDay()] + "</div>" +
        '<div class="sh ' + (sh.rest ? "rest" : "") + '">' + esc(sh.name) + (sh.start ? " " + esc(sh.start) + "-" + esc(sh.end || "") : "") + "</div>" +
        '<div class="cnt">' + (cnt ? cnt + " 项" : "") + "</div>" +
        '<div class="track"><i style="width:' + prog + '%"></i></div></div>';
    }).join("");
    var host = $("#wk-week");
    if (host) {
      bindHold(host, ".w-day", function (key) {
        S.work.day = (S.work.day === key ? "" : key);
        renderWeek(); renderMonthbar(); renderTasks(); updateWorkSum();
      }, openDaySheet);
      if (!host.dataset.keybound) {
        host.dataset.keybound = "1";
        host.addEventListener("keydown", function (e) {
          if (e.key !== "Enter" && e.key !== " ") return;
          var row = e.target.closest && e.target.closest(".w-day");
          if (!row) return;
          e.preventDefault();
          S.work.day = (S.work.day === row.dataset.day ? "" : row.dataset.day);
          renderWeek(); renderMonthbar(); renderTasks(); updateWorkSum();
        });
      }
    }
  }


  function updateWorkSum() {
    var tasks = (S.work.data && S.work.data.tasks) || [];
    var todayKey = bjtStamp().slice(0, 10);
    var sum = $("#wk-sum"); if (!sum) return;
    if (S.work.day) {
      var dk = S.work.day;
      var dn = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === dk; }).length;
      var dt = tasks.filter(function (t) { return !t.done && String(t.due_at || "").slice(0, 10) === dk; }).length;
      sum.textContent = dk.slice(5).replace("-", "/") + " · " + dn + " 项 · 待办 " + dt;
      return;
    }
    var todayN = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === todayKey; }).length;
    var todo = tasks.filter(function (t) { return !t.done && String(t.due_at || "").slice(0, 10) === todayKey; }).length;
    sum.textContent = tasks.length + " 项 · 今日 " + todayN + " · 待办 " + todo;
  }

  function setWorkMode(m) {
    S.work.mode = m;
    $$("#wk-mode button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.m === m)); });
    $("#wk-sch").hidden = m !== "sch";
    $("#wk-focus").hidden = m !== "focus";
    $("#wk-shift").hidden = m !== "shift";
    var cap = $("#w-focus"); if (cap) cap.hidden = false;
    if (m === "focus") renderFocusPage();
    if (m === "shift") renderShift();
    if (m === "sch") { renderMonthbar(); renderTasks(); }
    mountViewTabs();
  }

  function renderMonthbar() {
    var host = $("#wk-monthbar"); if (!host) return;
    var today = bjTodayDate();
    var base = new Date(today.getFullYear(), today.getMonth() + (S.work.schMonth || 0), 1);
    var y = base.getFullYear(), mo = base.getMonth();
    var n = new Date(y, mo + 1, 0).getDate();
    var tasks = (S.work.data && S.work.data.tasks) || [];
    var cells = [];
    for (var d = 1; d <= n; d++) {
      var key = y + "-" + pad(mo + 1) + "-" + pad(d);
      var cnt = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === key; }).length;
      cells.push('<button class="w-mday" data-day="' + key + '" data-today="' + (key === ymd(today)) + '" aria-pressed="' + (S.work.day === key) + '" type="button">' +
        "<b>" + d + "</b><i>" + (cnt || "") + "</i></button>");
    }
    host.innerHTML = '<div class="w-mhead"><button class="w-mopen" type="button" data-mopen><b>' + y + " 年 " + (mo + 1) + ' 月</b></button><div class="w-spacer"></div><button class="w-mall" type="button" data-mall aria-pressed="' + (!S.work.day) + '">全月</button><button class="w-mtoday" type="button" data-mv="0"' + ((S.work.schMonth || 0) === 0 ? " hidden" : "") + '>本月</button></div>' +
      '<div class="w-mstrip">' + cells.join("") + "</div>";
    if (!host.dataset.mvbound) {
      host.dataset.mvbound = "1";
      host.addEventListener("click", function (e) {
        var op = e.target.closest && e.target.closest("[data-mopen]");
        if (op) { openMonthPick(); return; }
        var mall = e.target.closest && e.target.closest("[data-mall]");
        if (mall) {
          S.work.day = "";
          renderMonthbar(); renderTasks(); updateWorkSum(); renderWeek(); return;
        }
        var b = e.target.closest && e.target.closest("[data-mv]"); if (!b) return;
        var v = Number(b.dataset.mv);
        S.work.schMonth = v === 0 ? 0 : (S.work.schMonth || 0) + v;
        if (v === 0) S.work.day = "";
        renderMonthbar(); renderTasks();
      });
    }
    bindHold(host, ".w-mday", function (key) {
      S.work.day = key || "";
      renderMonthbar(); renderTasks(); updateWorkSum(); renderWeek();
    }, openDaySheet);
  }

  var mpYear = null;
  function closeMonthPick() { var h = $("#wk-monthpick"); if (h) h.hidden = true; }
  function drawMonthPick() {
    var grid = $("#wmp-grid"), lab = $("#wmp-y"); if (!grid) return;
    var today = bjTodayDate(), base = new Date(today.getFullYear(), today.getMonth() + (S.work.schMonth || 0), 1);
    if (!mpYear) mpYear = base.getFullYear();
    if (lab) lab.textContent = String(mpYear);
    var out = [];
    for (var i = 0; i < 12; i++) {
      var on = mpYear === base.getFullYear() && i === base.getMonth();
      out.push('<button class="w-mp-m' + (on ? " on" : "") + '" type="button" data-mpm="' + i + '" aria-pressed="' + on + '"><b>' + (i + 1) + " 月</b></button>");
    }
    grid.innerHTML = out.join("");
  }
  function openMonthPick() {
    var host = $("#wk-monthpick"); if (!host) return;
    var today = bjTodayDate(), base = new Date(today.getFullYear(), today.getMonth() + (S.work.schMonth || 0), 1);
    mpYear = base.getFullYear(); drawMonthPick(); host.hidden = false;
    if (!host.dataset.bound) {
      host.dataset.bound = "1";
      host.addEventListener("click", function (e) {
        if (e.target === host || e.target.closest("#wmp-x")) { closeMonthPick(); return; }
        var nav = e.target.closest("[data-mpy]");
        if (nav) { mpYear += Number(nav.dataset.mpy); drawMonthPick(); return; }
        var m = e.target.closest("[data-mpm]"); if (!m) return;
        var today2 = bjTodayDate();
        S.work.schMonth = (mpYear - today2.getFullYear()) * 12 + (Number(m.dataset.mpm) - today2.getMonth());
        S.work.day = "";
        closeMonthPick(); renderMonthbar(); renderTasks();
      });
    }
  }

  var setTypes = [], setRosters = [], setSrAll = false, skModesOpen = false, skSubBound = null;
  function skShift() { return (S.work.data && S.work.data.shift) || {}; }
  function skFocusModes() { return (((S.work.data || {}).focus) || {}).modes || []; }
  function skToday() { return bjTodayKey(); }
  function skDurH(min) {
    var m = Math.round(Number(min) || 0), h = m / 60;
    return Number.isInteger(h) ? String(h) : String(Math.round(h * 100) / 100);
  }
  function skDurCN(min) {
    var m = Math.max(0, Math.round(Number(min) || 0)), h = Math.floor(m / 60), r = m % 60;
    return r ? h + " 小时 " + r + " 分" : h + " 小时";
  }
  function skHM2Min(s) { var a = String(s || "").slice(0, 5).split(":"); return (Number(a[0]) || 0) * 60 + (Number(a[1]) || 0); }
  function skBreakText(t) {
    var b = (t && t.breaks) || [];
    if (!b.length) return "";
    return b.map(function (x) { return String(x[0] || "").slice(0, 5) + "–" + String(x[1] || "").slice(0, 5); }).join("、");
  }
  function skEndText(t) {
    if (!t) return "";
    if (t.kind === "off") return "不值班";
    var brk = skBreakText(t) ? " · 休 " + skBreakText(t) : "";
    if (t.kind === "long") return (t.start || "") + " + " + skDurCN(t.dur_min) + "（" + (t.end || "") + (t.cross_day ? " 次日" : "") + "）" + brk;
    return (t.start || "") + "–" + (t.cross_day ? "次日 " : "") + (t.end || "") + brk;
  }
  function skRangeTxt(r) {
    var from = String(r.effective_from || "").slice(5).replace("-", "/");
    var to = String(r.end_date || "").slice(5).replace("-", "/");
    return to ? from + "–" + to : from + " 起";
  }
  function skPatternNames(pattern) {
    return (pattern || []).map(function (id) {
      var t = setTypes.filter(function (x) { return Number(x.id) === Number(id); })[0];
      return t ? t.short : "休";
    }).join("·");
  }
  function openShiftSettings() {
    var host = $("#wk-skset"); if (!host) return;
    var sh = skShift();
    setTypes = sh.types || []; setRosters = sh.rosters || [];
    closeSkSub();
    host.hidden = false; renderShiftSettings();
    var body0 = $("#sk-set-body"); if (body0) body0.scrollTop = 0;
  }
  function closeShiftSettings() { closeSkSub(); var host = $("#wk-skset"); if (host) host.hidden = true; }
  function openSkSub(title, html) {
    var host = $("#wk-sksub"); if (!host) return;
    var tt = $("#sksub-title"); if (tt) tt.textContent = title;
    var body = $("#sksub-body"); if (body) { body.innerHTML = html; body.scrollTop = 0; }
    host.hidden = false;
  }
  function closeSkSub() {
    var host = $("#wk-sksub"); if (host) host.hidden = true;
    var body = $("#sksub-body"); if (body) body.innerHTML = "";
    skModesOpen = false;
  }

  function errText(e) {
    var m = (e && e.message) || "";
    try { var j = JSON.parse(m); if (j && (j.error || j.detail)) return String(j.error || j.detail); } catch (x) {}
    if (/^HTTP\s+\d+/.test(m)) return "服务没有响应，稍后再试";
    return m || "未知错误";
  }

  function renderShiftSettings() {
    var box = $("#sk-set-body"); if (!box) return;
    var allR = setRosters.slice().sort(function (a, b) {
      var x = String(a.effective_from || "").slice(0, 10), y = String(b.effective_from || "").slice(0, 10);
      if (x !== y) return x < y ? 1 : -1;
      return Number(b.id) - Number(a.id);
    });
    var SR_LIMIT = 3;
    var shownR = setSrAll ? allR : allR.slice(0, SR_LIMIT);
    var hiddenN = allR.length - shownR.length;
    var moreN = setSrAll ? Math.max(0, allR.length - SR_LIMIT) : 0;
    var typeRows = setTypes.map(function (t) {
      return '<button type="button" class="sk-row" data-st="' + t.id + '"><span class="n">' + esc(t.name) + "</span><em>" + esc(skEndText(t)) + '</em><i>›</i></button>';
    }).join("") || '<div class="sk-tip">还没有班次</div>';
    var rosterRows = shownR.map(function (r) {
      return '<button type="button" class="sk-row" data-sr="' + r.id + '"><span class="n">' + esc(r.name) + "</span><em>" + esc(skPatternNames(r.pattern) + " · " + skRangeTxt(r)) + '</em><i>›</i></button>';
    }).join("") || '<div class="sk-tip">还没有轮转表</div>';
    box.innerHTML =
      '<div class="sk-sec">班次</div>' + typeRows +
      '<button type="button" class="sk-add" data-stadd="1">＋ 添加班次</button>' +
      '<div class="sk-sec">轮转表<i class="sk-opt">最近 3 套</i></div>' + rosterRows +
      (hiddenN ? '<button type="button" class="sk-row" data-srmore="1"><span class="n">更早的 ' + hiddenN + ' 套</span><em>查看</em><i>›</i></button>' : "") +
      (!hiddenN && moreN ? '<button type="button" class="sk-row" data-srless="1"><span class="n">收起更早的 ' + moreN + ' 套</span><em>只看最近 3 套</em><i>›</i></button>' : "") +
      '<button type="button" class="sk-add" data-sradd="1">＋ 新建轮转表</button>' +
      '<div class="sk-tip">修改轮转表会重算所有历史日期的显示，改之前先想清楚。</div>';
    $$("#sk-set-body [data-st]").forEach(function (b) {
      b.addEventListener("click", function () { openTypeEditor(b.dataset.st); });
    });
    $$("#sk-set-body [data-sr]").forEach(function (b) {
      b.addEventListener("click", function () { openRosterEditor(b.dataset.sr); });
    });
    var stAdd = box.querySelector("[data-stadd]");
    if (stAdd) stAdd.addEventListener("click", function () { openTypeEditor(""); });
    var srAdd = box.querySelector("[data-sradd]");
    if (srAdd) srAdd.addEventListener("click", function () { openRosterEditor(""); });
    var srMore = box.querySelector("[data-srmore]");
    if (srMore) srMore.addEventListener("click", function () { setSrAll = true; renderShiftSettings(); });
    var srLess = box.querySelector("[data-srless]");
    if (srLess) srLess.addEventListener("click", function () { setSrAll = false; renderShiftSettings(); });
  }

  /* ---------- 班次编辑：按手机版 1:1（类型/名称/简称/时间/时长/休息/专注） ---------- */
  function openTypeEditor(tid) {
    var t = tid ? setTypes.filter(function (x) { return String(x.id) === String(tid); })[0] : null;
    var kind = t ? (t.kind || "shift") : "shift";
    var dur = t && t.dur_min ? Math.round(Number(t.dur_min)) / 60 : 12;
    var bound = ((t && t.modes) || []).map(Number);
    var breaks = ((t && t.breaks) || []).map(function (x) { return [String(x[0] || "").slice(0, 5), String(x[1] || "").slice(0, 5)]; });
    skModesOpen = false;
    openSkSub(t ? "编辑班次" : "添加班次", '<div class="sk-form">' +
      '<div class="sk-field"><span>类型</span><div class="sk-chips" id="skt-kind">' +
        '<button type="button" class="sk-chip" data-kind="shift">常规班</button>' +
        '<button type="button" class="sk-chip" data-kind="long">长日班</button>' +
        '<button type="button" class="sk-chip" data-kind="off">不值班</button>' +
      '</div></div>' +
      '<label class="sk-field"><span>名称</span><input id="skt-name" maxlength="12" placeholder="例如：白班 / 长白 / 值班" value="' + esc(t ? t.name : "") + '"></label>' +
      '<label class="sk-field"><span>简称<i class="sk-opt">日历上显示 1–2 字</i></span><input id="skt-short" maxlength="2" placeholder="白 / 夜 / 不" value="' + esc(t ? (t.short || "") : "") + '"></label>' +
      '<div id="skt-time"></div>' +
      '<div class="sk-field" id="skt-modes-wrap"></div>' +
      '<div class="sk-acts"><button class="w-btn" data-tone="primary" id="skt-save" type="button">保存</button>' +
        (t ? '<button class="w-btn sk-danger" id="skt-del" type="button">删除</button>' : "") +
      '</div></div>');

    var wrap = $("#skt-time");
    var startVal = (t && t.start) || "08:00";
    var endVal = (t && t.end) || "20:00";
    var brkLen = function (a, b) { return ((skHM2Min(b) - skHM2Min(a)) + 1440) % 1440; };
    var brkOff = function (a, s) { return ((skHM2Min(a) - skHM2Min(s)) + 1440) % 1440; };
    var hmAt = function (s, off) { var m = skHM2Min(s) + off; return pad(Math.floor(m / 60) % 24) + ":" + pad(m % 60); };

    function spanInfo() {
      if (kind === "off") return null;
      var s = (($("#skt-start") && $("#skt-start").value) || startVal || "08:00").slice(0, 5);
      var d;
      if (kind === "long") d = Math.round((Number(($("#skt-dur") && $("#skt-dur").value) || 0) * 60));
      else {
        var e = (($("#skt-end") && $("#skt-end").value) || "20:00").slice(0, 5);
        d = ((skHM2Min(e) - skHM2Min(s)) + 1440) % 1440 || 1440;
      }
      return { s: s, dur: d };
    }
    function breaksFit(sp) {
      if (!sp) return true;
      var segs = breaks.map(function (x) { return [brkOff(x[0], sp.s), brkLen(x[0], x[1])]; });
      for (var i = 0; i < segs.length; i++) { if (segs[i][1] < 5 || segs[i][0] + segs[i][1] > sp.dur) return false; }
      segs.sort(function (a, b) { return a[0] - b[0]; });
      for (var j = 1; j < segs.length; j++) { if (segs[j][0] < segs[j - 1][0] + segs[j - 1][1]) return false; }
      return true;
    }
    function breaksTotal(sp) { return sp ? breaks.reduce(function (acc, x) { return acc + brkLen(x[0], x[1]); }, 0) : 0; }

    function brkRows() {
      return breaks.length ? breaks.map(function (x, i) {
        return '<div class="sk-brk"><input type="time" step="60" data-brk="' + i + '" data-k="s" value="' + x[0] + '">' +
          '<span class="sk-dash">–</span><input type="time" step="60" data-brk="' + i + '" data-k="e" value="' + x[1] + '">' +
          '<button type="button" class="sk-brk-x" data-brkdel="' + i + '" aria-label="删除这段休息">✕</button></div>';
      }).join("") : '<div class="sk-brk-empty">没有休息段</div>';
    }
    function paintBreaks() {
      var box = $("#skt-breaks"); if (!box) return;
      box.innerHTML = brkRows();
      $$("#skt-breaks [data-brk]").forEach(function (inp) {
        inp.addEventListener("input", function () {
          var i = Number(inp.dataset.brk);
          if (!breaks[i]) return;
          var v = String(inp.value || "").slice(0, 5);
          if (/^\d\d:\d\d$/.test(v)) breaks[i][inp.dataset.k === "s" ? 0 : 1] = v;
          paintSum();
        });
      });
      $$("#skt-breaks [data-brkdel]").forEach(function (b) {
        b.addEventListener("click", function () { breaks.splice(Number(b.dataset.brkdel), 1); paintBreaks(); paintSum(); });
      });
      decoratePickers(box);
    }
    function suggestBreak() {
      var sp = spanInfo();
      if (!sp) return ["12:00", "13:00"];
      var cand = [["12:00", "13:00"], ["12:30", "13:30"], ["18:00", "18:30"], ["23:00", "23:30"]];
      for (var i = 0; i < cand.length; i++) {
        var off = brkOff(cand[i][0], sp.s);
        if (off >= 30 && off + brkLen(cand[i][0], cand[i][1]) <= sp.dur) return cand[i];
      }
      var o2 = Math.max(30, Math.min(sp.dur - 60, Math.round(sp.dur / 2 / 60) * 60));
      return [hmAt(sp.s, o2), hmAt(sp.s, o2 + 60)];
    }
    function paintSum() {
      var hint = $("#skt-hint"); if (!hint) return;
      var sp = spanInfo();
      var durOk = sp && sp.dur >= 60 && sp.dur <= 1440;
      if (!durOk) {
        hint.className = "sk-sum bad";
        hint.innerHTML = kind === "long" ? '<b>时长填 1–24 小时，可带小数</b><span class="sk-sum-r">如 8.5</span>' : '<b>上下班时间不合理</b>';
        return;
      }
      var fit = breaksFit(sp), total = fit ? breaksTotal(sp) : 0;
      var endM = skHM2Min(sp.s) + sp.dur;
      var end = pad(Math.floor(endM / 60) % 24) + ":" + pad(endM % 60);
      hint.className = fit ? "sk-sum" : "sk-sum bad";
      var head = !fit ? "<b>休息段超出了班次</b>" : "<b>" + (total ? "工作 " + skDurCN(sp.dur - total) : "时长 " + skDurCN(sp.dur)) + "</b>";
      hint.innerHTML = head + '<span class="sk-sum-r">' + (total ? "休 " + skDurCN(total) + " · " : "") + "下班 <i>" + (endM >= 1440 ? "次日 " : "") + end + "</i></span>";
    }
    function breaksField() {
      return '<div class="sk-field sk-brkf"><div class="sk-fhead"><span>休息<i class="sk-opt">这段时间不排专注</i></span>' +
        '<button type="button" class="sk-link" id="skt-brk-add">＋ 添加</button></div><div id="skt-breaks"></div></div>';
    }
    function bindBreaks() {
      paintBreaks();
      var add = $("#skt-brk-add");
      if (add) add.addEventListener("click", function () { var x = suggestBreak(); breaks.push([x[0], x[1]]); paintBreaks(); paintSum(); });
    }

    function paintKind() {
      $$("#skt-kind [data-kind]").forEach(function (b) { b.classList.toggle("on", b.dataset.kind === kind); });
      if (kind === "off") {
        wrap.innerHTML = '<div class="sk-tip">「不值班」不算休息：轮到了但今天不用去。日历上显示简称，不推上班提醒、不计工时。</div>';
      } else if (kind === "long") {
        wrap.innerHTML = '<div class="sk-when">' +
          '<label class="sk-field"><span>上班</span><input type="time" id="skt-start" value="' + startVal + '"></label>' +
          '<label class="sk-field"><span>时长（小时）</span><input id="skt-dur" type="number" min="1" max="24" step="0.5" inputmode="decimal" value="' + skDurH(dur * 60) + '"></label>' +
          '</div><div class="sk-sum" id="skt-hint"></div>' +
          '<div class="sk-chips sk-chips-line" id="skt-dur-chips">' + [8, 12, 16, 24].map(function (h) {
            return '<button type="button" class="sk-chip' + (Math.abs(dur - h) < 0.01 ? " on" : "") + '" data-dur="' + h + '">' + h + " 小时</button>";
          }).join("") + "</div>" + breaksField() +
          '<div class="sk-tip sk-hintline">只填上班和时长，跨天自动算；休息时段不排专注。</div>';
        $$("#skt-dur-chips [data-dur]").forEach(function (b) {
          b.addEventListener("click", function () {
            dur = Number(b.dataset.dur); var inp = $("#skt-dur"); if (inp) inp.value = dur;
            $$("#skt-dur-chips .sk-chip").forEach(function (x) { x.classList.toggle("on", x === b); });
            paintSum();
          });
        });
        var dinp = $("#skt-dur");
        if (dinp) dinp.addEventListener("input", function () {
          dur = Number(dinp.value) || 0;
          $$("#skt-dur-chips .sk-chip").forEach(function (x) { x.classList.toggle("on", Math.abs(Number(x.dataset.dur) - dur) < 0.01); });
          paintSum();
        });
        var sinp = $("#skt-start");
        if (sinp) sinp.addEventListener("input", paintSum);
        bindBreaks(); paintSum();
      } else {
        wrap.innerHTML = '<div class="sk-when">' +
          '<label class="sk-field"><span>上班</span><input type="time" id="skt-start" value="' + startVal + '"></label>' +
          '<label class="sk-field"><span>下班</span><input type="time" id="skt-end" value="' + endVal + '"></label>' +
          '</div><div class="sk-sum" id="skt-hint"></div>' + breaksField() +
          '<div class="sk-tip sk-hintline">下班早于上班按跨天算；休息时段不排专注。</div>';
        ["#skt-start", "#skt-end"].forEach(function (sel) { var el = $(sel); if (el) el.addEventListener("input", paintSum); });
        bindBreaks(); paintSum();
      }
      decoratePickers(wrap);
    }
    $$("#skt-kind [data-kind]").forEach(function (b) {
      b.addEventListener("click", function () { kind = b.dataset.kind; paintKind(); });
    });

    /* 专注绑定：和手机版一样，收起一行、点开多选 */
    function paintModes() {
      var box = $("#skt-modes-wrap"); if (!box) return;
      var modes = skFocusModes().slice().sort(function (a, b) {
        var x = String(((a.steps || [])[0] || {}).anchor || ""), y = String(((b.steps || [])[0] || {}).anchor || "");
        return x < y ? -1 : 1;
      });
      var names = modes.filter(function (m) { return bound.indexOf(Number(m.id)) >= 0; }).map(function (m) { return m.name; });
      var row = '<button type="button" class="sk-kvr' + (skModesOpen ? " open" : "") + '" id="skt-mrow">' +
        '<span>专注</span><b class="' + (names.length ? "" : "dim") + '">' + (names.length ? esc(names.join(" · ")) : "未绑定") + '</b><i>›</i></button>';
      if (!skModesOpen) { box.innerHTML = row; return; }
      var sel = modes.filter(function (m) { return bound.indexOf(Number(m.id)) >= 0; }).map(function (m) {
        return '<button type="button" class="sk-pchip" data-mode="' + m.id + '">' + esc(m.name) + "<b>×</b></button>";
      }).join("");
      var rows = modes.length ? modes.map(function (m) {
        var on = bound.indexOf(Number(m.id)) >= 0;
        var n = (m.steps || []).length;
        var at = String(((m.steps || [])[0] || {}).anchor || "").slice(0, 5);
        return '<button type="button" class="sk-prow' + (on ? " on" : "") + '" data-mode="' + m.id + '">' +
          '<span class="t">' + esc(m.name) + '</span><em>' + n + " 步" + (at ? " · " + at + " 起" : "") + "</em><i>" + (on ? "✓" : "") + "</i></button>";
      }).join("") : '<div class="sk-tip">还没有专注模式</div>';
      box.innerHTML = row + '<div class="sk-pick"><div class="sk-psel">' + (sel || '<em class="sk-pempty">还没绑定，下面点一下加入</em>') +
        (bound.length ? '<button type="button" class="sk-pclr" id="skt-mclear">清空</button>' : "") + "</div>" +
        '<div class="sk-plist">' + rows + "</div></div>";
    }
    var mwrap = $("#skt-modes-wrap");
    mwrap.addEventListener("click", function (e) {
      var m = e.target.closest("[data-mode]");
      if (m) {
        var id = Number(m.dataset.mode);
        bound = bound.indexOf(id) >= 0 ? bound.filter(function (x) { return x !== id; }) : bound.concat([id]);
        paintModes(); return;
      }
      if (e.target.closest("#skt-mclear")) { bound = []; paintModes(); return; }
      if (e.target.closest("#skt-mrow")) { skModesOpen = !skModesOpen; paintModes(); }
    });

    paintKind(); paintModes();

    $("#skt-save").addEventListener("click", function () {
      var name = ($("#skt-name").value || "").trim();
      if (!name) { toast("名称不能为空"); return; }
      var body = { name: name, short: ($("#skt-short").value || "").trim(), kind: kind, modes: bound };
      if (kind === "long") {
        var hours = Number($("#skt-dur").value), mins = Math.round(hours * 60);
        if (!(mins >= 60 && mins <= 1440)) { toast("时长填 1–24 小时，可以带小数（如 8.5）"); return; }
        body.start = $("#skt-start").value; body.dur_min = mins;
      } else if (kind === "shift") {
        body.start = $("#skt-start").value; body.end = $("#skt-end").value;
      }
      body.breaks = kind === "off" ? [] : breaks;
      var btn = $("#skt-save"); btn.disabled = true; btn.textContent = "保存中…";
      var p = t ? W.api.patch("work/shift/types/" + t.id, body) : W.api.post("work/shift/types", body);
      p.then(function () { closeSkSub(); return loadWork(); }).then(function () {
        var sh = skShift(); setTypes = sh.types || []; setRosters = sh.rosters || [];
        renderShiftSettings();
      }).catch(function (err) { btn.disabled = false; btn.textContent = "保存"; toast(errText(err)); });
    });

    var del = $("#skt-del");
    if (del) del.addEventListener("click", function () {
      if (del.dataset.arm !== "1") {
        del.dataset.arm = "1"; del.textContent = "确认删除？";
        setTimeout(function () {
          if (del.dataset.arm === "1") { del.dataset.arm = ""; del.textContent = "删除"; }
        }, 3000);
        return;
      }
      del.disabled = true; del.textContent = "删除中…";
      W.api.del("work/shift/types/" + t.id).then(function (r) {
        closeSkSub(); toast(r && r.used ? "已删除（" + r.used + " 套轮转里换成了休息）" : "已删除");
        return loadWork();
      }).then(function () {
        var sh = skShift(); setTypes = sh.types || []; setRosters = sh.rosters || [];
        renderShiftSettings();
      }).catch(function (err) {
        del.disabled = false; del.dataset.arm = ""; del.textContent = "删除"; toast(errText(err));
      });
    });
  }

  /* ---------- 轮转表编辑：按手机版 1:1（名称/一轮顺序/开始/生效/到哪天/重算提示） ---------- */
  function openRosterEditor(rid) {
    var r = rid ? setRosters.filter(function (x) { return String(x.id) === String(rid); })[0] : null;
    var offType = setTypes.filter(function (t) { return t.kind === "off"; })[0] || null;
    var base = ((r && r.pattern) || [1, 2, 0, 0]).map(function (v) {
      var n = Number(v);
      if (n) return n;
      return offType ? Number(offType.id) : 0;
    });
    var pat = base.slice();
    if (!pat.length) pat = [0, 0];
    var startD = String((r && r.start_date) || skToday()).slice(0, 10);
    var effD = String((r && r.effective_from) || skToday()).slice(0, 10);
    var endD = r && r.end_date ? String(r.end_date).slice(0, 10) : "";
    skModesOpen = false;
    openSkSub(r ? "编辑轮转表" : "新建轮转表", '<div class="sk-form">' +
      '<label class="sk-field"><span>名称</span><input id="skr-name" maxlength="16" placeholder="例如：四班两倒" value="' + esc(r ? r.name : "") + '"></label>' +
      '<div class="sk-field"><span>一轮的顺序</span><div id="skr-pat"></div>' +
        '<button type="button" class="sk-add" id="skr-pat-add">＋ 加一天</button></div>' +
      '<div class="sk-when">' +
        '<label class="sk-field"><span>从哪天开始</span><input type="date" id="skr-start" value="' + startD + '"></label>' +
        '<label class="sk-field"><span>哪天起生效</span><input type="date" id="skr-eff" value="' + effD + '"></label>' +
      '</div>' +
      '<label class="sk-field"><span>到哪天为止<i class="sk-opt">不选 = 一直沿用</i></span>' +
        '<div class="sk-endrow"><input type="date" id="skr-end" value="' + endD + '">' +
        '<button type="button" class="w-btn sk-clear" id="skr-end-clear"' + (endD ? "" : " hidden") + '>清除</button></div></label>' +
      '<div class="sk-tip">「开始」决定第 1 天是哪一天；「生效」之前沿用上一套轮转表；「到哪天为止」不填就一直沿用。新建更晚生效的轮转表，会自动把上一套截到它前一天。</div>' +
      '<div class="sk-acts"><button class="w-btn" data-tone="primary" id="skr-save" type="button">保存</button>' +
        (r ? '<button class="w-btn sk-danger" id="skr-del" type="button">删除</button>' : "") +
      '</div></div>');

    var box = $("#skr-pat");
    function paint() {
      box.innerHTML = pat.map(function (v, i) {
        var opts = (offType ? "" : '<option value="0"' + (!v ? " selected" : "") + '>休</option>') + setTypes.map(function (t) {
          return '<option value="' + t.id + '"' + (Number(v) === Number(t.id) ? " selected" : "") + ">" + esc(t.name) + "</option>";
        }).join("");
        return '<div class="sk-pat"><span class="no">第 ' + (i + 1) + ' 天</span><select data-pv="' + i + '">' + opts + '</select>' +
          '<button type="button" class="sk-pat-x" data-px="' + i + '" aria-label="删除这一天">×</button></div>';
      }).join("");
      $$("#skr-pat [data-pv]").forEach(function (sel) {
        sel.addEventListener("change", function () { pat[Number(sel.dataset.pv)] = Number(sel.value) || 0; });
      });
      $$("#skr-pat [data-px]").forEach(function (b) {
        b.addEventListener("click", function () {
          if (pat.length <= 1) { toast("至少一天"); return; }
          pat.splice(Number(b.dataset.px), 1); paint();
        });
      });
      decoratePickers(box);
    }
    paint();
    $("#skr-pat-add").addEventListener("click", function () { pat.push(offType ? Number(offType.id) : 0); paint(); });

    var endInp = $("#skr-end"), endClear = $("#skr-end-clear");
    if (endClear) endClear.addEventListener("click", function () {
      if (endInp) { endInp.value = ""; endInp.dispatchEvent(new Event("input", { bubbles: true })); }
      endClear.hidden = true;
    });
    if (endInp) endInp.addEventListener("input", function () { var c = $("#skr-end-clear"); if (c) c.hidden = !endInp.value; });

    var startInp = $("#skr-start"), effInp = $("#skr-eff");
    if (startInp) startInp.addEventListener("change", function () {
      if (effInp && (!effInp.value || effInp.value < startInp.value)) {
        effInp.value = startInp.value;
        effInp.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });

    $("#skr-save").addEventListener("click", async function () {
      var name = ($("#skr-name").value || "").trim();
      if (!name) { toast("名称不能为空"); return; }
      var sV = $("#skr-start") ? $("#skr-start").value : "";
      var eV = $("#skr-eff") ? $("#skr-eff").value : "";
      if (sV && eV && eV < sV) { toast("生效日不能早于开始日"); return; }
      var endV = $("#skr-end") ? $("#skr-end").value : "";
      if (eV && endV && endV < eV) { toast("结束日不能早于生效日"); return; }
      if (r) {
        var same = String(r.name) === name && JSON.stringify((r.pattern || []).map(Number)) === JSON.stringify(pat.map(Number)) &&
          String(r.start_date || "").slice(0, 10) === sV;
        if (!same && !(await askConfirm("改顺序或开始日后，从开始那天到今天的班次会按新顺序重算；单独调过的日期不动。", { title: "重算这段轮转", ok: "重算" }))) return;
      }
      var btn = $("#skr-save"); btn.disabled = true; btn.textContent = "保存中…";
      var body = { name: name, pattern: pat, start_date: sV, effective_from: eV, end_date: endV || null };
      var p = r ? W.api.patch("work/shift/rosters/" + r.id, body) : W.api.post("work/shift/rosters", body);
      p.then(function () { closeSkSub(); return loadWork(); }).then(function () {
        var sh = skShift(); setTypes = sh.types || []; setRosters = sh.rosters || [];
        renderShiftSettings();
        if (eV && eV > skToday()) toast("已保存，" + eV.slice(5).replace("-", "/") + " 起生效");
        else if (endV) toast("已保存，" + endV.slice(5).replace("-", "/") + " 为止");
        else toast("已保存");
      }).catch(function (err) { btn.disabled = false; btn.textContent = "保存"; toast(errText(err)); });
    });

    var del = $("#skr-del");
    if (del) del.addEventListener("click", function () {
      if (del.dataset.arm !== "1") {
        del.dataset.arm = "1"; del.textContent = "确认删除？";
        setTimeout(function () {
          if (del.dataset.arm === "1") { del.dataset.arm = ""; del.textContent = "删除"; }
        }, 3000);
        return;
      }
      del.disabled = true; del.textContent = "删除中…";
      W.api.del("work/shift/rosters/" + r.id).then(function () {
        closeSkSub(); toast("已删除"); return loadWork();
      }).then(function () {
        var sh = skShift(); setTypes = sh.types || []; setRosters = sh.rosters || [];
        renderShiftSettings();
      }).catch(function (err) {
        del.disabled = false; del.dataset.arm = ""; del.textContent = "删除"; toast(errText(err));
      });
    });
  }

  function renderShift() {
    var host = $("#wk-shift"); if (!host) return;
    var sh = (S.work.data && S.work.data.shift) || {};
    var types = sh.types || [], rosters = sh.rosters || [];
    var tasks = (S.work.data && S.work.data.tasks) || [];
    function shiftMins(sf) {
      if (!sf || !sf.start || !sf.end) return 0;
      var a = String(sf.start).slice(0, 5).split(":"), b = String(sf.end).slice(0, 5).split(":");
      var m = (Number(b[0]) * 60 + Number(b[1])) - (Number(a[0]) * 60 + Number(a[1]));
      if (m <= 0) m += 1440;
      return m;
    }
    var base = bjTodayDate();
    base.setDate(1); base.setMonth(base.getMonth() + S.work.month);
    var y = base.getFullYear(), mo = base.getMonth();
    var first = new Date(y, mo, 1); var startPad = (first.getDay() + 6) % 7;
    var days = new Date(y, mo + 1, 0).getDate();
    var cells = [];
    for (var i = 0; i < Math.ceil((startPad + days) / 7) * 7; i++) {
      var d = new Date(y, mo, 1 - startPad + i);
      var key = ymd(d), inMonth = d.getMonth() === mo;
      var sf = rosterShift(d);
      var tid = sf.id || (sf.rest ? 0 : null);
      var kind = sf.rest ? "rest" : (!sf.start ? "unset" : "shift");
      var mins = shiftMins(sf);
      var hrs = mins ? (Math.round(mins / 60 * 10) / 10) : 0;
      var tcnt = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === key; }).length;
      var label = sf.rest ? "休息" : (!sf.start ? "未排" : (sf.name && sf.name !== "—" ? sf.name : (sf.short || "—")));
      var range = sf.start ? esc(sf.start) + "–" + esc(sf.end || "") : (sf.rest ? "不值班" : "点击排班");
      cells.push('<div class="w-scell" data-day="' + key + '" data-other="' + (!inMonth) + '" data-today="' + (key === bjTodayKey()) + '" data-kind="' + kind + '">' +
        '<div class="crow"><span class="dn">' + d.getDate() + '</span>' + (key === bjTodayKey() ? '<em class="dnow">今天</em>' : "") +
        (hrs ? '<span class="hrs">' + hrs + "h</span>" : "") + "</div>" +
        '<div class="sn ' + kind + '">' + esc(label) + "</div>" +
        '<div class="smeta"><span class="st">' + range + "</span>" + (tcnt ? '<span class="tk">' + tcnt + " 项</span>" : "") + "</div>" +
        "</div>");
    }
    var legend = types.filter(function (t) { return String(t.name).indexOf("休") !== 0; }).map(function (t) {
      return '<span class="w-leg">' + esc(t.name) + " " + esc(t.start || "") + "-" + esc(t.end || "") + "</span>";
    }).join("");
    var ro = pickRoster(bjTodayKey());
    var todaySf = rosterShift(bjTodayDate()), monthShifts = 0, monthRest = 0, monthMin = 0;
    var monthDays = [], monthTypeName = "", monthUnset = 0;
    for (var md = 1; md <= days; md++) {
      var mday = new Date(y, mo, md);
      monthDays.push(mday);
      var msf = rosterShift(mday);
      if (msf.rest) { monthRest++; continue; }
      if (!msf.start) { monthUnset++; continue; }
      monthShifts++;
      var stm = String(msf.start).split(":"), etm = String(msf.end || "").split(":");
      if (stm.length === 2 && etm.length === 2) {
        var mins = (Number(etm[0]) * 60 + Number(etm[1])) - (Number(stm[0]) * 60 + Number(stm[1]));
        if (mins <= 0) mins += 1440;
        monthMin += mins;
      }
    }
    var span = shiftSpanName(monthDays);
    var monthName = span.name;
    var monthNote = span.mixed
      ? (ro ? "轮转自 " + esc(String(ro.start_date || ro.effective_from || "").slice(5, 10)) + " 起" : "多班型轮换")
      : (span.unassigned ? "每天同一班次 · " + span.unassigned + " 天未排" : "每天同一班次");
    var stats = '<div class="w-shift-stats">' +
      '<div><span>本月班次</span><b>' + monthShifts + ' 班</b><i>休息 ' + monthRest + " 天</i></div>" +
      '<div><span>本月工时</span><b>' + (monthMin / 60).toFixed(1) + ' 小时</b><i>按班次时长估算</i></div>' +
      '<div><span>未排</span><b>' + monthUnset + ' 天</b><i>点日期补排</i></div>' +
      '<div><span>本月班型</span><b>' + esc(monthName || "—") + "</b><i>" + monthNote + "</i></div></div>";
    var todayK = bjTodayKey();
    var todayTasks = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === todayK; })
      .sort(function (a, b) { return String(a.due_at || "").localeCompare(String(b.due_at || "")); });
    var agenda = todayTasks.length ? todayTasks.slice(0, 6).map(function (t) {
      return '<div class="w-side-task' + (t.done ? " done" : "") + '"><span>' + esc(String(t.due_at || "").slice(11, 16)) + '</span><b>' + esc(t.title || "") + "</b></div>";
    }).join("") : '<p class="w-side-empty">今天没有安排</p>';
    var fdata = (S.work.data && S.work.data.focus) || {};
    var frun = fdata.run && fdata.run.status === "running" ? fdata.run : null;
    var fcard = "";
    if (frun) {
      var fmodes = fdata.modes || [];
      var fmode = fmodes.filter(function (m) { return Number(m.id) === Number(frun.mode_id); })[0] || {};
      var fsteps = fmode.steps || frun.snapshot || [];
      var fidx = Math.max(0, Number(frun.step_idx) || 0);
      var fstep = fsteps[fidx] || {};
      fcard = '<div class="w-side-card"><div class="w-side-h"><span>今日专注</span><em>进行中</em></div><div class="w-side-focus"><b>' + esc(fmode.name || frun.mode_name || "") + '</b><span>第 ' + (fidx + 1) + " / " + fsteps.length + ' 步 · ' + esc(fstep.title || "") + '</span><i>开始 ' + esc(String(frun.started_at || "").slice(11, 16)) + (fstep.minutes ? " · 计划 " + fstep.minutes + " 分钟" : "") + "</i></div></div>";
    } else {
      fcard = '<div class="w-side-card"><div class="w-side-h"><span>今日专注</span><em>未开始</em></div><p class="w-side-empty">当前没有进行中的模式</p></div>';
    }
    var todayRange = todaySf.start ? esc(todaySf.start) + "–" + esc(todaySf.end || "") + " · " + (shiftMins(todaySf) / 60).toFixed(1) + "h" : "不值班";
    var _bt = bjTodayDate();
    var sideHead = '<div class="w-side-head"><span>今天 · ' + (_bt.getMonth() + 1) + "月" + _bt.getDate() + '日 周' + ["日", "一", "二", "三", "四", "五", "六"][_bt.getDay()] + '</span><b>' + esc(todaySf.name || "休息") + "</b><i>" + todayRange + "</i></div>";
    host.innerHTML = '<div class="w-shift-wrap"><div class="w-shift-main">' +
      '<div class="w-shift-head"><div class="ttl">' + y + " 年 " + (mo + 1) + ' 月</div>' +
      '<div class="ctl"><button class="w-btn" id="sk-prev" type="button">上月</button><button class="w-btn" id="sk-now" type="button">本月</button><button class="w-btn" id="sk-next" type="button">下月</button><button class="w-btn" id="sk-set" type="button">班次与轮转设置</button></div>' +
      '<div class="w-spacer"></div><div class="sub">' + (monthName ? esc(monthName) + " · " : "") + "共 " + days + " 天</div></div>" +
      '<div class="w-shift-legend">' + legend + '<span class="w-leg">休息</span></div>' +
      '<div class="w-sgrid"><div class="w-sweek">' + ["一", "二", "三", "四", "五", "六", "日"].map(function (x) { return "<span>周" + x + "</span>"; }).join("") + "</div>" +
      '<div class="w-scells">' + cells.join("") + "</div></div>" +
      '<div class="w-shift-tip">点一天去「安排」看那一天，长按看/改这天的班次。</div></div>' +
      '<aside class="w-shift-side">' + sideHead + stats +
      '<div class="w-side-card"><div class="w-side-h"><span>今日安排</span><em>' + todayTasks.length + ' 项</em></div>' + agenda + '</div>' +
      fcard +
      '</aside></div>';
    var prev = $("#sk-prev"), next = $("#sk-next"), now = $("#sk-now");
    if (prev) prev.addEventListener("click", function () { S.work.month--; renderShift(); });
    if (next) next.addEventListener("click", function () { S.work.month++; renderShift(); });
    if (now) now.addEventListener("click", function () { S.work.month = 0; renderShift(); });
    var setBtn = $("#sk-set"); if (setBtn) setBtn.addEventListener("click", openShiftSettings);
    bindHold(host, ".w-scell", function (key) {
      S.work.day = key;
      setWorkMode("sch");
      renderMonthbar(); renderTasks(); updateWorkSum(); renderWeek();
    }, openDaySheet);
  }

  var fmState = { ring: false, auto: false, days: [], dkind: "", end: "17:30" };

  function focusStepRow(st) {
    st = st || {};
    return '<div class="w-fm-row"><span class="no">1</span><input class="ti" type="text" maxlength="40" value="' + esc(st.title || "") + '" placeholder="这一步做什么" aria-label="步骤标题">' +
      '<input class="tm" type="time" value="' + esc(String(st.anchor || "09:00").slice(0, 5)) + '" aria-label="开始时间">' +
      '<span class="d">—</span><button class="w-fm-del" type="button" aria-label="删除这一步">×</button></div>';
  }

  function fmRows() { return $$("#wk-fm-rows .w-fm-row"); }

  function fmCalc() {
    var rows = fmRows();
    var anchors = rows.map(function (r) { return (r.querySelector(".tm") || {}).value || "09:00"; });
    var abs = [], prev = null;
    anchors.forEach(function (hm, i) {
      var cur = skHM2Min(hm);
      if (i && prev != null) {
        var gap = cur - (prev % 1440);
        if (gap <= 0) gap += 1440;
        cur = prev + gap;
      }
      abs.push(cur); prev = cur;
    });
    var endV = ($("#wk-fm-end") || {}).value || "";
    var durs = [];
    for (var i = 0; i < abs.length; i++) {
      if (i + 1 < abs.length) durs.push(abs[i + 1] - abs[i]);
      else if (endV) {
        var g = skHM2Min(endV) - (abs[i] % 1440);
        durs.push(g > 0 ? g : g + 1440);
      } else durs.push(0);
    }
    rows.forEach(function (r, i) {
      var d = r.querySelector(".d"); if (d) d.textContent = durs[i] ? durs[i] + " 分" : "待定";
      var cross = abs[i] >= 1440;
      r.classList.toggle("cross", cross);
      var n = r.querySelector(".no"); if (n) n.textContent = String(i + 1) + (abs[i] >= 1440 ? (abs[i] >= 2880 ? " 第3天" : " 次日") : "");
    });
    var total = durs.reduce(function (a, b) { return a + b; }, 0);
    var bad = "";
    for (var k = 1; k < durs.length; k++) if (durs[k - 1] < 1) bad = "第 " + (k + 1) + " 步和上一步同一时刻";
    if (anchors.length && !endV) bad = "填最后一步的结束时间";
    if (anchors.length && endV && total < 1 && !bad) bad = "结束时间要晚于最后一步";
    if (total > 48 * 60) bad = bad || "总时长超过 48 小时";
    var totalBox = $("#wk-fm-total");
    if (totalBox) {
      var startAbs = abs[0] || 0, endAbs = anchors.length && endV ? startAbs + total : startAbs;
      var endTxt = (endAbs >= 1440 ? (endAbs >= 2880 ? "第3天 " : "次日 ") : "") + pad(Math.floor(endAbs / 60) % 24) + ":" + pad(endAbs % 60);
      totalBox.innerHTML = bad ? '<em class="bad">' + esc(bad) + "</em>" :
        "共 " + anchors.length + " 步 · " + esc(anchors[0] || "") + "–" + esc(endTxt) + " · 合计 " + skDurCN(total);
    }
    return { anchors: anchors, abs: abs, durs: durs, total: total, bad: bad };
  }

  function bindFocusRows() {
    var box = $("#wk-fm-rows"); if (!box) return;
    box.addEventListener("click", function (e) {
      var del = e.target.closest(".w-fm-del"); if (!del) return;
      e.preventDefault();
      if (fmRows().length <= 1) { toast("至少留一步"); return; }
      del.closest(".w-fm-row").remove();
      fmCalc();
    });
    box.addEventListener("input", function () { fmCalc(); });
    var add = $("#wk-fm-addst");
    if (add) add.addEventListener("click", function () {
      var rows = fmRows(), last = rows[rows.length - 1];
      var anchors = rows.map(function (r) { return r.querySelector(".tm").value || "09:00"; });
      var abs = [], prev = null;
      anchors.forEach(function (hm, i) {
        var cur = skHM2Min(hm);
        if (i && prev != null) { var gap = cur - (prev % 1440); if (gap <= 0) gap += 1440; cur = prev + gap; }
        abs.push(cur); prev = cur;
      });
      var endV = ($("#wk-fm-end") || {}).value || "";
      var lastDur = 30;
      if (abs.length) {
        var lastAbs = abs[abs.length - 1];
        lastDur = endV ? (skHM2Min(endV) - (lastAbs % 1440) + 1440) % 1440 || 30 : 30;
      }
      var nxAbs = (abs[abs.length - 1] || skHM2Min("09:00")) + lastDur;
      box.insertAdjacentHTML("beforeend", focusStepRow({ anchor: pad(Math.floor(nxAbs / 60) % 24) + ":" + pad(nxAbs % 60) }));
      var row = box.lastElementChild; if (row) { var ti = row.querySelector(".ti"); if (ti) ti.focus(); }
      fmCalc();
    });
  }

  function readFocusRows() {
    var c = fmCalc();
    return fmRows().map(function (row, i) {
      var ti = (row.querySelector(".ti").value || "").trim();
      return ti ? { title: ti, anchor: (row.querySelector(".tm").value || "09:00").slice(0, 5), minutes: c.durs[i] || 0 } : null;
    }).filter(Boolean);
  }

  function fmPreset() {
    var days = (fmState.days || []).slice().sort();
    if (fmState.dkind === "work") return "work";
    if (fmState.dkind === "off") return "off";
    if (days.join("") === "1234567") return "every";
    if (days.join("") === "12345" && !fmState.dkind) return "work";
    if (days.join("") === "67" && !fmState.dkind) return "off";
    return days.length ? "custom" : "every";
  }

  function paintFmDays() {
    var preset = fmPreset();
    $$("#wk-fm-rep [data-rep]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.rep === preset));
      b.classList.toggle("on", b.dataset.rep === preset);
    });
    var week = $("#wk-fm-week");
    if (week) {
      week.hidden = preset !== "custom";
      week.innerHTML = [1, 2, 3, 4, 5, 6, 7].map(function (n) {
        return '<button class="w-chip" type="button" data-wd="' + n + '" aria-pressed="' + (fmState.days.indexOf(n) >= 0) + '">周' + "一二三四五六日".charAt(n - 1) + "</button>";
      }).join("");
    }
    var auto = $("#wk-fm-auto");
    if (auto) { auto.textContent = fmState.auto ? "开" : "关"; auto.setAttribute("aria-pressed", String(!!fmState.auto)); auto.classList.toggle("on", !!fmState.auto); }
    var ring = $("#wk-fm-ring");
    if (ring) { ring.textContent = fmState.ring ? "开 · 每步响一次" : "关 · 不逐步骤响"; ring.setAttribute("aria-pressed", String(!!fmState.ring)); ring.classList.toggle("on", !!fmState.ring); }
  }

  function openFocusEditor(id) {
    var host = $("#wk-fmode"); if (!host) return;
    var modes = ((S.work.data && S.work.data.focus) || {}).modes || [];
    var m = id ? modes.filter(function (x) { return Number(x.id) === id; })[0] : null;
    S.work.focusEdit = m || null;
    fmState.ring = !!(m && Number(m.ring_each_step));
    fmState.auto = !!(m && Number(m.auto));
    fmState.days = ((m && m.days) || []).map(Number).filter(function (x) { return x >= 1 && x <= 7; }).sort();
    fmState.dkind = (m && m.dkind) || "";
    $("#wk-fm-t").textContent = m ? "编辑模式" : "新建模式";
    $("#wk-fm-name").value = (m && m.name) || "";
    $("#wk-fm-note").value = (m && m.note) || "";
    var steps = (m && m.steps) || [];
    if (!steps.length) steps = [{ title: "选题", anchor: "09:00" }, { title: "大纲", anchor: "09:15" }, { title: "初稿", anchor: "09:40" }];
    $("#wk-fm-rows").innerHTML = steps.map(focusStepRow).join("");
    var last = steps[steps.length - 1] || {};
    var lastAbs = skHM2Min(last.anchor || "09:00") + (Number(last.minutes) || 30);
    var end = (m && m.end) || (pad(Math.floor(lastAbs / 60) % 24) + ":" + pad(lastAbs % 60));
    $("#wk-fm-end").value = String(end).slice(0, 5);
    fmState.end = $("#wk-fm-end").value;
    var eb = document.querySelector('[data-wp-btn="wk-fm-end"]'); if (eb) paintPick(eb, $("#wk-fm-end"));
    paintFmDays();
    fmCalc();
    var db = $("#wk-fm-del"); db.hidden = !m; db.dataset.arm = ""; db.disabled = false; db.textContent = "删除模式";
    var sb = $("#wk-fm-save"); if (sb) sb.disabled = false;
    host.hidden = false; setTimeout(function () { $("#wk-fm-name").focus(); }, 30);
  }

  function closeFocusEditor() { var host = $("#wk-fmode"); if (host) host.hidden = true; S.work.focusEdit = null; }

  function saveFocusMode() {
    var name = ($("#wk-fm-name").value || "").trim();
    if (!name) { $("#wk-fm-name").focus(); toast("先写名称"); return; }
    var c = fmCalc();
    if (!c.anchors.length) { toast("至少填一步"); return; }
    if (c.bad) { toast(c.bad); return; }
    var steps = readFocusRows();
    if (!steps.length) { toast("至少填一步，写上标题"); return; }
    var body = {
      name: name, note: ($("#wk-fm-note").value || "").trim(),
      ring_each_step: fmState.ring ? 1 : 0, steps: steps,
      auto: fmState.auto ? 1 : 0, days: fmState.days, dkind: fmState.dkind
    };
    var cur = S.work.focusEdit;
    var btn = $("#wk-fm-save"); btn.disabled = true;
    var p = cur ? W.api.patch("work/focus/modes/" + cur.id, body) : W.api.post("work/focus/modes", body);
    p.then(function () {
      toast(cur ? "模式已保存" : "模式已创建"); closeFocusEditor(); return loadWork();
    }).then(function () { if (S.work.mode === "focus") renderFocusPage(); })
      .catch(function (e) { toast("没保存成功：" + errText(e)); })
      .then(function () { btn.disabled = false; });
  }

  function deleteFocusMode() {
    var cur = S.work.focusEdit; if (!cur) return;
    var btn = $("#wk-fm-del");
    if (btn && btn.dataset.arm !== "1") {
      btn.dataset.arm = "1"; btn.textContent = "确认删除？";
      setTimeout(function () { if (btn.dataset.arm === "1") { btn.dataset.arm = ""; btn.textContent = "删除模式"; } }, 3000);
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = "删除中…"; }
    W.api.del("work/focus/modes/" + cur.id).then(function () {
      toast("模式已删除"); closeFocusEditor(); return loadWork();
    }).then(function () { if (S.work.mode === "focus") renderFocusPage(); }).catch(function () {
      toast("没删成功");
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = "删除模式"; btn.dataset.arm = ""; }
    });
  }

  function renderFocusPage() {
    var host = $("#wk-focus"); if (!host) return;
    var f = (S.work.data && S.work.data.focus) || {};
    var modes = f.modes || [];
    var run = f.run && f.run.status === "running" ? f.run : null;
    var activeMode = run ? modes.filter(function (m) { return Number(m.id) === Number(run.mode_id); })[0] : null;
    var head = '<div class="w-focus-head"><span class="w-sub">' + modes.length + " 个模式" + (run ? " · 1 个进行中" : "") +
      '</span><div class="w-spacer"></div><button class="w-btn" id="wk-fm-new" type="button">新建模式</button></div>';

    function runWideHtml(m, run) {
      var steps = (run.snapshot || []).length ? run.snapshot : ((m && m.steps) || []);
      var idx = Number(run.step_idx) || 0, total = steps.length;
      var mid = Number(run.mode_id);
      var pct = total ? Math.min(100, (idx + 1) / total * 100) : 0;
      var chips = steps.map(function (st, i) {
        var dn = !!S.work.focusDone[mid + "|" + i];
        var stt = i < idx ? "done" : i === idx ? "now" : "";
        return '<button class="rw-chip" type="button" data-fck="' + i + '" data-st="' + stt + '" data-done="' + (dn ? "1" : "0") + '">' +
          '<span class="tm">' + esc(st.anchor || "") + '</span><span class="ti">' + esc(st.title || "") + '</span></button>';
      }).join("");
      var cur = steps[idx] || {};
      var nowHtml = idx < total
        ? '<span class="k">当前</span><b>' + esc(cur.title || "") + '</b><span class="v">' + (cur.minutes || 0) + " 分钟" + (cur.anchor ? " · 计划 " + esc(cur.anchor) : "") + "</span>"
        : '<span class="k">最后一步</span><span class="v">完成后这场就结束了</span>';
      var next = "";
      if (idx + 1 < total) {
        var nx = steps[idx + 1] || {};
        next = '<b>下一步</b> ' + esc(nx.title || "") + " " + (nx.minutes || 0) + " 分钟" + (nx.anchor ? " · " + esc(nx.anchor) + " 开始" : "");
      } else {
        next = '<b>这是最后一步</b> 完成后这场就结束了';
      }
      return '<section class="w-panel w-runwide" data-fmode="' + mid + '" data-active="true">' +
        '<div class="rw-top"><div class="rw-title"><i class="rw-dot"></i><h3>' + esc((m && m.name) || run.mode_name || "") + '</h3><em class="fc-now">进行中</em></div>' +
        '<div class="rw-act"><button class="w-btn" data-run="next" type="button">' + (idx + 1 >= total ? "完成" : "跳过") + '</button>' +
        '<button class="w-btn" data-run="end" type="button">结束</button></div></div>' +
        '<div class="rw-meta">开始 ' + esc(String(run.started_at || "").slice(11, 16)) + " · 第 " + (idx + 1) + " / " + total + " 步</div>" +
        '<div class="rw-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
        '<div class="rw-now">' + nowHtml + '</div>' +
        '<div class="rw-steps">' + chips + '</div>' +
        '<div class="rw-next">' + next + '</div></section>';
    }

    function cardHtml(m) {
      var steps = m.steps || [];
      var meta = (m.start && m.end ? esc(m.start) + "-" + esc(m.end) + " · " : "") + (m.total || 0) + " 分钟 · " + steps.length + " 步";
      var rows = steps.map(function (st, i) {
        var dn = !!S.work.focusDone[Number(m.id) + "|" + i];
        return '<div class="w-step' + (dn ? " done" : "") + '" data-fck="' + i + '" data-st=""><button type="button" class="ck" aria-label="' + (dn ? "标记未做" : "标记已做") + '">' + (dn ? "✓" : "") + '</button><span class="tm">' + esc(st.anchor || "") + '</span><span class="rail"></span><span class="ti">' + esc(st.title || "") + '</span><span class="mm">' + (st.minutes || 0) + "′</span></div>";
      }).join("");
      return '<section class="w-panel w-focus-card" data-fmode="' + m.id + '" data-active="false">' +
        '<div class="w-focus-top"><div class="fc-ttl"><h3>' + esc(m.name || "") + '</h3></div>' +
        '<div class="fc-act"><button class="w-btn" data-fstart="' + m.id + '" type="button"' + (run ? " disabled" : "") + ' data-tone="primary">开始</button></div></div>' +
        '<div class="fc-meta">' + meta + '</div>' +
        '<div class="w-focus-steps">' + rows + '</div>' +
        (m.note ? '<div class="w-focus-note">' + esc(m.note) + "</div>" : "") + '</section>';
    }

    var cards = [];
    modes.forEach(function (m) { if (!(run && Number(m.id) === Number(run.mode_id))) cards.push(cardHtml(m)); });
    host.innerHTML = head + (run ? runWideHtml(activeMode || { id: run.mode_id, name: run.mode_name, steps: run.snapshot }, run) : "") +
      (cards.length ? '<div class="w-focus-grid">' + cards.join("") + "</div>" :
        (!run ? '<div class="w-empty" style="min-height:300px"><strong>还没有专注模式</strong><span>在 iPhone / iPad 端建好模式后，会同步到这里</span></div>' : ""));
    bindFocusActions();
  }

  function bindFocusActions() {
    $$("#wk-focus [data-fstart]").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        startFocusMode(Number(b.dataset.fstart));
      });
    });
    $$("#wk-focus [data-run]").forEach(function (b) {
      b.addEventListener("click", function () { focusAdvance(b.dataset.run); });
    });
    $$("#wk-focus [data-fedit]").forEach(function (b) {
      b.addEventListener("click", function (e) { e.stopPropagation(); openFocusEditor(Number(b.dataset.fedit)); });
    });
    var fmNew = $("#wk-fm-new"); if (fmNew) fmNew.addEventListener("click", function () { openFocusEditor(null); });
    $$("#wk-focus .w-focus-card").forEach(function (card) {
      card.addEventListener("click", function (e) {
        if (e.target.closest("button, input, a")) return;
        var mid = Number(card.dataset.fmode);
        if (mid) openFocusEditor(mid);
      });
    });
    $$("#wk-focus [data-fck]").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var card = b.closest("[data-fmode]");
        var mid = Number(card && card.dataset.fmode);
        if (!mid) return;
        var idx = Number(b.dataset.fck) || 0;
        var on = !S.work.focusDone[mid + "|" + idx];
        S.work.focusDone[mid + "|" + idx] = on ? 1 : 0;
        renderFocusPage();
        W.api.post("work/focus/done", { day: skToday(), mode_id: mid, step_idx: idx, done: on, by: "web" }).then(function () {
          var run = (S.work.data.focus || {}).run;
          if (on && run && run.status === "running" && Number(run.mode_id) === mid && Number(run.step_idx) === idx) {
            focusAdvance("done");
          }
        }).catch(function () { toast("这一步没同步上"); });
      });
    });
  }

  function openChoose(title, body, opts) {
    return new Promise(function (resolve) {
      var host = $("#wk-choose"); if (!host) { resolve(null); return; }
      $("#wch-t").textContent = title;
      $("#wch-b").textContent = body || "";
      $("#wch-a").innerHTML = opts.map(function (o) {
        return '<button class="w-choose-opt' + (o.primary ? " primary" : "") + '" type="button" data-k="' + esc(o.key) + '"><b>' + esc(o.label) + '</b><span>' + esc(o.desc || "") + "</span></button>";
      }).join("");
      host.hidden = false;
      var done = function (v) { host.hidden = true; host._chooseDone = null; resolve(v); };
      host._chooseDone = done;
      $$("#wch-a [data-k]").forEach(function (b) { b.onclick = function () { done(b.dataset.k); }; });
      $("#wch-x").onclick = function () { done(null); };
      host.onclick = function (e) { if (e.target === host) done(null); };
    });
  }

  function startFocusMode(id) {
    if (!id) return;
    if ((S.work.data.focus || {}).run && S.work.data.focus.run.status === "running") { toast("先结束进行中的这一场"); return; }
    var m = skFocusModes().filter(function (x) { return Number(x.id) === Number(id); })[0];
    var first = String((m && m.steps && m.steps[0] && m.steps[0].anchor) || "09:00").slice(0, 5);
    var nowHm = bjtStamp().slice(11, 16);
    var late = skHM2Min(nowHm) - skHM2Min(first);
    var arm = function () {
      W.api.patch("work/focus/modes/" + id, { auto: 1 }).then(function () {
        toast("已记住：" + first + " 到点自动开始");
        loadWork();
      }).catch(function (e) { toast("设置失败：" + errText(e)); });
    };
    var plan = "auto";
    var chain = Promise.resolve(true);
    if (late > 5) {
      chain = openChoose("现在 " + nowHm + "，模板是 " + first + " 开始", "已经过了第一步的时间点，怎么走？", [
        { key: "shift", label: "从现在顺延", desc: "各步时长不变，整体往后挪，默认", primary: true },
        { key: "plan", label: "按原时间", desc: "已过的步骤直接跳过" },
        { key: "arm", label: "到点自动开始", desc: "先不计时，下次到这个点自己开跑" }
      ]).then(function (pick) {
        if (!pick) return false;
        if (pick === "arm") { arm(); return false; }
        plan = pick; return true;
      });
    } else if (late < -2) {
      chain = openChoose("现在 " + nowHm + "，模板第 1 步是 " + first + "（还没到）", "要么现在就开始计时，要么先挂上、到点再走。", [
        { key: "shift", label: "从现在开始", desc: "第 1 步立刻计时，后面各步顺延", primary: true },
        { key: "auto", label: "等 " + first + " 开始", desc: "先挂上，到点才计时" },
        { key: "arm", label: "到点自动开始", desc: "以后都按这个点自动开跑" }
      ]).then(function (pick) {
        if (!pick) return false;
        if (pick === "arm") { arm(); return false; }
        plan = pick; return true;
      });
    }
    chain.then(function (go) {
      if (!go) return;
      return W.api.post("work/focus/runs", { mode_id: id, plan: plan }).then(function () {
        toast("专注开始"); loadWork();
      }).catch(function (e) { toast("开始失败：" + errText(e)); });
    });
  }

  function focusAdvance(kind) {
    var run = (S.work.data.focus || {}).run;
    if (!run) return;
    var body;
    if (kind === "end") body = { status: "quit" };
    else {
      var idx = Number(run.step_idx) || 0;
      var steps = run.snapshot || [];
      if (idx + 1 >= steps.length) body = { status: "done" };
      else {
        body = { step_idx: idx + 1, cur_start: bjtStamp().slice(0, 16) };
      }
    }
    W.api.patch("work/focus/runs/" + run.id, body).then(function () { loadWork(); })
      .catch(function (e) { toast("操作失败：" + (e.message || "接口无响应")); });
  }

  function openTaskEditor(id, presetTitle) {
    var host = $("#wk-editor"); if (!host) return;
    var task = id ? ((S.work.data && S.work.data.tasks) || []).filter(function (t) { return t.id === id; })[0] : null;
    S.work.edit = { id: id || null, task: task };
    $("#wk-ed-t").textContent = task ? "编辑日程" : "新建日程";
    var types = (S.work.data && S.work.data.types) || [];
    $("#wk-ed-type").innerHTML = types.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + "</option>"; }).join("");
    if ($("#wk-ed-type").selectedIndex < 0) $("#wk-ed-type").selectedIndex = 0;
    var dt = String((task && task.due_at) || bjtStamp());
    $("#wk-ed-title").value = (task && task.title) || presetTitle || "";
    var sv = $("#wk-ed-save"); if (sv) sv.disabled = false;
    $("#wk-ed-date").value = dt.slice(0, 10) || bjTodayKey();
    $("#wk-ed-time").value = dt.slice(11, 16) || "09:00";
    $("#wk-ed-note").value = (task && task.note) || "";
    if (task && task.type_id != null) $("#wk-ed-type").value = String(task.type_id);
    var days = ((task && task.days) || []).map(Number).filter(function (x) { return x >= 1 && x <= 7; });
    var rep = !days.length ? "" : days.join("") === "1234567" ? "every" : days.join("") === "12345" ? "work" : days.join("") === "67" ? "off" : "custom";
    S.work.editDays = days;
    $("#wk-ed-rep").value = rep;
    var paintWeek = function () {
      var custom = $("#wk-ed-rep").value === "custom";
      var host = $("#wk-ed-week"); if (!host) return;
      host.hidden = !custom;
      host.innerHTML = custom ? [1, 2, 3, 4, 5, 6, 7].map(function (n) {
        return '<button class="w-chip" data-wd="' + n + '" aria-pressed="' + (S.work.editDays.indexOf(n) >= 0) + '" type="button">周' + "一二三四五六日".charAt(n - 1) + "</button>";
      }).join("") : "";
      $$("#wk-ed-week [data-wd]").forEach(function (b) {
        b.addEventListener("click", function () {
          var n = Number(b.dataset.wd);
          S.work.editDays = S.work.editDays.indexOf(n) >= 0 ? S.work.editDays.filter(function (x) { return x !== n; }) : S.work.editDays.concat([n]).sort();
          if (!S.work.editDays.length) S.work.editDays = [1];
          paintWeek();
        });
      });
    };
    paintWeek();
    $("#wk-ed-rep").onchange = paintWeek;
    ["wk-ed-type", "wk-ed-date", "wk-ed-time", "wk-ed-rep"].forEach(function (id) {
      var b = $('[data-wp-btn="' + id + '"]');
      if (b && $("#" + id)) paintPick(b, $("#" + id));
    });
    $("#wk-ed-del").hidden = !task;
    host.hidden = false;
    setTimeout(function () { $("#wk-ed-title").focus(); }, 30);
  }

  function closeTaskEditor() { var host = $("#wk-editor"); if (host) host.hidden = true; S.work.edit = null; }

  function saveTask() {
    var title = ($("#wk-ed-title").value || "").trim();
    if (!title) { $("#wk-ed-title").focus(); toast("先写标题"); return; }
    var day = $("#wk-ed-date").value, hm = $("#wk-ed-time").value || "09:00";
    if (!day) { toast("选个日期"); return; }
    var rep = $("#wk-ed-rep").value;
    var days = rep === "every" ? [1, 2, 3, 4, 5, 6, 7] : rep === "work" ? [1, 2, 3, 4, 5] : rep === "off" ? [6, 7] : rep === "custom" ? (S.work.editDays || [1]).slice() : [];
    if (rep === "custom" && !days.length) days = [1];
    var body = { title: title, note: ($("#wk-ed-note").value || "").trim(), due_at: day + " " + hm + ":00", days: days };
    var cur = S.work.edit;
    var task = cur && cur.task;
    if (!(cur && cur.id) || String((task && task.due_at) || "") !== body.due_at) body.notified_at = null;
    var tid = $("#wk-ed-type").value; if (tid) body.type_id = Number(tid);
    var save = $("#wk-ed-save"); save.disabled = true;
    var p = (cur && cur.id) ? W.api.patch("work/tasks/" + cur.id, body) : W.api.post("work/tasks", body);
    p.then(function () {
      toast(cur && cur.id ? "已保存" : "已新建日程");
      closeTaskEditor(); S.work.local = []; S.work.sel.clear(); loadWork();
    }).catch(function () { toast("没保存成功，稍后再试"); })
      .then(function () { save.disabled = false; });
  }

  async function deleteTask() {
    var cur = S.work.edit; if (!cur || !cur.id) return;
    var ok = await askConfirm("删除后从日程列表移除，且不可恢复。", { title: "删除这条日程", ok: "删除" });
    if (!ok) return;
    W.api.del("work/tasks/" + cur.id).then(function () {
      toast("已删除"); closeTaskEditor(); S.work.sel.clear(); loadWork();
    }).catch(function () { toast("没删成功"); });
  }

  function paintWorkAi() {
    var out = $("#wk-ai-out"); if (!out) return;
    out.innerHTML = (S.work.aiTurns || []).map(function (x) {
      return '<div class="w-ai-msg ' + (x.role === "user" ? "me" : "ai") + '">' + esc(x.content) + "</div>";
    }).join("") || '<div class="w-ai-msg ai">说一句要安排的事，我直接改工作台。比如「明天 10 点写周报，类型工作」。</div>';
    out.scrollTop = out.scrollHeight;
  }

  function openWorkAi() {
    var host = $("#wk-aipanel"); if (!host) return;
    host.hidden = false; paintWorkAi(); setTimeout(function () { $("#wk-ai-in").focus(); }, 30);
  }

  function closeWorkAi() { var host = $("#wk-aipanel"); if (host) host.hidden = true; }

  function sendWorkAi() {
    var inp = $("#wk-ai-in"), text = (inp.value || "").trim();
    if (!text) { inp.focus(); return; }
    var btn = $("#wk-ai-run"); if (btn.dataset.busy === "1") return;
    btn.dataset.busy = "1"; btn.disabled = true; inp.value = "";
    var hist = (S.work.aiTurns || []).map(function (x) { return { role: x.role, content: x.content }; });
    S.work.aiTurns = (S.work.aiTurns || []).concat([{ role: "user", content: text }]);
    paintWorkAi();
    W.api.post("ai/exec", { text: text, history: hist }).then(function (d) {
      S.work.aiTurns.push({ role: "assistant", content: (d && d.reply) || "（没有回复）" });
      paintWorkAi();
      if ((d && d.snapshot) || (d && d.applied && d.applied.length)) loadWork();
    }).catch(function () {
      S.work.aiTurns.push({ role: "assistant", content: "这次没改成，稍后再试。" });
      paintWorkAi();
    }).then(function () { btn.dataset.busy = "0"; btn.disabled = false; inp.focus(); });
  }

  function taskTypeName(id) {
    var types = (S.work.data && S.work.data.types) || [];
    var t = types.filter(function (x) { return x.id === id; })[0];
    return t ? t.name : "";
  }

  /* 工作页类型筛选：全部 + 工作台里的真实类型（带计数） */
  function renderTypes() {
    var host = $("#wk-types");
    if (!host) return;
    var types = (S.work.data && S.work.data.types) || [];
    if (S.work.type != null && !types.some(function (t) { return String(t.id) === String(S.work.type); })) S.work.type = null;
    var tasks = (S.work.data && S.work.data.tasks) || [];
    host.innerHTML = '<button class="w-chip" type="button" data-t="" aria-pressed="' + (S.work.type == null) + '">全部</button>' +
      types.map(function (t) {
        var n = tasks.filter(function (x) { return String(x.type_id) === String(t.id); }).length;
        return '<button class="w-chip" type="button" data-t="' + t.id + '" aria-pressed="' + (String(S.work.type) === String(t.id)) + '">' +
          esc(t.name) + (n ? '<span class="n"> ' + n + "</span>" : "") + "</button>";
      }).join("") +
      '<button class="w-chip w-type-man" id="wk-type-man" type="button" aria-expanded="false">管理</button>';
    $$("#wk-types .w-chip").forEach(function (b) {
      if (b.id === "wk-type-man") {
        b.addEventListener("click", function () { toggleTypeManager(); });
        return;
      }
      b.addEventListener("click", function () {
        S.work.type = b.dataset.t ? Number(b.dataset.t) : null;
        $$("#wk-types .w-chip").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        renderTasks(); renderNext();
      });
    });
  }

  /* 工作类型管理：新建 / 改名 / 删除，与主 App 的 work/types 同一组接口 */
  function toggleTypeManager(force) {
    var box = $("#wk-typemgr");
    if (!box) return;
    var on = force == null ? box.hidden : !!force;
    box.hidden = !on;
    var b = $("#wk-type-man");
    if (b) b.setAttribute("aria-expanded", String(on));
    if (on) { renderTypeManager(); setTimeout(function () { $("#wk-typemgr-name").focus(); }, 30); }
  }

  function typeCounts() {
    var tasks = (S.work.data && S.work.data.tasks) || [];
    var map = {};
    tasks.forEach(function (t) { if (t.type_id != null) map[String(t.type_id)] = (map[String(t.type_id)] || 0) + 1; });
    return map;
  }

  function renderTypeManager() {
    var host = $("#wk-typemgr-list");
    if (!host) return;
    var types = (S.work.data && S.work.data.types) || [];
    var counts = typeCounts();
    host.innerHTML = types.length ? types.map(function (t) {
      return '<div class="w-typerow" data-id="' + t.id + '"><span class="w-tname">' + esc(t.name) + '</span><span class="w-tc">' + (counts[String(t.id)] || 0) + ' 条</span><div class="w-spacer"></div><button class="w-btn" type="button" data-act="rename">改名</button><button class="w-btn" type="button" data-act="del">删除</button></div>';
    }).join("") : '<div class="w-empty"><strong>还没有类型</strong><span>在下面新建一个，比如「开发」「运营」</span></div>';
    host.onclick = function (e) {
      var btn = e.target.closest("button[data-act]");
      var row = e.target.closest(".w-typerow");
      if (!btn || !row) return;
      var id = Number(row.dataset.id);
      var type = types.filter(function (t) { return Number(t.id) === id; })[0];
      if (!type) return;
      if (btn.dataset.act === "rename") {
        row.innerHTML = '<input class="w-tinput" type="text" maxlength="24" value="' + esc(type.name) + '" aria-label="类型名称"><button class="w-btn" type="button" data-act="save">保存</button><button class="w-btn" type="button" data-act="cancel">取消</button>';
        var inp = row.querySelector("input"); inp.focus(); inp.select();
        row.querySelector('[data-act="cancel"]').onclick = renderTypeManager;
        row.querySelector('[data-act="save"]').onclick = function () {
          var name = (inp.value || "").trim();
          if (!name) { toast("请填名称"); inp.focus(); return; }
          btn.disabled = true;
          W.api.patch("work/types/" + id, { name: name }).then(function () {
            toast("已更新"); return loadWork();
          }).then(function () { renderTypeManager(); }).catch(function () { btn.disabled = false; toast("没改成功"); });
        };
        inp.onkeydown = function (ev) { if (ev.key === "Enter") { ev.preventDefault(); row.querySelector('[data-act="save"]').click(); } };
        return;
      }
      if (btn.dataset.act === "del") {
        if (btn.dataset.arm !== "1") {
          btn.dataset.arm = "1"; btn.textContent = "确认删除";
          setTimeout(function () { if (btn.dataset.arm === "1") { btn.dataset.arm = ""; btn.textContent = "删除"; } }, 3000);
          return;
        }
        btn.disabled = true; btn.textContent = "删除中…";
        W.api.del("work/types/" + id).then(function () {
          if (String(S.work.type) === String(id)) S.work.type = null;
          toast("已删除类型"); return loadWork();
        }).then(function () { renderTypeManager(); }).catch(function () { btn.disabled = false; btn.dataset.arm = ""; btn.textContent = "删除"; toast("没删成功"); });
      }
    };
    var add = $("#wk-typemgr-create");
    var inp = $("#wk-typemgr-name");
    if (add && add.dataset.bound !== "1") {
      add.dataset.bound = "1";
      var create = function () {
        var name = (inp.value || "").trim();
        if (!name) { inp.focus(); return; }
        add.disabled = true;
        W.api.post("work/types", { name: name }).then(function () {
          inp.value = ""; toast("已新建类型"); return loadWork();
        }).then(function () { renderTypeManager(); }).catch(function () { toast("没建成，名字可能重复"); })
          .then(function () { add.disabled = false; inp.focus(); });
      };
      add.onclick = create;
      inp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); create(); } };
      $("#wk-typemgr-close").onclick = function () { toggleTypeManager(false); };
    }
  }

  /* 下一条未完成日程：按真实时间取最近一条，直接点开编辑器 */
  function renderNext() {
    var host = $("#wk-next");
    if (!host) return;
    var nowStamp = bjtStamp();
    var list = ((S.work.data && S.work.data.tasks) || []).filter(function (t) {
      return !t.done && t.due_at && String(t.due_at) >= nowStamp;
    }).sort(function (a, b) { return String(a.due_at).localeCompare(String(b.due_at)); });
    var n = list[0];
    if (!n) { host.hidden = true; host.innerHTML = ""; host.onclick = null; return; }
    var key = String(n.due_at).slice(0, 10), today = bjTodayKey();
    var tomorrow = new Date(Date.now() + 86400000 + 8 * 3600e3).toISOString().slice(0, 10);
    var day = key === today ? "今天" : key === tomorrow ? "明天" : key.slice(5);
    host.hidden = false;
    host.innerHTML = '<span class="k">下一条</span><b>' + day + " " + String(n.due_at).slice(11, 16) +
      '</b><span class="t">' + esc(n.title || "未命名日程") + '</span><i>编辑</i>';
    host.onclick = function () { openTaskEditor(n.id); };
  }

  function listFoot(tasks) {
    var tally = {};
    tasks.forEach(function (t) {
      var name = "未分类";
      ((S.work.data && S.work.data.types) || []).forEach(function (ty) { if (String(ty.id) === String(t.type_id)) name = ty.name; });
      tally[name] = (tally[name] || 0) + 1;
    });
    var keys = Object.keys(tally).sort(function (a, b) { return tally[b] - tally[a]; }).slice(0, 6);
    var todo = tasks.filter(function (t) { return !t.done; }).length;
    return '<div class="lf-main"><b>' + tasks.length + '</b><span>条当前视图</span><i></i><b>' + todo + '</b><span>条待办</span></div>' +
      '<div class="lf-types">' + keys.map(function (k) { return '<span><em style="width:' + Math.max(6, tally[k] / tasks.length * 100).toFixed(0) + '%"></em>' + esc(k) + " " + tally[k] + "</span>"; }).join("") + "</div>";
  }

  function renderTasks() {
    var tasks = ((S.work.data && S.work.data.tasks) || []).slice().sort(function (a, b) { return String(a.due_at).localeCompare(String(b.due_at)); });
    var todayKey = bjTodayKey();
    var f = S.work.filter;
    if (f === "todo") tasks = tasks.filter(function (t) { return !t.done; });
    if (f === "done") tasks = tasks.filter(function (t) { return t.done; });
    if (S.work.type != null) tasks = tasks.filter(function (t) { return String(t.type_id) === String(S.work.type); });
    if (S.work.day) tasks = tasks.filter(function (t) { return String(t.due_at || "").slice(0, 10) === S.work.day; });
    var host = $("#wk-list"), foot = $("#wk-foot");
    if (!tasks.length) { host.innerHTML = '<div class="w-empty"><strong>这里还没有安排</strong><span>用上面的输入框回车新建，保存到工作台</span></div>'; if (foot) { foot.hidden = true; foot.innerHTML = ""; } return; }
    host.innerHTML = '<table class="w-table w-task-table"><thead><tr><th></th><th style="width:70px">时间</th><th>日程</th><th style="width:88px">类型</th><th style="width:70px">日期</th></tr></thead><tbody>' +
      tasks.map(function (t) {
        var dt = String(t.due_at || "");
        var hm = dt.slice(11, 16), day = dt.slice(5, 10);
        return '<tr data-id="' + t.id + '" data-done="' + (t.done ? "true" : "false") + '" aria-selected="' + S.work.sel.has(t.id) + '">' +
          '<td><span class="tick" role="checkbox" aria-checked="' + (!!t.done) + '" tabindex="0"></span></td>' +
          '<td class="num">' + esc(hm || "—") + "</td>" +
          '<td><span class="ti">' + esc(t.title || "—") + "</span>" + (t.note ? '<span class="meta">' + esc(t.note) + "</span>" : "") + "</td>" +
          '<td class="muted">' + esc(taskTypeName(t.type_id) || "") + "</td>" +
          '<td class="muted num">' + esc(day) + "</td></tr>";
      }).join("") + "</tbody></table>";
    if (foot) { foot.hidden = false; foot.innerHTML = listFoot(tasks); }
    $$("tbody tr", host).forEach(function (tr) {
      var id = Number(tr.dataset.id);
      tr.addEventListener("click", function (e) {
        if (e.target.closest(".tick")) { toggleDone(id, tr); return; }
        if (e.metaKey || e.ctrlKey) {
          if (S.work.sel.has(id)) S.work.sel.delete(id); else S.work.sel.add(id);
          tr.setAttribute("aria-selected", String(S.work.sel.has(id)));
          paintBulk();
        } else if (e.shiftKey) {
          var rows = $$("tbody tr", host);
          var lastIdx = rows.findIndex(function (x) { return x.getAttribute("aria-selected") === "true"; });
          var curIdx = rows.indexOf(tr);
          var a = Math.min(lastIdx < 0 ? curIdx : lastIdx, curIdx), b = Math.max(lastIdx < 0 ? curIdx : lastIdx, curIdx);
          rows.forEach(function (x, i) { if (i >= a && i <= b) { S.work.sel.add(Number(x.dataset.id)); x.setAttribute("aria-selected", "true"); } });
          paintBulk();
        } else {
          S.work.sel.clear(); $$("tbody tr", host).forEach(function (x) { x.setAttribute("aria-selected", "false"); });
          paintBulk();
        }
      });
      tr.addEventListener("dblclick", function (e) { if (e.target.closest(".tick")) return; openTaskEditor(id); });
      tr.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, [
          { label: "编辑这条日程", run: function () { openTaskEditor(id); } },
          { label: "标记完成 / 取消", run: function () { toggleDone(id, tr); } },
          { label: "复制标题", run: function () { copy(tr.querySelector(".ti").textContent); } }
        ], "日程");
      });
    });
    paintBulk();
  }

  function toggleDone(id, tr) {
    var task = ((S.work.data && S.work.data.tasks) || []).filter(function (t) { return t.id === id; })[0];
    if (!task) return;
    if (task.local) { task.done = task.done ? 0 : 1; tr.dataset.done = String(!!task.done); var t0 = tr.querySelector(".tick"); if (t0) t0.setAttribute("aria-checked", String(!!task.done)); return; }
    var want = task.done ? 0 : 1;
    task.done = want;
    tr.dataset.done = want ? "true" : "false";
    var tick = tr.querySelector(".tick"); if (tick) tick.setAttribute("aria-checked", String(!!want));
    W.api.patch("work/tasks/" + id, { done: want }).then(function () {
      toast(want ? "已标记完成" : "已恢复待办");
      loadWork();
    }).catch(function () { task.done = want ? 0 : 1; tr.dataset.done = String(!!task.done); if (tick) tick.setAttribute("aria-checked", String(!!task.done)); toast("没写成功，稍后再试"); });
  }

  function paintBulk() {
    var bar = $("#wk-bulk");
    $("#wk-bulkn").textContent = "已选 " + S.work.sel.size;
    bar.dataset.on = S.work.sel.size ? "true" : "false";
  }

  /* 专注计时器：优先跟随工作台里进行中的那一场 */
  var focus = { left: 1500, total: 1500, timer: 0, on: false, run: null, pausedKey: "", pausedLeft: 0 };
  function focusRunInfo(run) {
    var steps = (run && run.snapshot) || [];
    var idx = Math.max(0, Number(run && run.step_idx) || 0);
    var st = steps[idx] || {};
    var mins = Math.max(1, Number(st.minutes) || 25);
    var startStr = String((run && (run.cur_start || run.started_at)) || "");
    var t0 = 0;
    if (startStr) {
      var iso = startStr.slice(0, 19).replace(" ", "T");
      t0 = new Date(iso + "+08:00").getTime();
    }
    var used = isFinite(t0) && t0 ? Math.max(0, (Date.now() - t0) / 1000) : 0;
    return { idx: idx, n: steps.length, step: st, total: mins * 60, left: Math.max(0, Math.round(mins * 60 - used)) };
  }
  function syncFocusRun() {
    var run = ((S.work.data && S.work.data.focus) || {}).run;
    run = run && run.status === "running" ? run : null;
    focus.run = run;
    var cap = $("#w-focus"); if (cap && cap.hidden) cap.hidden = false;
    if (!run) {
      focus.on = false; clearInterval(focus.timer); focus.timer = 0;
      focus.left = 1500; focus.total = 1500; paintFocus(); return;
    }
    var info = focusRunInfo(run);
    focus.total = info.total;
    var pkey = run.id + "|" + info.idx;
    if (focus.pausedKey === pkey) {
      // 本地暂停中：轮询 sync 不冲回运行，剩余时间冻结
      focus.left = focus.pausedLeft; focus.on = false;
      clearInterval(focus.timer); focus.timer = 0;
    } else {
      focus.pausedKey = "";
      focus.left = info.left; focus.on = info.left > 0;
      clearInterval(focus.timer); focus.timer = setInterval(tickFocus, 1000);
    }
    paintFocus();
  }
  function paintFocus() {
    var m = Math.floor(focus.left / 60), s = focus.left % 60;
    $("#w-ftm").textContent = pad(m) + ":" + pad(s);
    var run = focus.run, info = run ? focusRunInfo(run) : null;
    var lb = run ? "第 " + (info.idx + 1) + "/" + info.n + " 步 · " + ((info.step && info.step.title) || "进行中")
      : (focus.on ? "专注中 · 网页计时" : "专注 · 未开始");
    $("#w-fst").textContent = lb;
    $("#w-fst").title = lb;
    $("#w-fgo").textContent = focus.on ? "暂停" : (focus.left > 0 ? "继续" : "开始");
    var total = focus.total || 1500;
    var pct = Math.max(0, Math.min(1, 1 - focus.left / total));
    $("#w-ring").style.background = "conic-gradient(var(--w-accent) " + (pct * 100).toFixed(1) + "%, transparent 0)";
  }
  function tickFocus() {
    if (!focus.on) return;
    focus.left = Math.max(0, focus.left - 1);
    paintFocus();
    if (focus.left === 0) {
      focus.on = false; clearInterval(focus.timer); focus.timer = 0;
      var info = focus.run ? focusRunInfo(focus.run) : null;
      toast(info ? "本步到点：" + ((info.step && info.step.title) || "专注") : "专注结束，休息一下");
      if (focus.run) focusAdvance("done"); // 到点推进下一步/结束，不只 toast
    }
  }

  /* ---------------- 工作到点提醒（浏览器降级：系统通知 + 页内声音） ---------------- */
  var bjtOffset = 8 * 3600 * 1000;
  function bjtStamp(ms) { return new Date((ms == null ? Date.now() : ms) + bjtOffset).toISOString().slice(0, 19).replace("T", " "); }
  function taskDue(t) {
    var due = String((t && t.due_at) || "");
    var sn = String((t && t.snooze_at) || "");
    if (sn && sn.slice(0, 10) === bjtStamp().slice(0, 10) && sn > due) return sn;
    return due;
  }
  var notifyCtx = null;
  function unlockAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!notifyCtx) notifyCtx = new AC();
      if (notifyCtx.state === "suspended") notifyCtx.resume();
    } catch (e) {}
  }
  function notifyBeep() {
    try {
      unlockAudio();
      if (!notifyCtx) return;
      var t0 = notifyCtx.currentTime;
      [0, .22, .44].forEach(function (d) {
        var o = notifyCtx.createOscillator(), g = notifyCtx.createGain();
        o.type = "sine"; o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, t0 + d);
        g.gain.exponentialRampToValueAtTime(0.18, t0 + d + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.16);
        o.connect(g); g.connect(notifyCtx.destination); o.start(t0 + d); o.stop(t0 + d + 0.18);
      });
    } catch (e) {}
  }
  function paintNotify() {
    var b = $("#wk-notify"); if (!b) return;
    var on = !!S.work.notify;
    b.setAttribute("aria-pressed", String(on));
    b.textContent = on ? "提醒 · 开" : "提醒";
    b.title = on ? "到点会发系统通知；页面打开时同时响铃" : "开启浏览器到点提醒";
  }
  function pendingTasks() {
    var tasks = (S.work.data && S.work.data.tasks) || [];
    var today = bjtStamp().slice(0, 10);
    return tasks.filter(function (t) {
      return !t.done && t.due_at && String(taskDue(t)).slice(0, 10) <= today;
    }).sort(function (a, b) { return String(taskDue(a)).localeCompare(String(taskDue(b))); });
  }
  function urgentPending() {
    var now = bjtStamp(), soon = bjtStamp(Date.now() + 15 * 60000);
    return pendingTasks().filter(function (t) { var d = taskDue(t); return d <= soon; });
  }
  function paintPending() {
    var cap = $("#w-focus"), btn = $("#w-fpend");
    if (!btn) return;
    var list = pendingTasks(), n = list.length;
    var nEl = $("#w-fpn"), tEl = $("#w-fpt");
    if (nEl) nEl.textContent = String(n);
    if (tEl) {
      if (!n) tEl.textContent = "今日无待办";
      else { var t = list[0], d = taskDue(t); tEl.textContent = (d.slice(11, 16) || "全天") + " " + String(t.title || "日程").slice(0, 12); }
    }
    var urgent = urgentPending().length;
    if (cap) { cap.classList.toggle("busy", urgent > 0); cap.classList.toggle("idle", n === 0); }
    btn.title = n ? "今日待处理 " + n + " 项" + (urgent ? "，其中 " + urgent + " 项临期" : "") : "今日没有待处理事项";
    if (!$("#w-faptray").hidden) renderFapTray();
  }
  function fapRow(t) {
    var d = taskDue(t);
    var late = d <= bjtStamp();
    return '<div class="w-fapitem' + (late ? " late" : "") + '" data-id="' + t.id + '">' +
      '<span class="w-faptime">' + esc(d.slice(11, 16) || "全天") + '</span>' +
      '<span class="w-faptitle">' + esc(t.title || "日程") + (t.note ? '<i>' + esc(String(t.note).slice(0, 28)) + "</i>" : "") + '</span>' +
      '<span class="w-fapacts"><button type="button" data-act="done">完成</button><button type="button" data-act="snooze">+10 分</button><button type="button" data-act="open">打开</button></span></div>';
  }
  function renderFapTray() {
    var host = $("#w-faplist"); if (!host) return;
    var list = pendingTasks();
    $("#w-fapsum").textContent = list.length + " 项";
    host.innerHTML = list.length ? list.slice(0, 6).map(fapRow).join("") +
      (list.length > 6 ? '<div class="w-fapmore">还有 ' + (list.length - 6) + " 项，去日程里看</div>" : "") :
      '<div class="w-fapempty">今天没有待处理事项</div>';
    $$("#w-faplist [data-act]").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var row = b.closest(".w-fapitem"), id = Number(row && row.dataset.id), act = b.dataset.act;
        var task = ((S.work.data && S.work.data.tasks) || []).filter(function (t) { return Number(t.id) === id; })[0];
        if (!task) return;
        if (act === "done") completePending(task);
        else if (act === "snooze") snoozePending(task);
        else openPending(task);
      });
    });
    var nb = $("#w-fapnotify");
    if (nb) {
      var granted = ("Notification" in window) && Notification.permission === "granted";
      nb.textContent = granted ? "通知已开" : "开启通知";
      nb.classList.toggle("on", granted);
    }
  }
  var dockedQ = window.matchMedia ? window.matchMedia("(max-width: 860px)") : { matches: false };
  function isDocked() { return !!(dockedQ && dockedQ.matches); }
  function toggleFapTray(force) {
    var tray = $("#w-faptray"); if (!tray) return;
    var show = force == null ? tray.hidden : !!force;
    tray.hidden = !show;
    document.body.classList.toggle("w-tray-on", show);
    if (show) {
      closeDueAlert();
      renderFapTray();
      var cap = $("#w-focus");
      if (cap && !isDocked()) setTimeout(function () { placeTray(tray, cap); }, 0);
    }
  }
  function completePending(task) {
    W.api.patch("work/tasks/" + task.id, { done: 1 }).then(function () {
      task.done = 1; S.work.notified.delete(Number(task.id));
      paintPending(); renderFapTray(); loadWork(); toast("已完成：" + (task.title || "日程"));
    }).catch(function () { toast("完成失败，稍后再试"); });
  }
  function snoozePending(task) {
    var base = new Date(Date.now() + 8 * 3600 * 1000 + 10 * 60000);
    var d = base.toISOString().slice(0, 19).replace("T", " ");
    W.api.patch("work/tasks/" + task.id, { snooze_at: d, notified_at: null }).then(function () {
      task.snooze_at = d; task.notified_at = null; S.work.notified.delete(Number(task.id));
      paintPending(); renderFapTray(); loadWork(); toast("延后 10 分钟：" + (task.title || "日程"));
    }).catch(function () { toast("延后失败，稍后再试"); });
  }
  function snoozeMany(tasks) {
    var list = (tasks || []).filter(Boolean);
    if (!list.length) return;
    var base = new Date(Date.now() + 8 * 3600 * 1000 + 10 * 60000);
    var d = base.toISOString().slice(0, 19).replace("T", " ");
    Promise.all(list.map(function (task) {
      return W.api.patch("work/tasks/" + task.id, { snooze_at: d, notified_at: null }).then(function () {
        task.snooze_at = d; task.notified_at = null; S.work.notified.delete(Number(task.id));
        return true;
      }).catch(function () { return false; });
    })).then(function (rs) {
      paintPending(); renderFapTray(); loadWork();
      var ok = rs.filter(Boolean).length;
      if (ok === list.length) toast(list.length + " 项已统一延后 10 分钟");
      else toast("已延后 " + ok + " / " + list.length + " 项，其余可在待处理里再操作");
    });
  }
  function openPending(task) {
    toggleFapTray(false);
    go("work");
    setWorkMode("sch");
    setTimeout(function () { openTaskEditor(Number(task.id)); }, 260);
  }
  var alertTasks = [], alertT = 0;
  function closeDueAlert() {
    var old = $("#w-fapalert"); if (old) old.remove();
    document.body.classList.remove("w-alert-on");
    document.body.style.removeProperty("--w-alert-h");
    alertTasks = []; clearTimeout(alertT); alertT = 0;
  }
  function dueAlert(tasks) {
    toggleFapTray(false);
    var incoming = (tasks || []).filter(Boolean), seen = {};
    alertTasks.forEach(function (t) { seen[Number(t.id)] = 1; });
    incoming.forEach(function (t) { if (!seen[Number(t.id)]) { seen[Number(t.id)] = 1; alertTasks.push(t); } });
    var list = alertTasks, n = list.length, one = list[0];
    if (!n) return;
    var old = $("#w-fapalert"); if (old) old.remove();
    clearTimeout(alertT);
    var el = document.createElement("div");
    el.className = "w-fapalert"; el.id = "w-fapalert";
    if (n === 1) {
      el.innerHTML = '<div class="ttl">到点提醒</div><div class="tsk">' + esc(one.title || "日程") + '</div><div class="sub">' + esc(taskDue(one).slice(11, 16)) + ' · 现在处理还是延后？</div>' +
        '<div class="acts"><button type="button" data-act="done">完成</button><button type="button" data-act="snooze">+10 分</button><button type="button" data-act="x">稍后</button></div>';
    } else {
      var rows = list.slice(0, 3).map(function (t) {
        return '<div class="row"><span>' + esc(taskDue(t).slice(11, 16)) + '</span><b>' + esc(t.title || "日程") + '</b></div>';
      }).join("");
      el.innerHTML = '<div class="ttl">到点提醒 · ' + n + ' 项</div><div class="tsk">' + n + ' 项日程已到点</div>' +
        '<div class="batch">' + rows + (n > 3 ? '<div class="more">还有 ' + (n - 3) + ' 项，去待处理里看</div>' : "") + '</div>' +
        '<div class="sub">逐项处理，或统一延后 10 分钟</div>' +
        '<div class="acts"><button type="button" data-act="tray">逐项处理</button><button type="button" data-act="snooze">全部 +10 分</button><button type="button" data-act="x">稍后</button></div>';
    }
    document.body.appendChild(el);
    document.body.classList.add("w-alert-on");
    document.body.style.setProperty("--w-alert-h", el.offsetHeight + "px");
    if (n === 1) {
      el.querySelector('[data-act="done"]').addEventListener("click", function () { closeDueAlert(); completePending(one); });
      el.querySelector('[data-act="snooze"]').addEventListener("click", function () { closeDueAlert(); snoozePending(one); });
    } else {
      el.querySelector('[data-act="tray"]').addEventListener("click", function () {
        closeDueAlert(); go("work"); setWorkMode("sch");
        setTimeout(function () { toggleFapTray(true); }, 120);
      });
      el.querySelector('[data-act="snooze"]').addEventListener("click", function () { var batch = list.slice(); closeDueAlert(); snoozeMany(batch); });
    }
    el.querySelector('[data-act="x"]').addEventListener("click", closeDueAlert);
    alertT = setTimeout(closeDueAlert, n === 1 ? 12000 : 16000);
  }
  function checkDueTasks() {
    paintPending();
    var data = S.work.data || {};
    var tasks = data.tasks || [];
    var now = bjtStamp(), cut = bjtStamp(Date.now() - 30 * 60000);
    var due = tasks.filter(function (t) {
      if (t.done || !t.due_at || t.notified_at) return false;
      if (S.work.notified.has(Number(t.id))) return false;
      var d = taskDue(t);
      return d && d <= now && d >= cut;
    }).sort(function (a, b) { return taskDue(a).localeCompare(taskDue(b)); });
    if (!due.length) return;
    due.forEach(function (t) {
      var d = taskDue(t);
      S.work.notified.add(Number(t.id));
      t.notified_at = d;
      W.api.patch("work/tasks/" + t.id, { notified_at: d }).catch(function () {});
    });
    var pageVisible = !document.hidden;
    if (pageVisible) dueAlert(due);
    if (S.work.notify && pageVisible) notifyBeep();
    if (!pageVisible && S.work.notify) {
      try {
        if ("Notification" in window && Notification.permission === "granted") {
          var first = due[0], title = first.title || "日程";
          var body = due.length === 1
            ? taskDue(first).slice(11, 16) + " · " + (first.note || "黄杨工作台")
            : due.slice(0, 3).map(function (t) { return taskDue(t).slice(11, 16) + " " + (t.title || "日程"); }).join("；") + (due.length > 3 ? "；等 " + due.length + " 项" : "");
          var n = new Notification(due.length === 1 ? "到点 · " + title : "到点 · " + due.length + " 项日程", { body: body, tag: "web-task-batch", icon: "logo-wisdom.png", requireInteraction: true });
          n.onclick = function () {
            window.focus(); n.close(); go("work"); setWorkMode("sch");
            setTimeout(function () { toggleFapTray(true); }, 120);
          };
        }
      } catch (e) {}
    }
    renderFapTray();
  }
  function placeCapsule(cap) {
    var r = cap.getBoundingClientRect();
    var l = Math.max(8, Math.min(window.innerWidth - r.width - 8, r.left));
    var t = Math.max(8, Math.min(window.innerHeight - r.height - 8, r.top));
    cap.style.left = l + "px"; cap.style.top = t + "px"; cap.style.right = "auto"; cap.style.bottom = "auto";
  }
  function placeTray(tray, cap) {
    var r = cap.getBoundingClientRect(), w = Math.min(360, window.innerWidth - 24);
    tray.style.width = w + "px";
    var l = Math.max(12, Math.min(window.innerWidth - w - 12, r.right - w));
    tray.style.left = l + "px"; tray.style.right = "auto";
    var top = r.top - tray.offsetHeight - 10;
    if (top < 12) top = Math.min(window.innerHeight - tray.offsetHeight - 12, r.bottom + 10);
    tray.style.top = top + "px"; tray.style.bottom = "auto";
  }
  function syncCapsuleHost(cap) {
    var page = $("#page-work"), tray = $("#w-faptray");
    if (isDocked()) {
      if (page && cap.parentNode !== page) page.insertBefore(cap, tray && tray.parentNode === page ? tray : null);
    } else if (cap.parentNode !== document.body) {
      document.body.appendChild(cap);
    }
  }
  function initCapsule() {
    var cap = $("#w-focus"), tray = $("#w-faptray");
    if (!cap) return;
    syncCapsuleHost(cap);
    if (tray && tray.parentNode !== document.body) document.body.appendChild(tray);
    var saved = read("web:capPos", null);
    if (saved && !isDocked() && isFinite(saved.l) && isFinite(saved.t)) {
      cap.style.left = saved.l + "px"; cap.style.top = saved.t + "px"; cap.style.right = "auto"; cap.style.bottom = "auto";
      setTimeout(function () { placeCapsule(cap); }, 0);
    }
    var drag = null, moved = false, guard = false;
    var onMove = function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      cap.classList.add("dragging"); toggleFapTray(false);
      var r = cap.getBoundingClientRect();
      cap.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, drag.l + dx)) + "px";
      cap.style.top = Math.max(8, Math.min(window.innerHeight - r.height - 8, drag.t + dy)) + "px";
    };
    var onUp = function () {
      if (!drag) return;
      drag = null; cap.classList.remove("dragging");
      document.removeEventListener("pointermove", onMove);
      if (moved) {
        guard = true; setTimeout(function () { guard = false; }, 90);
        var r = cap.getBoundingClientRect(); write("web:capPos", { l: Math.round(r.left), t: Math.round(r.top) });
      }
    };
    cap.addEventListener("pointerdown", function (e) {
      if (isDocked() || e.button !== 0 || e.target.closest("#w-fgo")) return;
      var r = cap.getBoundingClientRect();
      cap.style.left = r.left + "px"; cap.style.top = r.top + "px"; cap.style.right = "auto"; cap.style.bottom = "auto";
      drag = { x: e.clientX, y: e.clientY, l: r.left, t: r.top }; moved = false;
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onUp, { once: true });
    });
    cap.addEventListener("click", function (e) { if (guard) { e.preventDefault(); e.stopPropagation(); } }, true);
    var pend = $("#w-fpend");
    if (pend) pend.addEventListener("click", function (e) { if (guard) return; e.stopPropagation(); toggleFapTray(); });
    var x = $("#w-fapx"); if (x) x.addEventListener("click", function () { toggleFapTray(false); });
    var nb = $("#w-fapnotify"); if (nb) nb.addEventListener("click", function () {
      if (S.work.notify && ("Notification" in window) && Notification.permission === "granted") { toast("通知已经开启"); return; }
      enableNotify();
    });
    var onDockChange = function () {
      syncCapsuleHost(cap);
      if (isDocked()) {
        cap.style.left = ""; cap.style.top = ""; cap.style.right = ""; cap.style.bottom = "";
        cap.classList.remove("dragging");
      } else {
        if (cap.style.left) placeCapsule(cap);
        if (!$("#w-faptray").hidden) placeTray(tray, cap);
      }
    };
    if (dockedQ.addEventListener) dockedQ.addEventListener("change", onDockChange);
    else if (dockedQ.addListener) dockedQ.addListener(onDockChange);
    window.addEventListener("resize", onDockChange);
  }
  function enableNotify() {
    unlockAudio();
    if (!("Notification" in window)) {
      S.work.notify = true; write("web:notify", true); paintNotify();
      toast("此浏览器不支持系统通知，页面打开时会响铃");
      return;
    }
    var ask = Notification.permission === "granted" ? Promise.resolve("granted") : Notification.requestPermission();
    ask.then(function (p) {
      S.work.notify = true; write("web:notify", true); paintNotify();
      toast(p === "granted" ? "到点提醒已开启" : "通知权限被拒绝，页面打开时仍会响铃");
      checkDueTasks();
    }).catch(function () {
      S.work.notify = true; write("web:notify", true); paintNotify();
      toast("到点提醒已开启（仅页面内响铃）");
    });
  }


  /* ---------------- 记录 ---------------- */
  function ensureNote() { if (!S.note.loaded) loadNotes(); }

  function loadNotes() {
    var current = W.poll.guard("notes");
    return W.api.get("notes", { ttl: 0 }).then(function (d) {
      if (!current()) return;
      S.note.items = (d && d.items) || [];
      S.note.tags = (d && d.tags) || [];
      S.note.loaded = true;
      renderNotes();
      renderTagManager();
    }).catch(function () {
      if (S.note.items.length) { toast("记录刷新失败，已保留上一份"); return; }
      $("#nt-count").textContent = "加载失败";
      $("#nt-list").innerHTML = '<div class="w-empty"><strong>记录没取到</strong><span>点这里重试</span></div>';
      var e = $("#nt-list .w-empty"); if (e) e.style.cursor = "pointer", e.addEventListener("click", function () { loadNotes(); });
    });
  }

  function stageName(v) {
    return ({ idea: "想法", plan: "计划", done: "已执行", review: "复盘" })[v] || "";
  }

  function renderNotes() {
    var host = $("#nt-list"); if (!host) return;
    var q = S.note.q.toLowerCase();
    var from = S.note.dateFrom || "", to = S.note.dateTo || "";
    var pool = S.note.items.filter(function (n) {
      var day = String(n.created_at || "").slice(0, 10);
      if (from && day && day < from) return false;
      if (to && day && day > to) return false;
      return !q || (String(n.content || "") + " " + (n.tags || []).join(" ")).toLowerCase().indexOf(q) >= 0;
    });
    var kind = S.note.kind || "note";
    var kindOf = function (n) {
      if (kind === "note") return ["idea", "note", "theme"].indexOf(n.kind) >= 0;
      if (kind === "analysis") return n.kind === "analysis";
      if (kind === "news") return n.kind === "news";
      return n.kind === "mark";
    };
    var inKind = pool.filter(kindOf);
    var counts = { note: 0, analysis: 0, mark: 0, news: 0 };
    pool.forEach(function (n) {
      if (["idea", "note", "theme"].indexOf(n.kind) >= 0) counts.note++;
      else if (n.kind === "analysis") counts.analysis++;
      else if (n.kind === "mark") counts.mark++;
      else if (n.kind === "news") counts.news++;
    });
    var tagsSeen = {};
    inKind.forEach(function (n) { (n.tags || []).forEach(function (t) { tagsSeen[t] = (tagsSeen[t] || 0) + 1; }); });
    if (S.note.tag && !tagsSeen[S.note.tag]) S.note.tag = "";
    var items = inKind.filter(function (n) {
      if (S.note.stage && kind === "note" && n.stage !== S.note.stage) return false;
      if (S.note.tag && (n.tags || []).indexOf(S.note.tag) < 0) return false;
      return true;
    });
    $("#nt-count").textContent = items.length + " 条";
    var khost = $("#nt-kind");
    if (khost) {
      khost.innerHTML = [["note", "记录"], ["analysis", "分析"], ["mark", "批注"], ["news", "资讯"]].map(function (x) {
        return '<button type="button" data-k="' + x[0] + '" aria-pressed="' + (kind === x[0]) + '">' + x[1] + (counts[x[0]] ? " " + counts[x[0]] : "") + "</button>";
      }).join("");
      $$("#nt-kind button").forEach(function (b) {
        b.addEventListener("click", function () { S.note.kind = b.dataset.k; S.note.tag = ""; S.note.stage = ""; renderNotes(); });
      });
    }
    var shost = $("#nt-stage");
    if (shost) {
      shost.hidden = kind !== "note";
      shost.innerHTML = [["", "全部"], ["idea", "想法"], ["plan", "计划"], ["done", "已执行"], ["review", "复盘"]].map(function (x) {
        return '<button class="w-chip" data-st="' + x[0] + '" aria-pressed="' + (S.note.stage === x[0]) + '" type="button">' + x[1] + "</button>";
      }).join("");
      $$("#nt-stage button").forEach(function (b) {
        b.addEventListener("click", function () { S.note.stage = b.dataset.st; renderNotes(); });
      });
    }
    var tags = ['<button class="w-chip" data-tag="" aria-pressed="' + (!S.note.tag) + '" type="button">全部标签</button>'].concat(Object.keys(tagsSeen).sort(function (a, b) { return tagsSeen[b] - tagsSeen[a]; }).slice(0, 20).map(function (t) {
      return '<button class="w-chip" data-tag="' + esc(t) + '" aria-pressed="' + (S.note.tag === t) + '" type="button">' + esc(t) + " " + tagsSeen[t] + "</button>";
    })).join("") + '<button class="w-chip w-tag-man" id="nt-tag-man" type="button">管理</button>';
    host.innerHTML = '<div class="w-notetags">' + tags + "</div>" + (items.length ? items.slice(0, 200).map(function (n) {
      var d = String(n.created_at || "");
      var tg = (n.tags || []).slice(0, 4).map(function (t) { return '<span class="tg">' + esc(t) + "</span>"; }).join("");
      var st = n.stage && n.stage !== "idea" && kind === "note" ? '<span class="tg">' + esc(stageName(n.stage)) + "</span>" : "";
      return '<div class="w-note" data-id="' + n.id + '"><div class="mt">' + (n.pinned ? '<span class="pin" title="已置顶">置顶</span>' : "") + esc(d.slice(5, 16)) + " " + st + tg + (n.stock_code ? '<span class="tg">' + esc(n.stock_code) + "</span>" : "") + '</div><div class="tx">' +
        esc(String(n.content || "").slice(0, 240)) + "</div>" + (String(n.answer || "").trim() ? '<div class="an">结论：' + esc(String(n.answer).slice(0, 120)) + "</div>" : "") + "</div>";
    }).join("") : '<div class="w-empty" style="min-height:240px"><strong>没有匹配的记录</strong><span>换个关键词或标签</span></div>');
    $$(".w-notetags .w-chip").forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.id === "nt-tag-man") { toggleTagManager(); return; }
        S.note.tag = b.dataset.tag || ""; renderNotes();
      });
    });
    $$("#nt-list .w-note").forEach(function (el) {
      el.addEventListener("click", async function () {
        var id = Number(el.dataset.id);
        var n = S.note.items.filter(function (x) { return x.id === id; })[0];
        if (!n) return;
        if (S.note.dirty && (!S.note.sel || S.note.sel.id !== id)) {
          if (!(await askConfirm("当前记录有未保存的改动，切换会丢掉。", { title: "未保存改动", ok: "丢弃并切换" }))) return;
        }
        S.note.sel = n; renderEditor(n); $$("#nt-list .w-note").forEach(function (x) { x.setAttribute("aria-selected", String(x === el)); });
      });
    });
    $("#nt-side-t").textContent = S.note.sel ? "编辑记录" : "记录";
    $("#nt-side-s").textContent = S.note.sel ? "改完点保存" : "选择左侧一条";
    if (!S.note.sel) {
      var ne = $("#nt-edit");
      if (ne) ne.innerHTML = '<div class="w-empty"><strong>选择左侧一条记录</strong><span>标题、正文、标签都能在这里直接改</span></div>';
    }
  }

  function tagCountsAll() {
    var m = {};
    (S.note.items || []).forEach(function (n) { (n.tags || []).forEach(function (t) { if (t) m[t] = (m[t] || 0) + 1; }); });
    return m;
  }
  function toggleTagManager() {
    var box = $("#nt-tagmgr"); if (!box) return;
    box.hidden = !box.hidden;
    if (!box.hidden) renderTagManager();
  }
  function renderTagManager() {
    var box = $("#nt-tagmgr"); if (!box || box.hidden) return;
    var m = tagCountsAll();
    var keys = Object.keys(m).sort(function (a, b) { return m[b] - m[a]; });
    $("#nt-tagmgr-list").innerHTML = keys.length ? keys.map(function (t) {
      return '<div class="w-tagrow" data-old="' + esc(t) + '"><span class="nm">' + esc(t) + '</span><span class="n">' + m[t] + ' 条</span>' +
        '<div class="w-spacer"></div><button class="w-btn" data-a="rename" type="button">改名</button><button class="w-btn" data-a="del" type="button">删除</button></div>';
    }).join("") : '<div class="w-empty" style="min-height:60px"><strong>还没有标签</strong><span>在记录编辑器里加第一个</span></div>';
    $$("#nt-tagmgr-list .w-tagrow").forEach(function (row) {
      var old = row.dataset.old;
      row.querySelector("[data-a=rename]").addEventListener("click", function () {
        row.classList.add("editing");
        row.innerHTML = '<input class="w-tinput" type="text" value="' + esc(old) + '" aria-label="标签新名">' +
          '<button class="w-btn" data-a="save" type="button">保存</button><button class="w-btn" data-a="cancel" type="button">取消</button>';
        var input = row.querySelector(".w-tinput"); input.focus(); input.select();
        row.querySelector("[data-a=cancel]").addEventListener("click", renderTagManager);
        var save = function () {
          var name = input.value.trim();
          if (!name || name === old) { renderTagManager(); return; }
          W.api.post("tags/rename", { old: old, new: name }).then(function () {
            toast("标签已改名为 " + name);
            if (S.note.tag === old) S.note.tag = name;
            return loadNotes();
          }).catch(function () { toast("改名没成功"); });
        };
        row.querySelector("[data-a=save]").addEventListener("click", save);
        input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") renderTagManager(); });
      });
      var del = row.querySelector("[data-a=del]");
      del.addEventListener("click", function () {
        if (del.dataset.arm !== "1") {
          del.dataset.arm = "1"; del.textContent = "再按一次";
          setTimeout(function () { if (del.dataset.arm === "1") { del.dataset.arm = "0"; del.textContent = "删除"; } }, 2200);
          return;
        }
        del.disabled = true;
        W.api.post("tags/rename", { old: old, new: "" }).then(function () {
          toast("标签已删除");
          if (S.note.tag === old) S.note.tag = "";
          return loadNotes();
        }).catch(function () { del.disabled = false; toast("删除没成功"); });
      });
    });
  }

  function renderEditor(n) {
    var host = $("#nt-edit"); if (!host) return;
    n = n || { content: "", tags: [] };
    $("#nt-side-t").textContent = n.id ? "编辑记录" : "写一条";
    $("#nt-side-s").textContent = n.id ? "改完点保存" : "存到工作台";
    var curKind = ["analysis", "mark", "news"].indexOf(n.kind) >= 0 ? n.kind : "note";
    var curStage = n.stage || "idea";
    var extra = !!(n.stock_code || n.memo || n.answer || n.pinned);
    host.innerHTML = '<div class="w-note-meta">' + (n.id ? "创建于 " + esc(String(n.created_at || "").slice(0, 16)) : "新记录") + "</div>" +
      '<textarea id="nt-text" placeholder="写点什么…" aria-label="记录内容">' + esc(n.content || "") + "</textarea>" +
      '<div class="w-note-selects"><label>类型<select id="nt-kind-sel">' +
      [["note", "记录"], ["analysis", "分析"], ["mark", "批注"], ["news", "资讯"]].map(function (x) { return '<option value="' + x[0] + '"' + (curKind === x[0] ? " selected" : "") + ">" + x[1] + "</option>"; }).join("") +
      '</select></label><label>阶段<select id="nt-stage-sel">' +
      [["idea", "想法"], ["plan", "计划"], ["done", "已执行"], ["review", "复盘"]].map(function (x) { return '<option value="' + x[0] + '"' + (curStage === x[0] ? " selected" : "") + ">" + x[1] + "</option>"; }).join("") +
      '</select></label></div>' +
      '<input id="nt-tags" type="text" placeholder="标签，用逗号分隔" value="' + esc((n.tags || []).join(",")) + '">' +
      '<details class="w-note-more"' + (extra ? " open" : "") + '><summary>关联代码 / 备注 / 结论</summary>' +
      '<div class="w-note-more-grid"><label>关联代码<input id="nt-code" type="text" maxlength="12" placeholder="如 600519" value="' + esc(n.stock_code || "") + '"></label>' +
      '<label>备注<input id="nt-memo" type="text" maxlength="120" placeholder="可选" value="' + esc(n.memo || "") + '"></label></div>' +
      '<label class="w-note-answer">结论<textarea id="nt-answer" rows="2" maxlength="500" placeholder="可选，AI 或人工结论">' + esc(n.answer || "") + "</textarea></label></details>" +
      '<div class="w-note-actions"><button class="w-btn" id="nt-pin" type="button" aria-pressed="' + (!!n.pinned) + '">' + (n.pinned ? "已置顶" : "置顶") + '</button>' +
      '<button class="w-btn" id="nt-ai" type="button">AI 整理</button><button class="w-btn" data-tone="primary" id="nt-save" type="button">保存</button>' +
      (n.id ? '<button class="w-btn" id="nt-del" type="button">删除</button>' : "") + "</div>";
    var save = $("#nt-save"), del = $("#nt-del"), text = $("#nt-text"), tags = $("#nt-tags");
    S.note.dirty = false;
    host.querySelectorAll("textarea, input, select").forEach(function (el) {
      el.addEventListener("input", function () { S.note.dirty = true; });
      el.addEventListener("change", function () { S.note.dirty = true; });
    });
    var kindSel = $("#nt-kind-sel"), stageSel = $("#nt-stage-sel");
    var code = $("#nt-code"), memo = $("#nt-memo"), answer = $("#nt-answer"), pin = $("#nt-pin");
    var pinned = !!n.pinned;
    if (pin) pin.addEventListener("click", function () {
      pinned = !pinned;
      pin.setAttribute("aria-pressed", String(pinned));
      pin.textContent = pinned ? "已置顶" : "置顶";
    });
    if (kindSel) kindSel.addEventListener("change", function () { if (stageSel) stageSel.disabled = kindSel.value !== "note"; });
    var aiBtn = $("#nt-ai");
    if (aiBtn) aiBtn.addEventListener("click", function () {
      var v = text.value.trim(); if (!v) { text.focus(); toast("先写点什么"); return; }
      if (aiBtn.dataset.busy === "1") return;
      aiBtn.dataset.busy = "1"; aiBtn.disabled = true; var old = aiBtn.textContent; aiBtn.textContent = "整理中…";
      W.api.post("ai/note", { text: v }).then(function (d) {
        text.value = (d && d.content) || v;
        if (tags && d && d.tags && d.tags.length) tags.value = d.tags.slice(0, 6).join("，");
        if (stageSel && d && d.stage) stageSel.value = d.stage;
        if (d && d.stage && kindSel && kindSel.value !== "note") stageSel.value = d.stage;
        toast("已整理，可以再改");
      }).catch(function () { toast("整理失败，稍后再试"); }).then(function () {
        aiBtn.dataset.busy = "0"; aiBtn.disabled = false; aiBtn.textContent = old;
      });
    });
    save.addEventListener("click", function () {
      var v = text.value.trim(); if (!v) { text.focus(); return; }
      var tg = tags.value.split(/[,，\s]+/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8);
      var kd = kindSel ? kindSel.value : "note";
      var st = kd === "note" && stageSel ? stageSel.value : "";
      save.disabled = true;
      var body = { content: v, tags: tg, kind: kd, stage: st,
        stock_code: (code && code.value.trim()) || null,
        memo: (memo && memo.value.trim()) || "",
        answer: (answer && answer.value.trim()) || "",
        pinned: pinned ? 1 : 0 };
      var wasNew = !n.id;
      var p = n.id ? W.api.patch("notes/" + n.id, body) : W.api.post("notes", body);
      p.then(function (r) {
        var nid = n.id || (r && r.id);
        if (wasNew && nid) n.id = nid; // POST 已落库：补丁失败重试只走 PATCH，不重复创建
        if (wasNew && nid && (body.memo || body.answer || body.pinned)) {
          return W.api.patch("notes/" + nid, body).then(function () { return r; });
        }
        return r;
      }).then(function (r) {
        S.note.dirty = false;
        toast("已保存"); S.note.loaded = false;
        var nid = n.id || (r && r.id);
        return loadNotes().then(function () {
          var got = S.note.items.filter(function (x) { return x.id === nid; })[0];
          if (got) { S.note.sel = got; renderEditor(got); }
        });
      }).catch(function () { save.disabled = false; toast(n.id ? "补丁没保存成功，再点保存只补这一段" : "没保存成功，稍后再试"); });
    });
    if (del) del.addEventListener("click", async function () {
      if (!(await askConfirm("删除后不可恢复。", { title: "删除这条记录", ok: "删除" }))) return;
      W.api.del("notes/" + n.id).then(function () {
        toast("已删除"); S.note.sel = null; S.note.loaded = false; loadNotes(); renderEditor(null);
      }).catch(function () { toast("没删成功"); });
    });
  }

  /* ---------------- 新闻 ---------------- */
  function ensureNews() { if (!S.news.items.length) { loadNews(); loadTopics(); } }

  function loadNews(page, append) {
    page = page || 1;
    var at = S.news.filter;
    if (at === "digest") return;
    var only = at === "unread" ? "unread" : at === "read" ? "read" : "all";
    var current = W.poll.guard("news");
    return W.api.get("news/inbox?only=" + only + "&size=50&page=" + page, { ttl: 15000 }).then(function (d) {
      if (!current() || S.news.filter !== at) return;
      var items = (d && d.items) || [];
      S.news.items = append ? S.news.items.concat(items) : items;
      S.news.page = (d && d.page) || page;
      S.news.pages = (d && d.pages) || 1;
      S.news.total = (d && d.total) || S.news.items.length;
      renderNews();
      var _nss = d && d.source_status;
      $("#nw-count").textContent = S.news.total + " 条" +
        ((_nss && _nss.degraded && _nss.message) ? " · " + _nss.message : "");
      var rp = $("#nw-readpage"); if (rp) rp.hidden = S.news.filter !== "unread";
    }).catch(function () {
      if (S.news.items.length) { toast("资讯刷新失败，已保留已加载内容"); return; }
      $("#nw-count").textContent = "加载失败";
      $("#nw-list").innerHTML = '<div class="w-empty"><strong>资讯没取到</strong><span>点这里重试</span></div>';
      var e = $("#nw-list .w-empty"); if (e) e.style.cursor = "pointer", e.addEventListener("click", function () { $("#nw-count").textContent = "—"; e.remove(); loadNews(1); });
    });
  }
  function loadTopics() {
    var current = W.poll.guard("topics");
    return W.api.get("tags", { ttl: 20000 }).then(function (d) {
      if (!current()) return;
      var hot = (d && d.hot) || [];
      $("#nw-topics").innerHTML = hot.length ? hot.slice(0, 14).map(function (t) {
        var p = num(t.pct);
        return '<div class="w-topic"><span>' + esc(t.name) + '</span><span class="p ' + (p > 0 ? "w-up" : p < 0 ? "w-down" : "w-flat") + '">' + W.fmt.pct(p) + "</span></div>";
      }).join("") : '<div class="w-empty" style="min-height:120px">暂无板块数据</div>';
    }).catch(function () {});
  }

  /* 新闻总结：从 HD 版 /digest 直接搬过来的数据结构（首行总览 + ## 分段 + - 条目）
     每个条目保留原始 {{nID}}，渲染时变成可点的「原文」 */
  function dgParse(content) {
    var lead = [], secs = [];
    String(content || "").split("\n").forEach(function (line) {
      var t = line.trim();
      if (!t) return;
      if (t.charAt(0) === "#") {
        var h = t.replace(/^#+\s*/, "");
        var m = h.match(/^(.*?)\s*[·:：]\s*(\d+)\s*条\s*$/);
        secs.push({ title: m ? m[1].trim() : h, count: m ? Number(m[2]) : null, items: [] });
      } else if (secs.length) {
        secs[secs.length - 1].items.push(t.replace(/^[-•]\s*/, ""));
      } else {
        lead.push(t.replace(/^[-•]\s*/, ""));
      }
    });
    return { lead: lead.join(" "), secs: secs };
  }
  function dgHtml(s) {
    var text = String(s || "");
    var re = /\{\{n(\d+)\}\}(?:[、,，\s]*\{\{n\d+\}\})*/g, out = "", last = 0, m;
    while ((m = re.exec(text))) {
      out += esc(text.slice(last, m.index));
      var ids = [];
      String(m[0]).replace(/\{\{n(\d+)\}\}/g, function (_, id) { ids.push(id); return ""; });
      var uniq = Array.from(new Set(ids));
      out += '<button type="button" class="w-dg-src" data-news="' + uniq.join(",") + '" title="查看原文">' + (uniq.length > 1 ? "原文" + uniq.length : "原文") + "</button>";
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }
  function loadDigest(force, limit) {
    var d = S.news.digest;
    if (d.busy || (d.loaded && !force)) { renderDigest(); return; }
    d.busy = true;
    var n = Math.max(10, Math.min(60, limit || d.shown || 10));
    $("#nw-count").textContent = "总结加载中…";
    $("#nw-list").innerHTML = '<div class="w-empty"><strong>正在生成总结</strong><span>拉取最近两个时段的摘要</span></div>';
    var current = W.poll.guard("digest");
    W.api.get("digest?limit=" + n, { ttl: force ? 0 : 300000 }).then(function (r) {
      if (!current()) return;
      d.items = (r && r.items) || [];
      d.total = num(r && r.total, d.items.length);
      d.shown = d.items.length;
      d.loaded = true;
      renderDigest();
    }).catch(function () {
      $("#nw-count").textContent = "总结加载失败";
      $("#nw-list").innerHTML = '<div class="w-empty"><strong>总结没取到</strong><span>点这里重试</span></div>';
      var e = $("#nw-list .w-empty"); if (e) e.style.cursor = "pointer", e.addEventListener("click", function () { d.loaded = false; loadDigest(true); });
    }).then(function () { d.busy = false; });
  }
  function renderDigest() {
    var host = $("#nw-list");
    var d = S.news.digest;
    var rp = $("#nw-readpage"); if (rp) rp.hidden = true;
    $("#nw-count").textContent = d.total ? "总结 " + d.items.length + " / " + d.total : "总结";
    if (!d.items.length) {
      host.innerHTML = '<div class="w-empty"><strong>暂无总结</strong><span>总结每天早晚各生成一次</span></div>';
      return;
    }
    host.innerHTML = d.items.map(function (it) {
      var p = dgParse(it.content);
      var slot = it.slot === "pm" ? "晚" : "早";
      return '<article class="w-digest" data-day="' + esc(it.day || "") + '" data-slot="' + esc(it.slot || "") + '">' +
        '<header><span class="d">' + esc(String(it.day || "").slice(5)) + " · " + slot + '</span><span class="k">' + esc(it.slot === "pm" ? "晚间总结" : "早间总结") + '</span><div class="w-spacer"></div><span class="t">' + esc(String(it.window_end || it.updated_at || "").slice(11, 16)) + '</span></header>' +
        (p.lead ? '<p class="lead">' + dgHtml(p.lead) + "</p>" : "") +
        p.secs.map(function (s) {
          return '<section class="dg-sec"><h4>' + esc(s.title) + (s.count != null ? '<span class="n">' + s.count + ' 条</span>' : "") + "</h4><ul>" +
            s.items.map(function (x) { return "<li>" + dgHtml(x) + "</li>"; }).join("") + "</ul></section>";
        }).join("") +
        "</article>";
    }).join("") + (d.items.length < d.total && d.items.length < 60 ? '<div style="padding:14px 16px;text-align:center"><button class="w-btn" id="nw-dgmore" type="button">再取 10 张（已 ' + d.items.length + " / " + d.total + '）</button></div>' :
      d.items.length >= 60 && d.total > 60 ? '<div class="w-dg-bound">已到 60 张上限 · 更早的总结不再展开</div>' : "");
    var more = $("#nw-dgmore");
    if (more) more.addEventListener("click", function () {
      more.disabled = true; more.textContent = "加载中…";
      loadDigest(true, Math.min(60, d.items.length + 10));
    });
    $$("#nw-list .w-dg-src").forEach(function (b) {
      b.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); openNewsReader(b.dataset.news); });
    });
  }

  function renderNews() {
    var f = S.news.filter;
    if (f === "digest") return;
    var items = S.news.items.filter(function (n) {
      if (f !== "hot") return true;
      var lv = String(n.level || "").toUpperCase();
      return lv === "A" || lv === "B" || num(n.weight) >= 4;
    });
    var host = $("#nw-list");
    if (!items.length) {
      host.innerHTML = '<div class="w-empty"><strong>暂无资讯</strong><span>数据源暂未返回，15 秒后自动刷新 · 点此立即重试</span></div>';
      var e = $("#nw-list .w-empty");
      if (e) { e.style.cursor = "pointer"; e.addEventListener("click", function () { e.remove(); loadNews(); }); }
      return;
    }
    host.innerHTML = items.slice(0, 400).map(function (n) {
      var d = String(n.published_at || n.created_at || n.day || "");
      var lv = String(n.level || "").toUpperCase();
      var cat = (lv === "A" || lv === "B") ? lv + " · " + (n.category || "资讯") : (n.category || n.source || "资讯");
      return '<div class="w-new" data-id="' + n.id + '" data-read="' + S.news.read.has(n.id) + '">' +
        '<span class="tm">' + esc(d.slice(5, 16)) + "</span>" +
        '<div><div class="ti">' + esc(n.title) + "</div>" + (n.body ? '<div class="bd">' + esc(n.body) + "</div>" : "") + "</div>" +
        '<span class="cat' + (lv === "A" ? " is-a" : "") + '">' + esc(cat) + "</span></div>";
    }).join("") + (S.news.page < S.news.pages ? '<div style="padding:14px 16px;text-align:center"><button class="w-btn" id="nw-more" type="button">加载更多 · 第 ' + S.news.page + " / " + S.news.pages + ' 页</button></div>' : "");
    var more = $("#nw-more");
    if (more) more.addEventListener("click", function () { more.disabled = true; more.textContent = "加载中…"; loadNews(S.news.page + 1, true); });
    $$(".w-new", host).forEach(function (el) {
      var id = Number(el.dataset.id), t = 0;
      el.addEventListener("click", function () { openNewsReader(String(id)); });
      el.addEventListener("mouseenter", function () {
        t = setTimeout(function () {
          el.dataset.read = "true"; S.news.read.add(id); write("web:read", Array.from(S.news.read).slice(-500));
        }, 400);
      });
      el.addEventListener("mouseleave", function () { clearTimeout(t); });
      el.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, [
          { label: "复制标题", run: function () { copy(el.querySelector(".ti").textContent); } },
          { label: "标为未读", run: function () { el.dataset.read = "false"; S.news.read.delete(id); write("web:read", Array.from(S.news.read)); } }
        ], "资讯");
      });
    });
  }

  /* ---------------- 轮询（统一调度，见 web-api.js W.poll） ----------------
     间隔与原来一致：行情/工作 5 秒、到点检查/资讯 15 秒。
     统一调度负责：同任务在途不重叠、页面隐藏整表暂停、回前台合并补跑、
     序号丢弃旧响应；这里只声明每个任务的间隔与生效条件。 */
  function stopPoll() { W.poll.stop(); }
  function startPoll() {
    var awake = function () { return !W.__loginGateOn; };
    W.poll.add("quotes", 5000, function () { return loadQuotes(true); },
      { when: function () { return awake() && S.view === "quotes" && canView("quotes"); } });
    W.poll.add("work", 5000, function () { return loadWork(); },
      { when: function () {
          if (!awake() || S.view !== "work") return false;
          // 编辑器开着/正在输入时不全量重渲染，免得冲掉编辑状态
          var ed = $("#wk-editor"), fm = $("#wk-fmode");
          return !((ed && !ed.hidden) || (fm && !fm.hidden) || editable());
        } });
    W.poll.add("due", 15000, function () { checkDueTasks(); },
      { when: awake });
    W.poll.add("news", 15000, function () { return loadNews(); },
      // 已翻到第 2 页以后不轮询重置分页；回到第 1 页/切换筛选时自然刷新
      { when: function () { return awake() && S.view === "news" && S.news.filter !== "digest" && S.news.page <= 1; } });
    W.poll.start();
  }

  /* ---------------- 键盘与顶栏 ---------------- */
  function bindChrome() {
    document.addEventListener("click", function (e) {
      if (e.target && e.target.id === "q-sidex") {
        $("#q-side").dataset.open = "false";
        var sb2 = $("#q-head .w-sidebtn"); if (sb2) sb2.setAttribute("aria-pressed", "false");
      }
    });
    var qmode = $("#q-mode");
    if (qmode) qmode.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      setQuoteMode(b.dataset.m || "watch");
    });
    var wsub = $("#q-wsub");
    if (wsub) wsub.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      setWatchTab(b.dataset.wt || "feed");
    });
    var mksub = $("#mk-sub");
    if (mksub) mksub.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      setMktTab(b.dataset.mt || "quote");
    });
    var mkt = $("#q-market");
    if (mkt) mkt.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.dataset.mk) {
        S.quotes.xmkt = b.dataset.mk;
        if (S.quotes.market) renderMarket(S.quotes.market);
        return;
      }
      if (b.dataset.by) {
        S.quotes.rankBy = b.dataset.by;
        $$("#rank-seg button").forEach(function (x) { x.setAttribute("aria-pressed", String(x.dataset.by === S.quotes.rankBy)); });
        loadRank(); return;
      }
      if (b.dataset.f) {
        S.quotes.rankFilters = S.quotes.rankFilters || {};
        S.quotes.rankFilters[b.dataset.f] = !S.quotes.rankFilters[b.dataset.f];
        b.setAttribute("aria-pressed", String(!!S.quotes.rankFilters[b.dataset.f]));
        loadRank(); return;
      }
      if (b.dataset.hd) {
        S.quotes.hotDay = b.dataset.hd;
        if (S.quotes.hot) renderHot(S.quotes.hot);
      }
    });
    var quickSave = $("#nt-quick-save");
    var quickAI = $("#nt-quick-ai");
    if (quickAI) quickAI.addEventListener("click", function () {
      var box = $("#nt-quick"), v = (box.value || "").trim();
      if (!v) { box.focus(); return; }
      if (quickAI.dataset.busy === "1") return;
      quickAI.dataset.busy = "1"; quickAI.disabled = true; var old = quickAI.textContent; quickAI.textContent = "整理中…";
      W.api.post("ai/note", { text: v }).then(function (d) {
        box.value = (d && d.content) || v;
        S.note.quickMeta = { stage: (d && d.stage) || "idea", tags: (d && d.tags) || [] };
        toast("已整理，可以再改");
      }).catch(function () { toast("整理失败，稍后再试"); }).then(function () {
        quickAI.dataset.busy = "0"; quickAI.disabled = false; quickAI.textContent = old;
      });
    });
    var saveQuick = function () {
      var box = $("#nt-quick"), v = (box.value || "").trim();
      if (!v) { box.focus(); return; }
      quickSave.disabled = true;
      var meta = S.note.quickMeta || {};
      W.api.post("notes", { content: v, tags: meta.tags || [], kind: "note", stage: meta.stage || "idea" }).then(function () {
        box.value = ""; S.note.quickMeta = null; quickSave.disabled = false; toast("已记下"); S.note.loaded = false; loadNotes();
      }).catch(function () { quickSave.disabled = false; toast("没保存成功"); });
    };
    if (quickSave) {
      quickSave.addEventListener("click", saveQuick);
      $("#nt-quick").addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveQuick(); } });
    }
    $("#nt-new").addEventListener("click", function () { S.note.sel = null; renderEditor(null); $$("#nt-list .w-note").forEach(function (x) { x.setAttribute("aria-selected", "false"); }); });
    var ntq = $("#nt-q");
    if (ntq) ntq.addEventListener("input", function () { S.note.q = ntq.value.trim(); renderNotes(); });
    $("#w-density").addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      setDensity(b.dataset.d);
    });
    var themeBtn = $("#w-theme");
    var syncTheme = function (t) {
      document.documentElement.setAttribute("data-w-theme", t);
      themeBtn.setAttribute("aria-pressed", String(t === "light"));
      themeBtn.title = t === "light" ? "切换到深色" : "切换到浅色";
    };
    syncTheme(document.documentElement.getAttribute("data-w-theme") === "light" ? "light" : "dark");
    themeBtn.addEventListener("click", function () {
      var cur = document.documentElement.getAttribute("data-w-theme") === "light" ? "light" : "dark";
      var t = cur === "dark" ? "light" : "dark";
      syncTheme(t); write("web:theme", t);
      if (S.view === "quotes") drawChart();
    });
    $("#w-navbtn").addEventListener("click", function () {
      var c = document.body.dataset.wNav === "compact" ? "full" : "compact";
      document.body.dataset.wNav = c; write("web:nav", c);
    });
    var gsb = $("#w-gsbtn");
    if (gsb) gsb.addEventListener("click", function () { openGlobalSearch(""); });
    $("#w-q").addEventListener("input", function (e) { S.quotes.q = e.target.value; if (S.view === "quotes") renderWatch(); });
    $("#w-q").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); openGlobalSearch($("#w-q").value.trim()); }
    });
    $("#w-gs-x").addEventListener("click", closeGlobalSearch);
    $("#w-gs").addEventListener("click", function (e) { if (e.target.id === "w-gs") closeGlobalSearch(); });
    $("#w-gs-in").addEventListener("input", function (e) {
      var q = e.target.value.trim(); clearTimeout(gsTimer); gsTimer = setTimeout(function () { gsRun(q); }, 280);
    });
    $("#w-gs-in").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); clearTimeout(gsTimer); gsRun(e.target.value.trim()); } });
    $("#q-filters").addEventListener("click", function (e) {
      var b = e.target.closest(".w-chip"); if (!b) return;
      S.quotes.filter = b.dataset.f;
      $$("#q-filters .w-chip").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      renderWatch();
    });
    $("#wk-chips").addEventListener("click", function (e) {
      var b = e.target.closest(".w-chip"); if (!b) return;
      S.work.filter = b.dataset.f;
      $$("#wk-chips .w-chip").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      renderTasks();
    });
    var notifyBtn = $("#wk-notify");
    if (notifyBtn) notifyBtn.addEventListener("click", function () {
      if (!S.work.notify) enableNotify();
      else { checkDueTasks(); toast("到点提醒已开启"); }
    });
    paintNotify();
    /* 记录日期区间：与阶段/标签同一过滤层，不新增页签 */
    var nf = $("#nt-date-from"), nto = $("#nt-date-to"), nc = $("#nt-date-clear");
    if (nf) nf.addEventListener("change", function () { S.note.dateFrom = nf.value || ""; renderNotes(); });
    if (nto) nto.addEventListener("change", function () { S.note.dateTo = nto.value || ""; renderNotes(); });
    if (nc) nc.addEventListener("click", function () {
      S.note.dateFrom = ""; S.note.dateTo = "";
      if (nf) nf.value = ""; if (nto) nto.value = "";
      renderNotes();
    });
    var nrx = $("#nw-reader-x"), nr = $("#nw-reader");
    if (nrx) nrx.addEventListener("click", closeNewsReader);
    if (nr) nr.addEventListener("click", function (e) { if (e.target === nr) closeNewsReader(); });
    var nwrp = $("#nw-readpage");
    if (nwrp) nwrp.addEventListener("click", function () {
      if (nwrp.dataset.busy === "1") return;
      nwrp.dataset.busy = "1"; nwrp.disabled = true;
      W.api.post("news/read-pages", { pages: [S.news.page || 1], size: 50, max_id: null, level: null }).then(function (r) {
        toast(r && r.read ? "已标 " + r.read + " 条已读" : "这页已经读过了");
        return loadNews(1);
      }).catch(function () { toast("标记失败，稍后再试"); }).then(function () {
        nwrp.dataset.busy = "0"; nwrp.disabled = false;
      });
    });
    $("#nw-chips").addEventListener("click", function (e) {
      var b = e.target.closest(".w-chip"); if (!b) return;
      S.news.filter = b.dataset.f;
      $$("#nw-chips .w-chip").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      if (S.news.filter === "digest") loadDigest();
      else { $("#nw-readpage").hidden = S.news.filter !== "unread"; loadNews(1); }
    });
    var wmode = $("#wk-mode");
    if (wmode) wmode.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      setWorkMode(b.dataset.m || "sch");
    });
    $("#wk-new").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); var v = e.target.value.trim(); openTaskEditor(null, v); e.target.value = ""; } });
    $("#wk-newbtn").addEventListener("click", function () { var inp = $("#wk-new"); var v = inp.value.trim(); openTaskEditor(null, v); inp.value = ""; });
    var ed = $("#wk-editor");
    if (ed) {
      $("#wk-ed-x").addEventListener("click", closeTaskEditor);
      $("#wk-ed-cancel").addEventListener("click", closeTaskEditor);
      $("#wk-ed-save").addEventListener("click", saveTask);
      $("#wk-ed-del").addEventListener("click", deleteTask);
      ed.addEventListener("click", function (e) { if (e.target === ed) closeTaskEditor(); });
      $("#wk-ed-title").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); saveTask(); } });
    }
    var fmode = $("#wk-fmode");
    if (fmode) {
      $("#wk-fm-x").addEventListener("click", closeFocusEditor);
      $("#wk-fm-cancel").addEventListener("click", closeFocusEditor);
      $("#wk-fm-save").addEventListener("click", saveFocusMode);
      $("#wk-fm-del").addEventListener("click", deleteFocusMode);
      bindFocusRows();
      var fmEnd = $("#wk-fm-end");
      if (fmEnd) fmEnd.addEventListener("input", function () { fmState.end = fmEnd.value; fmCalc(); });
      var fmRep = $("#wk-fm-rep");
      if (fmRep) fmRep.addEventListener("click", function (e) {
        var b = e.target.closest("[data-rep]"); if (!b) return;
        var v = b.dataset.rep;
        if (v === "every") { fmState.days = []; fmState.dkind = ""; }
        else if (v === "work") { fmState.days = [1, 2, 3, 4, 5]; fmState.dkind = "work"; }
        else if (v === "off") { fmState.days = []; fmState.dkind = "off"; }
        else { fmState.dkind = ""; if (!fmState.days.length) fmState.days = [1, 2, 3, 4, 5]; }
        paintFmDays();
      });
      var fmWeek = $("#wk-fm-week");
      if (fmWeek) fmWeek.addEventListener("click", function (e) {
        var b = e.target.closest("[data-wd]"); if (!b) return;
        var n = Number(b.dataset.wd);
        fmState.dkind = "";
        fmState.days = fmState.days.indexOf(n) >= 0 ? fmState.days.filter(function (x) { return x !== n; }) : fmState.days.concat([n]).sort();
        if (!fmState.days.length) fmState.days = [n];
        paintFmDays();
      });
      var fmAuto = $("#wk-fm-auto");
      if (fmAuto) fmAuto.addEventListener("click", function () { fmState.auto = !fmState.auto; paintFmDays(); });
      var fmRing = $("#wk-fm-ring");
      if (fmRing) fmRing.addEventListener("click", function () { fmState.ring = !fmState.ring; paintFmDays(); });
      fmode.addEventListener("click", function (e) { if (e.target === fmode) closeFocusEditor(); });
    }
    var ds = $("#wk-daysheet");
    if (ds) {
      $("#wk-ds-x").addEventListener("click", closeDaySheet);
      ds.addEventListener("click", function (e) { if (e.target === ds) closeDaySheet(); });
    }
    var skset = $("#wk-skset");
    if (skset) {      $("#sk-set-x").addEventListener("click", closeShiftSettings);
      skset.addEventListener("click", function (e) { if (e.target === skset) closeShiftSettings(); });
    }
    var sksub = $("#wk-sksub");
    if (sksub) {
      $("#sksub-back").addEventListener("click", closeSkSub);
      $("#sksub-x").addEventListener("click", closeShiftSettings);
      sksub.addEventListener("click", function (e) { if (e.target === sksub) closeSkSub(); });
    }
    var aip = $("#wk-aipanel");
    if (aip) {
      $("#wk-ai").addEventListener("click", openWorkAi);
      $("#wk-ai-x").addEventListener("click", closeWorkAi);
      $("#wk-ai-run").addEventListener("click", sendWorkAi);
      aip.addEventListener("click", function (e) { if (e.target === aip) closeWorkAi(); });
      $("#wk-ai-in").addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendWorkAi(); } });
    }
    $("#wk-bulkclear").addEventListener("click", function () {
      S.work.sel.clear(); $$("#wk-list tbody tr").forEach(function (x) { x.setAttribute("aria-selected", "false"); }); paintBulk();
    });
    $("#wk-bulkdel").addEventListener("click", async function () {
      var ids = Array.from(S.work.sel || []); if (!ids.length) return;
      if (!(await askConfirm("选中的 " + ids.length + " 条日程会一并移除，且不可恢复。", { title: "删除选中的 " + ids.length + " 条日程", ok: "删除" }))) return;
      Promise.all(ids.map(function (id) { return W.api.del("work/tasks/" + id); })).then(function () {
        toast("已删除 " + ids.length + " 条"); S.work.sel.clear(); loadWork();
      }).catch(function () { toast("有日程没删成功"); loadWork(); });
    });
    $("#w-fgo").addEventListener("click", function () {
      if (focus.run && focus.on) {
        // 暂停：记下冻结的剩余秒数，syncFocusRun 尊重它
        var info = focusRunInfo(focus.run);
        focus.pausedKey = focus.run.id + "|" + info.idx;
        focus.pausedLeft = focus.left;
        focus.on = false; clearInterval(focus.timer); focus.timer = 0;
      } else if (focus.run && focus.pausedKey) {
        // 继续：把 cur_start 往后挪暂停时长，服务端墙钟口径与剩余时间对齐
        var used = Math.max(0, focus.total - focus.pausedLeft);
        focus.pausedKey = "";
        focus.on = true; focus.timer = setInterval(tickFocus, 1000);
        W.api.patch("work/focus/runs/" + focus.run.id, { cur_start: bjtStamp(Date.now() - used * 1000).slice(0, 16) })
          .catch(function () { toast("继续计时没同步上"); });
      } else {
        focus.on = !focus.on;
        if (focus.on) focus.timer = setInterval(tickFocus, 1000); else clearInterval(focus.timer);
      }
      paintFocus();
    });
    $$("#w-nav button").length || renderNav();
  }

  function setDensity(d) {
    // 清理历史污染值（带引号累积）并白名单校验
    try { d = JSON.parse(d); } catch (e) {}
    if (["compact", "comfortable", "spacious"].indexOf(d) < 0) d = "comfortable";
    document.documentElement.setAttribute("data-w-density", d);
    write("web:density", d);
    $$("#w-density button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.d === d)); });
    if (S.view === "quotes") drawChart();
  }

  document.addEventListener("keydown", function (e) {
    var mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === "k" || e.key === "K")) { e.preventDefault(); openGlobalSearch(""); return; }
    if (mod && (e.key === "r" || e.key === "R")) {
      e.preventDefault();
      W.api.drop();
      if (S.view === "quotes") loadQuotes();
      if (S.view === "work") loadWork();
      if (S.view === "news") { loadNews(); loadTopics(); }
      toast("已刷新");
      return;
    }
    if (mod && (e.key === "=" || e.key === "+")) { e.preventDefault(); cycleDensity(1); return; }
    if (mod && e.key === "-") { e.preventDefault(); cycleDensity(-1); return; }
    if (!editable() && (e.key === "f" || e.key === "F")) { e.preventDefault(); toggleChartFull(); return; }
    if (!editable() && e.key === "/") { e.preventDefault(); openGlobalSearch(""); return; }
    if (e.key === "Escape") {
      if (pickOpen) { closePick(); return; }
      closeMenu(); if (!$("#w-gs").hidden) closeGlobalSearch(); if (!$("#nw-reader").hidden) closeNewsReader(); if (!$("#wk-monthpick").hidden) { closeMonthPick(); return; } if (!$("#wk-choose").hidden) { var ch = $("#wk-choose"); if (ch._chooseDone) ch._chooseDone(null); else ch.hidden = true; return; } if (!$("#wk-fmode").hidden) { closeFocusEditor(); return; } if (!$("#wk-daysheet").hidden) { closeDaySheet(); return; } if (!$("#wk-editor").hidden) closeTaskEditor(); if (!$("#wk-aipanel").hidden) closeWorkAi(); if (!$("#wk-sksub").hidden) { closeSkSub(); return; } if (!$("#wk-skset").hidden) closeShiftSettings(); return;
    }
  });

  function cycleDensity(dir) {
    var ds = ["compact", "comfortable", "spacious"];
    var cur = ds.indexOf(document.documentElement.getAttribute("data-w-density") || "comfortable");
    if (cur < 0) cur = 1;
    setDensity(ds[Math.max(0, Math.min(2, cur + dir))]);
  }
  function editable() { return /INPUT|TEXTAREA|SELECT/.test((document.activeElement && document.activeElement.tagName) || ""); }
  function toggleChartFull() {
    if (S.view !== "quotes") { toast("图表全屏只在行情页可用"); return; }
    var el = $("#page-quotes .w-chart-panel");
    if (!el) return;
    if (document.fullscreenElement) { document.exitFullscreen().catch(function () {}); return; }
    if (el.requestFullscreen) el.requestFullscreen().catch(function () { toast("这个浏览器不允许全屏"); });
    else toast("这个浏览器不支持全屏");
  }

  /* ---------------- 全局搜索 ---------------- */
  var gsTimer = 0, gsSeq = 0;

  function openGlobalSearch(q) {
    $("#w-gs").hidden = false;
    var inp = $("#w-gs-in");
    inp.value = q || "";
    try { inp.focus(); inp.select(); } catch (e) {}
    setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) {} }, 50);
    if (inp.value.trim()) gsRun(inp.value.trim());
  }
  function closeGlobalSearch() { $("#w-gs").hidden = true; gsSeq++; clearTimeout(gsTimer); }

  function gsRun(q) {
    q = String(q || "").trim();
    if (!q) { $("#w-gs-info").textContent = ""; $("#w-gs-body").innerHTML = '<div class="w-empty" style="min-height:160px"><strong>搜代码、名称、新闻标题或记录</strong><span>⌘K 随时打开</span></div>'; return; }
    var seq = ++gsSeq;
    $("#w-gs-body").innerHTML = '<div class="w-empty" style="min-height:160px">搜索「' + esc(q) + "」…</div>";
    W.api.get("global-search?q=" + encodeURIComponent(q) + "&limit=12", { ttl: 5000 }).then(function (d) {
      if (seq !== gsSeq) return;
      gsRender(d || {}, q);
    }).catch(function () { if (seq === gsSeq) $("#w-gs-body").innerHTML = '<div class="w-empty" style="min-height:160px">搜索没响应，稍后再试</div>'; });
  }

  function gsRender(d, q) {
    var stocks = canView("quotes") ? (d.stocks || []) : [], news = canView("news") ? (d.news || []) : [], notes = d.notes || [], marks = d.marks || [];
    $("#w-gs-info").textContent = "搜索「" + q + "」 · 个股 " + stocks.length + " · 新闻 " + news.length + " · 记录 " + notes.length + (marks.length ? " · 批注 " + marks.length : "");
    var sec = function (title, arr, html) {
      return '<div class="w-gs-sec"><div class="w-gs-h">' + title + ' <span class="w-sub">' + arr.length + "</span></div>" + html + "</div>";
    };
    var out = "";
    if (stocks.length) out += sec("个股", stocks, stocks.map(function (x) {
      var mark = x.tracked === "hold" ? '<span class="w-gs-mark hold">持仓</span>' : x.tracked === "watch" ? '<span class="w-gs-mark">关注</span>' : "";
      return '<button class="w-gs-row" type="button" data-code="' + esc(x.code) + '"><span class="nm">' + esc(x.name || x.code) + mark + '</span><span class="cd">' + esc(x.code) + '</span><span class="px">' + W.fmt.price(x.price) + '</span><span class="pc ' + clsOf(x.pct) + '">' + W.fmt.pct(x.pct) + "</span></button>";
    }).join(""));
    if (news.length) out += sec("新闻", news, news.map(function (n) {
      return '<button class="w-gs-item" type="button" data-news="' + n.id + '"><span class="mt">' + esc(String(n.published_at || n.day || "").slice(5, 16)) + " · " + esc(n.category || n.source || "资讯") + '</span><span class="tx">' + esc(n.title || "") + "</span></button>";
    }).join(""));
    if (notes.length) out += sec("记录", notes, notes.map(function (n) {
      return '<button class="w-gs-item" type="button" data-note="' + n.id + '"><span class="mt">' + esc(String(n.created_at || "").slice(5, 16)) + " · " + (n.kind === "analysis" ? "分析" : "记录") + '</span><span class="tx">' + esc(String(n.content || "").slice(0, 160)) + "</span></button>";
    }).join(""));
    if (marks.length) out += sec("批注", marks, marks.map(function (m) {
      return '<button class="w-gs-item" type="button" data-mark="' + m.id + '"><span class="mt">' + esc(String(m.day || "").slice(5)) + " · 批注</span><span class=\"tx\">" + esc(String(m.note || m.quote || "").slice(0, 160)) + "</span></button>";
    }).join(""));
    $("#w-gs-body").innerHTML = out || '<div class="w-empty" style="min-height:160px">没有找到「' + esc(q) + "」，换个关键词试试</div>";
    $$("#w-gs-body [data-code]").forEach(function (b) {
      b.addEventListener("click", function () {
        var code = b.dataset.code; closeGlobalSearch(); go("quotes"); setQuoteMode("watch"); setWatchTab("feed");
        S.quotes.sel = code; loadDetail(code);
      });
    });
    $$("#w-gs-body [data-news]").forEach(function (b) {
      b.addEventListener("click", function () {
        var el = b.querySelector(".tx"); b.dataset.open = b.dataset.open === "true" ? "false" : "true";
        if (b.dataset.open === "true") el.textContent = (news.filter(function (n) { return String(n.id) === b.dataset.news; })[0] || {}).content || el.textContent;
      });
    });
    $$("#w-gs-body [data-note]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = Number(b.dataset.note); closeGlobalSearch(); go("note");
        var pick = function () {
          var n = S.note.items.filter(function (x) { return x.id === id; })[0];
          if (n) { S.note.sel = n; renderEditor(n); $$("#nt-list .w-note").forEach(function (x) { var on = Number(x.dataset.id) === id; x.setAttribute("aria-selected", String(on)); if (on) x.scrollIntoView({ block: "center" }); }); }
        };
        if (S.note.loaded) pick(); else loadNotes().then(pick);
      });
    });
    $$("#w-gs-body [data-mark]").forEach(function (b) {
      b.addEventListener("click", function () { closeGlobalSearch(); go("note"); S.note.kind = "mark"; renderNotes(); });
    });
  }

  /* ---------------- 启动 ---------------- */

  /* ---- 统一选择器：原生 select / date / time 换成同一套胶囊 + 玻璃面板 ---- */
  var pickOpen = null;
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function pickLabel(el) {
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label");
    var lab = el.closest("label");
    if (lab) {
      var cl = lab.cloneNode(true);
      Array.prototype.forEach.call(cl.querySelectorAll("button, .w-pick, select, input"), function (x) { x.remove(); });
      var t = (cl.textContent || "").replace(/\s+/g, " ").trim();
      if (t) return t.slice(0, 12);
    }
    return el.getAttribute("placeholder") || "选择";
  }
  function pickText(el) {
    if (el.tagName === "SELECT") {
      var o = el.options[el.selectedIndex];
      return o ? (o.textContent || "").trim() : "—";
    }
    if (el.type === "date") {
      var dv = el.value;
      if (!dv) return "选择日期";
      var wd = ["日", "一", "二", "三", "四", "五", "六"];
      var dd = new Date(dv + "T00:00:00");
      return dv.slice(5) + " 周" + wd[dd.getDay()];
    }
    return el.value || "选择时间";
  }
  function paintPick(btn, el) {
    if (!btn) btn = document.querySelector('[data-wp-btn="' + el.id + '"]');
    if (!btn) return;
    btn.querySelector(".t").textContent = pickText(el);
    btn.classList.toggle("empty", !el.value);
  }
  function closePick() {
    if (!pickOpen) return;
    pickOpen.mask.remove(); pickOpen.pop.remove();
    document.documentElement.classList.remove("w-pick-lock");
    pickOpen = null;
  }
  function openPick(el, btn) {
    closePick();
    paintPick(btn, el);
    var kind = el.tagName === "SELECT" ? "select" : el.type;
    var label = pickLabel(el);
    var mask = document.createElement("div");
    mask.className = "w-pick-mask";
    var pop = document.createElement("div");
    pop.className = "w-pick-pop";
    pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", label);
    pop.dataset.kind = kind;
    var head = '<div class="w-pick-head"><span>' + esc(label) + '</span><button class="w-pick-x" type="button" aria-label="关闭">关闭</button></div>';
    var body = "";
    if (kind === "select") {
      body = '<div class="w-pick-list">' + Array.from(el.options).map(function (o, i) {
        return '<button class="w-pick-opt" type="button" data-i="' + i + '" aria-selected="' + (o.selected ? "true" : "false") + '"><span>' + esc((o.textContent || "").trim()) + '</span></button>';
      }).join("") + '</div>';
    } else if (kind === "date") {
      var now = new Date();
      var cur = el.value ? new Date(el.value + "T00:00:00") : now;
      var ym = { y: cur.getFullYear(), m: cur.getMonth() };
      body = '<div class="w-cal" data-y="' + ym.y + '" data-m="' + ym.m + '"></div>';
    } else if (kind === "time") {
      var hh = el.value ? Number(el.value.slice(0, 2)) : new Date().getHours();
      var mm = el.value ? Number(el.value.slice(3, 5)) : 0;
      body = '<div class="w-time"><div class="w-time-lab">小时</div><div class="w-time-grid w-hours">' + Array.from({ length: 24 }, function (_, i) {
        return '<button type="button" class="w-pick-opt' + (i === hh ? " on" : "") + '" data-h="' + i + '">' + pad2(i) + '</button>';
      }).join("") + '</div><div class="w-time-lab">分钟</div><div class="w-time-grid w-mins">' + Array.from({ length: 60 }, function (_, i) {
        return '<button type="button" class="w-pick-opt w-min' + (i === mm ? " on" : "") + '" data-m="' + i + '">' + pad2(i) + '</button>';
      }).join("") + '</div><div class="w-pick-foot"><button class="w-btn" type="button" data-now>现在</button><button class="w-btn w-primary" type="button" data-ok>完成</button></div></div>';
    } else {
      return;
    }
    pop.innerHTML = head + body;
    mask.className = "w-pick-mask";
    document.documentElement.classList.add("w-pick-lock");
    document.body.appendChild(mask); document.body.appendChild(pop);
    var r = btn.getBoundingClientRect();
    var pw = Math.min(340, window.innerWidth - 24);
    pop.style.width = pw + "px";
    if (window.innerWidth <= 640) {
      pop.classList.add("sheet");
    } else {
      var left = Math.max(12, Math.min(window.innerWidth - pw - 12, r.left));
      var top = r.bottom + 8;
      if (top + pop.offsetHeight > window.innerHeight - 12) top = Math.max(12, r.top - pop.offsetHeight - 8);
      pop.style.left = left + "px"; pop.style.top = top + "px";
    }
    pickOpen = { el: el, btn: btn, pop: pop, mask: mask };
    function commit(v) {
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      paintPick(btn, el);
      closePick();
    }
    pop.querySelector(".w-pick-x").addEventListener("click", closePick);
    mask.addEventListener("click", closePick);
    if (kind === "select") {
      $$(".w-pick-opt", pop).forEach(function (b) {
        b.addEventListener("click", function () {
          var opt = el.options[Number(b.dataset.i)];
          if (opt) { el.selectedIndex = Number(b.dataset.i); commit(opt.value); }
        });
      });
    } else if (kind === "date") {
      function drawCal() {
        var cal = pop.querySelector(".w-cal"), y = Number(cal.dataset.y), m = Number(cal.dataset.m);
        var first = new Date(y, m, 1), last = new Date(y, m + 1, 0);
        var lead = first.getDay(), days = last.getDate();
        var selv = el.value;
        var today = bjtStamp().slice(0, 10);
        var cells = "";
        for (var i = 0; i < lead; i++) cells += '<span class="w-cal-pad"></span>';
        for (var d = 1; d <= days; d++) {
          var ds = y + "-" + pad2(m + 1) + "-" + pad2(d);
          cells += '<button type="button" class="w-cal-day' + (ds === selv ? " on" : "") + (ds === today ? " today" : "") + '" data-d="' + ds + '">' + d + '</button>';
        }
        cal.innerHTML = '<div class="w-cal-head"><button type="button" data-prev aria-label="上个月">上月</button><strong>' + y + " 年 " + (m + 1) + ' 月</strong><button type="button" data-next aria-label="下个月">下月</button></div>' +
          '<div class="w-cal-week"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>' +
          '<div class="w-cal-grid">' + cells + '</div>' +
          '<div class="w-cal-foot"><button type="button" class="w-btn" data-today>今天</button><span>' + (selv || "未选择") + '</span></div>';
        cal.querySelector("[data-prev]").addEventListener("click", function () { var nm = m - 1, ny = y; if (nm < 0) { nm = 11; ny--; } cal.dataset.y = ny; cal.dataset.m = nm; drawCal(); });
        cal.querySelector("[data-next]").addEventListener("click", function () { var nm = m + 1, ny = y; if (nm > 11) { nm = 0; ny++; } cal.dataset.y = ny; cal.dataset.m = nm; drawCal(); });
        cal.querySelector("[data-today]").addEventListener("click", function () { commit(today); });
        $$(".w-cal-day", cal).forEach(function (b) { b.addEventListener("click", function () { commit(b.dataset.d); }); });
      }
      drawCal();
    } else if (kind === "time") {
      var curH = el.value ? Number(el.value.slice(0, 2)) : new Date().getHours();
      var curM = el.value ? Number(el.value.slice(3, 5)) : 0;
      $$(".w-hours .w-pick-opt", pop).forEach(function (b) {
        b.addEventListener("click", function () {
          curH = Number(b.dataset.h);
          $$(".w-hours .w-pick-opt", pop).forEach(function (x) { x.classList.toggle("on", x === b); });
        });
      });
      $$(".w-min", pop).forEach(function (b) {
        b.addEventListener("click", function () {
          curM = Number(b.dataset.m);
          $$(".w-min", pop).forEach(function (x) { x.classList.toggle("on", x === b); });
        });
      });
      pop.querySelector("[data-now]").addEventListener("click", function () {
        var d = new Date(); curH = d.getHours(); curM = d.getMinutes();
        $$(".w-hours .w-pick-opt", pop).forEach(function (x) { x.classList.toggle("on", Number(x.dataset.h) === curH); });
        $$(".w-min", pop).forEach(function (x) { x.classList.toggle("on", Number(x.dataset.m) === curM); });
      });
      pop.querySelector("[data-ok]").addEventListener("click", function () { commit(pad2(curH) + ":" + pad2(curM)); });
    }
  }
  function decoratePickers(root) {
    root = root || document;
    $$("select, input[type=date], input[type=time]", root).forEach(function (el) {
      if (el.dataset.wp || el.closest(".w-pick-pop") || el.type === "hidden") return;
      el.dataset.wp = "1";
      if (!el.id) el.id = "wp-" + Math.random().toString(36).slice(2, 8);
      var btn = document.createElement("button");
      btn.type = "button"; btn.className = "w-pick"; btn.dataset.wpBtn = el.id;
      btn.setAttribute("aria-haspopup", "dialog");
      btn.innerHTML = '<span class="t"></span>';
      el.parentNode.insertBefore(btn, el.nextSibling);
      el.classList.add("w-native-hide");
      var sync = function () { paintPick(btn, el); };
      el.addEventListener("change", sync);
      paintPick(btn, el);
      btn.addEventListener("click", function (e) { e.stopPropagation(); openPick(el, btn); });
    });
  }
  var pickMoT = 0;
  var pickMo = window.MutationObserver ? new MutationObserver(function (ms) {
    var hit = false;
    ms.forEach(function (m) {
      if (!m.addedNodes) return;
      Array.prototype.forEach.call(m.addedNodes, function (n) {
        if (n.nodeType !== 1) return;
        if (/^(SELECT|INPUT)$/.test(n.tagName) || (n.querySelector && n.querySelector("select, input[type=date], input[type=time]"))) hit = true;
      });
    });
    if (hit) { clearTimeout(pickMoT); pickMoT = setTimeout(function () { decoratePickers(); }, 120); }
  }) : null;

  function boot() {
    if (!canView(S.view)) {
      S.view = "work";
      document.body.dataset.wView = "work";
      $$(".w-page").forEach(function (p) { p.dataset.active = String(p.dataset.page === "work"); });
    }
    renderNav();
    var navPref = read("web:nav", null);
    document.body.dataset.wNav = navPref === "compact" ? "compact" : "full";
    setDensity(document.documentElement.getAttribute("data-w-density") || "comfortable");
    bindChrome();
    mountViewTabs();
    var qw = document.querySelector(".w-quotes"); if (qw) qw.dataset.wsub = S.quotes.wtab || "feed";
    $$("#q-wsub button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.wt === (S.quotes.wtab || "feed"))); });
    paintFocus();
    paintNotify();
    initCapsule();
    paintPending();
    decoratePickers();
    if (pickMo) pickMo.observe(document.body, { childList: true, subtree: true });
    if (chartObs) chartObs.observe($("#q-wrap"));
    if (canView("quotes")) ensureQuotes();
    loadWork();          // 日程与班表首屏先拿到
    startPoll();
  }

  function start() {
    W.api.session().then(function (s) {
      if (!s || !s.authed) return loginGate();
      W.__authed = true;
      // 换账号检测：本地个人键属于上一个人就清掉
      try {
        var prevUid = localStorage.getItem("web:uid");
        if (s.uid && prevUid && prevUid !== String(s.uid)) clearPersonalKeys();
        if (s.uid) localStorage.setItem("web:uid", String(s.uid));
      } catch (e) {}
      return W.api.get("me", { ttl: 0 }).catch(function () {
        return W.api.get("me", { ttl: 0 }).catch(function () { return null; });
      }).then(function (me) {
        if (me && me.must_change) return mustChangeGate();
        if (me && me.perms) W.perms = me.perms;
        else {
          // perms 拿不到按最小权限降级，不全开；刷新可重试
          W.perms = { quotes: 0, news: 0 };
          setTimeout(function () { toast("权限没取到，已按最小权限显示，刷新重试"); }, 600);
        }
        if (me && me.username) W.user = me.username;
        document.body.className = "";
        W.__ok = true;
        boot();
      });
    }).catch(function (e) { console.error("web boot failed", e); if (e && e.message === "AUTH") loginGate(); else netGate(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(window.WEB);
