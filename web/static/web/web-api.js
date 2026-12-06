/* 网页模式 · 接口层
   GET 走缓存；写操作走 send()，与 iPhone / iPad 的全局作用域完全隔离，只挂 window.WEB。 */
window.WEB = window.WEB || {};
(function (W) {
  "use strict";

  // 站点前缀：/stocks/ 或本地 /；由当前路径反推，不写死域名
  var path = location.pathname.replace(/static\/web\/(index\.html)?$/, "");
  if (!/\/$/.test(path)) path += "/";
  var API = path + "api/v1/";

  var cache = Object.create(null);

  function url(p) {
    if (/^https?:/.test(p)) return p;
    return API + p.replace(/^\/+/, "");
  }

  function get(p, opt) {
    opt = opt || {};
    var u = url(p);
    var ttl = opt.ttl == 0 ? 0 : (opt.ttl || 3000);
    var hit = cache[u];
    if (ttl && hit && Date.now() - hit.t < ttl) return Promise.resolve(hit.v);
    return fetch(u, { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (r) {
        if (r.status === 401) throw new Error("AUTH");
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (v) {
        if (ttl) cache[u] = { t: Date.now(), v: v };
        return v;
      })
      .catch(function (e) {
        if (e.message !== "AUTH") W.fail && W.fail(e);
        else W.needLogin && W.needLogin();
        throw e;
      });
  }

  function send(method, p, body) {
    return fetch(url(p), {
      method: method, credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: body == null ? undefined : JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 401) { W.needLogin && W.needLogin(); throw new Error("AUTH"); }
      if (!r.ok) return r.text().then(function (t) { throw new Error(t || ("HTTP " + r.status)); });
      var ct = r.headers.get("content-type") || "";
      return ct.indexOf("json") >= 0 ? r.json() : r.text();
    }).then(function (v) { cache = Object.create(null); return v; })
      .catch(function (e) { W.fail && W.fail(e); throw e; });
  }
  function session() { return get("session", { ttl: 0 }); }

  // 登录：账号留空=主人（沿用老口令），填了账号=该成员按自己的账号与权限进来
  function login(pw, user) {
    var body = { password: pw };
    var u = String(user || "").trim();
    if (u) body.username = u;
    return fetch(url("login"), {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) throw new Error("401");
      return true;
    });
  }

  W.api = {
    base: API, get: get, session: session, login: login,
    post: function (p, body) { return send("POST", p, body); },
    patch: function (p, body) { return send("PATCH", p, body); },
    put: function (p, body) { return send("PUT", p, body); },
    del: function (p) { return send("DELETE", p); },
    drop: function () { cache = Object.create(null); }
  };

  /* 数值格式：万 / 亿 / 百分比，桌面表格统一等宽数字 */
  W.fmt = {
    price: function (v) { return (v == null || isNaN(v)) ? "—" : Number(v).toFixed(2); },
    pct: function (v) { var n = Number(v); return isNaN(n) ? "—" : (n > 0 ? "+" : "") + n.toFixed(2) + "%"; },
    money: function (v) { // 单位：万元（后端 money_unit=wan）
      var n = Number(v); if (isNaN(n) || n === 0) return "—";
      if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(2) + "万亿";
      if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(2) + "亿";
      return n.toFixed(0) + "万";
    },
    vol: function (v, unit) {
      var n = Number(v); if (isNaN(n)) return "—";
      var u = unit === "hand" ? "万手" : "万";
      if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(2) + "亿" + (unit === "hand" ? "手" : "");
      return n.toFixed(0) + u;
    },
    time: function (s) { return s ? String(s).replace(/(\d{2})(\d{2})(\d{2})$/, "$1:$2:$3") : "—"; }
  };
})(window.WEB);
