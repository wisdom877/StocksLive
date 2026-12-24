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
  var inflight = Object.create(null);
  var generation = 0;   // 写操作/drop 后 +1：在途旧 GET 回来时不许再污染缓存

  // 超时覆盖响应头+body：弱网半开连接不再让轮询 promise 无限悬挂
  function fetchTimeout(u, opt, ms) {
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var tid = ctl ? setTimeout(function () { ctl.abort(); }, ms || 15000) : 0;
    var o = Object.assign({}, opt || {});
    if (ctl) o.signal = ctl.signal;
    return fetch(u, o).then(function (r) {
      return r.text().then(function (t) {
        clearTimeout(tid);
        return { status: r.status, ok: r.ok, headers: r.headers, text: t };
      });
    }).catch(function (e) {
      clearTimeout(tid);
      if (e && e.name === "AbortError") throw new Error("网络超时，请重试");
      throw e;
    });
  }
  function parseBody(r) {
    var ct = (r.headers && r.headers.get && r.headers.get("content-type")) || "";
    if (ct.indexOf("json") >= 0) { try { return JSON.parse(r.text || "null"); } catch (e) { return null; } }
    try { return JSON.parse(r.text); } catch (e) { return r.text; }
  }
  function clone(v) {
    if (v == null || typeof v !== "object") return v;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function url(p) {
    if (/^https?:/.test(p)) return p;
    return API + p.replace(/^\/+/, "");
  }

  function get(p, opt) {
    opt = opt || {};
    var u = url(p);
    var ttl = opt.ttl == 0 ? 0 : (opt.ttl || 3000);
    var hit = cache[u];
    if (ttl && hit && Date.now() - hit.t < ttl) return Promise.resolve(clone(hit.v));
    if (inflight[u]) return inflight[u].then(clone);   // 同接口并发合并为一次请求
    var gen = generation;
    var pr = fetchTimeout(u, { credentials: "same-origin", headers: { Accept: "application/json" } }, opt.timeout)
      .then(function (r) {
        if (r.status === 401) throw new Error("AUTH");
        if (!r.ok) {
          // 带上后端 code：must_change 要引导改密，不能只剩 HTTP 403
          var j = null;
          try { j = JSON.parse(r.text); } catch (x) {}
          var err = new Error((j && (j.error || j.detail)) || ("HTTP " + r.status));
          err.code = (j && j.code) || ""; err.status = r.status;
          throw err;
        }
        return parseBody(r);
      })
      .then(function (v) {
        if (ttl && gen === generation) cache[u] = { t: Date.now(), v: clone(v) };
        return v;
      })
      .catch(function (e) {
        if (e.code === "must_change") { W.mustChange && W.mustChange(); }
        else if (e.message !== "AUTH" && !W.__mustChangeOn) W.fail && W.fail(e);
        else if (e.message === "AUTH") W.needLogin && W.needLogin();
        throw e;
      });
    inflight[u] = pr;
    pr.then(function () { if (inflight[u] === pr) delete inflight[u]; },
            function () { if (inflight[u] === pr) delete inflight[u]; });
    return pr.then(clone);
  }

  function send(method, p, body) {
    return fetchTimeout(url(p), {
      method: method, credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: body == null ? undefined : JSON.stringify(body)
    }, 20000).then(function (r) {
      if (r.status === 401) { W.needLogin && W.needLogin(); throw new Error("AUTH"); }
      if (!r.ok) {
        // 错误提示脱敏：只取后端 error/detail 字段，不把整段正文原样抛进 toast
        var msg = "请求失败（" + r.status + "）";
        var code = "";
        try { var j = JSON.parse(r.text); if (j && (j.error || j.detail)) msg = String(j.error || j.detail).slice(0, 120); if (j && j.code) code = String(j.code); } catch (e) {}
        var err = new Error(msg);
        err.code = code; err.status = r.status;
        throw err;
      }
      return parseBody(r);
    }).then(function (v) { generation++; cache = Object.create(null); return v; })
      .catch(function (e) {
        if (e.code === "must_change" && p !== "password") W.mustChange && W.mustChange();
        else if (e.message !== "AUTH" && !W.__mustChangeOn) W.fail && W.fail(e);
        throw e;
      });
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
      // 回登录响应体：must_change 临时口令要先引导改密，不能直接进站
      return r.json().catch(function () { return {}; });
    });
  }

  W.api = {
    base: API, get: get, session: session, login: login,
    post: function (p, body) { return send("POST", p, body); },
    patch: function (p, body) { return send("PATCH", p, body); },
    put: function (p, body) { return send("PUT", p, body); },
    del: function (p) { return send("DELETE", p); },
    drop: function () { generation++; cache = Object.create(null); inflight = Object.create(null); }
  };


  /* ---------------- 统一轮询调度（性能批次1） ----------------
     所有周期任务注册到这里，由单个 1 秒心跳统一调度，不再各自 setInterval：
     - 同一任务在途时不重叠触发（请求去重，慢响应不会叠成请求风暴）；
     - 页面隐藏时整表暂停，回前台把到期任务合并补跑一次（不补历史次数）；
     - 每次运行带递增序号，任务可用 ctx.current() 丢弃已被更新一轮取代的旧响应；
     - when() 为假时本轮跳过且不计入到期（切回对应页面后下一拍即跑）。
     注册：W.poll.add(name, intervalMs, fn, { when })；手动触发：W.poll.trigger(name)（在途则合并）。 */
  var pollTasks = Object.create(null);
  var pollTimer = 0;
  var pollRunning = false;

  function pollRun(task) {
    if (task.busy) return task.promise;              // 在途合并：不发第二次
    if (task.when && !task.when()) return Promise.resolve(false);
    var seq = ++task.seq;
    task.busy = true;
    task.lastRun = Date.now();
    var ctx = { seq: seq, current: function () { return seq === task.seq; } };
    var pr;
    try { pr = Promise.resolve(task.fn(ctx)); }
    catch (e) { pr = Promise.reject(e); }
    task.promise = pr.then(function () { return true; }, function () { return false; })
      .then(function (r) {
        if (task.seq === seq) { task.busy = false; task.promise = null; }
        return r;
      });
    return task.promise;
  }
  function pollTick() {
    if (document.hidden) return;                     // 隐藏暂停（定时器本身也已停，这里双保险）
    var now = Date.now();
    Object.keys(pollTasks).forEach(function (name) {
      var t = pollTasks[name];
      if (t.busy) return;
      if (t.when && !t.when()) { t.dueAt = now + 1000; return; }   // 不在对应页面：下一拍再看
      if (now >= t.dueAt) { t.dueAt = now + t.interval; pollRun(t); }
    });
  }
  function pollStart() {
    pollRunning = true;
    if (pollTimer || document.hidden) return;
    pollTimer = setInterval(pollTick, 1000);
    pollTick();
  }
  function pollStop() {
    pollRunning = false;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
    // 在途任务的序号作废：停表后回来的旧响应一律按过期处理
    Object.keys(pollTasks).forEach(function (name) { pollTasks[name].seq++; });
  }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }   // 隐藏：整表暂停
      return;
    }
    if (!pollRunning) return;
    // 回前台：到期任务合并补跑一次（dueAt 拨到现在，心跳立刻拾起），不按隐藏时长补次数
    var now = Date.now();
    Object.keys(pollTasks).forEach(function (name) {
      var t = pollTasks[name];
      if (now - t.lastRun >= t.interval) t.dueAt = Math.min(t.dueAt, now);
    });
    pollStart();
  });

  W.poll = {
    add: function (name, interval, fn, opt) {
      pollTasks[name] = {
        name: name, interval: Math.max(1000, interval || 5000), fn: fn,
        when: (opt && opt.when) || null,
        dueAt: Date.now() + Math.max(1000, interval || 5000),
        lastRun: 0, busy: false, seq: 0, promise: null
      };
      return W.poll;
    },
    trigger: function (name) {
      var t = pollTasks[name];
      if (!t || document.hidden) return Promise.resolve(false);
      t.dueAt = Date.now() + t.interval;
      return pollRun(t);
    },
    start: pollStart,
    stop: pollStop,
    /* 给非轮询的异步加载用的序号守卫：同一 key 后发先至时旧响应丢弃 */
    guard: (function () {
      var seqs = Object.create(null);
      return function (key) {
        var seq = (seqs[key] = (seqs[key] || 0) + 1);
        return function () { return seqs[key] === seq; };
      };
    })()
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
