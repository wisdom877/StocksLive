/* 顶栏中间那一块：只放「待机 ›」（心率条 2026-11-29 撤掉，不进顶栏）。
   轻点立刻进待机；按住 1.2 秒走满一条进度线，才算「进入待机模式」（顺手把常亮打开）。
   时长和退出待机的长按一致，手感统一。 */
var SB_MID_HOLD = 1200;
var sbMidHeld = false;
var SB_DIM_AFTER = 30000;            // 待机闲置 30 秒后降亮，碰一下立刻恢复
var SB_STILL_AFTER = 30000;          // 与降亮同一档：闲置 30 秒进静态帧（停动画；秒/剩余换横杠，一碰即回）
var SB_STILL_TICK = 60000;           // 静态帧里只剩每分钟一次时钟刷新

/* 长按进入待机的手感：越接近闭合，脉冲越密、越重；闭合那一下单独来一记重击。
   iPhone 壳里走 wkHaptic（UIImpactFeedbackGenerator），没有桥接的浏览器不硬震。 */
/* 2026-11-29 重做：手感按「时间轴」排，不再按进度点硬切——手指感到的是越来越快的点名，
   先疏后密最后收一记重击；松手不到时间补一记软震，和 iOS 长按取消一致。 */
var SB_MID_HAPTIC = (function () {
  const T = SB_MID_HOLD, plan = [];
  let at = 95, gap = 205;
  while (at < T - 72) {
    const p = at / T;
    plan.push({ at, style: p < 0.42 ? "light" : (p < 0.78 ? "soft" : "medium"), i: 0.30 + p * 0.52 });
    at += gap;
    gap = Math.max(56, Math.round(gap * 0.87));
  }
  plan.push({ at: T - 28, style: "heavy", i: 0.92 });
  plan.push({ at: T, style: "final", i: 1.00 });
  return plan;
})();
function sbHoldHaptic(style, intensity) {
  if (typeof window.wkHaptic === "function") {
    try { return window.wkHaptic(style, intensity); } catch (e) {}
  }
  // 只有非壳环境才退回 navigator.vibrate；壳里的旧 polyfill 是整段强震，不能用来做渐强
  if (!window.wkNativeCap && navigator.vibrate) {
    try { navigator.vibrate(style === "final" ? 35 : 4 + Math.round(intensity * 9)); } catch (e) {}
  }
}

(function sbHintOnLoad() {
  const add = () => {
    const mid = $("#top-mid");
    if (!mid || mid.querySelector(".sb-hint")) return;
    const h = document.createElement("span");
    h.className = "sb-hint";
    // 顶栏这一段只留「待机 ›」：心率不占顶栏（2026-11-29 13:xx 总裁指出左上角那条心率不是他要的）。
    h.innerHTML = `<span class="sb-hint-l">待机 <i>›</i></span>`;
    mid.appendChild(h);
    const ring = document.createElement("i");
    ring.className = "sb-mid-ring";
    ring.id = "sb-mid-ring";
    mid.appendChild(ring);
    sbBindMidHold(mid);
    // 没新样本时也要把「已经停了」画出来，所以慢拍重绘一次。
    // 原来是死 15 秒一拍（240 次/小时）：没样本、待机也没开时这一拍什么都画不出来，
    // 却要查 10 个节点、写 4 条 path、跑两遍子绘制。改成自排队按需：
    // 待机开着或顶栏胶囊亮着才 15 秒一拍，否则 60 秒一拍且不碰 DOM；
    // 由亮转灭那一拍仍补画一次，页面在后台只挂 60 秒复查、不重绘。
    let wasLive = false;
    const hrRepaintLoop = () => {
      let live = false;
      if (!document.hidden) {
        try {
          const s = sbState();
          live = !!s.on || (s.hr || []).some((x) => Date.now() - x.t < 90 * 1000);
          const th = $("#sb-hint-hr");
          if (th && !th.hidden) live = true;
        } catch (e) { live = true; }   // 状态取不到时退回老节奏，宁可多画
        if (live || wasLive) { try { sbPaintHr(); } catch (e) {} }
        wasLive = live;
        setTimeout(hrRepaintLoop, live ? 15000 : 60000);
        return;
      }
      setTimeout(hrRepaintLoop, 60000);
    };
    setTimeout(hrRepaintLoop, 15000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add);
  else add();
})();

function sbBindMidHold(mid) {
  let t0 = 0, raf = 0, pid = null, opened = false, finishTimer = 0, hapticAt = 0;
  let sx = 0, sy = 0, fadeTimer = 0, rafBack = 0;
  const ring = () => $("#sb-mid-ring");
  const paint = (p) => { const r = ring(); if (r) r.style.setProperty("--p", String(p)); };
  const stopRaf = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  const fadeOut = (ms) => {
    const r = ring();
    if (!r) return;
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => { if (!t0) r.style.opacity = "0"; }, ms);
  };
  const reset = (opts) => {
    const wasOpen = opened;
    const cancel = !!(opts && opts.cancel) && !wasOpen;
    // 环从当前位置收回 0：不到时间松手是"退回去"，不是"啪一下没了"
    const from = Number(ring() && ring().style.getPropertyValue("--p")) || 0;
    t0 = 0; pid = null; opened = false;
    if (finishTimer) clearTimeout(finishTimer);
    finishTimer = 0;
    stopRaf();
    if (rafBack) { cancelAnimationFrame(rafBack); rafBack = 0; }
    mid.classList.remove("sb-pressing", "sb-done");
    if (cancel && from > 0.01) {
      const t0r = performance.now();
      const back = () => {
        const k = Math.min(1, (performance.now() - t0r) / 240);
        paint(from * (1 - k) * (1 - k));        // 越收越快，像被吸回去
        if (k < 1) { rafBack = requestAnimationFrame(back); return; }
        rafBack = 0;
        paint(0);
        fadeOut(0);
      };
      rafBack = requestAnimationFrame(back);
    } else {
      paint(0);
      fadeOut(wasOpen ? 40 : 0);
    }
    if (cancel) sbHoldHaptic("soft", 0.3);
  };
  const enter = () => {
    sbMidHeld = true;
    reset();
    if (typeof sbAwakeSet === "function") sbAwakeSet(true);
    sbOpen();
  };
  const step = () => {
    if (!t0) return;
    const el = performance.now() - t0;
    const p = Math.min(1, el / SB_MID_HOLD);
    const r = ring();
    if (r) r.style.opacity = "1";
    paint(p);
    while (hapticAt < SB_MID_HAPTIC.length && el >= SB_MID_HAPTIC[hapticAt].at) {
      const h = SB_MID_HAPTIC[hapticAt++];
      sbHoldHaptic(h.style, h.i);
    }
    if (p >= 1) {
      opened = true;
      stopRaf();
      mid.classList.add("sb-done");       // 闭合那一下轻微放大，配 final 重击
      // 让环完整显示一拍再进待机，别一到 100% 就瞬间消失
      finishTimer = setTimeout(() => { if (opened) enter(); }, 200);
      return;
    }
    raf = requestAnimationFrame(step);
  };
  const begin = (e, id) => {
    if (pid !== null) return;
    // iOS 上长按文字会弹选择/放大镜，不拦就会被 pointercancel 掉
    e.preventDefault();
    sbMidHeld = false;
    opened = false;
    hapticAt = 0;
    pid = id;
    sx = e.clientX || 0;
    sy = e.clientY || 0;
    if (typeof id === "number") { try { mid.setPointerCapture(id); } catch (err) {} }
    // 起步先给一记很轻的点名：手指知道自己按到了
    sbHoldHaptic("light", 0.18);
    mid.classList.add("sb-pressing");
    const r = ring();
    if (r) { r.style.opacity = "1"; }
    paint(0.001);
    t0 = performance.now();
    stopRaf();
    raf = requestAnimationFrame(step);
  };
  mid.addEventListener("pointerdown", (e) => begin(e, e.pointerId));
  // 老 WebKit 偶尔只给 touch 事件，补一条同样路径；谁先到谁占位，不会双触发
  mid.addEventListener("touchstart", (e) => begin(e, "touch"), { passive: false });
  // 手指划出胶囊 14px 就当放弃：和拖动离开按钮的手感一致，松手那一刻不会误进待机
  mid.addEventListener("pointermove", (e) => {
    if (pid === null || e.pointerId !== pid || opened) return;
    if (Math.abs((e.clientX || 0) - sx) > 14 || Math.abs((e.clientY || 0) - sy) > 14) {
      try { mid.releasePointerCapture(pid); } catch (err) {}
      reset({ cancel: true });
    }
  });
  mid.addEventListener("pointerup", (e) => {
    if (pid === null || e.pointerId !== pid) return;
    if (opened) return;                 // 已经走满：让 finishTimer 自己进待机
    reset({ cancel: true });
  });
  mid.addEventListener("pointercancel", () => reset({ cancel: true }));
  mid.addEventListener("touchend", () => { if (pid === "touch") reset({ cancel: !opened }); }, { passive: true });
  mid.addEventListener("touchcancel", () => { if (pid === "touch") reset({ cancel: !opened }); }, { passive: true });
  // 长按期间别让浏览器弹菜单/选中文本
  mid.addEventListener("contextmenu", (e) => e.preventDefault());
}

/* ============================================================
   待机 / 专注六页（StandBy 风格）
   方案 A：应用内全屏层   +   方案 D：旋转舞台

   · 竖屏锁定下，舞台把屏幕宽高互换后 rotate(90deg)，按「横版 852×393」排版；
     用户把手机横过来看就是正的。舞台用 100vh/100vw 现算，不写死尺寸。
   · 舞台内部一律 absolute（fixed 在 transform 里会错位）。
   · 分页靠 scroll-snap：整块 transform 会连带触摸坐标，物理竖滑就是横向翻页，
     不需要自己换算 dx/dy。
   · 所有顶层函数 sb 前缀、状态挂 state.sb，避免和 8 个分区抢全局名字。
   ============================================================ */
var SB_PAGES = 7;

function sbPad(n) { return String(n).padStart(2, "0"); }

/* 北京时间（和全站一致：把 UTC+8 的墙钟当 UTC 读） */
function sbNow() {
  const d = new Date(Date.now() + 8 * 3600e3);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return {
    y, m, d: day,
    hh: d.getUTCHours(), mm: d.getUTCMinutes(), ss: d.getUTCSeconds(),
    dow: d.getUTCDay(),
    week: ["日", "一", "二", "三", "四", "五", "六"][d.getUTCDay()],
    day: `${y}-${sbPad(m)}-${sbPad(day)}`,
    md: `${m}月${day}日`,
  };
}

function sbState() {
  if (!state.sb) {
    state.sb = {
      built: false, prefsLoaded: false, on: false, page: 0, flip: false, land: false,
      pinned: false, pinAuto: false, pinTimer: null, swipeTimer: null, cpClosing: false,
      day: "", tickTimer: null, idleTimer: null, dimTimer: null, dimmed: false,
      still: false, stillTimer: null, lockTimer: null, healAt: 0,
      lockAfter: (function () { try { return Number(localStorage.getItem("sbLockAfter")) || 5; } catch (e) { return 5; } })(),
      wx: null, wxAt: 0, work: null, workAt: 0,
      awake: (function () { try { return localStorage.getItem("sbAwake") === "1"; } catch (e) { return false; } })(),
      awakeTimer: null,
      dash: null, dashAt: 0, quotes: null, quotesAt: 0, dashBusy: false, quoteBusy: false,
      stocks: null, stocksAt: 0, stockBusy: false,
      downX: 0, downY: 0, downAt: 0, downEl: null, photoTimer: null,
      anim: 0, animUntil: 0,
    };
  }
  return state.sb;
}

function sbIsOn() { return !!(state.sb && state.sb.on); }

/* ---------- 建 DOM（只建一次） ---------- */
/* ---------- CarPlay：第 7 页是壳的原生图层，网页只做入口与状态 ---------- */
var SB_CP_LAST = -1;
/* 壳报上来的能力位：目前只有 stage（原生画面能跟手滑出 / 滑回）。旧壳没有这一位，
   网页就退回原来「一把收起」的做法，不能对着不认识的壳发新指令。 */
var sbCpCaps = {};
/* 读不到系统 SSID 时的占位网络名：壳的 ReceiverConfiguration 只要求非空且 ≤32 字节。 */
var SB_CP_PLACEHOLDER = "CarPlay";
/* 失败原因要留在提示行：默认「长按…」每秒刷回来，人看到的就是「按了没反应」。 */
var sbCpFailMsg = "";

/* 现场取证：长按到连接这条链上每一步都发一个 1px 请求，落到 nginx access log，
   这样不必靠猜——哪一步没打出来，断点就是哪一步。目标路径是 404，不影响业务。 */
function sbCpTrace(tag) {
  try {
    const img = new Image();
    img.width = 1; img.height = 1;
    img.src = "/stocks/cptrace/" + tag + ".gif?t=" + Date.now();
  } catch (e) {}
}

function sbCarPlayMsg(payload) {
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkCarPlay;
    if (h) { h.postMessage(payload); return true; }
  } catch (e) { /* 浏览器预览没有壳 */ }
  return false;
}

/* ---------- 键盘态（2026-11-29） ----------
   待机里打开 CarPlay 设置要先填 Wi-Fi，键盘一弹有两件事会出事：
   ① 视口变矮 → sbLayout 按新的 innerHeight 重排，舞台与 --sb-u 一起缩水，整页像被压扁；
   ② 表单是两栏平铺在整屏高上，键盘盖住下半截，按钮和输入行掉到键盘后面。
   处理：输入框一聚焦就冻结尺寸（布局函数直接 return），只把表单改成单列贴顶，靠自身滚动
   把输入行留在键盘上面；失焦且确实没人再打字时，才按恢复后的视口重排一次。 */
function sbTyping() {
  const ae = document.activeElement;
  const box = $("#sb");
  return !!(ae && box && box.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName || ""));
}
/* 键盘锁定：正在打字，或者焦点刚没但键盘还没收完——两种都别重排 */
function sbKbLock() {
  const box = $("#sb");
  return sbTyping() || !!(box && box.classList.contains("sb-kb"));
}
var sbKbTimer = 0;
function sbKbPaint() {
  const box = $("#sb");
  if (!box) return;
  const on = sbTyping();
  if (box.classList.contains("sb-kb") === on) return;
  box.classList.toggle("sb-kb", on);
  if (on) {
    const body = $(".sb-cp-body");
    if (body) body.scrollTop = 0;     // 输入行贴到可见区顶部，别藏在键盘后面
  }
}
document.addEventListener("focusin", () => {
  if (!sbState || !sbState().on) return;
  clearTimeout(sbKbTimer);
  try { sbKbPaint(); } catch (e) {}
}, true);
document.addEventListener("focusout", () => {
  clearTimeout(sbKbTimer);
  sbKbTimer = setTimeout(() => {
    try {
      sbKbPaint();
      // 彻底不打了才重排：换输入框时键盘还在，这一下重排会把整页又抬一次
      if (!sbTyping()) sbLayout();
    } catch (e) {}
  }, 280);
}, true);

function sbCpWant() {
  try { return localStorage.getItem("sbCpWant") === "1"; } catch (e) { return false; }
}
function sbCpWantSet(on) {
  try { localStorage.setItem("sbCpWant", on ? "1" : "0"); } catch (e) {}
  if (on) sbCpBeatStart(); else sbCpBeatStop();
  // 「想连车机」是视频态判定的一部分：意图一变，专用档与降亮要立刻重判，不等 60 秒那一拍
  try { sbSoloSync(); } catch (e) {}
  try { sbDimArm(); sbStillArm(); } catch (e) {}
}

/* CarPlay 里左上角就是右上角那颗叉：和待机返回键一样长按走满一圈才退出。 */
function sbCarPlayClose() {
  const s = sbState();
  s.cpClosing = true;
  sbCpRetryClear();
  sbCpWantSet(false);
  sbSetClose(true);
  try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {}
  sbCarPlaySet("idle", "");
  s.cpClosing = false;
  sbPaintBackMode();
}

/* 左上位在 CarPlay 出画面时换成叉；其余时候仍是长按退出的返回箭头。 */
/* CarPlay 正在显示原生视频时，下面这层网页只负责 chrome、时钟和兜底心率卡。
   其余每秒绘制（音乐、歌词、健康、专注、轮播和数据刷新）都被原生画面遮住，
   继续跑只会和视频抢主线程。 */
function sbCarPlayVideoOn() {
  const s = sbState();
  if (!s.on || s.page !== 6) return false;
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  // data-cp 是上一次会话留下的残影也可能还是 "video"：必须同时有「这一轮想要车机」的意图，
  // 否则重开待机后会误判成画面还在，降亮/轮询全被压住。
  return !!page && page.dataset.cp === "video" && sbCpWant();
}

function sbPaintBackMode() {
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  const s = sbState();
  // 车机态 chrome 只在车机页出现：连着但人在别的轮播页时，返回键要退回普通返回箭头，
  // 否则左上角会挂着一颗点了也没用的叉。
  const video = !!page && s.page === 6 && (page.dataset.cp === "video" || sbCpWant());
  const b = $("#sb-back"), box = $("#sb");
  if (box) box.classList.toggle("sb-cp-video", video);
  if (b) {
    // 车机页左上角不再单独变成一颗叉：整页和其它待机页同一颗返回箭头，
    // 长按同样是「退出待机」，行为不再分叉。
    b.classList.remove("is-x");
    b.setAttribute("aria-label", "长按退出待机");
  }
  // 兜底：车机视频层的状态回调偶发晚到/乱序时，CSS 类可能被短暂抹掉。
  // 这里直接给四颗 chrome 写内联可见性，确保返回 / 固定 / 翻转 / 设置不会只剩一颗。
  const top = $("#sb .sb-top");
  const chrome = [b, $("#sb-pin"), $("#sb-flip"), $("#sb-set-btn")];
  if (top) {
    top.style.opacity = video ? "1" : "";
    top.style.visibility = video ? "visible" : "";
    top.style.pointerEvents = video ? "auto" : "";
    top.style.zIndex = video ? "26" : "";
  }
  chrome.forEach((el) => {
    if (!el) return;
    el.style.opacity = video ? "1" : "";
    el.style.visibility = video ? "visible" : "";
    el.style.pointerEvents = video ? "auto" : "";
    el.style.zIndex = video ? "26" : "";
  });
}

/* 切后台回来不再要求重新长按：只要这一轮 CarPlay 是用户开着的，就自动续上。 */
var sbCpResumeAt = 0;
function sbCpResume() {
  const s = sbState();
  if (!s.on || document.hidden || !sbCpWant() || !sbCpAutoOn()) return;
  if (sbSetIsOpen()) return;                      // 设置页里改信息时先别自动续连
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  const st = (page && page.dataset.cp) || "idle";
  // 视频/已连接不打扰；等待态（starting/auth/ready/waiting/listening）只有在原地卡了
  // 8 秒以上才算「对端没了」——iPad 被清后台、断网时壳不一定立刻回错误，
  // 界面就一直停在「等待 iPad 确认」，人只能手动点。回到前台也走这条，自动重来。
  if (st === "video" || st === "connected") return;
  if (st === "starting" || st === "auth" || st === "ready" || st === "waiting" || st === "listening") {
    const at = Number((page && page.dataset.cpat) || 0);
    if (!at || Date.now() - at < 3000) return;
    try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {}
    sbCarPlaySet("idle", "");
  }
  if (Date.now() - sbCpResumeAt < 2600) return;
  sbCpResumeAt = Date.now();
  sbCarPlayStart();
}

/* iPad 横屏的心率一律用网页那条。壳在 beginReceiver / beginRemote 时会把 railShow 重置回 true，
   光在 video 回调里发一次 show:0 不够——新会话一开原生条又会冒出来跟网页条叠一起。
   这里在视频期间每 8 秒幂等补一次，离开视频自己停。 */
var sbCpRailHoldTimer = 0;
function sbCpRailHold(on) {
  if (!on) { clearInterval(sbCpRailHoldTimer); sbCpRailHoldTimer = 0; return; }
  if (sbCpRailHoldTimer) return;
  const tick = () => {
    if (!sbCpVideo() || !sbCpHd()) { sbCpRailHold(false); return; }
    sbCarPlayMsg({ cmd: "rail", show: 0 });
  };
  tick();
  sbCpRailHoldTimer = setInterval(tick, 8000);
}

/* 断网 / 对端先停 / 系统杀会话之后的重连：不要求人再滑回本页长按。
   前台退避 3–6 秒（前 20 次），之后 20 秒、>24 次 60 秒；后台统一放慢到 15 秒一次。 */
var sbCpRetryTimer = 0;
function sbCpRetryClear() {
  clearTimeout(sbCpRetryTimer); sbCpRetryTimer = 0;
  sbState().cpRetryN = 0;
}
function sbCpRetryArm() {
  // iPad 的后台宽限期（约几秒）里网页定时器还会跑一拍：这一拍要是发了 startReceiver，
  // 就把自己这边还活着的会话拆了——真机 14:58:19 进后台、14:58:21 就是这样重启的。
  // iPhone 不拦，它要靠后台重连；iPad 一律等回前台再说。
  if (document.hidden && sbCpHd()) return;
  const s = sbState();
  if (sbCpRetryTimer) return;
  if (sbSetIsOpen()) return;                      // 设置页开着：暂停自动重连，等人保存
  if (!sbCpWant() || !sbCpAutoOn() || s.cpClosing) return;
  // 壳明确说没连 Wi-Fi：重试只会每秒刷一条失败，起不来，等用户连上再按。
  if (window.__sbCpNoWifi) return;
  // iPhone 投 iPad：正常断流由壳拉回（心跳 + 发现 + recover），网页只在壳明确放弃时接手。
  if (sbCpNativeOwns()) {
    const p0 = document.querySelector('#sb .sb-p[data-p="6"]');
    if (((p0 && p0.dataset.cp) || "idle") !== "failed") return;
  }
  // 后台也守：外放音响在放时 App 靠音频维持存活，网页定时器不会被冻；
  // 真被系统挂起时定时器本来就不走，这里放行不会有多余动作。
  // iPad 接收端的画面只存在于待机第 7 页，退出待机就没地方放，不盲起重连；
  // iPhone 远程主机不发画面，退出待机也该继续守着重连（以前这里要求 s.on，退待机就永不重连）。
  if (!s.on && sbCpHd()) return;
  const n = (Number(s.cpRetryN) || 0) + 1;
  s.cpRetryN = n;
  // 只要「iPad 开着待机 + 这台手机连过它 + 手机进程还活着」就一直在连：
  // 前 30 次 1.2 秒起，30–60 次 3 秒，之后 6 秒；不再有 60 秒那档。
  const delay = (n > 60 ? 6 : (n <= 30 ? Math.min(2, 0.6 + n * 1.2) : 3)) * 1000;
  // 后台也守：保活音频在放时进程还在，没必要放到 10 秒。
  const wait = document.hidden ? Math.max(delay, 3000) : delay;
  sbCpRetryTimer = setTimeout(() => {
    sbCpRetryTimer = 0;
    const cur = sbState();
    if (!sbCpWant() || !sbCpAutoOn() || cur.cpClosing) return;
    if (!cur.on && sbCpHd()) return;
    const page = document.querySelector('#sb .sb-p[data-p="6"]');
    const st = (page && page.dataset.cp) || "idle";
    if (st !== "idle" && st !== "failed") return;
    sbCarPlayStart();
  }, wait);
}

/* 与待机页解耦的兜底节拍：iPhone 退出待机后没有任何页面事件会再触发重连，
   这里每 4 秒看一眼：状态掉回 idle/failed 就交给 sbCpRetryArm 按退避重来；
   卡在 starting/auth/ready/waiting 超过 3 秒也当断了处理，不在等待态里干耗。 */
var sbCpBeatTimer = 0;
function sbCpBeatStart() {
  if (sbCpBeatTimer) return;
  sbCpBeatTimer = setInterval(() => {
    if (document.hidden && sbCpHd()) return;
    const s = sbState();
    if (!sbCpWant() || !sbCpAutoOn() || s.cpClosing) return;
    // 后台不拦：外放音响在放时 App 带音频存活，定时器照走；真挂了也不会执行。
    if (sbSetIsOpen()) return;                    // 设置页开着：别把人在改的连接信息顶掉
    const page = document.querySelector('#sb .sb-p[data-p="6"]');
    const st = (page && page.dataset.cp) || "idle";
    const waiting = (st === "starting" || st === "auth" || st === "ready" || st === "waiting");
    // 等待态卡住：握手没有回调就自己收掉重来，不用等人滑回待机页按 22 秒长等。
    if (waiting) {
      if (document.hidden) return;
      const at = Number(page.dataset.cpat) || 0;
      // iPhone 投 iPad 时壳自己每 3 秒重发、最多 8 轮才放弃，网页 12 秒才收一次兜底，
      // 否则两边一起拆，永远停在「开始—拆掉—再开始」。
      const limit = sbCpNativeOwns() ? 12000 : 5000;
      if (at && Date.now() - at > limit) {
        try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {}
        sbCarPlaySet("failed", "连接超时，正在自动重试");
      }
      return;
    }
    if (s.on && s.page === 6) return;             // 待机页正停在车机页，原有路径已接管
    if (sbCpHd()) return;                         // iPad 接收端只在待机页里有画面
    sbCpRetryArm();
  }, 4000);
}
function sbCpBeatStop() {
  clearInterval(sbCpBeatTimer); sbCpBeatTimer = 0;
}

var sbCpWaitTimer = 0, sbCpWaitAt = 0;
function sbCpWaitArm(state) {
  clearTimeout(sbCpWaitTimer); sbCpWaitTimer = 0;
  if (state !== "starting" && state !== "auth" && state !== "ready" && state !== "waiting") return;
  if (sbCpNativeOwns()) return;        // 壳主导：握手慢由壳 3 秒重发，网页不拆
  sbCpWaitAt = Date.now();
  sbCpWaitTimer = setTimeout(() => {
    const page = document.querySelector('#sb .sb-p[data-p="6"]');
    const st = page && page.dataset.cp;
    if (!sbState().on) return;
    if (st !== "starting" && st !== "auth" && st !== "ready" && st !== "waiting") return;
    // 原生探测/握手没有回调时，网页不能陪着无限等。到点主动收掉会话，再自动重来。
    // 但后台不算：切后台时握手本来就会停摆，按超时收会话等于「一切后台就断」。
    if (document.hidden) return;
    try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {}
    sbCarPlaySet("failed", "连接超时，正在自动重试");
  }, 5000);
}

document.addEventListener("visibilitychange", function () {
  if (!document.hidden) return;
  clearTimeout(sbCpWaitTimer); sbCpWaitTimer = 0;
  clearTimeout(window.__sbCpWaitHintT); window.__sbCpWaitHintT = 0;
});

function sbCarPlaySet(state, message) {
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  if (!page) return;
  // 非 stats / caps 的状态变化都记一次进入时间：节拍靠它判断是否卡在等待态。
  if (state !== "stats" && state !== "caps") page.dataset.cpat = String(Date.now());
  if (state === "caps") {
    sbCpCaps = {};
    (message || "").split(",").forEach((k) => { const t = k.trim(); if (t) sbCpCaps[t] = true; });
    return;
  }
  // 每秒一行运行状态（原生 videoQueue 的实测值）：只写设置页底部那行，不参与状态机。
  if (state === "stats") {
    const stats = $("#sb-cp-stats");
    if (stats) { stats.textContent = message || ""; stats.classList.remove("hidden"); }
    return;
  }
  const s = sbState();
  const prev = page.dataset.cp;
  // 失败不再等于用户放弃：只要这一轮是用户开的、自动续连没关，就保留 Want 并交给重试器。
  // 只有用户没开过 / 关了自动续连时才回到 idle，避免页面被一条死路永久占着。
  if (state === "failed") {
    sbCpFailMsg = String(message || "").trim();
    // 壳回的是「没有局域网地址」这类硬条件失败：自动重试起不来，只等人连上 Wi-Fi 再按。
    if (/Wi[\u2011\u2010-]?Fi|局域网/.test(sbCpFailMsg)) window.__sbCpNoWifi = true;
    // 没有局域网地址是「人没连网」，自动续连再试一万次也不会变——直接停：清掉 Want 让
    // 重试器/回到本页的自动续连全部不再触发，只有人连上 Wi-Fi 再长按才重新试一次。
    if (window.__sbCpNoWifi) sbCpWantSet(false);
    else if (!sbCpWant() || !sbCpAutoOn()) sbCpWantSet(false);
    // 只撤销自动固定；用户手动点的固定不能被一次握手失败清掉。
    if (s.pinAuto) sbPinAuto(false);
    // 投 iPad 时壳已经自己把会话收干净了，这里再补一刀 stop 会把壳的断线保活一并关掉，
    // 重建前的空窗里进程就可能被系统挂起。交给壳自己收。
    if (!sbCpNativeOwns()) { try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {} }
  }
  if (state === "starting" || state === "video") window.__sbCpNeedWifi = false;
  sbCpTrace("st-" + String(state || "unknown"));
  // 原地打转保护：壳 3 秒判「iPad 尚未确认」→ 拆掉重建 → 再判，往复不停。
  // 60 秒内第 4 次进入 starting 且一次都没到过画面，说明这条路走不通，停掉自动续连，
  // 把原因钉在提示行等人处理（不再让「正在连接」无限滚动）。
  try {
    const st0 = window.__sbCpStorm || (window.__sbCpStorm = { n: 0, t: 0, stopped: false });
    if (state === "video" || state === "connected") { st0.n = 0; st0.t = 0; st0.stopped = false; }
    else if (state === "starting") {
      const now = Date.now();
      if (!st0.t || now - st0.t > 60000) { st0.t = now; st0.n = 0; st0.stopped = false; }
      st0.n += 1;
      if (st0.n >= 4 && !st0.stopped) {
        st0.stopped = true;
        sbCpTrace("stormStop");
        // 只在这一轮停一次：清掉 Want 让节拍/回页/重试器都不再自动拉起；
        // 人再长按一次（fire 里清标记）就重新开始。
        sbCpWantSet(false);
        window.__sbCpHold = true;
        sbCpFailMsg = "启动失败";
        try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {}
      }
    }
  } catch (e) {}

  // 提示词按 0.0.7-b1 封版（d41c7b9）原文：每个状态立刻把对应文案写到提示行，
  // 不在 failed 之后被每秒重绘抹掉。文案一字不改，行为（停重试/10 秒兜底）另算。
  const hNow = $("#sb-cp-hint");
  if (hNow) {
    let text = sbCpHd() ? "长按 Hello 接收 iPhone 的 CarPlay"
      : sbCpLocalOn() ? "长按 Hello 在本机显示 CarPlay"
      : sbCpPeerHint();
    if (state === "starting") text = message || "正在启动 CarPlay…";
    else if (state === "auth") text = message || "正在认证配件…";
    else if (state === "ready") text = message || "已连接，正在协商画面…";
    else if (state === "waiting") text = message || (sbCpHd() ? "等待 iPhone 连接…" : "已向 iPad 请求 CarPlay…");
    else if (state === "listening") text = message || "等待 iPhone 连接…";
    else if (state === "video") text = "CarPlay 已连接";
    else if (state === "connected") text = message || "CarPlay 已连接 · iPad 正在显示";
    else if (state === "credentials") text = "需要先连接 Wi-Fi";
    else if (state === "failed") text = (message || "启动失败") + (sbCpWant() && sbCpAutoOn() ? " · 正在自动重试" : " · 长按重试");
    // 已经判定「没有局域网地址」：壳随后补推的 idle / 重试中的 starting、auth 都会把
    // 失败原因顶回默认「长按…」，人就只看到一路「正在连接/TCP」。这里一律压住，
    // 提示行只留失败原因（壳原话）+ 封版那套后缀，直到人连上 Wi-Fi 再长按。
    if ((window.__sbCpNoWifi || window.__sbCpHold) && state !== "video" && state !== "connected") {
      text = (sbCpFailMsg || "请先连接 Wi-Fi；CarPlay 需要一个本机局域网地址。")
             + (sbCpWant() && sbCpAutoOn() ? " · 正在自动重试" : " · 长按重试");
    }
    hNow.textContent = text;
    hNow.onclick = null;
  }
  if (["video", "listening", "connected", "auth", "ready"].indexOf(state) >= 0) {
    sbCpFailMsg = ""; window.__sbCpNoWifi = false; window.__sbCpHold = false;
  }
  page.dataset.cp = state;
  page.classList.toggle("sb-cp-live", state === "video");
  try { sbHrSync(); } catch (e) {}
  try { sbSoloSync(); } catch (e) {}
  try { sbDimArm(); sbStillArm(); } catch (e) {}
  sbPaintPin();
  sbCpWaitArm(state);
  if (state === "idle" || state === "failed") {
    const stats = $("#sb-cp-stats");
    if (stats) { stats.classList.add("hidden"); stats.textContent = ""; }
  }
  const box = $("#sb");
  if (box) box.classList.toggle("sb-cp-failed", state === "failed");
  // 失败没有画面时不切车机 chrome：want 还是真的，切过去就是整页黑、chrome 全退场，
  // 人看到的就是「按了没反应、只剩震动」。失败留在待机原貌，把原因摆在提示行上。
  const videoChrome = s.page === 6 && (state === "video" || (sbCpWant() && state !== "failed"));
  if (box) box.classList.toggle("sb-cp-video", videoChrome);
  if (state === "video") {
    sbCplGuideArmed = true;
    sbCplGuideUntil = 0;
    clearTimeout(sbCplGuideTimer);
  } else {
    sbCplGuideArmed = false;
    sbCplGuideUntil = 0;
    clearTimeout(sbCplGuideTimer);
    const hr = $("#sb-cp-hr");
    if (hr) hr.classList.remove("guiding");
  }
  if (state !== "video" && state !== "starting" && state !== "auth" && state !== "ready" && !sbSetIsOpen()) sbSetClose(true);

  // 原生右上角的叉 → 网页左上角的叉：网页接管后让壳把原生那颗收起来。
  if (state === "video") sbCarPlayMsg({ cmd: "chrome", close: 0 });

  if (state === "video") {
    sbCpWantSet(true);
    sbCpRetryClear();
    // 不再自动「固定」页面：车机连着时也要能左右轮播，离页用 overlay 收起而不是 stop。
    // 只有这一轮刚接通时才把页面带回来；已经在别的轮播页上时不要把人拽走。
    if (s.on && s.page !== 6 && prev !== "video") { s.page = 6; sbGo(6, true); }
    // 视频层已经在了，底部心率胶囊必须复位；之前拖动离页发过 show:0 的会话不该一直吞掉它。
    // 2026-11-29：iPad 横屏底栏的心率改成网页自绘的胶囊（与设置/翻转同材质），
    // 原生 HeartRateRailView 收起，否则两颗材质、透明度不同的胶囊并排出现。
    if (sbCpHd()) { sbCpRailHold(true); sbCpHeartBandPaint(); }
  } else {
    sbCpRailHold(false);
    const band = $("#sb-cp-hband");
    if (band) band.hidden = true;
  }
  if (state === "waiting" && !sbCpHd()) {
    // iPhone 投 iPad 卡在「等待 iPad 确认连接」：最常见不是网络，是人把 iPad 地址填成了旧的。
    // 6 秒还等不到，就把「你填的是哪个地址」摆到提示行上，并让人能一点进设置改。
    clearTimeout(window.__sbCpWaitHintT);
    window.__sbCpWaitHintT = setTimeout(() => {
      const p = document.querySelector('#sb .sb-p[data-p="6"]');
      if (!p || p.dataset.cp !== "waiting") return;
      const hint = $("#sb-cp-hint");
      if (!hint) return;
      const peer = sbCpPeer();
      hint.textContent = `一直等不到：核对 iPad 屏幕底部的地址（现在填 ${peer.host || "空"}:${peer.port}）`;
      hint.onclick = () => sbSetOpen();
      sbCpTrace("waitHint");
    }, 6000);
  } else {
    clearTimeout(window.__sbCpWaitHintT);
  }
  if (state === "connected") {
    sbCpWantSet(true);
    sbCpRetryClear();
  }
  if (state === "starting" || state === "auth" || state === "ready" || state === "waiting" || state === "listening") {
    clearTimeout(sbCpRetryTimer); sbCpRetryTimer = 0;
  }

  // 原生叉自己点掉时也会回 idle；靠文案区分“进后台被停”和“用户主动停止”。
  if (state === "idle" && prev === "video" && !s.cpClosing && !document.hidden && !/后台/.test(message || "")) {
    // 网络/对端异常断开：不再把 Want 清掉、也不撤销固定，直接走自动重连。
    sbCpRetryArm();
  } else if ((state === "idle" || state === "failed") && !sbCpWant() && s.pinAuto) {
    sbPinAuto(false);
  }
  if ((state === "idle" || state === "failed") && sbCpWant() && sbCpAutoOn() && !s.cpClosing) {
    sbCpRetryArm();
  }
  // 本机会话停了就把待机保活还回去（重连期间 Want 仍为真，等真正收尾再还）。
  if ((state === "idle" || state === "failed") && !sbCpWant()) sbCpAudioYield(false);

  const hint = $("#sb-cp-hint");
  if (hint) {
    let text = sbCpHd() ? "长按 Hello 接收 iPhone 的 CarPlay"
      : sbCpLocalOn() ? "长按 Hello 在本机显示 CarPlay"
      : sbCpPeerHint();
    if (state === "starting") text = message || "正在启动 CarPlay…";
    else if (state === "auth") text = message || "正在认证配件…";
    else if (state === "ready") text = message || "已连接，正在协商画面…";
    else if (state === "waiting") text = message || (sbCpHd() ? "等待 iPhone 连接…" : "已向 iPad 请求 CarPlay…");
    else if (state === "listening") text = message || "等待 iPhone 连接…";
    else if (state === "video") text = "CarPlay 已连接";
    else if (state === "connected") text = message || "CarPlay 已连接 · iPad 正在显示";
    else if (state === "failed") text = (message || "启动失败") + (sbCpWant() && sbCpAutoOn() ? " · 正在自动重试" : " · 长按重试");
    else if (state === "credentials") text = "需要先连接 Wi-Fi";
    hint.textContent = text;
  }
  if (state === "failed" && prev !== "failed") sbCarPlayFailHaptic();
  sbPaintBackMode();
  // 画面接通后原生可能还会补发 ready / geometry，晚一点再压一次，避免 chrome 被后续回调抹掉。
  if (state === "video") {
    setTimeout(() => { if (s.page === 6) sbPaintBackMode(); }, 260);
    setTimeout(() => { if (s.page === 6) sbPaintBackMode(); }, 900);
  }
  sbCpHeartPaint();
}

/* 连接失败：三记短促重击，明显区别于成功时的那一下收尾 */
function sbCarPlayFailHaptic() {
  if (typeof window.wkHaptic === "function") {
    [[0, 0.78], [140, 1], [320, 0.72]].forEach(([ms, i]) => {
      setTimeout(() => { try { window.wkHaptic("heavy", i); } catch (e) {} }, ms);
    });
    return;
  }
  if (!window.wkNativeCap && navigator.vibrate) {
    try { navigator.vibrate([28, 55, 28, 55, 28]); } catch (e) {}
  }
}

/* 第 7 页的 Hello 长按进入：不叠按钮，长按 1 秒才算数 */
function sbBindHelloHold() {
  const h = $("#sb-cp-hello");
  if (!h) return;
  // 只绑一次：回前台/重开页面会再调一次，重复绑定会让一次长按触发两遍。
  if (h.dataset.holdBound === "1") return;
  h.dataset.holdBound = "1";
  // 只有压在 Hello 标题上才算；整页空白不再响应长按
  const hit = h.querySelector(".sb-hello-t") || h;
  let timer = 0, pid = null, hapticTimers = [], t0 = 0, fired = false;
  const cleanup = () => {
    clearTimeout(timer); timer = 0; pid = null; t0 = 0;
    hapticTimers.forEach(clearTimeout); hapticTimers = [];
    h.classList.remove("press");
  };
  const fire = () => {
    if (fired) return;
    fired = true;
    cleanup();
    window.__sbCpHoldAt = Date.now();
    // 新一轮按下去先清掉上一轮的失败原因与「没有 Wi-Fi」标记，避免旧文案压住这次的真实回执。
    sbCpFailMsg = "";
    window.__sbCpNoWifi = false;
    window.__sbCpHold = false;
    window.__sbCpStorm = null;
    sbCpTrace("hold");
    // 把「按到没到」写在屏幕上：只剩震动时人看不出走到哪一步，这句是最好的现场证据。
    const hint = $("#sb-cp-hint");
    if (hint) hint.textContent = "已触发 · 正在连接…";
    sbCarPlayStart();
    // 网页不再按时间判死、也不发 stop：握手本来就可能花 3~8 秒（b2 还要回绕），
    // 10 秒一刀会把正在建立的会话当场掐死，比不判更糟。真正判死只认壳的 failed 回执
    // （幂等：无局域网地址时壳会明确回「请先连接 Wi-Fi…」）。
    // 这里只留一个很长的观测点：40 秒仍在启动链上才记一条信标，方便回看是不是卡住。
    clearTimeout(window.__sbCpNoNetT);
    window.__sbCpNoNetT = setTimeout(() => {
      if (!sbCpLocalOn()) return;
      const pg = document.querySelector('#sb .sb-p[data-p="6"]');
      const st = (pg && pg.dataset.cp) || "idle";
      if (st === "video" || st === "connected" || st === "ready" || st === "listening") return;
      sbCpTrace("localSlow");
    }, 40000);
  };
  const end = () => {
    // iOS 常把长按判成文本选择而发 pointercancel：只要手指按满 0.9 秒，抬起/取消也算触发。
    if (!fired && t0 && Date.now() - t0 >= 900) { fire(); return; }
    cleanup();
  };
  const begin = (e, id) => {
    if (pid !== null) return;
    e.preventDefault();
    pid = id;
    fired = false;
    t0 = Date.now();
    if (typeof id === "number") { try { hit.setPointerCapture(id); } catch (err) {} }
    h.classList.add("press");
    clearTimeout(timer);
    hapticTimers.forEach(clearTimeout);
    // 和顶栏「待机」同一套渐强节奏，只是 1 秒走完：越接近触发越密越重，最后一记重击。
    hapticTimers = SB_MID_HAPTIC.map((step) => setTimeout(() => {
      if (pid !== null) sbHoldHaptic(step.style, step.i);
    }, step.p * 1000));
    timer = setTimeout(fire, 1000);
  };
  hit.addEventListener("pointerdown", (e) => begin(e, e.pointerId));
  hit.addEventListener("touchstart", (e) => begin(e, "touch"), { passive: false });
  hit.addEventListener("pointerup", end);
  hit.addEventListener("pointercancel", end);
  hit.addEventListener("touchend", end, { passive: true });
  hit.addEventListener("touchcancel", end, { passive: true });
  hit.addEventListener("contextmenu", (e) => e.preventDefault());
}

window.wkCarPlayState = function (payload) {
  const p = typeof payload === "string" ? { state: payload, msg: "" } : (payload || {});
  const st = String(p.state || "idle");
  if (st === "credentials") {
    // 不再弹整屏凭据输入：Wi-Fi 与 iPad 地址只有「设置 → 连接信息」一个入口。
    // 壳缺 Wi-Fi 凭据时先停掉自动重试（重试也起不来），直接把人送到设置页，填完长按即可。
    sbCpTrace("cred");
    window.__sbCpNeedWifi = true;
    window.__sbCpHoldAt = Date.now();
    sbCpWantSet(false);
    sbCarPlaySet("failed", "需要 Wi-Fi 名与密码");
    const hNow = $("#sb-cp-hint");
    if (hNow) { hNow.textContent = "点这里填 Wi-Fi 名和密码"; hNow.onclick = () => sbSetOpen(); }
    toast("本机 CarPlay 要 Wi-Fi 名和密码：点提示行进设置填一次");
    sbSetOpen();
    return;
  }
  if (st === "peer") { sbCpPeerAuto(p.ip, p.port); return; }
  if (st === "link") { sbCpLinkShow(p); return; }
  sbCarPlaySet(st, String(p.msg || ""));
};

/* 用户一旦开始过这一轮 CarPlay，就把 Want 留着：壳被系统停掉、网断掉、
   App 被杀掉再开，都靠它自动把同一角色重新拉起来，不再让人滑回本页长按。 */
function sbCarPlayStartNow() {
  sbBlurActive();
  sbCpTrace("now");
  const c = sbCpConfig();
  sbCpRetryClear();
  if (sbCpHd()) {
    // HD 接收端用 .playAndRecord，待机页那条 0.01 音量静音循环（.playback）一叠上去
    // 就是每包一条 OSStatus -50。等连期间先把它让出去，退出待机/收会话时再按原状还回。
    sbCpAudioYield(true);
    if (!sbCarPlayMsg(Object.assign({ cmd: "startReceiver" }, c))) {
      sbCpWantSet(false);
      sbCarPlaySet("failed", "当前壳版本不支持 CarPlay 接收端"); return;
    }
    sbCpWantSet(true);
    sbCarPlaySet("starting", "正在启动 iPad 接收端…");
    return;
  }
  if (sbCpLocalOn()) {
    // iPhone 自己显示：回到原来的同机 CarPlay，不依赖 iPad，也不要求先填 iPad 地址。
    // 本机画面要独占音频，先把待机静音循环让出去，否则 CarPlay 音频出不来。
    // 2026-11-29：壳的 start(ssid:) 拿不到 Wi-Fi 名就回 credentials（日志实测），
    // 之前这里没把设置页填过的 SSID 带上去，等于每次长按都在原地打转。
    let localSSID = "";
    try { localSSID = String(localStorage.getItem("cpSSID") || "").trim(); } catch (e) {}
    // 系统常不给读当前 SSID，人也不该被逼着去设置页填一次：壳对 ssid 只校验「非空且 ≤32 字节」，
    // 所以名称为空时先用占位名 CarPlay 起一次（本次不写 localStorage，填过真名的仍优先用真名）。
    if (!localSSID) localSSID = SB_CP_PLACEHOLDER;
    sbCpAudioYield(true);
    sbCpTrace("localSendSsid");
    if (!sbCarPlayMsg(Object.assign({ cmd: "startLocal" }, c, localSSID ? { ssid: localSSID } : {}))) {
      sbCpTrace("localNoBridge");
      sbCpWantSet(false);
      sbCarPlaySet("failed", "当前壳版本不支持本机 CarPlay"); return;
    }
    sbCpWantSet(true);
    sbCarPlaySet("starting", "正在启动本机 CarPlay…");
    setTimeout(function () {
      const pg = document.querySelector('#sb .sb-p[data-p="6"]');
      const now = (pg && pg.dataset.cp) || "idle";
      if (now === "starting" || now === "idle") sbCpTrace("localSilent");
    }, 8000);
    return;
  }
  sbCpAudioYield(false);
  const peer = sbCpPeer();
  if (!peer.host) {
    // 不弹层：连接信息只有一个入口，就是设置页那张「连接信息」卡。
    toast("先在设置里填 iPad 地址：iPad 屏幕底部能看到");
    sbSetOpen();
    return;
  }
  let ssid = "";
  try { ssid = String(localStorage.getItem("cpSSID") || "").trim(); } catch (e) {}
  if (!sbCarPlayMsg(Object.assign({ cmd: "startRemote", target: peer.host, port: peer.port, targetName: "iPad", ssid: ssid }, c))) {
    sbCpWantSet(false);
    sbCarPlaySet("failed", "当前壳版本不支持 CarPlay 远程主机"); return;
  }
  sbCpWantSet(true);
  sbCarPlaySet("starting", "");
}

var sbCarPlayStartAt = 0;
function sbCarPlayStart() {
  sbCpTrace("start");
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  const st = (page && page.dataset.cp) || "idle";
  // 上一次会话停在 starting/auth/ready/waiting/video 时，壳里其实还占着 active，
  // 再发一次 start 会被原生 guard 静默丢掉，界面就永远停在「正在启动」。
  // 先收干净再起一次，长按或自动重试都不会被旧会话卡住。
  const busy = st === "starting" || st === "auth" || st === "ready" ||
               st === "waiting" || st === "video" || st === "connected";
  if (busy && Date.now() - sbCarPlayStartAt > 1200) {
    sbCpTrace("startBusy");
    sbCarPlayStartAt = Date.now();
    try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {}
    sbCarPlaySet("idle", "");
    setTimeout(() => {
      if (sbState().on) sbCarPlayStartNow();
    }, 360);
    return;
  }
  if (Date.now() - sbCarPlayStartAt < 1200) { sbCpTrace("startThrottle"); return; }
  sbCarPlayStartAt = Date.now();
  sbCarPlayStartNow();
}

function sbCarPlayHintPaint() {
  // 刚长按触发过的 6 秒内不覆盖提示，否则「已触发 · 正在连接…」会被这条立刻刷回「长按…」，
  // 人看到的就是「按了没反应」。
  if (window.__sbCpHoldAt && Date.now() - window.__sbCpHoldAt < 6000) return;
  const hint = $("#sb-cp-hint");
  if (!hint) return;
  // 壳明确回过「未读到当前 Wi‑Fi」：这一行就不再是干等的「长按」，而是去设置填凭据的入口。
  if (window.__sbCpNeedWifi) {
    hint.textContent = "点这里填 Wi‑Fi 名和密码";
    hint.onclick = () => sbSetOpen();
    return;
  }
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  const st = (page && page.dataset.cp) || "idle";
  if (st !== "idle" && st !== "failed") return;
  // 上一次是失败：把原因留在原地，别刷回默认的「长按…」——那是「按了没反应」的主因。
  // 壳在 failed 之后几毫秒会补推一条 idle（它自己把会话收干净），所以 idle 下也要留。
  if (sbCpFailMsg) {
    hint.textContent = sbCpFailMsg + (sbCpWant() && sbCpAutoOn() ? " · 正在自动重试" : " · 长按重试");
    hint.onclick = null;
    return;
  }
  hint.onclick = null;
  hint.textContent = sbCpHd() ? "长按 Hello 接收 iPhone 的 CarPlay"
                       : (sbCpLocalOn() ? "长按 Hello 在本机显示 CarPlay" : sbCpPeerHint());
}

/* 息屏/切后台再回来，iOS 偶尔把这一层的手势断掉：回到可见时重挂一次并按状态重绘提示。 */
function sbCpShowReArm() {
  try { sbBindHelloHold(); } catch (e) {}
  try { sbCarPlayHintPaint(); } catch (e) {}
}
window.addEventListener("pageshow", sbCpShowReArm);
document.addEventListener("visibilitychange", () => { if (!document.hidden) sbCpShowReArm(); });

function sbCarPlayForget() {
  sbCarPlayMsg({ cmd: "forget" });
  toast("已清除 CarPlay 配对，需要时在设置里重新填");
}

function sbCarPlayPage(idx) {
  const box = $("#sb");
  const s = sbState();
  if (box) box.classList.toggle("sb-cp-page", idx === 6);
  if (idx === 6) {
    sbCarPlayMsg({ cmd: "geometry", flip: box && box.classList.contains("sb-flip") ? 1 : 0 });
    // 滑回/停在本页，右侧心率胶囊复位。
    // 等卡片滑完再让胶囊淡回来，别在补间中途突然弹出。
    setTimeout(() => {
      if (!sbCpVideo() || sbState().page !== 6) return;
      // 2026-11-29：iPad 横屏的心率是网页自绘的 #sb-cp-hband，原生条必须一直收着；
      // 这里原来无条件 show:1，滑回车机页就把原生条又放出来，和新条叠成两条。
      sbCarPlayMsg({ cmd: "rail", show: sbCpHd() ? 0 : 1 });
      if (sbCpHd()) sbCpHeartBandPaint();
    }, 460);
    // 轮播回来时把画面放回去：这一轮会话从头到尾没停过，不需要重新握手。
    // 拖动补完动画期间由原生自己归位，这里别再插一条 overlay 把它拽回正中。
    const setEl = $("#sb-set");
    if (!s.cpSettling && sbCpVideo() && !(setEl && setEl.classList.contains("on"))) {
      sbCarPlayMsg({ cmd: "overlay", covered: 0 });
    }
    // 若这期间被系统停过（切后台），回到车机页要能自己续上，不用再长按 Hello。
    if (sbCpWant()) setTimeout(() => { if (sbState().on && sbState().page === 6) sbCpResume(); }, 240);
    sbDimOff();
    sbCpHeartPaint();
  } else if (SB_CP_LAST === 6) {
    // 划到别的页面只收起原生画面，不断连接：车机那边继续送流，回来就是活的。
    // 拖动时原生画面已经在滑出去了，等它滑完再收，不要提前隐藏。
    if (sbCpVideo() && !s.cpSettling) sbCarPlayMsg({ cmd: "overlay", covered: 1 });
    sbDimArm();
  }
  sbPaintBackMode();
  SB_CP_LAST = idx;
}

/* ---------- 固定：唯一语义是先手动点「固定」= 冻住整站（禁翻页、禁轮播、收圆点/翻转/返回）。
   车机页（第 7 页）不借用这颗按钮：它在连接期间本来就不参与轮播（见 sbAutoTurn 特判），
   再显示一颗「已固定」只是拿文案假装锁住，实际并没锁。所以该页连接期间直接不显示固定，
   只有历史遗留的手动固定仍留在按钮上，作为解除入口。 ---------- */
/* 固定以 localStorage 为准：即使状态对象被某次异步回调短暂重置，用户点过的固定也不能失效。 */
function sbLocked() {
  const s = sbState();
  if (s.pinned || s.pinAuto) return true;
  try { return localStorage.getItem("sbPin") === "1"; } catch (e) { return false; }
}

function sbPinSave() {
  const s = sbState();
  try {
    // 只持久化「用户手动点过的固定」：系统自动固定（车机连着时的临时冻页）
    // 绝不能写进 localStorage，否则自动固定一解除，sbLocked() 仍然为真、
    // 而 s.pinned 已是 false → 固定按钮被 sb-cp-nopin 收起，页面锁死又找不到解除入口。
    localStorage.setItem("sbPin", (s.pinned && !s.pinAuto) ? "1" : "0");
    localStorage.setItem("sbPage", String(s.page));
  } catch (e) {}
}

/* 车机页是否处于「连接中/期待中」：这是它不被自动轮播带走的判据，
   也是固定按钮在该页收起判据（同一条件，两处不能各写一遍）。 */
function sbCpPageBusy() {
  const s = sbState();
  if (!s.on || s.page !== 6) return false;
  const cp = document.querySelector('#sb .sb-p[data-p="6"]');
  if (!cp) return false;
  return (cp.dataset.cp || "idle") !== "idle" || sbCpWant();
}

function sbPaintPin() {
  const s = sbState();
  // 状态对象若被异步回调短暂改回 false，以用户点过的持久固定为准，避免按钮显示固定但页面仍轮播。
  if (!s.pinned) {
    try { if (localStorage.getItem("sbPin") === "1") s.pinned = true; } catch (e) {}
  }
  const box = $("#sb"), b = $("#sb-pin");
  // 车机页连接期间本来就不会被轮播带走，固定按钮在这页没有可做的事，直接收起。
  // 例外：用户之前手动固定过（从别页带过来/开机恢复），按钮必须留着当解除入口，不能把人锁死。
  // 只在「没有任何锁定」时才收起：手动固定、自动固定、或 localStorage 里还留着的手动固定，
  // 都必须把解除入口挂在屏上，不能出现「锁着但没按钮」。
  const hidePin = sbCpPageBusy() && !sbLocked();
  // sb-pinned 会顺带藏掉圆点/翻转/返回，这里只跟随用户手动固定，别让车机页的 chrome 消失
  if (box) {
    box.classList.toggle("sb-pinned", !!s.pinned);
    box.classList.toggle("sb-cp-nopin", hidePin);
  }
  if (b) {
    b.classList.toggle("on", !!s.pinned);
    b.classList.remove("locked");
    b.textContent = s.pinned ? "已固定" : "固定";
    b.disabled = false;
    b.setAttribute("aria-pressed", s.pinned ? "true" : "false");
    b.setAttribute("aria-disabled", "false");
  }
}

function sbPinPing() {
  const s = sbState();
  if (!s.pinned || !s.on) return;
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (h) h.postMessage({ cmd: "awake", on: 1 });
  } catch (e) {}
}

function sbPinHold() {
  const s = sbState();
  clearInterval(s.pinTimer);
  s.pinTimer = null;
  if (s.pinned) { sbPinPing(); s.pinTimer = setInterval(sbPinPing, 30000); }
}

/* CarPlay 连通时由系统自动固定：按钮显示「已固定」，不可再点掉。 */
function sbPinAuto(on) {
  const s = sbState();
  const wasAuto = s.pinAuto;
  s.pinAuto = !!on;
  if (on) {
    s.pinned = true;
    sbPinHold();
  } else {
    clearInterval(s.pinTimer); s.pinTimer = null;
    // 只解除“系统自动固定”，不能把用户手动点过的固定顺手清掉。
    if (wasAuto) s.pinned = false;
  }
  sbPinSave();
  sbPaintPin();
}

function sbPin() {
  const s = sbState();
  // 自动固定也要能被点掉：车机连着时页面被系统冻住，如果这颗按钮不响应，
  // 人就只能看着车机画面、连退出待机都做不到（真机反馈的原话）。
  if (s.pinAuto) {
    s.pinAuto = false;
    s.pinned = false;
    sbPinSave();
    sbPaintPin();
    sbIdleReset();
    return;
  }
  if (sbCpPageBusy() && !s.pinned) return;    // 车机页连接中按钮已收起，兜底拦住误触
  s.pinned = !s.pinned;
  clearInterval(s.pinTimer);
  s.pinTimer = null;
  if (s.pinned) {
    // 如果刚好有一轮自动翻页正在滑，立刻收回来；固定后不能再翻走一页。
    s.autoUntil = 0;
    s.lastTurn = Date.now();
  if (typeof sbBuildCheck === "function") { try { sbBuildCheck(true); } catch (e) {} }
    sbStopAnim();
    sbPinPing();
    s.pinTimer = setInterval(sbPinPing, 30000);
  }
  else {
    try {
      const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
      if (h) h.postMessage({ cmd: "awake", on: s.awake && s.on ? 1 : 0 });
    } catch (e) {}
  }
  sbPinSave();
  sbPaintPin();
  sbIdleReset();
}

function sbBuild() {
  const s = sbState();
  if (s.built) return;
  s.built = true;
  const box = document.createElement("section");
  box.id = "sb";
  box.className = "hidden";
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = `
  <div class="sb-boot" id="sb-boot" hidden aria-hidden="true">
    <strong class="sb-boot-word">Wisdom</strong>
    <em class="sb-boot-sub">黄杨科技</em>
    <em class="sb-boot-hint" id="sb-boot-hint">长时间没反应？检查一下网络连接</em>
  </div>
  <div class="sb-stage">
    <div class="sb-amb" id="sb-amb" aria-hidden="true"><img id="sb-amb-img" alt=""></div>
    <i class="sb-safe" aria-hidden="true"></i>
    <div class="sb-top">
      <button type="button" class="sb-back" id="sb-back" aria-label="长按退出待机">
        <svg viewBox="0 0 24 24" class="sb-back-c" aria-hidden="true"><path d="M14.5 5.5L8 12l6.5 6.5"/></svg>
        <svg viewBox="0 0 24 24" class="sb-back-x" aria-hidden="true"><path d="M7.2 7.2l9.6 9.6M16.8 7.2l-9.6 9.6"/></svg>
        <svg viewBox="0 0 40 40" class="sb-back-ring" aria-hidden="true">
          <circle class="sb-ring-bg" cx="20" cy="20" r="18.5"/>
          <circle class="sb-ring-fg" id="sb-ring-fg" cx="20" cy="20" r="18.5"/>
        </svg>
      </button>
      <button type="button" class="sb-set-btn" id="sb-set-btn" aria-label="打开设置">设置</button>

      <button type="button" class="sb-focus" id="sb-focus" hidden>
        <i class="sb-fdot"></i><span id="sb-focus-t"></span>
      </button>
      <span class="sb-batt" id="sb-batt" hidden>
        <svg viewBox="0 0 30 14" aria-hidden="true">
          <rect class="sb-batt-box" x="1" y="1.6" width="24" height="10.8" rx="3"/>
          <rect class="sb-batt-fill" id="sb-batt-fill" x="3" y="3.6" width="12" height="6.8" rx="1.6"/>
          <path class="sb-batt-nub" d="M27 5.2h1.4a1.2 1.2 0 0 1 1.2 1.2v1.2a1.2 1.2 0 0 1-1.2 1.2H27z"/>
        </svg>
        <b id="sb-batt-t">—</b>
      </span>
    </div>

    <div class="sb-track" id="sb-track">
      <!-- 0 日历 -->
      <div class="sb-p sb-cal" data-p="0">
        <div class="sb-cal-l">
          <div class="sb-cal-md" id="sb-cal-md">11月26日</div>
          <div class="sb-cal-wk"><b id="sb-cal-wk">周四</b><i id="sb-cal-lunar">农历 初二</i></div>
          <span class="sb-cap sb-cal-tr" id="sb-cal-tr"></span>
          <div class="sb-glass" id="sb-cal-meta"></div>
          <div class="sb-hr sb-cal-hr idle" id="sb-cal-hr">
            <b id="sb-cal-hr-bpm">—</b><span>BPM</span>
            <svg viewBox="0 0 240 28" preserveAspectRatio="none" aria-hidden="true"><path id="sb-cal-hr-path" d=""></path></svg>
          </div>
        </div>
        <div class="sb-cal-r sb-glass">
          <div class="sb-cal-mh" style="display:none"><span class="sb-cal-year" id="sb-cal-year">—</span><b id="sb-cal-month">—</b></div>
          <div class="sb-grid-h"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
          <div class="sb-grid" id="sb-grid"></div>
        </div>
      </div>

      <!-- 1 今日 · 行情 -->
      <div class="sb-p sb-day" data-p="1">
        <div class="sb-day-hd">
          <span class="sb-cap" id="sb-mkt-state">行情 —</span>
          <span class="sb-cap sb-mkt-wx" id="sb-wx-line"></span>
        </div>
        <div class="sb-day-main">
          <div class="sb-day-l sb-glass" data-sb-peek="hold">
            <div class="sb-day-k">今日盈亏</div>
            <div class="sb-day-v" id="sb-mkt-today">—</div>
            <div class="sb-day-s" id="sb-mkt-sub"></div>
            <div class="sb-day-s sb-day-s2" id="sb-mkt-cnt"></div>
            <div class="sb-hr idle" id="sb-hr">
              <b id="sb-hr-bpm">—</b><span>BPM</span>
              <svg viewBox="0 0 240 28" preserveAspectRatio="none" aria-hidden="true"><path id="sb-hr-path" d=""></path></svg>
            </div>
          </div>
          <div class="sb-day-r sb-glass" id="sb-mkt-rows"></div>
        </div>
        <div class="sb-stamp" id="sb-mkt-stamp"></div>
      </div>

      <!-- 2 数字钟 -->
      <div class="sb-p sb-clock" data-p="2">
        <div class="sb-big"><span id="sb-hm">--:--</span><i id="sb-sec">--</i></div>
        <div class="sb-caps">
          <span class="sb-cap" id="sb-c-date"></span>
          <span class="sb-cap" id="sb-c-meta"></span>
        </div>
      </div>

      <!-- 3 模拟钟 -->
      <div class="sb-p sb-wo" data-p="3">
        <div class="sb-wo-l sb-glass">
          <div class="sb-wo-k">体能训练</div>
          <div class="sb-wo-step" id="sb-wo-step">没有进行中的训练</div>
          <div class="sb-wo-time"><b id="sb-wo-time">--:--</b><span id="sb-wo-sub">剩余</span></div>
          <div class="sb-wo-note" id="sb-wo-note"></div>
          <div class="sb-wo-metrics" id="sb-wo-metrics"></div>
        </div>
        <div class="sb-wo-r sb-glass">
          <div class="sb-wo-hd">
            <span class="sb-wo-k">心率</span>
            <span class="sb-wo-zone" id="sb-wo-zone">未接入</span>
          </div>
          <div class="sb-wo-bpm"><b id="sb-wo-bpm">—</b><span>BPM</span></div>
          <svg class="sb-wo-curve" viewBox="0 0 240 56" preserveAspectRatio="none" aria-hidden="true"><path id="sb-wo-path" d=""></path></svg>
          <div class="sb-wo-zones" id="sb-wo-zones"></div>
          <div class="sb-wo-stats" id="sb-wo-stats">
            <span>峰值<b id="sb-wo-peak">—</b></span>
            <span>均值<b id="sb-wo-avg">—</b></span>
            <span>高强度<b id="sb-wo-hard">—</b><em>分</em></span>
            <span>中强度<b id="sb-wo-easy">—</b><em>分</em></span>
          </div>
          <div class="sb-wo-legend"><span>静息</span><span>热身</span><span>燃脂</span><span>有氧</span><span>无氧</span><span>极限</span></div>
        </div>
      </div>

      <!-- 4 正在播放：镜像系统「音乐」，封面 + 歌词 + 遥控 -->
      <div class="sb-p sb-mu" data-p="4" data-sb-lyr="1">
        <div class="sb-mu-art" id="sb-mu-art"><span>♪</span></div>
        <div class="sb-mu-body">
          <div class="sb-mu-meta">
            <div class="sb-mu-t" id="sb-mu-title">未在播放</div>
            <div class="sb-mu-a" id="sb-mu-artist">在系统「音乐」里放一首</div>
          </div>
          <div class="sb-mu-foot">
          <div class="sb-mu-rail" id="sb-mu-prog">
            <b id="sb-mu-el">0:00</b>
            <span class="sb-mu-track"><i id="sb-mu-fill"></i></span>
            <b id="sb-mu-du">0:00</b>
          </div>
          <div class="sb-mu-row">
            <div class="sb-mu-ctl" id="sb-mu-ctl">
              <button type="button" data-muctl="prev" aria-label="上一首"></button>
              <button type="button" class="play" data-muctl="toggle" id="sb-mu-toggle" aria-label="播放/暂停"></button>
              <button type="button" data-muctl="next" aria-label="下一首"></button>
            </div>
            <div class="sb-mu-tools">
              <button type="button" class="sb-mu-chip" id="sb-mu-listbtn">列表</button>
              <button type="button" class="sb-mu-chip" id="sb-mu-searchbtn">搜索</button>
            </div>
          </div>
          </div>
        </div>
      </div>

      <!-- 5 钟 + 日程 -->
      <div class="sb-p sb-duo" data-p="5">
        <div class="sb-duo-l">
          <div class="sb-big sb-big-sm"><span id="sb-hm2">--:--</span></div>
          <div class="sb-caps" style="margin-top:calc(var(--sb-u) * 14px)">
            <span class="sb-cap" id="sb-d-date"></span>
          </div>
          <div class="sb-duo-f" id="sb-duo-f"></div>
        </div>
        <div class="sb-duo-r sb-glass">
          <div class="sb-duo-h" id="sb-ag-h">今天</div>
          <div class="sb-ag" id="sb-agenda"></div>
        </div>
      </div>

      <!-- 6 CarPlay：画面由壳的原生层盖在这块 699×393 上 -->
      <div class="sb-p sb-cp" data-p="6">
        <div class="sb-hello" id="sb-cp-hello">
          <span class="sb-hello-t" data-text="Hello CarPlay!">Hello CarPlay!</span>
          <span class="sb-hello-hint" id="sb-cp-hint">长按 Hello 进入 CarPlay</span>
        </div>
        <!-- 旧壳没有原生心率卡时，网页在右侧黑边补两颗悬浮玻璃胶囊：
             上面只放心率与竖向波形，下面轮播区间 / 本次 / 峰值 / 平均。 -->
        <div class="sb-cp-hr" id="sb-cp-hr" hidden>
          <div class="sb-cp-cap sb-cph">
            <span class="sb-cph-word" aria-hidden="true">PULSE</span>
            <i class="sb-cph-live" aria-hidden="true"></i>
            <div class="sb-cph-wave">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <defs><linearGradient id="sb-cph-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stop-color="#ffb2a8"/><stop offset=".55" stop-color="#ff453a"/><stop offset="1" stop-color="#ff1d12"/>
                </linearGradient></defs>
                <path class="area" id="sb-cph-area" d=""></path>
                <path class="line" id="sb-cph-path" d=""></path>
                <circle class="dot" id="sb-cph-dot" cx="50" cy="96" r="1.7"></circle>
              </svg>
            </div>
            <div class="sb-cph-read"><b id="sb-cph-bpm">—</b></div>
          </div>

          <div class="sb-cp-cap sb-cpl" id="sb-cp-live">
            <div class="sb-cpl-guide" id="sb-cpl-guide" aria-hidden="true"><span>切<br>换<br>音<br>道</span></div>
            <div class="sb-cpl-track">
              <div class="sb-cpl-page on" data-k="zone"><span class="sb-cpl-k">当前</span><b id="sb-cpl-v-zone">静息</b><span class="sb-cpl-u" id="sb-cpl-u-zone">Z1</span></div>
              <div class="sb-cpl-page" data-k="range"><span class="sb-cpl-k">本次</span><b id="sb-cpl-v-range">—</b><span class="sb-cpl-u">BPM</span></div>
              <div class="sb-cpl-page" data-k="peak"><span class="sb-cpl-k">峰值</span><b id="sb-cpl-v-peak">—</b><span class="sb-cpl-u">BPM</span></div>
              <div class="sb-cpl-page" data-k="avg"><span class="sb-cpl-k">平均</span><b id="sb-cpl-v-avg">—</b><span class="sb-cpl-u">BPM</span></div>
            </div>
            <div class="sb-cpl-dots" id="sb-cpl-dots"><i class="on"></i><i></i><i></i><i></i></div>
          </div>
        </div>
      </div>
    </div>

    <span class="sb-awake" id="sb-awake" aria-hidden="true"><i></i></span>
    <button type="button" class="sb-flip" id="sb-flip" aria-label="翻转屏幕方向">翻转</button>
    <button type="button" class="sb-pin" id="sb-pin" aria-pressed="false">固定</button>
    <div class="sb-dots" id="sb-dots"></div>
    <!-- iPad 横屏底栏：设置在左、翻转紧随其后，右侧整段留给心率。
         心率改用网页自绘的同一颗胶囊（与设置/翻转共用 --sb-fill / --sb-rim / --sb-pill-sh），
         原生 HeartRateRailView 由网页发 rail show:0 收起，避免两颗材质不一样的胶囊并排。 -->
    <div class="sb-cp-hband" id="sb-cp-hband" hidden aria-hidden="true">
      <svg class="sb-hband-heart" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"></path></svg>
      <b class="sb-hband-bpm" id="sb-hb-bpm">—</b>
      <span class="sb-hband-unit">BPM</span>
      <i class="sb-hband-dot" id="sb-hb-dot" aria-hidden="true"></i>
      <span class="sb-hband-zone" id="sb-hb-zone">静息</span>
      <svg class="sb-hband-wave" viewBox="0 0 240 18" preserveAspectRatio="none" aria-hidden="true"><path id="sb-hb-path" d=""></path></svg>
      <span class="sb-hband-range" id="sb-hb-range">—</span>
    </div>
  </div>

    <div class="sb-mlyr hidden" id="sb-mlyr">
      <div class="sheet-body">
        <div class="sb-mlyr-pane" id="sb-mlyr-pane" aria-hidden="true">
          <div class="sb-mlyr-card" id="sb-mlyr-card">
            <div class="sb-mlyr-breath">
              <img class="sb-mlyr-art" id="sb-mlyr-art" alt="" aria-hidden="true">
              <div class="sb-mlyr-ph" aria-hidden="true">♪</div>
            </div>
          </div>
        </div>
        <div class="sheet-head">
          <b id="sb-mlyr-t">歌词</b>
          <button type="button" class="icon-btn" id="sb-mlyr-x" aria-label="关闭">✕</button>
        </div>
        <button type="button" class="sb-mlyr-side" id="sb-mlyr-side" aria-pressed="false" aria-label="封面分栏">
          <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.2" y="4.4" width="6.6" height="11.2" rx="1.8"></rect><rect x="11.6" y="7" width="6.2" height="1.6" rx=".8"></rect><rect x="11.6" y="10.4" width="6.2" height="1.6" rx=".8"></rect><rect x="11.6" y="13.8" width="4.2" height="1.6" rx=".8"></rect></svg>
        </button>
        <div class="sb-mlyr-list" id="sb-mlyr-list"></div>
      </div>
    </div>

    <div class="sb-mup hidden" id="sb-mup">
      <div class="sheet-body">
        <div class="sheet-head">
          <button type="button" class="sb-mup-back hidden" id="sb-mup-back">‹ 播放列表</button>
          <b id="sb-mup-t">音乐</b>
          <button type="button" class="icon-btn" id="sb-mup-x" aria-label="关闭">✕</button>
        </div>
        <div class="sb-mup-in">
          <div class="sb-mup-tabs">
            <button type="button" data-mutab="list" class="on">播放列表</button>
            <button type="button" data-mutab="songs">歌曲</button>
            <button type="button" data-mutab="search">搜索专辑</button>
          </div>
          <div class="sb-mup-q hidden" id="sb-mup-q">
            <input id="sb-mup-qin" type="search" placeholder="搜 Apple Music 里的专辑、歌手"
                   enterkeyhint="search" autocomplete="off">
          </div>
          <div class="sb-mup-rows" id="sb-mup-rows"></div>
        </div>
      </div>
    </div>

    <div class="sb-peek hidden" id="sb-peek">
      <div class="sheet-body">
        <div class="sheet-head">
          <b id="sb-peek-t">持仓</b>
          <button type="button" class="icon-btn" id="sb-peek-x" aria-label="关闭">✕</button>
        </div>
        <div class="sb-peek-list" id="sb-peek-list"></div>
      </div>
    </div>

    <div class="sb-set hidden" id="sb-set">
      <div class="sheet-body">
        <div class="sheet-head">
          <b>CarPlay 设置</b>
        </div>
        <div class="sb-set-scroll" id="sb-set-scroll"></div>
        <div class="sb-cp-stats hidden" id="sb-cp-stats"></div>
      </div>
    </div>

    <div class="sb-due hidden" id="sb-due">
      <div class="sheet-body">
        <div class="sheet-head">
          <b id="sb-due-t">待处理</b>
          <button type="button" class="icon-btn" id="sb-due-x" aria-label="收起">✕</button>
        </div>
        <div class="sb-due-body" id="sb-due-body"></div>
      </div>
    </div>

    <div class="sb-snap" id="sb-snap" hidden aria-hidden="true">
      <strong class="sb-boot-word">Wisdom</strong>
      <em class="sb-boot-sub">黄杨科技 · 待机中</em>
    </div>
`;

  document.body.appendChild(box);
  // 两颗胶囊挂在 #sb 根上：翻转时只转文字，不跟着舞台整体位移
  ["#sb-back", "#sb-flip", "#sb-pin", "#sb-awake", "#sb-set-btn"].forEach((sel) => {
    const b = box.querySelector(sel);
    if (b) box.appendChild(b);
  });

  // 退出待机改成「长按返回键、进度环走满一圈」：待机挂在那儿，误触一下不该直接踢出去。
  // 有面板打开时，单击还是先关面板（那一层本来就不需要防误触）。
  sbBindBackHold();
  sbBindHelloHold();
  sbCarPlayHintPaint();
  $("#sb-flip").addEventListener("click", (e) => { e.stopPropagation(); sbFlip(); });
  const setBtn = $("#sb-set-btn");
  if (setBtn) setBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const box = $("#sb-set");
    // 设置键自己就是返回键：面板开着时再点一次收起，并回到 CarPlay 页（连接不中断）。
    if (box && !box.classList.contains("hidden") && box.classList.contains("on")) {
      sbSetClose();
      if (sbCpWant() || sbCpVideo()) sbGo(6, true);
      return;
    }
    sbSetOpen();
  });
  const setBox = $("#sb-set");
  if (setBox) setBox.addEventListener("pointerdown", (e) => e.stopPropagation(), true);
  box.addEventListener("click", (e) => {
    const hit = e.target.closest("[data-sb-lyr]");
    if (hit && sbState().page === 4) {
      if (e.target.closest(".sb-mu-ctl, .sb-mu-rail, .sb-mu-chip")) return;
      const s2 = sbState();
      if (s2.downX != null && Math.abs(e.clientX - s2.downX) > 12) return;   // 刚是滑动翻页，不是点
      e.stopPropagation();
      sbLyrOpen();
      return;
    }
    const line = e.target.closest("#sb-mlyr-list p[data-t]");
    if (line && SB_LYR.open) {
      const t = Number(line.dataset.t) || 0;
      if (typeof muSend === "function") muSend("seek", t);
      if (typeof muClockSeek === "function") muClockSeek(t);
      const m = muState(); m.elapsed = t;
      SB_LYR.idx = -2; SB_LYR.holdUntil = 0;      // 下一帧重判句子并跟过去，不重建列表
    }
  }, true);
  $("#sb-mlyr-x").addEventListener("click", (e) => { e.stopPropagation(); sbLyrClose(); });
  const mlyrSide = $("#sb-mlyr-side");
  if (mlyrSide) mlyrSide.addEventListener("click", (e) => { e.stopPropagation(); sbCvApply(!SB_CV.on); });
  const mlyrArt = $("#sb-mlyr-art");
  if (mlyrArt) {
    mlyrArt.addEventListener("pointerdown", (e) => { e.stopPropagation(); sbCvTilt(e, true); });
    mlyrArt.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" || e.buttons) { e.stopPropagation(); sbCvTilt(e); }
    });
    mlyrArt.addEventListener("pointerup", () => sbCvTilt(null));
    mlyrArt.addEventListener("pointercancel", () => sbCvTilt(null));
    mlyrArt.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") sbCvTilt(null); });
    window.addEventListener("pointerup", () => sbCvTilt(null));
  }
  // 手指在歌词上滑过（想往回看）：4 秒内不抢滚动，松手后再回到当前句
  const lyrList = $("#sb-mlyr-list");
  if (lyrList) {
    const hold = () => { SB_LYR.holdUntil = performance.now() + 4000; };
    lyrList.addEventListener("pointerdown", hold, true);
    lyrList.addEventListener("wheel", hold, { passive: true });
  }
  const listBtn = $("#sb-mu-listbtn"), searchBtn = $("#sb-mu-searchbtn"), mup = $("#sb-mup");
  if (listBtn) listBtn.addEventListener("click", (e) => { e.stopPropagation(); sbMuPaneOpen("list"); });
  if (searchBtn) searchBtn.addEventListener("click", (e) => { e.stopPropagation(); sbMuPaneOpen("search"); });
  if (mup) {
    mup.addEventListener("pointerdown", (e) => e.stopPropagation(), true);
    mup.querySelectorAll("[data-mutab]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      SB_MUP.cur = null; SB_MUP.curName = ""; SB_MUP.tracks = [];
      SB_MUP.tab = b.dataset.mutab === "search" ? "search" : (b.dataset.mutab === "songs" ? "songs" : "list");
      sbMuWant(SB_MUP.tab);
      sbMuPanePaint();
      if (SB_MUP.tab === "search") setTimeout(() => { const q = $("#sb-mup-qin"); if (q) q.focus(); }, 120);
    }));
    const x = $("#sb-mup-x");
    if (x) x.addEventListener("click", (e) => { e.stopPropagation(); sbMuPaneClose(); });
    const back = $("#sb-mup-back");
    if (back) back.addEventListener("click", (e) => {
      e.stopPropagation();
      SB_MUP.cur = null; SB_MUP.curName = ""; SB_MUP.tracks = []; SB_MUP.tracksLoading = false;
      sbMuPanePaint();
    });
    const q = $("#sb-mup-qin");
    if (q) q.addEventListener("input", () => {
      clearTimeout(SB_MUP.timer);
      SB_MUP.timer = setTimeout(() => sbMuSearch(q.value), 420);
    });
    const rows = $("#sb-mup-rows");
    // 行重建（换歌单 / 换页签 / 搜索）后自动补封面，省得在每个分支里手动调
    if (rows) new MutationObserver(() => sbMuArtFill()).observe(rows, { childList: true });
    if (rows) rows.addEventListener("click", (e) => {
      const r = e.target.closest(".sb-mup-row");
      if (!r) return;
      e.stopPropagation();
      if (r.dataset.url) { sbOpenUrl(r.dataset.url); sbMuPaneClose(); return; }
      if (r.dataset.pl) {
        const pl = SB_LIB.playlists.find((x) => String(x.id) === String(r.dataset.pl)) || {};
        SB_MUP.cur = String(r.dataset.pl);
        SB_MUP.curName = pl.name || "播放列表";
        SB_MUP.tracks = [];
        SB_MUP.tracksLoading = true;
        sbMuPanePaint();
        if (typeof muSend === "function") muSend("playlistItems", SB_MUP.cur);
        return;
      }
      if (r.dataset.track) {
        if (typeof muSend === "function") muSend("playlistTrack", { list: SB_MUP.cur, track: r.dataset.track });
        sbMuPaneClose();
        return;
      }
      if (r.dataset.song) { if (typeof muSend === "function") muSend("song", r.dataset.song); sbMuPaneClose(); return; }
      if (r.dataset.hist) sbMuPlayHist(r.dataset.hist);
    });
  }
  $("#sb-focus").addEventListener("click", (e) => { e.stopPropagation(); sbPeekOpen("focus"); });
  $("#sb-peek-x").addEventListener("click", (e) => { e.stopPropagation(); sbPeekClose(); });
  box.addEventListener("click", sbPeekClick, true);
  const due = $("#sb-due");
  if (due) due.addEventListener("click", sbDueClick, true);
  if (due) due.addEventListener("pointerdown", (e) => e.stopPropagation(), true);
  $("#sb-due-x").addEventListener("click", (e) => { e.stopPropagation(); sbDueHide(); });
  box.addEventListener("pointerdown", sbDown, true);
  box.addEventListener("pointerup", sbUp, true);
  box.addEventListener("pointercancel", sbUp, true);
  const track = $("#sb-track");
  // 翻页自己接管：原生 scroll + scroll-snap 在 rotate 过的舞台里会被 WebKit 吃掉惯性，
  // 表现就是「点一下它才动一下」。这里按住时 1:1 跟着手指走，松手再按距离/速度吸到整页。
  track.style.touchAction = "none";
  track.addEventListener("touchstart", sbDragStart, { passive: true });
  track.addEventListener("touchmove", sbDragMove, { passive: false });
  track.addEventListener("touchend", sbDragEnd, { passive: true });
  track.addEventListener("touchcancel", sbDragEnd, { passive: true });
  track.addEventListener("scroll", sbScroll, { passive: true });
  $("#sb-dots").addEventListener("click", (e) => {
    const b = e.target.closest("[data-dot]");
    if (!b) return;
    e.stopPropagation();
    sbGo(Number(b.dataset.dot));
  });
  document.addEventListener("visibilitychange", sbVis);
  document.addEventListener("keydown", sbKey);
  // 壳体切横竖屏时 innerWidth/Height 会变，舞台尺寸和安全区必须跟着重算
  const relayout = () => { if (!sbIsOn()) return; sbLayout(); };
  window.addEventListener("resize", relayout);
  window.addEventListener("orientationchange", () => setTimeout(relayout, 160));


  const muCtl = $("#sb-mu-ctl");
  if (muCtl && typeof MU_ICON !== "undefined") {
    muCtl.children[0].innerHTML = MU_ICON.prev;
    muCtl.children[2].innerHTML = MU_ICON.next;
    muCtl.addEventListener("click", (e) => {
      const b = e.target.closest("[data-muctl]");
      if (!b) return;
      e.stopPropagation();
      if (typeof muSend === "function") muSend(b.dataset.muctl);
    });
  }
  const muProg = $("#sb-mu-prog");
  if (muProg) {
    muProg.addEventListener("click", (e) => {
      const m = (typeof muState === "function" ? muState() : {}) || {};
      const dur = Number(m.dur) || 0;
      if (!dur) return;
      const track = muProg.querySelector(".sb-mu-track") || muProg;
      const r = track.getBoundingClientRect();
      let ratio = (e.clientX - r.left) / r.width;
      if (sbState().land === false) ratio = 1 - ratio;   // 竖屏预览时舞台转过 90°，横坐标方向要翻过来
      ratio = Math.max(0, Math.min(1, ratio));
      if (typeof muSend === "function") muSend("seek", ratio * dur);
      // 立即把本地播放时钟也移到新位置；否则歌词仍按 seek 前的旧时间走，
      // 要等壳下一拍推 elapsed 才会追上。
      if (typeof muClockSeek === "function") muClockSeek(ratio * dur);
      m.elapsed = ratio * dur;
      if (typeof SB_LYR !== "undefined" && SB_LYR.open) {
        SB_LYR.idx = -2; SB_LYR.holdUntil = 0;
      }
      const f = $("#sb-mu-fill");
      if (f) f.style.width = (ratio * 100) + "%";
      const e2 = $("#sb-mu-el");
      if (e2 && typeof muFmt === "function") e2.textContent = muFmt(ratio * dur);
    });
  }
  const cpGo = $("#sb-cp-go");
  if (cpGo) cpGo.addEventListener("click", (e) => { e.stopPropagation(); sbCarPlayStart(); });
  const cpReset = $("#sb-cp-reset");
  if (cpReset) cpReset.addEventListener("click", (e) => { e.stopPropagation(); sbCarPlayForget(); });
  const pin = $("#sb-pin");
  if (pin) pin.addEventListener("click", (e) => { e.stopPropagation(); sbPin(); });

  const dots = $("#sb-dots");
  dots.innerHTML = Array.from({ length: SB_PAGES }, (_, i) =>
    `<button type="button" data-dot="${i}" aria-label="第 ${i + 1} 页"></button>`).join("");
}

/* 让壳把屏幕转过去：1 = 横屏（待机），0 = 恢复竖屏（应用） */
function sbOrient(on) {
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (h) h.postMessage({ cmd: "orient", on: on ? 1 : 0 });
  } catch (e) { /* 浏览器里没有壳，靠舞台自己 rotate */ }
}

/* 2026-11-29 性能：蓝牙心率扫描改按需——进待机开、退待机/离开关。
   壳里收到 {cmd:"hr"} 才会去扫，扫 8 秒没设备自己停，60 秒后再试一次。 */
function sbHrScan(on) {
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (h) h.postMessage({ cmd: "hr", on: on ? 1 : 0 });
  } catch (e) { /* 浏览器里没有壳 */ }
}
window.sbHrScan = sbHrScan;

/* 心率扫描按页开关：只有真的会显示心率的页才让蓝牙中心去扫/重试。
   页面 0 日历、1 今日、3 体能、6 车机视频态有心率；2 数字钟、4 正在播放、5 钟+日程没有。
   壳里的 stop 只停扫描，已连上的设备继续收 notify，不会把心率掐断；切回心率页再 start。 */
function sbHrNeed() {
  const s = sbState();
  if (!s.on || document.hidden) return false;
  if (s.page === 0 || s.page === 1 || s.page === 3) return true;
  if (s.page === 6 && typeof sbCarPlayVideoOn === "function" && sbCarPlayVideoOn()) return true;
  return false;
}
function sbHrSync() {
  try { sbHrScan(sbHrNeed()); } catch (e) {}
}

/* 进入待机先盖一层极简启动页：等横屏转完、尺寸稳定后再揭开，避免转屏那几秒的错位 */
var SB_BOOT_MIN = 1400, SB_BOOT_MAX = 3000, SB_BOOT_STABLE = 300;
var sbBoot = { gen: 0, finished: true, minOk: false, minTimer: 0, maxTimer: 0, stableTimer: 0, hintTimer: 0 };

function sbBootDetach() {
  window.removeEventListener("resize", sbBootNudge);
  window.removeEventListener("orientationchange", sbBootNudge);
}

function sbBootNudge() {
  if (sbBoot.finished) return;
  clearTimeout(sbBoot.stableTimer);
  sbBoot.stableTimer = setTimeout(sbBootMaybe, SB_BOOT_STABLE);
}

function sbBootMaybe() {
  if (sbBoot.finished || !sbBoot.minOk || document.hidden) return;
  if (window.innerWidth <= window.innerHeight + 1) return;   // 还竖着就继续等转屏
  sbBootFinish();
}

function sbBootStart() {
  const box = $("#sb"), el = $("#sb-boot");
  sbBoot.gen++;
  sbBoot.finished = false;
  sbBoot.minOk = false;
  clearTimeout(sbBoot.minTimer); clearTimeout(sbBoot.maxTimer); clearTimeout(sbBoot.stableTimer);
  sbBootDetach();
  if (!box || !el) { sbBoot.finished = true; return; }
  box.classList.add("sb-booting");
  el.hidden = false;
  el.classList.remove("out");
  window.addEventListener("resize", sbBootNudge, { passive: true });
  window.addEventListener("orientationchange", sbBootNudge, { passive: true });
  sbBoot.minTimer = setTimeout(() => { sbBoot.minOk = true; sbBootMaybe(); }, SB_BOOT_MIN);
  sbBoot.maxTimer = setTimeout(sbBootFinish, SB_BOOT_MAX);
  // 正常一秒多就进去了；真卡住（网差、登录态在等）七秒后补一行小字，别让人干等。
  sbBootHint(false);
  clearTimeout(sbBoot.hintTimer);
  sbBoot.hintTimer = setTimeout(() => sbBootHint(true), 7000);
}

function sbBootHint(on) {
  const h = $("#sb-boot-hint");
  if (h) h.classList.toggle("on", !!on);
}

function sbBootFinish() {
  if (sbBoot.finished) return;
  sbBoot.finished = true;
  const gen = sbBoot.gen;
  clearTimeout(sbBoot.minTimer); clearTimeout(sbBoot.maxTimer); clearTimeout(sbBoot.stableTimer);
  clearTimeout(sbBoot.hintTimer); sbBootHint(false);
  sbBootDetach();
  const box = $("#sb"), el = $("#sb-boot");
  if (box) { sbLayout(); sbGo(sbState().page, true); }
  if (el) {
    el.classList.add("out");
    setTimeout(() => {
      if (gen !== sbBoot.gen) return;
      el.hidden = true;
      if (box) box.classList.remove("sb-booting");
    }, 380);
  } else if (box) box.classList.remove("sb-booting");
}

function sbBootAbort() {
  sbBoot.gen++;
  sbBoot.finished = true;
  clearTimeout(sbBoot.minTimer); clearTimeout(sbBoot.maxTimer); clearTimeout(sbBoot.stableTimer);
  clearTimeout(sbBoot.hintTimer); sbBootHint(false);
  sbBootDetach();
  const box = $("#sb"), el = $("#sb-boot");
  if (el) { el.classList.add("out"); el.hidden = true; }
  if (box) box.classList.remove("sb-booting");
}

/* 退出待机：外置品牌层先压黑，等竖屏转稳再淡出，避免从横屏直接闪回竖屏 */
var SB_EXIT_MIN = 620, SB_EXIT_MAX = 1700, SB_EXIT_STABLE = 220;
var sbExit = { gen: 0, armed: false, finished: true, started: 0, minTimer: 0, maxTimer: 0, stableTimer: 0 };

function sbExitEnsure() {
  let el = $("#sb-exit");
  if (el) return el;
  el = document.createElement("div");
  el.id = "sb-exit";
  el.className = "sb-exit";
  el.hidden = true;
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = '<strong class="sb-boot-word">Wisdom</strong><em class="sb-boot-sub">黄杨科技</em>';
  document.body.appendChild(el);
  return el;
}

function sbExitDetach() {
  window.removeEventListener("resize", sbExitNudge);
  window.removeEventListener("orientationchange", sbExitNudge);
}

function sbExitNudge() {
  if (!sbExit.armed || sbExit.finished) return;
  clearTimeout(sbExit.stableTimer);
  sbExit.stableTimer = setTimeout(sbExitTry, SB_EXIT_STABLE);
}

function sbExitTry() {
  if (!sbExit.armed || sbExit.finished || document.hidden) return;
  if (Date.now() - sbExit.started < SB_EXIT_MIN) return;
  if (window.innerWidth > window.innerHeight + 1) return;   // 还横着就继续等转回竖屏
  sbExitFinish();
}

function sbExitStart() {
  const el = sbExitEnsure();
  sbExit.gen++;
  sbExit.armed = false;
  sbExit.finished = false;
  clearTimeout(sbExit.minTimer); clearTimeout(sbExit.maxTimer); clearTimeout(sbExit.stableTimer);
  sbExitDetach();
  el.hidden = false;
  el.classList.remove("out");
  el.setAttribute("aria-hidden", "false");
  void el.offsetWidth;
  el.classList.add("on");
  document.body.classList.add("sb-exiting");
}

/* 等外置层完全压黑后，再撤待机、转回竖屏 */
function sbExitArm() {
  const gen = sbExit.gen;
  const el = $("#sb-exit");
  if (!el || gen !== sbExit.gen || sbExit.finished) return;
  sbExit.armed = true;
  sbExit.started = Date.now();
  window.addEventListener("resize", sbExitNudge, { passive: true });
  window.addEventListener("orientationchange", sbExitNudge, { passive: true });
  sbExit.minTimer = setTimeout(sbExitTry, SB_EXIT_MIN);
  sbExit.maxTimer = setTimeout(sbExitFinish, SB_EXIT_MAX);
  sbExitTry();
}

function sbExitFinish() {
  if (sbExit.finished) return;
  sbExit.finished = true;
  const gen = sbExit.gen;
  clearTimeout(sbExit.minTimer); clearTimeout(sbExit.maxTimer); clearTimeout(sbExit.stableTimer);
  sbExitDetach();
  const el = $("#sb-exit");
  if (!el || gen !== sbExit.gen) { document.body.classList.remove("sb-exiting"); return; }
  el.classList.remove("on");
  el.classList.add("out");
  setTimeout(() => {
    if (gen !== sbExit.gen) return;
    el.hidden = true;
    el.classList.remove("out");
    el.setAttribute("aria-hidden", "true");
    document.body.classList.remove("sb-exiting");
  }, 360);
}

function sbExitAbort() {
  sbExit.gen++;
  sbExit.armed = false;
  sbExit.finished = true;
  clearTimeout(sbExit.minTimer); clearTimeout(sbExit.maxTimer); clearTimeout(sbExit.stableTimer);
  sbExitDetach();
  const el = $("#sb-exit");
  if (el) { el.hidden = true; el.classList.remove("on", "out"); el.setAttribute("aria-hidden", "true"); }
  document.body.classList.remove("sb-exiting");
}

/* ---------- 舞台尺寸 / 安全区 ---------- */
function sbLayout() {
  // 键盘把 innerHeight 压小时不要重排：舞台和 --sb-u 会整体缩水，整页看着像被压扁
  if (sbKbLock()) return;
  setTimeout(sbFitCols, 0);
  const s = sbState();
  const box = $("#sb");
  if (!box) return;
  const vw = window.innerWidth || 393;
  const vh = window.innerHeight || 852;
  const land = vw > vh + 1;
  s.land = land;
  box.classList.toggle("sb-land", land);
  box.classList.toggle("sb-flip", !!s.flip);
  const stage = box.querySelector(".sb-stage");
  if (!stage) return;
  if (land) {
    stage.style.width = vw + "px";
    stage.style.height = vh + "px";
  } else {
    stage.style.width = vh + "px";
    stage.style.height = vw + "px";
  }
  const sh = land ? vh : vw;   // 舞台高度：竖屏时等于屏宽
  const u = sh / 393;
  box.style.setProperty("--sb-u", String(u));
  // 安全区：竖屏旋转后，原来的 top/bottom inset 落到舞台的左右
  const probe = box.querySelector(".sb-safe");
  let it = 0, ib = 0, il = 0, ir = 0;
  if (probe) {
    const cs = getComputedStyle(probe);
    it = parseFloat(cs.paddingTop) || 0;
    ib = parseFloat(cs.paddingBottom) || 0;
    il = parseFloat(cs.paddingLeft) || 0;
    ir = parseFloat(cs.paddingRight) || 0;
  }
  let left, right;
  if (land) { left = il; right = ir; }
  else { left = s.flip ? ib : it; right = s.flip ? it : ib; }
  box.style.setProperty("--sb-pl", Math.max(20, left + 20) + "px");
  box.style.setProperty("--sb-pr", Math.max(20, right + 16) + "px");
  // --sb-u 变了，封面这块要按新尺寸重新采点
  if (typeof SB_CV !== "undefined" && SB_CV.on && SB_LYR.open) sbCvMount();
  sbGo(s.page, true);
  // 列宽对齐跟着布局走：以前是每秒在 tick 里量一次，现在只在真正变尺寸时量
  requestAnimationFrame(sbFitCols);
}

/* ---------- 返回键：长按退出 ---------- */
var SB_BACK_HOLD = 1200;            // 一圈走完要按住多久（ms）
function sbCpVideo() {
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  return !!page && page.dataset.cp === "video";
}

function sbBindBackHold() {
  const btn = $("#sb-back");
  const fg = $("#sb-ring-fg");
  if (!btn) return;
  let raf = 0, t0 = 0, done = false;
  const cpVideo = () => {
    const page = document.querySelector('#sb .sb-p[data-p="6"]');
    return !!page && page.dataset.cp === "video";
  };

  const paint = (p) => {
    if (!fg) return;
    // 18.5 半径的周长 ≈ 116.24，dashoffset 从满到 0 就是「走一圈」
    fg.style.strokeDashoffset = String(116.24 * (1 - p));
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    done = false;
    btn.classList.remove("press");
    paint(0);
  };
  const tick = () => {
    const p = Math.min(1, (Date.now() - t0) / SB_BACK_HOLD);
    paint(p);
    if (p >= 1) {
      done = true;
      btn.classList.remove("press");
      try { navigator.vibrate && navigator.vibrate(28); } catch (e) {}
      // 所有页面同一套：长按走满一圈退出待机；车机页正在出画面时 sbClose 会顺手收掉会话。
      sbClose();
      return;
    }
    raf = requestAnimationFrame(tick);
  };

  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    // CarPlay 自动固定，不能因为 pinned 就拒绝这颗叉的长按；别的情况下固定仍锁住返回键
    if (!cpVideo() && sbState().pinned) return;
    const pk = $("#sb-peek"), due = $("#sb-due");
    if ((pk && !pk.classList.contains("hidden")) || (due && !due.classList.contains("hidden"))) {
      done = false;
      return;                       // 有面板：这一下交给 pointerup 去关面板
    }
    done = false;
    t0 = Date.now();
    btn.classList.add("press");
    paint(0);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }, true);

  const release = (e) => {
    if (!raf && !done) return;
    if (e) { e.stopPropagation(); }
    if (!done) stop();
  };
  btn.addEventListener("pointerup", (e) => {
    if (!done) {
      // 没按满就松手 = 当作一次轻点：先关面板，面板都关着就什么都不做（退出必须长按）
      stop();
      const pk = $("#sb-peek"), due = $("#sb-due");
      if (pk && !pk.classList.contains("hidden")) { e.stopPropagation(); sbPeekClose(); return; }
      if (due && !due.classList.contains("hidden")) { e.stopPropagation(); sbDueHide(); return; }
      e.stopPropagation();
    }
  }, true);
  btn.addEventListener("pointercancel", (e) => release(e), true);
  btn.addEventListener("pointerleave", (e) => release(e), true);
  // 长按期间别让浏览器弹菜单
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
}

function sbFlip() {
  const s = sbState();
  // 固定锁的是“页”，不是屏幕方向：CarPlay 里自动固定后仍然要能翻转。
  s.flip = !s.flip;
  sbLayout();
  if (SB_CP_LAST === 6) sbCarPlayMsg({ cmd: "geometry", flip: s.flip ? 1 : 0 });
  sbIdleReset();
}

/* ---------- 常亮：右上角呼吸点 ----------
   点按 3 秒一次呼吸，涨到最大的那一拍向壳（和应用自己）报一次「还在」，
   壳收到 awake 就把 isIdleTimerDisabled 打开，屏幕不会自己暗下去。 */
/* ---------- 电量：壳把 UIDevice 的电量推上来（网页拿不到电池 API） ----------
   满格宽度固定 18 单位，按百分比填；充电时图标换成闪电色，数字仍是真的电量。 */
function sbBattery(level, charging) {
  const s = sbState();
  const lv = Number(level);
  s.batt = (isFinite(lv) && lv >= 0 && lv <= 1) ? lv : null;
  s.battChg = !!charging && Number(charging) !== 0;
  sbPaintBatt();
}

function sbPaintBatt() {
  const s = sbState();
  const el = $("#sb-batt"), fill = $("#sb-batt-fill"), t = $("#sb-batt-t");
  if (!el) return;
  const lv = s.batt;
  if (lv === null || lv === undefined) { el.hidden = true; return; }
  el.hidden = false;
  el.classList.toggle("chg", !!s.battChg);
  el.classList.toggle("low", lv <= 0.2 && !s.battChg);
  if (fill) fill.setAttribute("width", (1.2 + lv * 17).toFixed(1));
  if (t) t.textContent = Math.round(lv * 100) + "%";
}

function sbAskBatt() {
  const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
  if (h) { try { h.postMessage({ cmd: "batt" }); } catch (e) {} }
}

function sbAwakeOn() { return !!sbState().awake; }

function sbAwakePaint() {
  const el = $("#sb-awake");
  if (el) el.classList.toggle("off", !sbState().awake);
}

function sbAwakePing() {
  const s = sbState();
  if (!s.on || !s.awake) return;
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (h) h.postMessage({ cmd: "awake", on: 1 });
  } catch (e) { /* 浏览器里没有壳，靠下面的活动兜底 */ }
  try { document.dispatchEvent(new Event("pointermove")); } catch (e) {}
}

function sbAwakeStop() {
  const s = sbState();
  if (s.awakeTimer) { clearTimeout(s.awakeTimer); s.awakeTimer = null; }
}

function sbAwakeSet(on) {
  const s = sbState();
  s.awake = !!on;
  try { localStorage.setItem("sbAwake", s.awake ? "1" : "0"); } catch (e) {}
  sbAwakePaint();
  sbAwakeStop();
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (h) h.postMessage({ cmd: "awake", on: s.awake && s.on ? 1 : 0 });
  } catch (e) {}
  if (s.awake && s.on) sbAwakeStart();
}

function sbAwakeStart() {
  const s = sbState();
  if (!s.on || !s.awake) return;
  sbAwakeStop();
  // 和 CSS 的呼吸节拍对齐：0% 小、50% 最大，正好 1.5 秒时叫一次，之后按下面的节拍续。
  // 静态帧里呼吸动画已经停了，桥消息降到每分钟一次；非静态帧 2 分半一次（150 秒），
  // 壳收到 awake 只是把 isIdleTimerDisabled 落成 true，不靠每条消息续命，间隔放大不会暗屏。
  const beat = () => {
    sbAwakePing();
    s.awakeTimer = setTimeout(beat, s.still ? 60000 : 150000);
  };
  s.awakeTimer = setTimeout(beat, 1500);
}

/* 退出 App 再重进时，如果上一次是在待机里（没被手动退出），直接回到待机。
   启动时 app-chart 的 boot() 比这个脚本先跑，所以不能只靠 showApp 里的一次调用，
   这里自己盯着：等启动图撤掉、不是登录页，再进待机。 */
function sbAutoRestore() {
  let stay = "0";
  try { stay = localStorage.getItem("sbStay") || "0"; } catch (e) { return; }
  if (stay !== "1") return;
  const tick = (n) => {
    if (sbIsOn()) return;
    if (document.querySelector("#login:not(.hidden)")) return;      // 退到登录页就别进
    const app = document.querySelector("#app");
    const ready = app && !app.classList.contains("hidden") && !document.querySelector("#splash");
    if (!ready) { if (n < 60) setTimeout(() => tick(n + 1), 120); return; }
    sbOpen();
  };
  setTimeout(() => tick(0), 120);
}

/* ---------- 开关 ---------- */
function sbRestorePrefs() {
  const s = sbState();
  if (s.prefsLoaded) return;
  s.prefsLoaded = true;
  try {
    const p = Number(localStorage.getItem("sbPage"));
    if (isFinite(p) && p >= 0 && p < SB_PAGES) s.page = p;
    s.pinned = localStorage.getItem("sbPin") === "1";
  } catch (e) {}
  if (sbCpWant()) {
    s.page = 6;
    // 恢复时只落回车机页，不再自动固定：连着也能左右轮播。
  }
}

function sbOpen() {
  const s = sbState();
  sbBuild();
  sbExitAbort();
  if (s.on) return;
  // 进待机前先把可能残留的 CarPlay 原生层收掉；如果是回来恢复 CarPlay，就不要先掐断。
  if (!sbCpWant()) { try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {} }
  sbRestorePrefs();
  const n = sbNow();
  s.day = n.day;
  s.on = true;
  s.page = Math.max(0, Math.min(SB_PAGES - 1, Number(s.page) || 0));
  const box = $("#sb");
  document.body.classList.add("sb-on");
  try { localStorage.setItem("sbStay", "1"); } catch (e) {}
  // 先把黑底启动页顶上来，再请求转屏：转屏动画和第一次错位都藏在它下面
  box.classList.remove("hidden");
  box.setAttribute("aria-hidden", "false");
  box.classList.add("on");
  sbSnapHide();
  sbBootStart();
  sbOrient(1);
  if (!s.battTimer) s.battTimer = setInterval(() => { if (sbState().on && !document.hidden) sbAskBatt(); }, 60000);          // 待机一律横屏：壳把 SupportedInterfaceOrientations 切到 landscapeRight
  sbAskBatt();
  sbPaintBatt();
  sbMuSync();   // 只有停在音乐页才开 1Hz 镜像；其余页按需再由翻页/歌词层打开
  try { sbBuildCheck(); } catch (e) {}   // 进待机顺手比一次（受 30 分钟闸约束，不会每次都发 HEAD）
  s.lastTouch = Date.now();
  s.lastAct = Date.now();       // 刚进待机一定算「人在」，别让旧时间戳直接判成闲置
  s.lastTurn = Date.now();
  sbLayout();
  sbPaintAll();
  sbPaintPin();
  sbPinHold();
  requestAnimationFrame(() => {
    if (!s.on) return;
    sbGo(s.page, true);   // 等舞台真正有宽度后再落位，避免开在第二页时停在中间
  });
  if (sbCpWant()) setTimeout(() => { if (s.on) sbCpResume(); }, 900);
  // 壳转屏是异步的，转完尺寸才会变：这里再补一次落位，免得停在转屏前算出来的竖屏尺寸
  setTimeout(() => { if (s.on) { sbLayout(); sbPaintAll(); } }, 420);
  // 还竖着说明那一拍没转成功，再补一次（壳里第二拍一定会走 geometry 请求）
  setTimeout(() => { if (s.on && window.innerWidth < window.innerHeight) sbOrient(1); }, 700);
  sbIdleReset();
  sbAwakePaint();
  sbAwakeStart();
  // 2026-11-29 性能：待机整屏时主站不用再按盘中节奏拉数据（#app 只是 visibility:hidden，DOM 还在）
  if (typeof stopPoll === "function") { try { stopPoll(); } catch (e) {} }
  sbStartTimers();
  sbLoadPack();       // 首屏一次拿全，不再五个接口排队
  sbHrSync();         // 按当前页决定是否开扫（进入时默认日历页，会开）
  try {
    if (typeof wkLoadCalData === "function") {
      const p = wkLoadCalData();
      // 农历/节假日是异步拉的，回来要连日期行一起重画（不然「农历 十八」停在空）
      if (p && p.then) p.then(() => { const n2 = sbNow(); sbPaintCal(n2); sbPaintTexts(n2); }).catch(() => {});
    }
  } catch (e) { /* 农历/节假日拿不到就按工作日算 */ }
}

function sbClose(instant) {
  const s = sbState();
  if (!s.on) return;
  s.pinned = false;
  s.pinAuto = false;
  clearInterval(s.pinTimer); s.pinTimer = null;
  // 人可能正停在别的轮播页上，会话照样要收干净，不能留下没人管的 CarPlay 连接。
  const cpLive = sbCpVideo() || sbCpWant();
  // 本机显示（local）没有对端可留：退出待机后没有任何页面承载它，原生画面会直接
  // 盖在主界面上（2026-11-29 实测）。所以先收画面，再按下面那条 stop 收掉会话。
  const cpLocalNow = !sbCpHd() && sbCpLocalOn();
  if (cpLocalNow && cpLive) sbCarPlayMsg({ cmd: "overlay", covered: 1 });
  // iPhone 远程主机退出待机不该拆会话：它不负责画面，拆了以后对端会静默挂死，
  // 而且重连入口都挂在待机页上。保留意图、留着重试，回到待机页再自动续上。
  const cpKeep = cpLive && !sbCpHd() && !cpLocalNow;
  if (cpKeep) {
    sbCpRetryArm();
  } else {
    sbCpWantSet(false);
    sbCpRetryClear();
  }
  sbPinSave();
  sbPaintPin();
  if (!cpKeep && (SB_CP_LAST === 6 || cpLive)) sbCarPlayMsg({ cmd: "stop" });
  s.on = false;
  try { sbSoloSync(); } catch (e) {}   // 退出待机=专用档条件不再成立，立刻解除，否则行情会停一小时
  sbBootAbort();
  sbDimOff();
  if (typeof muSend === "function") muSend("stop");
  s.muOn = false;          // 原生定时器已经被我们自己关掉，本地状态跟着归零，重开待机会重新 start
  sbDueHide();
  sbSetClose(true);
  sbLyrClose(true);
  if (typeof sbMuPaneClose === "function") sbMuPaneClose(true);
  sbAwakeStop();
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (h) h.postMessage({ cmd: "awake", on: 0 });
  } catch (e) {}
  sbStopTimers();
  clearTimeout(s.idleTimer);
  sbHrScan(false);    // 2026-11-29 性能：退出待机就把蓝牙扫描关掉
  // 2026-11-29 性能：待机期间停掉的主站轮询，退出时接回来（开盘时段立刻补一次，其余等下一拍）
  try {
    if (typeof schedulePoll === "function") {
      if (typeof isQuoteView === "function" && isQuoteView()) {
        refreshVisible(true).catch(() => {}).finally(() => schedulePoll());
      } else { schedulePoll(); }
    }
  } catch (e) { /* 主站脚本没就位就跳过 */ }
  const box = $("#sb");
  const pk0 = $("#sb-peek");
  if (pk0) { pk0.classList.remove("on"); pk0.classList.add("hidden"); }
  try {
    localStorage.setItem("sbPage", String(s.page));
    localStorage.setItem("sbStay", "0");
    localStorage.setItem("sbPin", "0");
    if (!cpKeep) localStorage.setItem("sbCpWant", "0");
  } catch (e) {}
  if (!box) return;
  if (instant) {
    document.body.classList.remove("sb-on");
    box.classList.remove("on");
    box.setAttribute("aria-hidden", "true");
    box.classList.add("hidden");
    box.classList.remove("sb-incog");
    return;
  }
  // 非瞬时退出：先让品牌退场层淡入压黑，再撤待机、转回竖屏，最后淡出露出主界面
  sbExitStart();
  const gen = sbExit.gen;
  setTimeout(() => {
    if (gen !== sbExit.gen) return;
    document.body.classList.remove("sb-on");
    box.classList.remove("on");
    box.setAttribute("aria-hidden", "true");
    box.classList.add("hidden");
    box.classList.remove("sb-incog");
    sbOrient(0);
    setTimeout(() => { if (gen === sbExit.gen) sbOrient(0); }, 320);
    sbExitArm();
  }, 240);
}

/* 自动轮播下一次该翻的时间（毫秒）。被弹层/歌词/车机页挡住时返回大值，避免 1 秒空转。 */
function sbAutoWait() {
  const s = sbState();
  if (!s.on || (typeof SB_LYR !== "undefined" && SB_LYR && SB_LYR.open)) return 3600e3;
  if (sbLocked() || !sbAutoOn() || sbSetIsOpen()) return 3600e3;
  if (s.page === 6) return 3600e3;                   // 车机页本来就不轮播
  const pk = $("#sb-peek"), due = $("#sb-due"), set = $("#sb-set");
  if (pk && !pk.classList.contains("hidden")) return 3600e3;
  if (due && !due.classList.contains("hidden")) return 3600e3;
  if (set && !set.classList.contains("hidden")) return 3600e3;
  const now = Date.now();
  const idleLeft = SB_AUTO_IDLE - (now - (s.lastTouch || 0));
  const turnLeft = sbAutoSec() * 1000 - (now - (s.lastTurn || 0));
  return Math.max(1000, Math.min(60e3, Math.max(idleLeft, turnLeft) + 40));
}

/* 构建自检：iPad 的 WebView 一旦加载就不再重新请求 JS，服务端换了代码也看不到。
   这里每 30 分钟（以及每次进待机）拿一次 app-standby.js 的 ETag，变了就整页重载，
   待机会按 localStorage 自动恢复。首次只记录基线，不重载。 */
var SB_BUILD_ETAG = { value: "", at: 0 };
var SB_BUILD_BUSY = false;
function sbBuildCheck(force) {
  try {
    if (window.__sbSolo) return;   // 车机专用档：一次 HEAD 都不发
    if (SB_BUILD_BUSY) return;
    if (!force && Date.now() - (SB_BUILD_ETAG.at || 0) < 30 * 60000) return;
    SB_BUILD_BUSY = true;
    // 只盯 app-standby.js 会漏：真正上线的改动经常落在 base/work/chart/detail/tag/boot/css。
    // 取这几份的 ETag 拼成一个指纹，任何一份变了都算新构建。
    const files = ["app-standby.js", "app-base.js", "app-work.js", "app-boot.js",
      "app-chart.js", "app-detail.js", "app-tag.js", "style.css"];
    const one = function (n) {
      const ctl = typeof AbortController === "function" ? new AbortController() : null;
      const t = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 8000) : 0;
      return fetch("static/" + n + "?probe=" + Date.now(), {
        method: "HEAD", cache: "no-store", signal: ctl ? ctl.signal : undefined,
      }).then(function (r) {
        clearTimeout(t);
        const et = (r && r.headers && r.headers.get("etag")) || "";
        return et ? { et: et, ok: true } : { et: "", ok: false };
      }).catch(function () { clearTimeout(t); return { et: "", ok: false }; });
    };
    Promise.all(files.map(one)).then(function (list) {
      const allOk = list.every(function (x) { return x.ok; });
      const prev = SB_BUILD_ETAG.value;
      // 只要有一份没拿到，就不改基线：否则半失败一次、恢复又一次，会被误当成两次新构建反复 reload
      const fp = allOk ? list.map(function (x) { return x.et; }).join("|") : prev;
      SB_BUILD_ETAG = { value: fp, at: Date.now() };
      SB_BUILD_BUSY = false;
      if (!allOk) return;
      // 车机画面在放 / 歌词正看着 / 车机会话还在：不 reload（会打断会话与歌词），只更新基线
      const lyrOn = (typeof SB_LYR !== "undefined" && SB_LYR && SB_LYR.open);
      const cpBusy = (typeof sbCpWant === "function" && sbCpWant()) || sbCarPlayVideoOn();
      if (prev && prev !== fp && !cpBusy && !lyrOn) location.reload();
    }).catch(function () {
      SB_BUILD_BUSY = false;
      SB_BUILD_ETAG = { value: SB_BUILD_ETAG.value, at: Date.now() };
    });
  } catch (e) { SB_BUILD_BUSY = false; }
}
/* 看门狗：任何一次异常把自排队带走，10 秒内自己接回来，别等下一次触摸。
   待机没开或页面在后台时不需要这个频率：降到 60 秒一次，避免整天每 10 秒白醒。 */
(function sbWatchdog() {
  let delay = 60000;
  try {
    const s = sbState();
    if (s.on && !document.hidden) {
      delay = 10000;
      if (!s.tickTimer) sbStartTimers();
    }
  } catch (e) {}
  setTimeout(sbWatchdog, delay);
})();

function sbStartTimers() {
  const s = sbState();
  if (s.tickTimer) return;
  s.tickTimer = setTimeout(sbTickLoop, 1000);
}

/* 1 秒一拍改成自排队：静态帧里下一拍自己推到 60 秒，不再每秒醒一次去空转 */
function sbTickLoop() {
  const s = sbState();
  s.tickTimer = null;
  if (!s.on) return;
  // 一拍出错不能把整条链带走：以前任何一次异常都会让自排队断在这一拍，待机时钟就永久停了
  try { sbSoloSync(); } catch (e) {}
  try { sbBuildCheck(); } catch (e) {}   // 内部 30 分钟闸：待机长期开着也能发现新构建
  try { sbTick(); } catch (e) {}
  // 拍子：活跃时 1 秒；静帧（降亮同刻起）30 秒一拍，横杠不需要每秒重画。
  // 触摸由 sbAct 当场重画并把拍子重置回 1 秒，不会出现「碰了还等 30 秒」。
  if (s.on) {
    const lyrOn = (typeof SB_LYR !== "undefined" && SB_LYR && SB_LYR.open);
    const delay = (s.still && !lyrOn) ? 30000 : ((s.page === 6) ? SB_STILL_TICK : 1000);
    try { s.tickTimer = setTimeout(sbTickLoop, delay); } catch (e) { s.tickTimer = setTimeout(sbTickLoop, 1000); }
  }
}

function sbStopTimers() {
  const s = sbState();
  if (s.tickTimer) { clearTimeout(s.tickTimer); s.tickTimer = null; }
  sbStillOff();
}

/* ---------- 1Hz 音乐镜像只在需要的那一页开 ----------
   壳（MusicNow）每秒推一次 window.sbMusic。原来待机一开就无条件 start，所有页面都在收，
   但真正用到逐秒进度的只有音乐页和歌词层；其它页面拿到的是「上一秒的静态快照」，
   停掉不会影响显示，只是进度条不跟着走。静帧时也停（画面已经冻结）。 */
function sbMuSync() {
  const s = sbState();
  if (typeof muSend !== "function") return;
  const lyr = (typeof SB_LYR !== "undefined" && SB_LYR && SB_LYR.open);
  // 正在放歌时不能发 stop：原生那侧 stop 会连带 restoreAudioAfterRing -> idleAudioSession，
  // 把本机 MusicNow 正在用的音频会话降级，歌会被掐掉。只有「没在放」才允许停这路 1Hz。
  const playing = !!(typeof state !== "undefined" && state.music && state.music.state === "playing");
  // 车机页 / 想连车机时不收这一路：stop 会让原生把音频会话降级（idleAudioSession），
  // 而壳的 CarPlay 后台存活正是靠「在放音频」这条声明，收了会话回连更容易被挂起。
  // 只有「真想连车机」或「画面真在放」才保这路 1Hz；只是停在车机页（没连、已断开）不该空跑音频会话
  const cp = (typeof sbCpWant === "function" && sbCpWant())
    || (typeof sbCarPlayVideoOn === "function" && sbCarPlayVideoOn());
  // 放歌 / 车机两条与「静帧」无关：静帧只冻画面动画，这两路推送要留着，否则会话降级会掐歌、影响 CarPlay 后台
  const want = !!(s.on && (playing || cp || (!s.still && (s.page === 4 || lyr))));
  if (s.muOn === want) return;
  s.muOn = want;
  try { muSend(want ? "start" : "stop"); } catch (e) {}
  if (want && typeof sbMuPaint === "function") { try { sbMuPaint(); } catch (e) {} }
}

/* ---------- 静态帧：闲置两分钟后停掉所有常驻动画 ----------
   屏幕仍然常亮（awake 那套不变），但不再有漂移、呼吸、秒数与歌词跟手；
   只留每分钟一次时钟刷新。任何触摸 / 翻页都立刻退出静态帧。 */
function sbStillOn(force) {
  const s = sbState();
  if (!s.on || s.still) return;
  // 兜底再判一次：只要 SB_STILL_AFTER 内有任何操作（触摸/滑动/按键），绝不进静帧。
  // force=true 只给「降亮到点」用——那一刻已经明确闲置满档，不受这条兜底干扰。
  if (!force && Date.now() - (s.lastAct || 0) < SB_STILL_AFTER) { sbStillArm(); return; }
  if (typeof sbCarPlayVideoOn === "function" && sbCarPlayVideoOn()) return;  // 只有画面真的在放才不冻
  s.still = true;
  document.documentElement.setAttribute("data-sb", "still");
  // 立刻把秒/剩余换成横杠，不等 60 秒后的下一拍
  try { sbPaintTime(sbNow()); sbPaintFocus(); sbPaintWorkout(); } catch (e) {}
  // 壳的 1Hz 播放推送也停掉：画面已经冻结，再每秒推一次只是让 WebView 醒着
  sbMuSync();
}

function sbStillOff() {
  const s = sbState();
  if (s.stillTimer) { clearTimeout(s.stillTimer); s.stillTimer = null; }
  if (s.lockTimer) { clearTimeout(s.lockTimer); s.lockTimer = null; }
  if (!s.still) return;
  s.still = false;
  document.documentElement.removeAttribute("data-sb");
  // 立刻恢复读数，别让横杠挂到下一拍
  try { sbPaintTime(sbNow()); sbPaintFocus(); sbPaintWorkout(); } catch (e) {}
  // 静态帧里停掉的播放推送，退出后按当前页面重新判定（只有音乐页/歌词层才接）
  sbMuSync();
}

function sbStillArm() {
  const s = sbState();
  if (s.stillTimer) { clearTimeout(s.stillTimer); s.stillTimer = null; }
  if (!s.on || document.hidden || (typeof sbCarPlayVideoOn === "function" && sbCarPlayVideoOn())) { sbStillOff(); return; }
  s.stillTimer = setTimeout(() => {
    s.stillTimer = null;
    if (!s.on || document.hidden || (typeof sbCarPlayVideoOn === "function" && sbCarPlayVideoOn())) return;
    sbStillOn();
    sbLockArm();
  }, SB_STILL_AFTER);
}

/* 自动锁屏：静态帧之后再等 N 分钟，把「常亮」还回系统，让它按自己的自动锁屏时间去锁。
   0 = 一直常亮（默认，行为和以前一样）。 */
function sbLockArm() {
  const s = sbState();
  if (s.lockTimer) { clearTimeout(s.lockTimer); s.lockTimer = null; }
  const min = Number(s.lockAfter) || 0;
  if (!s.on || min <= 0) return;
  s.lockTimer = setTimeout(() => {
    s.lockTimer = null;
    if (!s.on || !s.still) return;
    try {
      const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
      if (h) h.postMessage({ cmd: "awake", on: 0 });
    } catch (e) {}
  }, min * 60000);
}

/* 回前台立刻向壳要一次真实播放进度，再让整屏歌词重判当前句。
   后台期间 performance.now 可能停走，只靠本地外推会落到后台前那一句。 */
function sbResyncMusic() {
  if (typeof muSend === "function") { try { muSend("refresh"); } catch (e) {} }
  if (typeof SB_LYR !== "undefined" && SB_LYR.open) {
    SB_LYR.idx = -2; SB_LYR.lastAt = 0; SB_LYR.holdUntil = 0;
  }
}

function sbVis() {
  const s = sbState();
  if (!s.on) return;
  if (document.hidden) {
    sbDimOff(); sbStopTimers();
    sbSnapShow();                    // 多任务预览先给完整正脸，别让系统裁掉右栏
  } else {
    sbSnapForegroundAt = Date.now();
    sbSnapHide();
    sbResyncMusic();
    sbStartTimers();
    sbPaintAll();
    sbPaintPin();
    sbIdleReset();
    // 切屏回来视口可能被系统改窄过，重算一次并强制落回当前页，否则右栏会停在卡片外
    setTimeout(() => { if (s.on) sbLayout(); }, 80);
    setTimeout(() => { if (s.on) sbLayout(); }, 260);
    if (sbCpWant()) setTimeout(() => { if (sbState().on) sbCpResume(); }, 520);
  }
}

/* 多任务预览卡：只在离开前台时出现，回来就撤，不影响待机本身。
   之前只靠 focus 撤，iOS 切回来偶尔不发 focus，或 focus 之后又补一个迟到的
   blur/pagehide，卡就会一直盖在待机上。这里加「回到可见就强制撤」的看门狗，
   并忽略刚回到前台那一拍的迟到 blur。 */
var sbSnapTimer = 0;
var sbSnapWatch = 0;
var sbSnapProbeTimer = 0;
var sbSnapRaf = 0;
var sbSnapForegroundAt = 0;
function sbSnapProbeStart() {
  clearTimeout(sbSnapProbeTimer);
  cancelAnimationFrame(sbSnapRaf);
  // 先给系统留出抓多任务预览的时间；之后只要 rAF 还能跑，就说明已经回到前台。
  // iOS 有时回来不派发 focus，visibilityState 也会短暂停在 hidden，只有 rAF 是可靠的。
  sbSnapProbeTimer = setTimeout(() => {
    sbSnapRaf = requestAnimationFrame(() => {
      sbSnapRaf = requestAnimationFrame(() => {
        const el = $("#sb-snap");
        if (el && el.classList.contains("on")) sbSnapHide();
      });
    });
  }, 550);
}
function sbSnapShow() {
  const el = $("#sb-snap");
  if (!el || !sbState().on) return;
  clearTimeout(sbSnapTimer);
  clearInterval(sbSnapWatch);
  el.hidden = false;
  if (!el.__sbTapHide) {
    el.__sbTapHide = true;
    el.addEventListener("pointerdown", (e) => { e.stopPropagation(); sbSnapHide(); }, { passive: true });
  }
  requestAnimationFrame(() => { if (el && !el.hidden) el.classList.add("on"); });
  sbSnapProbeStart();
  // 只要页面已经回到 visible，最多 900ms 内一定撤掉；不依赖 focus 是否派发。
  sbSnapWatch = setInterval(() => {
    if (!document.hidden && document.visibilityState === "visible") sbSnapHide();
  }, 900);
}
function sbSnapHide() {
  clearTimeout(sbSnapTimer);
  clearInterval(sbSnapWatch);
  clearTimeout(sbSnapProbeTimer);
  cancelAnimationFrame(sbSnapRaf);
  sbSnapWatch = 0;
  sbSnapProbeTimer = 0;
  sbSnapRaf = 0;
  const el = $("#sb-snap");
  if (!el) return;
  el.classList.remove("on");
  setTimeout(() => { if (el && !el.classList.contains("on")) el.hidden = true; }, 180);
}
window.addEventListener("blur", () => {
  // focus 刚回来又收到一个迟到的 blur：忽略，别把品牌卡重新盖上来
  if (Date.now() - sbSnapForegroundAt < 700) return;
  sbSnapShow();
});
window.addEventListener("focus", () => {
  sbSnapForegroundAt = Date.now();
  clearTimeout(sbSnapTimer);
  sbSnapHide();
  sbResyncMusic();
});
window.addEventListener("pageshow", () => {
  sbSnapForegroundAt = Date.now();
  sbSnapHide();
  sbResyncMusic();
});
window.addEventListener("pagehide", () => {
  // 迟到的 pagehide 不要在回到前台之后再把品牌卡盖上来
  if (document.visibilityState === "visible") return;
  sbSnapShow();
});
// 原生壳在 willEnterForeground / didBecomeActive 时主动叫一声。
// iOS 把 WebView 冻住时，网页自己的 focus / visibilitychange 可能都不来，只有壳能叫醒它。
window.sbForeground = function () {
  sbSnapForegroundAt = Date.now();
  clearTimeout(sbSnapTimer);
  sbSnapHide();
  sbResyncMusic();
  // 进后台时 sbVis 会清掉 tick；回到前台若 visibilitychange 没派发（WKWebView 冻结后只有壳叫得醒），
  // 这条自排队要立刻接回来，否则看门狗 60 秒才补，秒针会晚 1 分钟才动。
  try { if (sbState().on) sbStartTimers(); } catch (e) {}
  if (sbBoot && !sbBoot.finished && sbBoot.minOk && window.innerWidth > window.innerHeight + 1) sbBootFinish();
  // 车机页守着重连时，壳一叫醒就先试一次：人打开 App 就该自己连上，不用再点长按。
  if (sbCpWant()) setTimeout(() => { if (!document.hidden) sbCpResume(); }, 600);
};

function sbKey(e) {
  const s = sbState();
  if (!s.on) return;
  if (e.key === "Escape") {
    const set = $("#sb-set");
    if (set && !set.classList.contains("hidden")) { sbSetClose(); return; }
    const pk = $("#sb-peek");
    if (pk && !pk.classList.contains("hidden")) { sbPeekClose(); return; }
    sbClose(); return;
  }
  // 物理竖滑＝舞台横滑，方向键按舞台坐标走
  if (e.key === "ArrowRight" || e.key === "ArrowDown") { sbGo(s.page + 1); e.preventDefault(); }
  if (e.key === "ArrowLeft" || e.key === "ArrowUp") { sbGo(s.page - 1); e.preventDefault(); }
}

/* ---------- 无操作自动轮播 ----------
   静置 20 秒后开始，每 12 秒翻一页；有任何触摸/按键/开面板都重新计时。
   提醒弹层、展开层、整屏歌词开着时不翻，免得把正在看的东西翻走。 */
var SB_AUTO_IDLE = 20000;
var SB_AUTO_TURN = 12000;

function sbPref(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function sbPrefSet(key, val) { try { localStorage.setItem(key, String(val)); } catch (e) {} }
function sbAutoOn() { return sbPref("sbAuto") !== "0"; }
function sbAutoSec() {
  const n = Number(sbPref("sbAutoSec"));
  return [8, 12, 20].includes(n) ? n : 12;
}
function sbCpAutoOn() { return sbPref("sbCpAuto") !== "0"; }
/* CarPlay 的画面参数：改完先落本地，下次 start 时随配置交给壳。
   分辨率必须偶数且在 320–3840，帧率只给 30/60（CarPlay 能力表里的合法档）。 */
const SB_CP_RES = [["1280x720", "720p"], ["1920x1080", "1080p"], ["1024x768", "4:3"]];
const SB_CP_INFO = { "1280x720": "1280 × 720", "1920x1080": "1920 × 1080", "1024x768": "1024 × 768" };
function sbCpRes() {
  const v = sbPref("cpRes");
  return SB_CP_RES.some(([k]) => k === v) ? v : "1280x720";
}
function sbCpFps() { return Number(sbPref("cpFPS")) === 60 ? 60 : 30; }
function sbCpCodec() { return sbPref("cpCodec") === "h265" ? "h265" : "h264"; }
function sbCpAudio() { return sbPref("cpAudio") !== "0"; }
function sbCpDims() {
  const [w, h] = sbCpRes().split("x").map(Number);
  return { width: w, height: h };
}
function sbCpConfig() {
  const d = sbCpDims();
  return { width: d.width, height: d.height, maxFPS: sbCpFps(), codec: sbCpCodec(), audio: sbCpAudio() ? 1 : 0 };
}

/* HD（iPad）车机专用档：CarPlay 已连 + 停在第 7 页（车机页定住不轮播）
   两条同时满足 → 行情/资讯轮询全停，射频与主线程让给车机画面。
   任一条不成立（离页、断开、退出待机）立刻恢复轮询。 */
var sbSoloOn = false;
function sbSoloWant() {
  try {
    const s = sbState();
    if (!window.wkHD || !s.on || s.page !== 6) return false;
    // 以 sbCarPlayVideoOn 为准：页 6 + data-cp=video + 本轮真的想连车机
    return !!sbCarPlayVideoOn();
  } catch (e) { return false; }
}
function sbSoloSync() {
  const want = sbSoloWant();
  if (want === sbSoloOn) return;
  sbSoloOn = want;
  window.__sbSolo = want;
  try { document.documentElement.setAttribute("data-sb-solo", want ? "1" : "0"); } catch (e) {}
  try {
    if (want) { if (typeof stopPoll === "function") stopPoll(); }
    else if (typeof schedulePoll === "function" && sbState().on) schedulePoll();
  } catch (e) {}
}

/* HD（iPad）只做接收端；iPhone 默认投到 iPad，也可以切回本机显示。 */
function sbCpHd() { return !!window.wkHD; }
function sbCpLocalOn() { return sbPref("cpLocal") !== "0"; }
/* iPhone 投 iPad（远程主机）：会话的存活、重连与超时全部交给原生壳——
   壳有 0.8 秒心跳、7001 应答即连、recover 指令，握手最长 3 秒就自己重发。
   网页这边若同时按 5 秒超时 + 退避重试，两套定时器会互拆会话（真机就是每 5～6 秒一轮）。
   所以 remote 意愿下网页只兜「壳明确放弃（failed）」这一种，别抢壳的动作。 */
function sbCpNativeOwns() {
  try {
    return !sbCpHd() && !sbCpLocalOn() && sbCpWant();
  } catch (e) { return false; }   // 早期调用（pref 还没就绪）时按「网页自己守」处理，不抛错
}  /* 默认本机显示；要投 iPad 才去设置里切 */
function sbCpPeer() {
  let host = "";
  try { host = String(localStorage.getItem("cpHost") || "").trim(); } catch (e) {}
  let port = 7000;
  try {
    const n = Number(localStorage.getItem("cpPort"));
    if (n >= 1 && n <= 65535) port = n;
  } catch (e) {}
  return { host: host, port: port };
}
function sbCpPeerSave(host, port) {
  const h = String(host || "").trim();
  let p = Number(port);
  if (!(p >= 1 && p <= 65535)) p = 7000;
  try {
    localStorage.setItem("cpHost", h);
    localStorage.setItem("cpPort", String(p));
  } catch (e) {}
}
/* 壳在局域网里问「谁在等连」，iPad 把自己的真实地址回过来，这里自动填上。
   只在「本来就没连上」时接管并重启一次：已经出画面的会话绝不打断。
   地址来源是壳的实时应答，所以热点重开、DHCP 换号也能自己纠正。 */
var sbCpPeerAutoAt = 0;
function sbCpPeerAuto(host, port) {
  const h = String(host || "").trim();
  if (!h) return;
  let p = Number(port);
  if (!(p >= 1 && p <= 65535)) p = 7000;
  const old = sbCpPeer();
  const changed = old.host !== h || old.port !== p;
  sbCpPeerSave(h, p);
  const hi = $("#sb-set-link-host"), pi = $("#sb-set-link-port");
  if (hi) hi.value = h;
  if (pi) pi.value = String(p);
  sbCpTrace("peer");
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  const st = (page && page.dataset.cp) || "idle";
  const hint = $("#sb-cp-hint");
  if (hint && !sbCpHd() && (changed || st === "waiting")) {
    hint.textContent = `已自动找到 iPad · ${h}:${p}`;
    hint.onclick = () => sbSetOpen();
    sbCpRetryClear();
  }
  // 地址变了就重开一次——但只在「网页自己守」的时候（本机/无壳场景）。
  // iPhone 投 iPad 时壳自己会在发现到新地址 0.3 秒内用新地址重建（handleDiscoveredPeer），
  // 网页再插一脚就会把壳那个刚要起来的会话又拆掉。
  if (changed && st === "waiting" && !sbCpHd() && !sbCpNativeOwns() && Date.now() - sbCpPeerAutoAt > 3000) {
    sbCpPeerAutoAt = Date.now();
    try { sbCarPlayMsg({ cmd: "stop" }); } catch (e) {}
    sbCarPlaySet("idle", "");
    setTimeout(() => { if (sbState().on) sbCarPlayStartNow(); }, 360);
  }
}
function sbCpPeerHint() {
  if (sbCpLocalOn()) return "长按 Hello 在本机显示 CarPlay";
  const p = sbCpPeer();
  return p.host ? `长按 Hello 投到 ${p.host}:${p.port}` : "长按 Hello 连接 iPad";
}
/* ---------- 本机 CarPlay 期间让出「待机保活」----------
   本机画面（cpLocal）时音频由本机 CarPlay 会话输出，壳里那条 0.01 音量的静音循环
   会一直占着 AVAudioSession，把它压掉。这里在本机会话期间把待机保活临时关掉，
   会话结束再按原状态还回去。只发壳已有的 standby 命令，不改壳。 */
var sbCpAudioYieldPrev = null;
/* iOS 的「撤销键入」提示：只要 WebView 里还留着一个 first responder 输入框，车机画面
   在车上被一直震，就会触发 shake-to-undo，弹「取消 / 撤销」盖住整块导航（iPad 端截图实锤）。
   进车机、关设置面板时统一失焦；壳侧同时把 applicationSupportsShakeToEdit 关掉。 */
function sbBlurActive() {
  try {
    var el = document.activeElement;
    if (el && el !== document.body && el.blur) el.blur();
    if (window.getSelection) window.getSelection().removeAllRanges();
  } catch (e) {}
}

function sbCpAudioYield(on) {
  try {
    const st = (typeof state !== "undefined" && state) || {};
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (on) {
      if (sbCpAudioYieldPrev !== null) return;
      sbCpAudioYieldPrev = st.wkStandby === true;
      if (sbCpAudioYieldPrev) {
        st.wkStandby = false;
        if (h) h.postMessage({ cmd: "standby", on: false });
      }
    } else if (sbCpAudioYieldPrev !== null) {
      const prev = sbCpAudioYieldPrev;
      sbCpAudioYieldPrev = null;
      if (prev && st.wkStandby === false) {
        st.wkStandby = true;
        if (h) h.postMessage({ cmd: "standby", on: true });
      }
    }
  } catch (e) {}
}

/* ---------- 连接信息（SSID / 密码 / iPad 地址·端口）----------
   以前只有长按 Hello 弹出的连接 sheet 能填，连过一次就改不了。
   这里在设置页给一块常驻编辑区，存 localStorage 做显示缓存，真值交原生：
   SSID 与密码进钥匙串，地址端口同时写进本轮 remoteTarget。 */
function sbCpLinkNow() {
  const peer = sbCpPeer();
  let ssid = "";
  try { ssid = String(localStorage.getItem("cpSSID") || "").trim(); } catch (e) {}
  const where = sbCpHd() ? "本机接收" : (peer.host ? `iPad ${peer.host}:${peer.port}` : "未填 iPad 地址");
  return ssid ? `${where} · Wi-Fi ${ssid}` : `${where} · Wi-Fi 未保存`;
}
function sbSetLinkStyle() {
  if (document.getElementById("sb-set-link-css")) return;
  const st = document.createElement("style");
  st.id = "sb-set-link-css";
  st.textContent = ".sb-set-link-in{flex:1;min-width:0;background:transparent;border:0;color:inherit;font-size:15px;text-align:right;padding:0;-webkit-appearance:none;font:inherit}"
    + ".sb-set-link-in::placeholder{color:rgba(235,235,245,.3)}"
    + ".sb-set-link-in:focus{outline:none}"
    + ".sb-set-apply[disabled]{opacity:.32;pointer-events:none}";
  document.head.appendChild(st);
}
function sbSetLinkDraft() {
  const g = (id) => { const el = $("#" + id); return el ? el.value : null; };
  return { ssid: g("sb-set-link-ssid"), pwd: g("sb-set-link-pwd"), host: g("sb-set-link-host"), port: g("sb-set-link-port") };
}
function sbSetLinkRestore(d) {
  if (!d) return;
  const set = (id, v) => { const el = $("#" + id); if (el && v != null) el.value = v; };
  set("sb-set-link-ssid", d.ssid);
  set("sb-set-link-pwd", d.pwd);
  set("sb-set-link-host", d.host);
  set("sb-set-link-port", d.port);
}
function sbSetLinkFill() {
  const peer = sbCpPeer();
  let ssid = "";
  try { ssid = String(localStorage.getItem("cpSSID") || "").trim(); } catch (e) {}
  const v = (id, val) => { const el = $("#" + id); if (el && !el.value) el.value = val; };
  v("sb-set-link-ssid", ssid);
  v("sb-set-link-host", peer.host);
  v("sb-set-link-port", String(peer.port || 7000));
  const now = $("#sb-set-link-now");
  if (now) now.textContent = sbCpLinkNow();
}
/* 只在真改了东西时点亮「保存」：空值不算改动，密码只看有没有新输入（不回显）。 */
function sbSetLinkVal() {
  const g = (id) => String((($("#" + id) || {}).value) || "");
  return {
    ssid: g("sb-set-link-ssid").trim(),
    pwd: g("sb-set-link-pwd"),
    host: g("sb-set-link-host").trim(),
    port: g("sb-set-link-port").trim(),
  };
}
function sbSetLinkDirty() {
  const v = sbSetLinkVal();
  const peer = sbCpPeer() || {};
  let savedSSID = "";
  try { savedSSID = String(localStorage.getItem("cpSSID") || "").trim(); } catch (e) {}
  if (v.pwd) return true;
  if (v.ssid && v.ssid !== savedSSID) return true;
  if (v.host && v.host !== String(peer.host || "")) return true;
  if (v.port && Number(v.port) !== Number(peer.port || 7000)) return true;
  return false;
}
function sbSetLinkSaveState() {
  const b = $("#sb-set-link-save");
  if (b) b.disabled = !sbSetLinkDirty();
}
function sbCpLinkSave() {
  // 系统不给读当前 SSID 时，本机路径只需要一个合法的网络标识（壳只校验非空且 ≤32 字节）。
  // 空着就不让人干等：先按占位名 CarPlay 存一次，点一下保存即可开跑；连不上再换成手机顶部的真实 Wi‑Fi 名。
  let ssid = ((($("#sb-set-link-ssid") || {}).value) || "").trim();
  if (!ssid && sbCpLocalOn()) {
    ssid = "CarPlay";
    const el = $("#sb-set-link-ssid");
    if (el) el.value = ssid;
  }
  const password = (($("#sb-set-link-pwd") || {}).value) || "";
  const host = ((($("#sb-set-link-host") || {}).value) || "").trim();
  let port = Number((($("#sb-set-link-port") || {}).value) || 7000);
  if (!(port >= 1 && port <= 65535)) port = 7000;
  if (!sbCpHd() && !sbCpLocalOn() && !host) {
    toast("先填 iPad 地址：iPad 屏幕底部能看到");
    return;
  }
  if (ssid) { try { localStorage.setItem("cpSSID", ssid); } catch (e) {} }
  if (host) {
    sbCpPeerSave(host, port);
    sbCarPlayMsg({ cmd: "cpLink", ssid: ssid, password: password, host: host, port: port, targetName: "iPad" });
  } else {
    sbCarPlayMsg({ cmd: "cpLink", ssid: ssid, password: password });
  }
  const pw = $("#sb-set-link-pwd");
  if (pw) pw.value = "";
  sbSetPaint();
  window.__sbCpNeedWifi = false;
  sbCarPlayHintPaint();
  if (sbCpWant() && sbCpAutoOn()) {
    sbSetClose(true);
    sbCarPlayStartNow();
    toast("连接信息已保存，正在用新地址重连");
  } else {
    toast("连接信息已保存，下次连接直接用");
  }
}
function sbCpLinkClear() {
  sbCarPlayMsg({ cmd: "cpLinkClear" });
  try {
    localStorage.removeItem("cpSSID");
    localStorage.removeItem("cpHost");
    localStorage.removeItem("cpPort");
  } catch (e) {}
  const now = $("#sb-set-link-now");
  if (now) now.textContent = "未填 iPad 地址 · Wi-Fi 未保存";
  toast("已清除连接信息");
  sbSetPaint();
}
function sbCpLinkShow(p) {
  const ssid = String(p.ssid || "").trim();
  const host = String(p.host || "").trim();
  const port = Number(p.port) || 0;
  const cleared = /清除/.test(String(p.msg || ""));
  if (!cleared) {
    if (ssid) { try { localStorage.setItem("cpSSID", ssid); } catch (e) {} }
    if (host) sbCpPeerSave(host, port || 7000);
  }
  const si = $("#sb-set-link-ssid"), hi = $("#sb-set-link-host"), pi = $("#sb-set-link-port");
  const active = document.activeElement;
  if (si && active !== si) si.value = cleared ? "" : ssid;
  if (hi && active !== hi) hi.value = cleared ? "" : host;
  if (pi && active !== pi) pi.value = cleared ? "7000" : String(port >= 1 ? port : 7000);
  const now = $("#sb-set-link-now");
  if (now) now.textContent = sbCpLinkNow();
}

function sbCpConfigSend() {
  const c = sbCpConfig();
  sbCarPlayMsg({ cmd: "config", width: c.width, height: c.height, maxFPS: c.maxFPS, codec: c.codec, audio: c.audio });
}

function sbAutoTurn() {
  const s = sbState();
  if (!s.on || sbLocked() || !sbAutoOn()) return;
  if (sbSetIsOpen()) return;                      // 设置页开着不要自动翻页
  // CarPlay 一旦开始连接 / 出画面 / 远端回执已连接，这一页就定住：
  // 不再自动翻走，避免把车机画面切掉，也让 iPhone 的“已连接”状态留得住。
  if (s.page === 6) {
    const cp = document.querySelector('#sb .sb-p[data-p="6"]');
    if (cp && ((cp.dataset.cp || "idle") !== "idle" || sbCpWant())) return;
  }
  const now = Date.now();
  if (now - (s.lastTouch || 0) < SB_AUTO_IDLE) return;
  if (now - (s.lastTurn || 0) < sbAutoSec() * 1000) return;
  const pk = $("#sb-peek");
  if (pk && !pk.classList.contains("hidden")) return;
  const due = $("#sb-due");
  if (due && !due.classList.contains("hidden")) return;
  const set = $("#sb-set");
  if (set && !set.classList.contains("hidden")) return;
  if (typeof SB_LYR !== "undefined" && SB_LYR.open) return;
  if (typeof SB_MUP !== "undefined" && SB_MUP.open) return;
  s.lastTurn = now;
  sbGo((s.page + 1) % SB_PAGES, false, true);
}

/* ---------- 分页 ---------- */
function sbGo(i, silent, auto) {
  const s = sbState();
  if (sbLocked() && !silent) return;
  const track = $("#sb-track");
  if (!track) return;
  const idx = Math.max(0, Math.min(SB_PAGES - 1, i));
  // 点圆点 / 自动轮播跨相邻页：原生画面也走同一段曲线滑出去或滑回来，别在落页那一刻闪掉。
  if (!silent && sbCpCaps.stage && sbCpVideo() && Math.abs(idx - s.page) === 1) {
    const pw = track.clientWidth || 1;
    const dur = Math.min(360, 150 + pw / 3);
    s.cpSettling = true;
    sbCarPlayMsg({ cmd: "stageGrab", x: 6 * pw - track.scrollLeft });
    sbCarPlayMsg({ cmd: "stageSettle", x: (6 - idx) * pw, out: idx === 6 ? 0 : 1, dur });
    setTimeout(() => { s.cpSettling = false; }, dur + 80);
  }
  sbPageSet(idx);
  // 翻页一律走自己的短动画：浏览器 smooth 一旦被打断（手指落下、写 scrollLeft、
  // 舞台重排）就会停在两张之间，而 s.page / 圆点已经指向目标页，谁也把它拉不回来。
  if (silent) sbStopAnim();
  else sbGlide(idx);
  // 自动轮播不碰 idle / 隐藏态：隐藏的 chrome 只在手动干预时回来
  if (auto) s.autoUntil = Date.now() + 900;
  else { s.autoUntil = 0; sbIdleReset(); }
}

/* 落页：s.page / 圆点 / 各页懒加载只在这里改，避免三处各写一遍各自漂移 */
function sbPageSet(idx) {
  const s = sbState();
  const prevPage = s.page;
  s.page = idx;
  try { localStorage.setItem("sbPage", String(idx)); } catch (e) {}
  if (typeof sbMuSync === "function") { try { sbMuSync(); } catch (e) {} }
  sbPaintDots();
  if (idx === 1) sbLoadPack();
  if (idx === 5) sbLoadWork();
  // 落页是唯一真相：手指拖动（sbDragEnd）和点圆点（sbGo）都经过这里，
  // 车机原生层要跟着收/放，返回键也要跟着换形态，绝不能只挂在 sbGo 上。
  sbCarPlayPage(idx);
  try { sbHrSync(); } catch (e) {}
  sbPaintPin();
  try { sbSoloSync(); } catch (e) {}
  // 车机页是唯一「不降亮、不进静帧」的页（画面归原生）。进出这一页要把闲置定时补挂回来，
  // 否则从车机页轮播/断开回到别的页后，屏幕会一直亮着、也不再有横杠，直到下一次触摸。
  try {
    if (idx === 6) {
      sbStillOff();
      // 有画面才免降亮；只是停在车机页（没连/断开）要把降亮重新挂上，否则自动轮播过来后屏幕不再暗
      if (sbCarPlayVideoOn()) sbDimOff(); else sbDimArm();
    } else if (prevPage === 6) { sbDimArm(); sbStillArm(); }
  } catch (e) {}
}

function sbScroll() {
  const s = sbState();
  if (!s.on) return;
  if (s.animUntil && Date.now() < s.animUntil) return;   // 自己补的落页动画期间不参与判页
  if (s.autoUntil && Date.now() < s.autoUntil) return;
  const track = $("#sb-track");
  if (!track) return;
  const w = track.clientWidth || 1;
  const idx = Math.max(0, Math.min(SB_PAGES - 1, Math.round(track.scrollLeft / w)));
  if (idx !== s.page) {
    sbPageSet(idx);
    sbIdleReset();
  }
}

/* ---------- 翻页：跟手拖动 ---------- */
function sbDragTheta() {
  try {
    const st = document.querySelector("#sb .sb-stage");
    const m = new DOMMatrixReadOnly(getComputedStyle(st).transform);
    return Math.atan2(m.b, m.a);
  } catch (e) { return 0; }
}

function sbDragStart(e) {
  const s = sbState();
  const set = $("#sb-set");
  if (!s.on || sbLocked() ||
      (set && !set.classList.contains("hidden")) || e.touches.length !== 1) return;
  const track = $("#sb-track");
  if (!track) return;
  clearTimeout(s.swipeTimer);
  $("#sb").classList.add("sb-swipe");
  // 手指一落下，右下那两颗心率胶囊跟返回/设置/固定/翻转一起让位；落页后再回来。
  sbCarPlayMsg({ cmd: "rail", show: 0 });
  const t = e.touches[0];
  s.drag = true;
  s.dragMoved = false;
  s.dragX = t.clientX;
  s.dragY = t.clientY;
  s.dragLeft = track.scrollLeft;
  s.dragT = Date.now();
  s.dragV = 0;
  // 车机画面是原生 UIView，不跟着网页卡片走就会「松手后才猛地消失」。
  // 这里让它从第一帧起就按网页的横向位移跟手；车机页左右相邻页也一并挂上，
  // 这样往回滑进车机页时是整张卡滑进来，而不是落页那一刻才出现。
  s.cpStage = !!sbCpCaps.stage && sbCpVideo() && Math.abs(s.page - 6) <= 1;
  if (s.cpStage) {
    const w = track.clientWidth || 1;
    sbCarPlayMsg({ cmd: "stageGrab", x: 6 * w - track.scrollLeft });
  }
}

function sbDragMove(e) {
  const s = sbState();
  const track = $("#sb-track");
  if (!s.on || !s.drag || !track || e.touches.length !== 1) return;
  const t = e.touches[0];
  const dx = t.clientX - s.dragX, dy = t.clientY - s.dragY;
  if (!s.dragMoved && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
  s.dragMoved = true;
  const th = sbDragTheta();
  // 屏幕位移换回舞台的横轴位移（竖屏时舞台转了 90°，手指上滑就是下一张）
  const along = Math.cos(th) * dx + Math.sin(th) * dy;
  track.scrollLeft = s.dragLeft - along;
  if (s.cpStage) sbCarPlayMsg({ cmd: "stageMove", x: 6 * (track.clientWidth || 1) - track.scrollLeft });
  const now = Date.now();
  const dt = Math.max(1, now - s.dragT);
  s.dragV = (-along) / dt;         // 舞台横轴上的速度（px/ms）
  s.dragT = now;
  s.scrollingAt = now;
  e.preventDefault();
}

function sbDragEnd() {
  const s = sbState();
  const track = $("#sb-track");
  if (!s.drag) return;
  s.drag = false;
  clearTimeout(s.swipeTimer);
  if (!track || !s.dragMoved) {
    // 只是点了一下没拖动：原生层若已经 grab 抬起，要原样放回，不能留在屏外悬着。
    if (s.cpStage) {
      s.cpStage = false;
      const pw = (track && track.clientWidth) || 1;
      sbCarPlayMsg({ cmd: "stageSettle", x: 6 * pw - ((track && track.scrollLeft) || 0), out: s.page === 6 ? 0 : 1, dur: 160 });
    }
    $("#sb").classList.remove("sb-swipe");
    sbHealPage();
    return;
  }
  s.swipeTimer = setTimeout(() => $("#sb").classList.remove("sb-swipe"), 420);
  s.dragMoved = false;
  const w = track.clientWidth || 1;
  const moved = track.scrollLeft - s.dragLeft;     // 正数＝去了后一张
  const v = s.dragV * 1000;                        // px/s
  let page = Math.round(track.scrollLeft / w);
  // 只有真的拖出去一段（>6% 屏宽）才认速度，避免手指轻轻一抖就整页翻走
  if (Math.abs(moved) > w * 0.18 || (Math.abs(v) > 320 && Math.abs(moved) > w * 0.06)) {
    page = moved > 0 || v > 0 ? Math.floor(s.dragLeft / w) + 1 : Math.ceil(s.dragLeft / w) - 1;
  }
  page = Math.max(0, Math.min(SB_PAGES - 1, page));
  // 松手：原生画面沿着手指方向补完剩下的距离（和 sbGlide 同一条曲线、同一时长），
  // 滑出屏幕后才收起，所以不会再出现「页面滑完了画面才闪掉」。
  if (s.cpStage) {
    s.cpStage = false;
    s.cpSettling = true;
    const dist = Math.abs((6 - page) * w - (6 * w - track.scrollLeft));
    const dur = Math.min(360, 150 + dist / 3);
    sbCarPlayMsg({ cmd: "stageSettle", x: (6 - page) * w, out: page === 6 ? 0 : 1, dur });
    setTimeout(() => { s.cpSettling = false; }, dur + 80);
  }
  sbPageSet(page);
  s.scrollingAt = Date.now();
  sbGlide(page);
}

/* 松手后的落页：自己补一段短动画，取代 smooth scrollTo（后者在旋转舞台里经常一顿一顿，
   而且一旦被打断就停在两张之间，没有任何人负责把它拉回去） */
function sbGlide(page) {
  const s = sbState();
  const track = $("#sb-track");
  if (!track) return;
  const w = track.clientWidth || 1;
  const from = track.scrollLeft, to = page * w;
  const id = s.anim = (s.anim || 0) + 1;
  if (Math.abs(to - from) < 1) { track.scrollLeft = to; s.animUntil = 0; return; }
  const t0 = performance.now();
  const dur = Math.min(360, 150 + Math.abs(to - from) / 3);
  const ease = (u) => 1 - Math.pow(1 - u, 3);
  s.animUntil = Date.now() + dur + 40;
  const step = (now) => {
    if (s.anim !== id) return;                       // 已经被新的翻页接管
    const u = Math.min(1, (now - t0) / dur);
    track.scrollLeft = u >= 1 ? to : from + (to - from) * ease(u);
    if (u < 1) requestAnimationFrame(step);
    else { track.scrollLeft = to; s.animUntil = 0; }  // 收尾一定落在整页上
  };
  requestAnimationFrame(step);
}

/* 立刻停在 s.page 上：布局重算 / 自愈用，不带动画 */
function sbStopAnim() {
  const s = sbState();
  s.anim = 0; s.animUntil = 0;
  const track = $("#sb-track");
  if (track) track.scrollLeft = s.page * (track.clientWidth || 1);
}

/* 自愈之一：页码 / 圆点已经指向某页、轨道却停在两张之间（翻页动画被打断的样子），
   一拍归位。修复路径不再补动画——动画本身没跑完就是这次故障的成因。 */
function sbHealPage() {
  const s = sbState();
  if (!s.on || s.drag || document.hidden) return;
  if (s.animUntil && Date.now() < s.animUntil) return;
  const track = $("#sb-track");
  if (!track) return;
  const w = track.clientWidth || 1;
  if (Math.abs(track.scrollLeft - s.page * w) <= 2) return;
  s.anim = 0; s.animUntil = 0;
  track.scrollLeft = s.page * w;
}

/* 自愈之二：舞台宽高与 --sb-u 是进待机时按 innerWidth/innerHeight 一次拍定的，
   若那一刻量到转屏的中间值、之后又没有 resize 事件，整个界面就一直是歪的。
   视口已经稳定（innerWidth 与盒子一致）而舞台尺寸对不上，就重排。 */
function sbHealStage() {
  const s = sbState();
  if (!s.on || s.drag) return;
  if (sbKbLock()) return;         // 键盘开着时视口本来就在变，别自愈成错的尺寸
  const box = $("#sb");
  if (!box) return;
  const stage = box.querySelector(".sb-stage");
  if (!stage) return;
  const r = box.getBoundingClientRect();
  const vw = window.innerWidth || 393, vh = window.innerHeight || 852;
  if (Math.abs(vw - r.width) > 2 || Math.abs(vh - r.height) > 2) return;
  const wantW = s.land ? vw : vh, wantH = s.land ? vh : vw;
  const gotW = parseFloat(stage.style.width) || 0, gotH = parseFloat(stage.style.height) || 0;
  if (Math.abs(gotW - wantW) > 2 || Math.abs(gotH - wantH) > 2) sbLayout();
}

function sbPaintDots() {
  const s = sbState();
  $$("#sb-dots [data-dot]").forEach((b) => b.classList.toggle("on", Number(b.dataset.dot) === s.page));
}

/* 待机开着时，把四种「人在动」的事件都接到 sbAct：原来只有按下才算，
   纯滑动看页面、滚轮翻页、键盘上下都会漏掉，于是被当成闲置。 */
(function () {
  const evs = ["pointerdown", "touchstart", "wheel", "keydown"];
  evs.forEach((ev) => {
    document.addEventListener(ev, () => { try { if (sbState().on) sbAct(); } catch (e) {} }, { capture: true, passive: true });
  });
  document.addEventListener("scroll", () => { try { if (sbState().on) sbAct(); } catch (e) {} }, { capture: true, passive: true });
})();

/* ---------- 点击 / 长按 ---------- */
function sbDown(e) {
  const s = sbState();
  s.downX = e.clientX; s.downY = e.clientY; s.downAt = Date.now(); s.downEl = e.target;
  s.lastTouch = Date.now(); s.lastAct = Date.now();
  sbIdleReset();
}

function sbUp(e) {
  const s = sbState();
  if (!s.on) return;
  const dx = Math.abs(e.clientX - s.downX), dy = Math.abs(e.clientY - s.downY);
  if (dx < 12 && dy < 12 && Date.now() - s.downAt < 450) {
    const el = s.downEl;
    if (el && el.closest && el.closest("button")) return;
    sbTap(e);
  }
}

function sbTap(e) {
  const s = sbState();
  if (!s.on) return;
  if (e && e.target && e.target.closest && e.target.closest("button")) return;
  // 可跳转的数据块自己处理点击，别顺手把圆点/翻转隐掉
  if (e && e.target && e.target.closest && (e.target.closest("#sb-peek") || e.target.closest("#sb-due") || e.target.closest("#sb-set"))) return;
  sbIdleReset();
}

/* 闲置降亮：CarPlay 页除外；任何操作都先还原，再重新计时。 */
function sbDimOff() {
  const s = sbState();
  clearTimeout(s.dimTimer); s.dimTimer = null;
  if (!s.dimmed) return;
  s.dimmed = false;
  try { if (window.wkBrightness) window.wkBrightness(false); } catch (e) {}
}

function sbDimArm() {
  const s = sbState();
  clearTimeout(s.dimTimer); s.dimTimer = null;
  if (!s.on || sbCarPlayVideoOn()) { sbDimOff(); return; }
  s.dimTimer = setTimeout(() => {
    s.dimTimer = null;
    if (!s.on || document.hidden || sbCarPlayVideoOn()) return;
    // 兜底：定时器排队/节流期间只要还有操作，就不算闲置，顺延而不是降亮。
    if (Date.now() - (s.lastAct || 0) < SB_DIM_AFTER) { sbDimArm(); return; }
    if (typeof window.wkBrightness !== "function") return;
    s.dimmed = true;
    try { window.wkBrightness(true); } catch (e) { s.dimmed = false; }
    // 降亮这一拍就是「闲置到点」：同一时刻进静帧，秒/剩余换成横杠
    try { sbStillOn(true); sbLockArm(); } catch (e) {}
  }, SB_DIM_AFTER);
}

/* 唯一的「人还在」判定：任何触摸/滑动/滚轮/按键都算。400ms 内重复事件不重复处理。 */
function sbAct() {
  const s = sbState();
  const now = Date.now();
  s.lastAct = now;
  if (now - (s.actAt || 0) < 400) {
    s.lastTouch = now;
    // 连续操作（每 400ms 内都有触摸/滑动）也必须续命：只刷新 lastAct 不重排定时器，
    // 会让降亮定时器在「人一直在用」的第 30 秒照常到点，误判成闲置。
    sbStillArm(); sbDimArm();
    return;
  }
  s.actAt = now;
  s.lastTouch = now;
  sbIdleReset();            // 里面会 sbStillOff + sbStillArm + sbDimArm
  // 操作完立刻按秒级：当场重画一次，并把待机拍子重置成 1 秒（不等旧定时器到点）
  try {
    const s2 = sbState();
    if (s2.on) {
      if (s2.tickTimer) { clearTimeout(s2.tickTimer); s2.tickTimer = setTimeout(sbTickLoop, 1000); }
      else sbStartTimers();
      // 只重画读数，不跑整条 sbTick（避免在弹层/登录态被它顺手收掉待机）
      sbPaintTime(sbNow()); sbPaintFocus(); sbPaintWorkout();
    }
  } catch (e) {}
}

function sbIdleReset() {
  const s = sbState();
  clearTimeout(s.idleTimer);
  sbDimOff();
  sbStillOff();          // 有触摸就立刻退出静态帧，动画随即恢复
  const box = $("#sb");
  if (box) box.classList.remove("sb-incog");
  s.idleTimer = setTimeout(() => {
    if (s.on) $("#sb").classList.add("sb-incog");
  }, 3000);
  sbDimArm();
  sbStillArm();
}

function sbMidTap(e) {
  e.preventDefault();
  e.stopPropagation();
  if (sbMidHeld) { sbMidHeld = false; return; }   // 长按已经进过了，这次的 click 不再重复
  sbOpen();
}

/* ---------- 展开层：数据块只展开细节，点击不再跳到应用里 ---------- */
var SB_PEEK_TITLE = { hold: "持仓", work: "今天", focus: "专注", shift: "班次", alerts: "提醒" };

function sbPeekRow(k, v, cls, v2) {
  return `<div class="sb-peek-row">`
    + `<span class="sb-peek-k">${esc(k)}</span>`
    + `<b class="sb-peek-v ${cls || ""}">${esc(v)}</b>`
    + (v2 ? `<span class="sb-peek-v2">${esc(v2)}</span>` : "")
    + `</div>`;
}

function sbPeekRow2(main, meta) {
  return `<div class="sb-peek-row l2">`
    + `<div class="sb-peek-l2"><b>${esc(main)}</b><span>${esc(meta)}</span></div>`
    + `</div>`;
}

function sbPeekOpen(kind) {
  const s = sbState();
  if (!s.on) return;
  const box = $("#sb-peek");
  if (!box) return;
  const t = $("#sb-peek-t"), list = $("#sb-peek-list");
  if (t) t.textContent = SB_PEEK_TITLE[kind] || "";
  if (list) {
    if (kind === "alerts") { list.innerHTML = `<div class="sb-peek-empty">读取中…</div>`; sbPeekAlerts(list); }
    else list.innerHTML = sbPeekRows(kind);
  }
  if (list) sbPannable(list);
  if (list) list.scrollTop = 0;
  box.classList.remove("hidden");
  requestAnimationFrame(() => box.classList.add("on"));
  sbIdleReset();
}

function sbPeekClose(after) {
  const box = $("#sb-peek");
  if (!box) return;
  box.classList.remove("on");
  setTimeout(() => { box.classList.add("hidden"); if (after) after(); }, 150);
}

/* ---------- CarPlay 设置：左侧 X 下方那颗 ----------
   整屏复用 .sheet-body / .sheet-head；只调这个 CarPlay 宿主真正吃得到的参数：
   分辨率 / 帧率 / 编码 / 音频 / 自动续连。不再塞常亮、外观、轮播这些和车机无关的项。 */
function sbSetSwitch(key, label, on) {
  return `<div class="sb-set-row"><span>${label}</span>`
    + `<button type="button" class="sb-set-sw${on ? " on" : ""}" role="switch" aria-checked="${on ? "true" : "false"}" data-sb-sw="${key}" aria-label="${label}"><i></i></button></div>`;
}
function sbSetSeg(items, cur, attr) {
  return `<div class="sb-set-seg">${items.map(([v, t]) =>
    `<button type="button" data-${attr}="${v}" class="${String(cur) === String(v) ? "on" : ""}">${t}</button>`).join("")}</div>`;
}
/* 连接信息卡只给手机端（投 iPad 的主机）。iPad 接收端不填地址端口，SSID/密码也不归它管，整张卡不出。 */
function sbSetLinkCard() {
  if (sbCpHd()) return "";
  return `<section class="sb-set-card">
      <div class="sb-set-eyebrow">连接信息</div>
      <div class="sb-set-hint" id="sb-set-link-now"></div>
      <div class="sb-set-row"><span>Wi-Fi</span><input class="sb-set-link-in" id="sb-set-link-ssid" type="text" placeholder="网络名称" autocapitalize="none" autocorrect="off" spellcheck="false"></div>
      <div class="sb-set-row"><span>密码</span><input class="sb-set-link-in" id="sb-set-link-pwd" type="password" placeholder="不改就留空" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done"></div>
      <div class="sb-set-row"><span>iPad</span><input class="sb-set-link-in" id="sb-set-link-host" type="text" placeholder="192.168.1.10" inputmode="decimal" autocapitalize="none" autocorrect="off" spellcheck="false"></div>
      <div class="sb-set-row"><span>端口</span><input class="sb-set-link-in" id="sb-set-link-port" type="text" placeholder="7000" inputmode="numeric" autocapitalize="none" autocorrect="off" spellcheck="false"></div>
      <button type="button" class="sb-set-apply" id="sb-set-link-save" disabled>保存</button>
    </section>`;
}
function sbSetHtml() {
  const res = sbCpRes(), fps = sbCpFps(), codec = sbCpCodec();
  const perfHint = res === "1920x1080" && fps === 60
    ? "1080p + 60 帧负载最高；卡顿时先切回 720p / 30 帧"
    : res === "1920x1080"
      ? "1080p 更清晰；卡顿时优先切回 720p"
      : "30 帧更稳，60 帧更顺";
  return `<div class="sb-set-grid">
    <section class="sb-set-card">
      <div class="sb-set-eyebrow">画面与连接</div>
      <div class="sb-set-row"><span>分辨率</span>${sbSetSeg(SB_CP_RES, res, "sb-cpres")}</div>
      <div class="sb-set-hint" id="sb-set-res-hint">${SB_CP_INFO[res]} · ${res === "1024x768" ? "4:3" : "16:9"}</div>
      <div class="sb-set-row"><span>帧率</span>${sbSetSeg([[30, "30"], [60, "60"]], fps, "sb-cpfps")}</div>
      <div class="sb-set-hint">${perfHint}</div>
      ${sbCpHd() ? "" : `<div class="sb-set-row"><span>CarPlay 画面</span>${sbSetSeg([["remote", "iPad"], ["local", "本机"]], sbCpLocalOn() ? "local" : "remote", "sb-cplocal")}</div>
      <div class="sb-set-hint">iPad：投到同一 Wi-Fi 的 iPad；本机：直接用 iPhone 显示，不依赖 iPad</div>`}
      ${sbSetSwitch("cp", "自动续连", sbCpAutoOn())}
      <div class="sb-set-hint">切后台、断连或重开 App 后自动续上，不用再长按 Hello</div>
    </section>
    ${sbSetLinkCard()}
    <section class="sb-set-card">
      <div class="sb-set-eyebrow">常亮与省电</div>
      <div class="sb-set-row"><span>自动锁屏</span>${sbSetSeg([[0, "不锁"], [10, "10 分钟"], [30, "30 分钟"]], sbState().lockAfter, "sb-lockafter")}</div>
      <div class="sb-set-hint">闲置两分钟后进静态帧（动画全停、只走分钟）；选了自动锁屏会再等这段时间把常亮还给系统</div>
    </section>
    <section class="sb-set-card">
      <div class="sb-set-eyebrow">编码与输出</div>
      <div class="sb-set-row"><span>编码</span>${sbSetSeg([["h264", "H.264"], ["h265", "H.265"]], codec, "sb-cpcodec")}</div>
      <div class="sb-set-hint">H.265 更省带宽；车机不兼容时切回 H.264</div>
      ${sbSetSwitch("cpAudio", "外放音响", sbCpAudio())}
      <div class="sb-set-hint">优先使用已连接的蓝牙耳机 / 车机 / 音响；没有蓝牙时用本机扬声器</div>
      <button type="button" class="sb-set-apply" id="sb-set-apply">重连并应用</button>
      <div class="sb-set-foot">重连后生效，不影响已保存的 Wi-Fi</div>
    </section>
  </div>`;
}
function sbSetPaint() {
  const s = sbState();
  if (!s.on) return;
  const scroll = $("#sb-set-scroll");
  if (!scroll) return;
  sbSetLinkStyle();
  const top = scroll.scrollTop;
  const draft = sbSetLinkDraft();
  scroll.innerHTML = sbSetHtml();
  scroll.scrollTop = top;
  sbSetLinkFill();
  sbSetLinkRestore(draft);

  scroll.querySelectorAll("[data-sb-sw]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const k = b.dataset.sbSw;
      if (k === "cpAudio") {
        sbPrefSet("cpAudio", sbCpAudio() ? "0" : "1");
        sbCpConfigSend();
      } else if (k === "cp") {
        sbPrefSet("sbCpAuto", sbCpAutoOn() ? "0" : "1");
      }
      sbSetPaint();
    };
  });
  scroll.querySelectorAll("[data-sb-cpres]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      sbPrefSet("cpRes", b.dataset.sbCpres);
      sbCpConfigSend();
      sbSetPaint();
    };
  });
  scroll.querySelectorAll("[data-sb-cplocal]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      sbPrefSet("cpLocal", b.dataset.sbCplocal === "local" ? "1" : "0");
      sbSetPaint();
    };
  });
  scroll.querySelectorAll("[data-sb-cpfps]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      sbPrefSet("cpFPS", b.dataset.sbCpfps);
      sbCpConfigSend();
      sbSetPaint();
    };
  });
  scroll.querySelectorAll("[data-sb-cpcodec]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      sbPrefSet("cpCodec", b.dataset.sbCpcodec);
      sbCpConfigSend();
      sbSetPaint();
    };
  });
  scroll.querySelectorAll("[data-sb-lockafter]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const s = sbState();
      s.lockAfter = Number(b.dataset.sbLockafter) || 0;
      try { localStorage.setItem("sbLockAfter", String(s.lockAfter)); } catch (err) {}
      sbLockArm();
      sbSetPaint();
    };
  });
  const linkSave = $("#sb-set-link-save");
  if (linkSave) linkSave.onclick = (e) => { e.stopPropagation(); sbCpLinkSave(); };
  ["sb-set-link-ssid", "sb-set-link-pwd", "sb-set-link-host", "sb-set-link-port"].forEach((id) => {
    const el = $("#" + id);
    if (el) el.oninput = () => sbSetLinkSaveState();
  });
  sbSetLinkSaveState();
  const apply = $("#sb-set-apply");
  if (apply) apply.onclick = (e) => {
    e.stopPropagation();
    sbCpConfigSend();
    // 2026-11-29：这里以前会「顺手重连」——先关设置，再立刻按新角色起一次会话。
    // 一旦角色改成「iPad」而地址还是空的，startRemote 分支会把设置页再打开一次，
    // 人看到的就是「点一下闪一下」，而且永远回不到 Hello 页自己长按。
    // 设置页只负责保存：配置下发 + 角色落本地，再收掉旧会话回待机，连不连由长按决定。
    const had = sbCpWant() || sbCpVideo();
    if (had) {
      try { sbCarPlayMsg({ cmd: "stop" }); } catch (err) {}
      sbCpWantSet(false);
      sbCarPlaySet("idle", "");
      // 旧会话的原生画面盖在 WKWebView 之上，先请壳收掉，否则回 Hello 页看到的还是上一轮画面。
      if (sbState().page === 6) sbCarPlayMsg({ cmd: "overlay", covered: 0 });
    } else {
      sbCarPlaySet("idle", "");
    }
    sbSetClose(true);
    const peerNow = sbCpPeer();
    const to = sbCpHd() ? "已保存 · 长按 Hello 接收 iPhone"
             : sbCpLocalOn() ? "已保存 · 长按 Hello 连接"
             : peerNow.host ? "已保存 · 长按 Hello 连接 iPad"
             : "已保存 · 长按 Hello 后填 iPad 地址";
    toast(to);
    if (sbState().on && sbState().page === 6) sbCarPlayHintPaint();
  };
}
function sbSetIsOpen() {
  const box = $("#sb-set");
  return !!box && !box.classList.contains("hidden") && box.classList.contains("on");
}
function sbSetOpen() {
  const s = sbState();
  if (!s.on) return;
  const box = $("#sb-set");
  if (!box) return;
  sbSetPaint();
  sbCpConfigSend();
  sbCpRetryClear();          // 进来就先停掉挂着的自动重连，别在改信息时又去连
  sbCarPlayMsg({ cmd: "cpLinkInfo" });
  box.classList.remove("hidden");
  box.setAttribute("aria-hidden", "false");
  const root = $("#sb");
  if (root) root.classList.add("sb-set-open");
  requestAnimationFrame(() => { if (box && !box.classList.contains("hidden")) box.classList.add("on"); });
  // 原生 CarPlay 画面是 UIView，盖在 WKWebView 之上；设置要看得见，必须先请壳把画面收起来。
  if (sbCpVideo()) sbCarPlayMsg({ cmd: "overlay", covered: 1 });
  // 本机缺凭据时，焦点直接落在 Wi‑Fi 名那一行：四行并排，人找不着要填哪一个。
  setTimeout(() => {
    const ssidEl = $("#sb-set-link-ssid");
    if (ssidEl && !ssidEl.value) { try { ssidEl.focus(); } catch (e) {} }
  }, 260);
  sbIdleReset();
}
function sbSetClose(instant) {
  sbBlurActive();
  const box = $("#sb-set");
  if (!box || box.classList.contains("hidden")) return;
  box.classList.remove("on");
  box.setAttribute("aria-hidden", "true");
  const root = $("#sb");
  if (root) root.classList.remove("sb-set-open");
  // 关掉设置再把车机画面放回来，连接本身不中断；人不在车机页时先不放，等翻回去再放。
  if (sbCpVideo() && sbState().page === 6) sbCarPlayMsg({ cmd: "overlay", covered: 0 });
  if (instant) { box.classList.add("hidden"); return; }
  setTimeout(() => { if (box && !box.classList.contains("on")) box.classList.add("hidden"); }, 160);
  sbIdleReset();
}

/* ---------- 待处理：到点时待机自己上滑，不退出待机 ----------
   以前一到点就 sbClose 掉待机、整屏切到工作页，用户手上正看着待机就被弹走；
   现在改成底部上滑一张面板，当前这条能直接「稍后 / 知道了」，下面顺带列出今天还没做的事。 */
/* 提醒卡（待机底部 sb-due 或整屏 #wk-alarm）一出来，原生 CarPlay 画面就该让开：
   stage 挂在 WebView 之上，会把「知道了 / 10 分钟后再提醒」整块压住，点不到。
   幂等：按当前是否真有卡在屏上算，状态没变不重复发命令。 */
var sbCpAlarmSent = null;
function sbCpAlarmCover() {
  if (!sbCpVideo() || !sbCpWant()) return;
  var due = $("#sb-due");
  var on = document.body.classList.contains("wk-ringing") || !!(due && !due.classList.contains("hidden"));
  if (on === sbCpAlarmSent) return;
  sbCpAlarmSent = on;
  try { sbCarPlayMsg({ cmd: "alarm", hide: on ? 1 : 0 }); } catch (e) {}
}
(function () {
  if (!window.MutationObserver) return;
  var timer = 0;
  new MutationObserver(function () {
    if (timer) return;
    timer = setTimeout(function () {
      timer = 0;
      try { sbCpCoverSync(); } catch (e) {}
    }, 300);
  }).observe(document.body, {
    subtree: true, attributes: true, childList: true,
    attributeFilter: ["class", "style", "hidden", "open"]
  });
  // 网页重载/重新进站时壳侧的 sheetCover 可能还停在上一轮：先归零一次，
  // 否则画面会一直不显，而网页这边根本不知道。只在没有弹层时归零。
  setTimeout(function () {
    try {
      if (!sbCpSessionLive() || sbCpBlockingOpen()) return;
      sbCpCoverSent = null;
      sbCarPlayMsg({ cmd: "sheet", open: 0 });
    } catch (e) {}
  }, 1200);
})();


/* ---------- 统一让位：任何“要人点”的弹层都压不过车机画面 ----------
   stage 是原生视图，挂在 WebView 之上，网页里的 sheet / 提醒卡 / 到点面板都会被它挡住、点不到。
   原来的握手协议只覆盖了两处（设置页的 overlay、铃声的 alarm），其余弹层全裸奔：
   专注到点弹「10 分钟后再提醒 / 知道了」、任务到期卡、编辑/预览 sheet、持仓与音乐面板……
   这里补一层统一兜底：屏上只要存在阻塞弹层，就发 sheet open:1 让壳收画面与心率条（壳记 sheetCover），
   全部收起后发 sheet open:0；壳只按 covered / alarm / 有没有画面三件事还原，不猜网页在哪个页面。幂等，只在状态变化时发。 */
var sbCpCoverSent = null;
function sbCpSessionLive() {
  // 会话在不在：HD 退出待机也不拆会话，原生画面会留在主界面上，所以不能拿「在车机页」当条件。
  var s = sbState();
  var page = $("#sb");
  return sbCpWant() || sbCpVideo() || !!(page && page.dataset.cp && page.dataset.cp !== "idle" && page.dataset.cp !== "failed");
}
function sbCpBlockingOpen() {
  if (document.body.classList.contains("wk-ringing")) return true;
  var ids = ["#wk-alarm", "#sb-due", "#sb-set", "#sb-peek", "#sb-mup", "#sb-mlyr"];
  for (var i = 0; i < ids.length; i++) {
    var el = document.querySelector(ids[i]);
    if (el && el.getClientRects().length) return true;
  }
  var sheets = document.querySelectorAll(".sheet");
  for (var j = 0; j < sheets.length; j++) {
    if (sheets[j].getClientRects().length) return true;
  }
  return false;
}
function sbCpCoverSync() {
  // 没有会话时原生没有画面，不必参与，也省掉每秒时钟变更带来的布局量取。
  if (!sbCpSessionLive()) { sbCpCoverSent = null; return; }
  var open = sbCpBlockingOpen();
  if (open === sbCpCoverSent) return;
  sbCpCoverSent = open;
  try { sbCarPlayMsg({ cmd: "sheet", open: open ? 1 : 0 }); } catch (e) {}
}
(function () {
  if (!window.MutationObserver) return;
  new MutationObserver(sbCpAlarmCover).observe(document.body, { attributes: true, attributeFilter: ["class"] });
})();


function sbDueShow(a) {
  const s = sbState();
  if (!s.on || !a) return;
  sbCpAlarmCover();
  s.due = a;
  const box = $("#sb-due");
  if (!box) return;
  sbDuePaint(a);
  if (!box.classList.contains("hidden") && box.classList.contains("on")) { sbIdleReset(); return; }
  box.classList.remove("hidden");
  requestAnimationFrame(() => box.classList.add("on"));
  sbIdleReset();
}

function sbDueHide() {
  const box = $("#sb-due");
  if (!box || box.classList.contains("hidden")) return;
  box.classList.remove("on");
  sbCpAlarmCover();
  sbIdleReset();                   // 收起后这一小段先别重排心率/曲线
  setTimeout(() => { if (box && !box.classList.contains("on")) box.classList.add("hidden"); }, 170);
}

function sbDuePaint(a) {
  const s = sbState();
  const body = $("#sb-due-body");
  if (!body || !a) return;
  const kind = a.kind || "task";
  if (a.kind === "shift") { /* 上班提醒只有一个动作，下面按钮自然变成一枚 */ }
  const kindLabel = kind === "focus" ? "专注提醒" : kind === "shift" ? "上班提醒" : kind === "daily" ? "每日提醒" : "日程到点";
  const focusEnd = kind === "focus" && /_end$/.test(String(a.id || "")) && !!a.runId;
  const noTask = kind === "task" && !a.task;
  const meta = String(a.meta || "");
  const when = meta.indexOf("·") >= 0 ? meta.slice(0, meta.indexOf("·")).trim() : meta.trim();
  const restOfMeta = meta.indexOf("·") >= 0 ? meta.slice(meta.indexOf("·") + 1).trim() : "";
  const actSnooze = (kind === "shift" || noTask || (kind === "focus" && !focusEnd)) ? "" : focusEnd ? "跳过这一步" : "10 分钟后再提醒";
  const actOff = focusEnd ? "进入下一步" : "知道了";
  const rest = sbDueRest(a);
  body.innerHTML = `
    <div class="sb-due-now">
      <div class="sb-due-now-top">
        <div class="sb-due-meta"><i class="sb-due-dot"></i><span>${esc(kindLabel)}${when ? " · " + esc(when) : ""}</span></div>
        <div class="sb-due-title">${esc(a.title || "到点提醒")}</div>
        ${restOfMeta ? `<div class="sb-due-sub">${esc(restOfMeta)}</div>` : ""}
      </div>
      <div class="sb-due-acts">
        ${actSnooze ? `<button type="button" class="sb-due-btn" data-sb-due-act="snooze">${esc(actSnooze)}</button>` : ""}
        <button type="button" class="sb-due-btn primary" data-sb-due-act="off">${esc(actOff)}</button>
      </div>
    </div>
    ${rest}`;
}

/* 今天还没做完的日程（不含当前这条），只用来让用户看清「后面还有几件」 */
function sbDueRest(a) {
  const s = sbState();
  const today = sbNow().day;
  const curId = a && a.task ? String(a.task.id) : "";
  const open = (((s.work && s.work.tasks) || []))
    .filter((t) => !t.done && String(t.due_at || "").slice(0, 10) === today && String(t.id) !== curId)
    .sort((x, y) => (String(x.due_at) < String(y.due_at) ? -1 : 1))
    .slice(0, 5);
  if (!open.length) return "";
  return `<div class="sb-due-side"><div class="sb-due-rest-h">今天还有</div><div class="sb-due-rest">`
    + open.map((t) => `<div class="sb-due-row"><b>${esc(String(t.due_at).slice(11, 16))}</b>`
      + `<span>${esc(t.title || "")}</span></div>`).join("")
    + `</div></div>`;
}

function sbDueClick(e) {
  const b = e.target && e.target.closest ? e.target.closest("[data-sb-due-act]") : null;
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const act = b.dataset.sbDueAct;
  sbDueHide();                     // 先把面板收起来，视觉上立刻有反馈
  // 真正的处理（停铃、改期、重算通知）放到下一拍，别卡住这次收起的动画
  requestAnimationFrame(() => setTimeout(() => {
    try { if (typeof window.wkAlarmAction === "function") window.wkAlarmAction(act); }
    catch (err) { /* 动作失败也别把待机卡住 */ }
  }, 0));
}

function sbPeekRows(kind) {
  const s = sbState();
  const out = [];
  const cls = (v) => (Number(v) > 0 ? "up" : Number(v) < 0 ? "down" : "");
  if (kind === "hold") {
    const qs = Object.entries((s.quotes && s.quotes.quotes) || {})
      .map(([code, x]) => ({ code, ...x }))
      .filter((x) => sbNum(x.pct) !== null);
    const held = ((s.stocks || []).filter((r) => (r.bucket || "watch") === "hold" && Number(r.shares) > 0))
      .map((r) => {
        const q0 = qs.find((x) => String(x.code || "") === String(r.code));
        if (!q0) return null;
        const alias = (Array.isArray(r.custom_tags) && r.custom_tags[0]) || r.group_name || q0.name || "";
        return { ...q0, alias, shares: Number(r.shares) || 0, cost: Number(r.cost) || 0 };
      })
      .filter(Boolean)
      .sort((a, b) => Number(b.pct) - Number(a.pct));
    const h = (s.dash && s.dash.hold) || null;
    if (h) {
      out.push(sbPeekRow("今日", sbFmtSigned(h.today), cls(h.today)));
      out.push(sbPeekRow("市值 · 浮动", `${Number(h.mv || 0).toFixed(2)} · ${sbFmtSigned(h.pct)}%`));
    }
    held.forEach((x) => out.push(sbPeekRow(x.alias, `${sbFmtSigned(x.pct)}%`, cls(x.pct),
      x.price === undefined || x.price === null ? "" : num(x.price, 3))));
    if (!held.length) return out.join("") || `<div class="sb-peek-empty">还没有持仓</div>`;
    return out.join("");
  }
  if (kind === "work") {
    const today = sbNow().day;
    const tasks = ((s.work && s.work.tasks) || [])
      .filter((t) => String(t.due_at || "").slice(0, 10) === today)
      .sort((a, b) => (String(a.due_at) < String(b.due_at) ? -1 : 1));
    const open = tasks.filter((t) => !t.done);
    open.forEach((t) => out.push(sbPeekRow(String(t.due_at).slice(11, 16), t.title || "")));
    if (!tasks.length) out.push(`<div class="sb-peek-empty">今天没有安排</div>`);
    const doneN = tasks.length - open.length;
    if (doneN) out.push(`<div class="sb-peek-note">另有 ${doneN} 项已完成</div>`);
    return out.join("");
  }
  if (kind === "focus") {
    const run = (s.work && s.work.focus && s.work.focus.run) || null;
    if (!run) {
      out.push(`<div class="sb-peek-empty">现在没有在跑的场次</div>`);
      return out.join("");
    }
    const steps = run.snapshot || [];
    const idx = Number(run.step_idx) || 0;
    steps.forEach((st, i) => {
      const mark = i < idx ? "✓ " : i === idx ? "· " : "";
      const mins = Number(st.minutes) || 0;
      out.push(sbPeekRow(`${i + 1}. ${mark}${st.title || ""}`, `${String(st.anchor || "").slice(0, 5)} · ${mins} 分`, i === idx ? "on" : ""));
    });
    return out.join("");
  }
  if (kind === "shift") {
    const base = sbNow();
    for (let i = 0; i < 7; i++) {
      const d = new Date(Date.UTC(base.y, base.m - 1, base.d + i));
      const day = d.toISOString().slice(0, 10);
      const sh = sbShiftInfo(day);
      const wk = ["日", "一", "二", "三", "四", "五", "六"][d.getUTCDay()];
      const txt = !sh ? "—" : sh.rest ? "休息" : sh.type
        ? (sh.type.start && sh.type.end
          ? `${sh.type.name} ${String(sh.type.start).slice(0, 5)}–${String(sh.type.end).slice(0, 5)}`
          : String(sh.type.name || "—"))
        : "未排班";
      out.push(sbPeekRow(`${day.slice(5)} 周${wk}`, txt, i === 0 ? "on" : ""));
    }
    return out.join("");
  }
  return out.join("");
}

async function sbPeekAlerts(list) {
  const s = sbState();
  if (!s.alerts || Date.now() - s.alertsAt > 60e3) {
    try { s.alerts = await api("price-alerts", { noRetry: true }, 10000); s.alertsAt = Date.now(); }
    catch (e) { s.alerts = null; }
  }
  if (!s.on) return;
  const d = s.alerts;
  if (!d) { list.innerHTML = `<div class="sb-peek-empty">提醒数据暂时取不到</div>`; return; }
  const evs = d.events || [];
  const act = d.active || [];
  const out = [];
  out.push(`<div class="sb-peek-sub">最近触发</div>`);
  if (!evs.length) out.push(`<div class="sb-peek-empty">还没有触发过</div>`);
  evs.slice(0, 4).forEach((e) => out.push(sbPeekRow2(
    e.name || e.code || "",
    [String(e.fired_at || "").slice(5, 16),
      `${(ALERT_KIND_LABEL && ALERT_KIND_LABEL[e.kind]) || e.kind} ${num(e.value, 3)}`,
      e.price === undefined || e.price === null ? "" : `现价 ${num(e.price, 3)}`].filter(Boolean).join(" · "))));
  out.push(`<div class="sb-peek-sub">在用的提醒</div>`);
  if (!act.length) out.push(`<div class="sb-peek-empty">还没有设置提醒</div>`);
  act.slice(0, 4).forEach((a) => out.push(sbPeekRow2(
    a.name || a.code || "",
    `${(ALERT_KIND_LABEL && ALERT_KIND_LABEL[a.kind]) || a.kind} ${num(a.value, 3)}`)));
  list.innerHTML = out.join("");
}



/* 待机里的详情是一层被旋转过的高层，WebKit 的原生滚动在这种 transform 里常失灵：
   这里自己做拖动滚动，按舞台的实际旋转把屏幕位移换回内容的纵向位移 */
function sbPannable(list) {
  if (!list || list.dataset.sbPan) return;
  list.dataset.sbPan = "1";
  list.style.touchAction = "none";
  let sx = 0, sy = 0, top = 0, drag = false, moved = false;
  const theta = () => {
    try {
      const st = document.querySelector("#sb .sb-stage");
      const m = new DOMMatrixReadOnly(getComputedStyle(st).transform);
      return Math.atan2(m.b, m.a);
    } catch (e) { return 0; }
  };
  list.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY; top = list.scrollTop; drag = true; moved = false;
  }, { passive: true });
  list.addEventListener("touchmove", (e) => {
    if (!drag || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (!moved && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
    moved = true;
    const th = theta();
    const v = -Math.sin(th) * dx + Math.cos(th) * dy;   // 内容的纵向位移
    list.scrollTop = top - v;
    e.preventDefault();
  }, { passive: false });
  const end = () => { drag = false; };
  list.addEventListener("touchend", end, { passive: true });
  list.addEventListener("touchcancel", end, { passive: true });
  list.addEventListener("click", (e) => {
    if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
  }, true);
}

function sbPeekClick(e) {
  const el = e.target && e.target.closest ? e.target.closest("[data-sb-peek]") : null;
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  sbPeekOpen(el.dataset.sbPeek);
}



/* ---------- 每秒 ---------- */
function sbTick() {
  const s = sbState();
  if (!s.on || document.hidden) return;
  const n = sbNow();
  if (n.day !== s.day) {
    s.day = n.day;
    sbPaintCal(n);
    sbPaintTexts(n);
  }
  sbPaintTime(n);
  // 原生视频层已经盖住整页：只保留时钟、心率卡和低频心率数据，
  // 不再每帧重排被遮住的音乐 / 歌词 / 健康 / 专注 DOM。
  if (sbCarPlayVideoOn()) {
    sbCpHeartPaint();
    if (Date.now() - (s.hrAt || 0) > 25e3) sbLoadHr();
    return;
  }
  // 自愈：翻页被打断停在两张之间、或进待机时量到转屏中间尺寸，都靠这两条兜住。
  // 只在非视频态做：视频态被原生层盖住，重排没有收益，还会跟视频抢主线程。
  // 这两条都要读 clientWidth / getBoundingClientRect，等于强制全页重排。
  // 翻页落位、转屏、resize 各自已有落点，兜底不需要 5 秒一次，降到 30 秒。
  if (Date.now() - (s.healAt || 0) > 30000) {
    s.healAt = Date.now();
    sbHealPage();
    sbHealStage();
  }
  // 正在滑动或刚松手的那半秒先只走时钟：卡片背面没有模糊了，但重排 DOM 仍会吃掉滑动的帧
  if (Date.now() - (s.scrollingAt || 0) > 500) {
    // 2026-11-29 性能：原来这里每秒重画 5 块，其中 sbPaintHealth 是整块 innerHTML 重建，
    // 待机常驻时主线程一秒都不得闲。改按「谁真的会变」分频：心率 5s，体能/健康/专注 30s，
    // 音乐进度与歌词自带变更判断，保持 1s。
    const tickNow = Date.now();
    if (tickNow - (s.hrPaintAt || 0) > 5000) { s.hrPaintAt = tickNow; sbPaintHr(); }
    if (s.page === 3) sbPaintWorkout(n);          // 体能页的「剩余 mm:ss」必须每秒走
    sbPaintFocus();                             // 左上胶囊「剩 m:ss」，必须每秒跟手
    if (tickNow - (s.woPaintAt || 0) > 30000) {
      s.woPaintAt = tickNow;
      if (s.page !== 3) sbPaintWorkout(n);
      sbPaintHealth();
    }
    sbMuPaint();
    sbLyrPaint();
  }
  // 到点提醒现在在待机里自己上滑显示（#sb-due），不再为了弹卡退出待机；
  // 只有编辑弹层 / 登录这类真正挡住全屏的层才让位
  const sheet = $("#sheet:not(.hidden)");
  const login = $("#login:not(.hidden)");
  if (sheet || login) { sbClose(true); return; }
  sbAutoTurn();
  // 六个口原来各拉各的，一分钟最多六次请求、六次唤醒基带。现在合成一次 pack（服务端 60s TTL），
  // 谁的额度到了就顺手一次拿全；服务端某路失败会回上一次的值并带 stale，不会把整屏拖空。
  if (Date.now() - (s.packAt || 0) > 60e3) sbLoadPack();
  // 心率是要「在跳」的观感，单独保留 25 秒一问，但只在 pack 没赶上时才打
  if (Date.now() - (s.hrAt || 0) > 25e3) sbLoadHr();
}

/* 待机聚合：六个接口一次拿回，省掉 5 次往返与 5 次射频唤醒 */
async function sbLoadPack() {
  const s = sbState();
  if (!s.on || s.packBusy) return;
  s.packBusy = true;
  const at = Date.now();
  try {
    const d = await api("standby/pack", { noRetry: true }, 15000);
    s.packAt = at;
    if (d && d.ok) {
      if (d.quotes && d.quotes.quotes) { s.quotes = d.quotes; s.quotesAt = at; }
      if (d.work) { s.work = d.work; s.workAt = at; state.work = d.work; }
      if (d.dashboard) { s.dash = d.dashboard; s.dashAt = at; }
      if (d.weather && d.weather.ok) { s.wx = d.weather; s.wxAt = at; }
      if (d.stocks) { s.stocks = d.stocks.stocks || d.stocks || []; s.stocksAt = at; }
      if (d.hr && d.hr.ok) {
        s.hrAt = at;
        if (Number(d.hr.max_bpm)) s.hrMax = Number(d.hr.max_bpm);
        if (d.hr.metrics && typeof d.hr.metrics === "object") {
          s.health = Object.assign({}, s.health || {}, d.hr.metrics);
          s.healthAt = Number(d.hr.metrics_at) * 1000 || s.healthAt;
        }
        const remote = (d.hr.samples || [])
          .map((x) => {
            let t = Number(x.at) || 0;
            if (t && t < 1e12) t *= 1000;
            return { v: Number(x.bpm), t };
          })
          .filter((x) => x.v >= 25 && x.v <= 240);
        if (remote.length) {
          const seen = new Map((s.hr || []).map((x) => [x.t, x]));
          remote.forEach((x) => seen.set(x.t, x));
          const cut = Date.now() - 30 * 60 * 1000;
          s.hr = [...seen.values()].filter((x) => x.t >= cut)
            .sort((a, b) => a.t - b.t).slice(-1800);
        }
        const latest = (s.hr || [])[s.hr.length - 1];
        if (latest && typeof sbHrPushNative === "function") sbHrPushNative(latest.v, latest.t);
      }
      sbPaintMarket();
      sbPaintFocus();
      sbPaintAgenda();
      sbPaintMeta();
      sbPaintHealth();
    } else {
      s.packAt = at - 45e3;   // 没有内容：45 秒后再试，不每秒打
    }
  } catch (e) {
    s.packAt = at - 45e3;
  }
  s.packBusy = false;
}

/* ---------- 数据 ---------- */
async function sbLoadWx() {
  const s = sbState();
  if (!s.on) return;
  if (s.wx && Date.now() - s.wxAt < 10 * 60e3) return;
  if (s.wxBusy) return;
  s.wxBusy = true;
  try {
    const d = await api("weather", { noRetry: true }, 9000);
    if (d && d.ok) { s.wx = d; s.wxAt = Date.now(); }
    else { s.wxAt = Date.now() - 8 * 60e3; }   // 失败 2 分钟后重试，不每秒打上游
  } catch (e) { s.wxAt = Date.now() - 8 * 60e3; }
  s.wxBusy = false;
  sbPaintMarket();
}

async function sbLoadHr() {
  const s = sbState();
  if (!s.on || s.hrBusy) return;
  s.hrBusy = true;
  try {
    const d = await api("hr", { noRetry: true }, 8000);
    if (d && d.ok) {
      s.hrAt = Date.now();
      if (Number(d.max_bpm)) s.hrMax = Number(d.max_bpm);
      if (d.metrics && typeof d.metrics === "object") {
        s.health = Object.assign({}, s.health || {}, d.metrics);
        s.healthAt = Number(d.metrics_at) * 1000 || s.healthAt;
      }
      const remote = (d.samples || [])
        .map((x) => {
          let t = Number(x.at) || 0;
          if (t && t < 1e12) t *= 1000;   // 服务端存的是秒，本地是毫秒
          return { v: Number(x.bpm), t };
        })
        .filter((x) => x.v >= 25 && x.v <= 240);
      if (remote.length) {
        const seen = new Map((s.hr || []).map((x) => [x.t, x]));
        remote.forEach((x) => seen.set(x.t, x));
        // 留 30 分钟：强度分钟要按分钟分桶，只留一分钟的样本算不出来
        const cut = Date.now() - 30 * 60 * 1000;
        s.hr = [...seen.values()].filter((x) => x.t >= cut)
          .sort((a, b) => a.t - b.t).slice(-1800);
      }
      const latest = (s.hr || [])[s.hr.length - 1];
      if (latest) sbHrPushNative(latest.v, latest.t);
    } else {
      s.hrAt = Date.now() - 10e3;
    }
  } catch (e) {
    s.hrAt = Date.now() - 10e3;
  }
  s.hrBusy = false;
  sbPaintHr();
}

async function sbLoadWork() {
  const s = sbState();
  if (!s.on || s.workBusy) return;
  s.workBusy = true;
  try {
    const d = await api("work", { noRetry: true }, 12000);
    if (d) { s.work = d; s.workAt = Date.now(); state.work = d; }
    else { s.workAt = Date.now(); }
  } catch (e) { s.workAt = Date.now(); }   // 失败也记时，60 秒后才重试，不每秒打后端
  s.workBusy = false;
  sbPaintFocus();
  sbPaintAgenda();
  sbPaintMeta();   // 班次/待办/专注都靠这份数据，晚到也要补画一次
  if (s.due && $("#sb-due") && !$("#sb-due").classList.contains("hidden")) sbDuePaint(s.due);
}

/* ---------- 画一屏 ---------- */
function sbPaintAll() {
  const n = sbNow();
  sbPaintTexts(n);
  sbPaintCal(n);
  sbPaintMarket();
  sbPaintMeta();
  sbPaintTime(n);
  sbPaintHr();
  sbPaintWorkout(n);
  sbMuPaint();
  sbPaintAgenda();
  sbPaintFocus();
  sbPaintHealth();
  sbPaintDots();
}

function sbLunar(day) {
  try { return (typeof wkLunarText === "function" && wkLunarText(day)) || ""; } catch (e) { return ""; }
}

function sbDateLine(n) {
  const on = (typeof wkLunarOn === "function") ? wkLunarOn() : true;
  const l = on ? sbLunar(n.day) : "";
  return `${n.md} 周${n.week}${l ? ` · 农历 ${l}` : ""}`;
}

function sbPaintTexts(n) {
  $("#sb-cal-md").textContent = n.md;
  $("#sb-cal-wk").textContent = `周${n.week}`;
  const lunarOn = (typeof wkLunarOn === "function") ? wkLunarOn() : true;
  const l = lunarOn ? sbLunar(n.day) : "";
  $("#sb-cal-lunar").textContent = l ? `农历 ${l}` : "";
  $("#sb-cal-lunar").style.display = l ? "" : "none";
  $("#sb-c-date").textContent = sbDateLine(n);
  $("#sb-d-date").textContent = sbDateLine(n);
  $("#sb-ag-h").textContent = "今天";
  requestAnimationFrame(sbFitCols);
}

/* 手机端两处对齐：月历页左侧两块宽度跟随日期；双栏页日期胶囊与底注跟随时钟居中对齐 */
function sbFitCols() {
  if (document.documentElement.classList.contains("wk-hd")) return;
  const calL = document.querySelector("#sb .sb-cal-l");
  const md = document.getElementById("sb-cal-md");
  if (calL && md) {
    const w = Math.round(md.getBoundingClientRect().width);
    if (w > 0) calL.style.setProperty("--sb-cal-w", w + "px");
  }
  const duoL = document.querySelector("#sb .sb-duo-l");
  const clk = document.querySelector("#sb .sb-big-sm");
  if (duoL && clk) {
    const w = Math.round(clk.getBoundingClientRect().width);
    if (w > 0) duoL.style.setProperty("--sb-clk-w", w + "px");
  }
}

function sbPaintTime(n) {
  const st = sbState();
  const hm = `${sbPad(n.hh)}:${sbPad(n.mm)}`;
  $("#sb-hm").textContent = hm;
  $("#sb-hm2").textContent = hm;
  $("#sb-sec").textContent = st.still ? "–" : sbPad(n.ss);
  // 列宽对齐只在布局变化时算：这里每秒量两次 getBoundingClientRect，等于每秒强制一次重排
}

function sbPaintAnalog(n) {
  const sec = n.ss * 6;
  const min = n.mm * 6 + n.ss * 0.1;
  const hr = (n.hh % 12) * 30 + n.mm * 0.5;
  const el = (id) => document.getElementById(id);
  if (el("sb-ah")) el("sb-ah").setAttribute("transform", `rotate(${hr} 100 100)`);
  if (el("sb-am")) el("sb-am").setAttribute("transform", `rotate(${min} 100 100)`);
  if (el("sb-as")) el("sb-as").setAttribute("transform", `rotate(${sec} 100 100)`);
}

function sbIsTrading(day) {
  let hol = null;
  try { hol = (typeof wkHolidayOf === "function" && wkHolidayOf(day)) || null; } catch (e) { hol = null; }
  if (hol && hol.off) return false;
  if (hol && hol.work) return true;
  const [y, m, d] = String(day).split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

let sbCalLoading = false;

/* 月历网格：整月几号、周几起、每天农历/节假日/是否休市，都由服务端算好一次性给回。
   手机不再逐日去翻两张 JSON、也不再自己算月末与周首；翻月才请求一次，结果常驻内存。
   请求不回来就继续用本地算法兜住，绝不空着。 */
const SB_CAL_GRID = Object.create(null);
const SB_CAL_WANT = Object.create(null);
function sbCalGrid(y, m) {
  const k = `${y}-${sbPad(m)}`;
  if (SB_CAL_GRID[k]) return SB_CAL_GRID[k];
  if (!SB_CAL_WANT[k]) {
    SB_CAL_WANT[k] = 1;
    api(`standby/cal?y=${y}&m=${m}`, { noRetry: true }, 10000).then((d) => {
      if (d && d.ok && d.cells) {
        SB_CAL_GRID[k] = d;
        try { sbPaintCal(sbNow()); } catch (e) {}
      }
    }).catch(() => { SB_CAL_WANT[k] = 0; });
  }
  return null;
}
function sbPaintCal(n) {
  const grid = $("#sb-grid");
  if (!grid) return;
  const y = n.y, m = n.m;
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = n.d;
  const richCal = true;                 // 手机端也显示农历与休/班
  const richHd = !!(window.wkHD);       // 只有 iPad 富月历才带时长/假期名等重字段
  const mh = $("#sb-cal-month");
  if (mh) {
    const my = $("#sb-cal-year");
    mh.textContent = `${m}月`;
    if (my) my.textContent = String(y);
    mh.parentNode.style.display = (richCal && richHd) ? "flex" : "none";
  }

  /* 农历/节假日与工作页共用一份 JSON；待机打开时补拉一次（仅 iPad 富月历） */
  if (!sbCalLoading && typeof wkCalData === "function" && typeof wkLoadCalData === "function") {
    try {
      const cd = wkCalData();
      if (!cd.lunar && !cd.failed) {
        sbCalLoading = true;
        wkLoadCalData().then(() => {
          sbCalLoading = false;
          try { sbPaintCal(sbNow()); } catch (e) {}
        }).catch(() => { sbCalLoading = false; });
      }
    } catch (e) {}
  }

  const sgrid = (typeof sbCalGrid === "function") ? sbCalGrid(y, m) : null;
  let cells = "";
  for (let i = 0; i < lead; i++) cells += `<span class="sb-gc blank"></span>`;
  for (let d = 1; d <= days; d++) {
    const day = `${y}-${sbPad(m)}-${sbPad(d)}`;
    const info = (typeof sbShiftInfo === "function") ? sbShiftInfo(day) : null;
    const t = info && info.type;
    const gcell = sgrid && sgrid.cells ? sgrid.cells[d - 1] : null;
    const hol = (gcell && gcell.hol) ||
      (function () { try { return (typeof wkHolidayOf === "function" && wkHolidayOf(day)) || null; } catch (e) { return null; } })();
    const lunar = (gcell && gcell.lunar) ||
      (function () { try { return (typeof wkLunarText === "function" && wkLunarText(day)) || ""; } catch (e) { return ""; } })();
    const off = !!(hol && hol.off) || !!(t && t.kind === "off") || !!(info && info.rest);
    const wk = !!(hol && hol.work);
    const top = hol && hol.off && hol.name ? hol.name : lunar;
    const shift = t ? (t.short || (t.kind === "off" ? "休" : "班")) : (info && info.rest ? "休" : "");
    const dur = t && t.kind === "long" && typeof wkDurText === "function" ? wkDurText(t.dur_min) : "";
    let foot = "";
    if (hol && hol.work) foot = "班";
    else if (hol && hol.name && hol.name !== top) foot = hol.name;
    if (!richCal) {
      const cls = ["sb-gc"];
      if (d === today) cls.push("today");
      if (off) cls.push("off");
      if (wk) cls.push("wk");
      cells += `<span class="${cls.join(" ")}">${d}</span>`;
      continue;
    }
    const cls = ["sb-gc", "rich"];
    if (d === today) cls.push("is-today");
    if (off) cls.push("off");
    if (wk) cls.push("wk");
    if (!richHd) {
      const badge = (hol && hol.work) ? "班" : ((hol && hol.off) ? "休" : "");
      cells += `<div class="${cls.join(" ")}">
        <span class="sb-gc-d">${d}</span>
        ${lunar ? `<em class="sb-gc-l">${esc(lunar)}</em>` : ""}
        ${badge ? `<b class="sb-gc-s">${esc(badge)}</b>` : ""}
      </div>`;
      continue;
    }
    cells += `<div class="${cls.join(" ")}">
        <span class="sb-gc-d">${d}</span>
        ${top ? `<em class="sb-gc-l">${esc(top)}</em>` : ""}
        ${shift ? `<b class="sb-gc-s">${esc(shift)}${t && t.cross_day ? " →" : ""}</b>` : ""}
        ${dur ? `<em class="sb-gc-dur">${esc(dur)}</em>` : ""}
        ${foot ? `<em class="sb-gc-h">${esc(foot)}</em>` : ""}
      </div>`;
  }
  const tail = (7 - ((lead + days) % 7)) % 7;
  for (let i = 0; i < tail; i++) cells += `<span class="sb-gc blank"></span>`;
  grid.innerHTML = cells;

  let left = 0;
  for (let d = today; d <= days; d++) {
    if (sbIsTrading(`${y}-${sbPad(m)}-${sbPad(d)}`)) left++;
  }
  const box = $("#sb-cal-tr");
  if (box) box.textContent = left ? `本月还有 ${left} 个交易日` : "本月交易日已走完";
}
function sbNum(v) { return v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v); }

/* ---------- 第 1 页：今日 · 行情 ---------- */
function sbFmtSigned(v, d) {
  const n = sbNum(v);
  if (n === null) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(d === undefined ? 2 : d)}`;
}
function sbWxLine() {
  const d = sbState().wx;
  if (!d) return "";
  const now = d.now || {};
  const t = sbNum(now.temp);
  const desc = now.desc ? ` ${now.desc}` : "";
  return `${t === null ? "—" : Math.round(t)}°${desc}`;
}

async function sbLoadQuotes() {
  const s = sbState();
  if (!s.on || s.quoteBusy) return;
  if (s.quotes && Date.now() - s.quotesAt < 60e3) return;
  s.quoteBusy = true;
  try {
    const d = await api("quotes", { noRetry: true }, 12000);
    if (d && d.quotes) { s.quotes = d; s.quotesAt = Date.now(); }
    else { s.quotesAt = Date.now() - 45e3; }
  } catch (e) { s.quotesAt = Date.now() - 45e3; }
  s.quoteBusy = false;
  sbPaintMarket();
}

async function sbLoadStocks() {
  const s = sbState();
  if (!s.on || s.stockBusy) return;
  if (s.stocks && Date.now() - s.stocksAt < 10 * 60e3) return;
  s.stockBusy = true;
  try {
    const d = await api("stocks", { noRetry: true }, 12000);
    if (d) { s.stocks = d.stocks || d || []; s.stocksAt = Date.now(); }
    else { s.stocksAt = Date.now() - 8 * 60e3; }
  } catch (e) { s.stocksAt = Date.now() - 8 * 60e3; }
  s.stockBusy = false;
  sbPaintMarket();
}

async function sbLoadDash() {
  const s = sbState();
  if (!s.on || s.dashBusy) return;
  if (s.dash && Date.now() - s.dashAt < 60e3) return;
  s.dashBusy = true;
  try {
    const d = await api("dashboard", { noRetry: true }, 15000);
    if (d) { s.dash = d; s.dashAt = Date.now(); }
    else { s.dashAt = Date.now() - 45e3; }
  } catch (e) { s.dashAt = Date.now() - 45e3; }
  s.dashBusy = false;
  sbPaintMarket();
  sbPaintMeta();
}

function sbPaintMarket() {
  const s = sbState();
  const set = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  const q = s.quotes, d = s.dash;
  // 顶行：市场状态（收盘/交易中）+ 行情是否延迟；右边是天气一行
  let stateTxt = "行情 —";
  if (q && q.market) stateTxt = q.market.text || (q.market.state === "open" ? "交易中" : "已收盘");
  // 收盘后上游缓存旧一点是正常的，只在开市时提示延迟，别在夜里挂个「延迟」吓人
  if (q && q.stale && q.market && q.market.state === "open") stateTxt += " · 延迟";
  set("#sb-mkt-state", stateTxt);
  set("#sb-wx-line", sbWxLine());

  const h = (d && d.hold) || null;
  const today = h ? sbNum(h.today) : null;
  const tv = $("#sb-mkt-today");
  if (tv) {
    tv.textContent = sbFmtSigned(today);
    // 没有数据时别用 66px 的大字号画一个「—」，那是一根横线不是数字
    tv.className = "sb-day-v" + (today === null ? " sb-day-v-empty" : today > 0 ? " up" : today < 0 ? " down" : "");
  }
  set("#sb-mkt-sub", h
    ? `市值 ${sbNum(h.mv) === null ? "—" : Number(h.mv).toFixed(2)} · 浮动 ${h.pct === null || h.pct === undefined ? "—" : sbFmtSigned(h.pct) + "%"}`
    : "还没有持仓数据");
  set("#sb-mkt-cnt", h && sbNum(h.n) !== null ? `持仓 ${Math.round(sbNum(h.n))} 只 · 成本 ${Number(h.cost || 0).toFixed(0)}` : "");

  // 右栏：持仓里涨最猛 / 跌最狠 / 未读提醒（实在没有持仓就退回全部自选）
  const rows = [];
  const qs = Object.entries((q && q.quotes) || {})
    .map(([code, x]) => ({ code, ...x }))
    .filter((x) => sbNum(x.pct) !== null && !x.stale);
  // 持仓带的自定义标签（「黄金联接」「美股·生物科技」）比基金全名短得多，待机屏上用它更省字
  const held = ((s.stocks || []).filter((r) => (r.bucket || "watch") === "hold" && Number(r.shares) > 0))
    .map((r) => {
      const q0 = qs.find((x) => String(x.code || "") === String(r.code));
      if (!q0) return null;
      const alias = (Array.isArray(r.custom_tags) && r.custom_tags[0]) || r.group_name || q0.name || "";
      return { ...q0, alias };
    })
    .filter(Boolean);
  const pool = held.length ? held : qs.map((x) => ({ ...x, alias: x.name || "" }));
  let top = null, low = null;
  if (pool.length) {
    pool.sort((a, b) => Number(b.pct) - Number(a.pct));
    top = pool[0]; low = pool[pool.length - 1];
  }
  const lead = top || (d && d.lead);
  if (lead) rows.push(["领涨", `${lead.alias || lead.name || ""}`, sbFmtSigned(lead.pct) + "%", "hold"]);
  if (low && (!lead || low.code !== lead.code)) rows.push(["领跌", `${low.alias || low.name || ""}`, sbFmtSigned(low.pct) + "%", "hold"]);
  const un = d ? Number(d.alert_unread) || 0 : null;
  rows.push(["提醒", un === null ? "—" : un ? `${un} 条未读` : "没有未读", "", "alerts"]);
  const box = $("#sb-mkt-rows");
  if (box) {
    box.innerHTML = rows.map(([k, name, val, act]) =>
      `<div class="sb-day-row"${act ? ` data-sb-peek="${act}"` : ""}><em>${k}</em><b><span>${esc(name)}</span><i class="${val.startsWith("+") ? "up" : val.startsWith("-") ? "down" : ""}">${esc(val)}</i></b></div>`
    ).join("");
  }
  const stamp = q && q.market && q.market.server_time
    ? `数据 ${String(q.market.server_time).slice(11, 16)}`
    : (d ? "数据 —" : "");
  set("#sb-mkt-stamp", stamp);
}

/* ---------- 心率：只画真实采样，没人喂数就保持「未接入」 ----------
   网页在 iOS 里拿不到 HealthKit，心率全靠壳里的蓝牙中心（BleHeart）当 BLE 外设收样本，
   收到就 push window.sbHrSample(bpm, at)；也可以用快捷指令 POST 上来。
   曲线和数字就会跟着动；没有任何数据时不画假的波形。 */
function sbHrPushNative(bpm, at) {
  const v = Number(bpm);
  if (!v || v < 25 || v > 240) return;
  // 网页里的心率（服务端/蓝牙/快捷指令）同步给原生，CarPlay 底部胶囊才有同一份数据。
  try { sbCarPlayMsg({ cmd: "hr", bpm: v, at: Number(at) || Date.now() }); } catch (e) {}
}
function sbHrSample(bpm, at) {
  const s = sbState();
  const v = Number(bpm);
  if (!v || v < 25 || v > 240) return;
  const t = Number(at) > 0 && Number(at) < 1e12 ? Number(at) * 1000 : (Number(at) || Date.now());
  s.hr = s.hr || [];
  s.hr.push({ v, t });
  // 留 30 分钟（1Hz 最多 1800 条）：只留 40 条的话「高强度分钟」根本没法算
  if (s.hr.length > 1800) s.hr.shift();
  sbHrPushNative(v, t);
  sbPaintHr();
}

var SB_HR_ZONES = [
  { name: "静息", lo: 0, hi: 50, color: "#8e8e93", tip: "强度偏低，还没热起来" },
  { name: "热身", lo: 50, hi: 60, color: "#5ac8fa", tip: "热身区间，再顶两分钟就进燃脂" },
  { name: "燃脂", lo: 60, hi: 70, color: "#30d158", tip: "燃脂区间，轻松、能长时间扛" },
  { name: "有氧", lo: 70, hi: 80, color: "#ffd60a", tip: "有氧区间，能说话但微喘，最值得久待" },
  { name: "无氧", lo: 80, hi: 90, color: "#ff9f0a", tip: "无氧区间，说话费劲，单次别超十分钟" },
  { name: "极限", lo: 90, hi: 999, color: "#ff453a", tip: "极限区间，尽快把强度降下来" },
];

function sbHrMax() {
  const s = sbState();
  const v = Number(s.hrMax) || Number(localStorage.getItem("hrMax")) || 0;
  return v >= 120 && v <= 230 ? v : 190;
}

function sbHrZoneIdx(bpm) {
  const pct = (Number(bpm) / sbHrMax()) * 100;
  for (let i = SB_HR_ZONES.length - 1; i >= 0; i--) if (pct >= SB_HR_ZONES[i].lo) return i;
  return 0;
}

function sbHrPath(arr, w, h, px) {
  const vs = arr.map((x) => x.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi - lo < 10) { const mid = (hi + lo) / 2; lo = mid - 5; hi = mid + 5; }
  lo -= 2; hi += 2;
  const pts = arr.map((x, i, a) => {
    const k = a.length > 1 ? i / (a.length - 1) : 0.5;
    const y = (h - 2) - ((x.v - lo) / (hi - lo)) * (h - 6);
    return `${(k * (w - px * 2) + px).toFixed(1)},${y.toFixed(1)}`;
  });
  if (pts.length === 1) pts.unshift(pts[0]);
  return `M${pts.join(" L")}`;
}

/* CarPlay 右侧心率卡（旧壳兜底）：只在页面 6 视频态、右侧黑边够宽、
   且壳没声明 cpHeart 能力时出现；新壳原生卡一出现，这一张自动隐藏。 */
function sbHrPathV(arr, w, h, px, py) {
  const vs = arr.map((x) => x.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi - lo < 10) { const mid = (hi + lo) / 2; lo = mid - 5; hi = mid + 5; }
  lo -= 2; hi += 2;
  const mid = w / 2, half = Math.max(5, w / 2 - px);
  const pts = arr.map((x, i, a) => {
    const k = a.length > 1 ? i / (a.length - 1) : 0.5;
    const yy = py + k * (h - py * 2);
    const xx = mid + (((x.v - lo) / (hi - lo)) - 0.5) * half * 2;
    return { x: xx, y: yy };
  });
  const last = pts[pts.length - 1];
  if (pts.length === 1) return { d: `M${last.x.toFixed(1)},${last.y.toFixed(1)}`, x: last.x, y: last.y };
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const c = pts[i], n = pts[i + 1];
    const mx = (c.x + n.x) / 2, my = (c.y + n.y) / 2;
    d += ` Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  d += ` L${last.x.toFixed(1)},${last.y.toFixed(1)}`;
  return { d, x: last.x, y: last.y };
}

let sbCplIx = 0;
let sbCplGuideUntil = 0;
let sbCplGuideArmed = false;
let sbCplGuideTimer = 0;
function sbCpCarouselPaint() {
  const card = $("#sb-cp-hr");
  if (!card) return;
  const pages = card.querySelectorAll(".sb-cpl-page");
  const dots = card.querySelectorAll(".sb-cpl-dots i");
  const guiding = Date.now() < sbCplGuideUntil;
  card.classList.toggle("guiding", guiding);
  if (guiding) {
    pages.forEach((p) => p.classList.remove("on"));
    dots.forEach((d) => d.classList.remove("on"));
    return;
  }
  pages.forEach((p, i) => p.classList.toggle("on", i === sbCplIx));
  dots.forEach((d, i) => d.classList.toggle("on", i === sbCplIx));
}
function sbCpCarouselTick() {
  const card = $("#sb-cp-hr");
  if (!card || card.hidden) return;
  if (Date.now() < sbCplGuideUntil) return;
  if (card.classList.contains("guiding")) {
    sbCplGuideUntil = 0;
    sbCplIx = 0;
    sbCpCarouselPaint();
    return;
  }
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  if (!page || page.dataset.cp !== "video") return;
  sbCplIx = (sbCplIx + 1) % 4;
  sbCpCarouselPaint();
}
setInterval(sbCpCarouselTick, 5200);

function sbCpFitRange() {
  const b = $("#sb-cpl-v-range");
  if (!b) return;
  const max = 12.5, min = 9.5;
  let size = max;
  b.style.fontSize = size + "px";
  for (let i = 0; i < 8 && b.scrollWidth > b.clientWidth && size > min; i++) {
    size -= 0.5;
    b.style.fontSize = size + "px";
  }
}

/* iPad 横屏底栏的心率胶囊：与设置 / 翻转共用同一套材质变量，
   只在车机画面真的出来、且 2 分钟内有真实样本时才出现。
   排版从左到右一口气读完：心率 · BPM · 区间 · 走势 · 本次范围。 */
function sbCpHeartBandPaint() {
  const band = $("#sb-cp-hband");
  if (!band) return;
  if (!sbCpHd()) { band.hidden = true; return; }
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  const s = sbState();
  // 人在别的轮播页时这条胶囊一律收掉，别把视频态残留的 hidden=false 留在屏幕上。
  if (s.page !== 6) { band.hidden = true; return; }
  const now = Date.now();
  const live = !!page && page.dataset.cp === "video";
  const list = (s.hr || []).filter((x) => now - x.t >= 0 && now - x.t < 60 * 1000);
  const last = list.length ? list[list.length - 1] : null;
  const fresh = !!last && now - last.t < 120 * 1000;
  if (!live || !fresh) { band.hidden = true; return; }
  const bpm = Math.round(last.v);
  const idx = sbHrZoneIdx(bpm);
  const z = SB_HR_ZONES[idx];
  band.style.setProperty("--sb-zone", z ? z.color : "#8e8e93");
  const b = $("#sb-hb-bpm"), zone = $("#sb-hb-zone"), path = $("#sb-hb-path"), range = $("#sb-hb-range");
  if (b) b.textContent = String(bpm);
  if (zone) zone.textContent = z ? z.name : "—";
  if (path) path.setAttribute("d", list.length > 1 ? sbHrPath(list.slice(-45), 240, 18, 2) : "");
  if (range) {
    const lo = Math.min.apply(null, list.map((x) => x.v));
    const hi = Math.max.apply(null, list.map((x) => x.v));
    range.textContent = `${Math.round(lo)}–${Math.round(hi)}`;
  }
  band.hidden = false;
}

function sbCpHeartPaint() {
  const card = $("#sb-cp-hr");
  if (!card) return;
  const nativeHasCard = !!(window.wkNativeCap && window.wkNativeCap.cpHeart);
  const page = document.querySelector('#sb .sb-p[data-p="6"]');
  const live = !!page && page.dataset.cp === "video" && !nativeHasCard;
  const s = sbState();
  const now = Date.now();
  const list = (s.hr || []).filter((x) => now - x.t >= 0 && now - x.t < 60 * 1000);
  const last = list.length ? list[list.length - 1] : null;
  const fresh = last && now - last.t < 90 * 1000;
  if (!live || !fresh) { card.hidden = true; return; }

  const vw = innerWidth, vh = innerHeight;
  const short = Math.min(vw, vh);
  let sw = short * 16 / 9;
  if (sw > Math.max(vw, vh)) sw = Math.max(vw, vh);
  const stageRight = (vw + sw) / 2;
  const band = vw - stageRight;
  if (band < 60) { card.hidden = true; return; }
  if (card.hidden) sbCplIx = 0;
  card.style.width = Math.round(band) + "px";
  card.hidden = false;
  if (sbCplGuideArmed) {
    sbCplGuideArmed = false;
    sbCplGuideUntil = now + 5000;
    clearTimeout(sbCplGuideTimer);
    sbCplGuideTimer = setTimeout(() => {
      sbCplGuideUntil = 0;
      const hr = $("#sb-cp-hr");
      if (hr) hr.classList.remove("guiding");
      sbCplIx = 0;
      sbCpCarouselPaint();
    }, 5000);
  }
  if (now >= sbCplGuideUntil) card.classList.remove("guiding");

  const bpm = Math.round(last.v);
  const idx = sbHrZoneIdx(bpm);
  const z = SB_HR_ZONES[idx];
  const inner = Math.round(band) - 16;
  const b = $("#sb-cph-bpm");
  if (b) {
    b.textContent = String(bpm);
    const size = inner < 54 ? 22 : (bpm >= 100 ? 22 : 26);
    b.style.fontSize = size + "px";
    b.style.lineHeight = (size + 1) + "px";
  }
  card.style.setProperty("--beat", Math.max(0.55, Math.min(1.3, 60 / Math.max(45, bpm))) + "s");

  const zv = $("#sb-cpl-v-zone"); if (zv) zv.textContent = z.name;
  const zu = $("#sb-cpl-u-zone"); if (zu) zu.textContent = "Z" + (idx + 1);

  const arr = list.slice(-22);
  const g = sbHrPathV(arr, 100, 100, 8, 4);
  const sc = $("#sb-cph-path"), area = $("#sb-cph-area"), endDot = $("#sb-cph-dot");
  if (sc) sc.setAttribute("d", g.d);
  if (area) area.setAttribute("d", g.d ? g.d + " L50,96 L50,4 Z" : "");
  if (endDot) { endDot.setAttribute("cx", g.x.toFixed(1)); endDot.setAttribute("cy", g.y.toFixed(1)); }

  const all = (s.hr || []).filter((x) => now - x.t >= 0 && now - x.t < 15 * 60 * 1000);
  const rng = $("#sb-cpl-v-range");
  if (rng) {
    rng.textContent = all.length >= 2
      ? Math.round(Math.min(...all.map((x) => x.v))) + "–" + Math.round(Math.max(...all.map((x) => x.v)))
      : "—";
  }
  const peak = $("#sb-cpl-v-peak"), avg = $("#sb-cpl-v-avg");
  if (peak) peak.textContent = all.length ? String(Math.round(Math.max(...all.map((x) => x.v)))) : "—";
  if (avg) avg.textContent = all.length ? String(Math.round(all.reduce((a, x) => a + x.v, 0) / all.length)) : "—";
  requestAnimationFrame(sbCpFitRange);
  sbCpCarouselPaint();
}
window.addEventListener("resize", () => { if (typeof sbCpHeartPaint === "function") sbCpHeartPaint(); });

/* 近 30 分钟的强度账：按分钟分桶取均值，再用最大心率的百分比判强度。
   WHO / Apple 的口径——中强度 1 分钟记 1 分钟，高强度 1 分钟记 2 分钟。
   这里只做「够不够、练了多久」的提示，不替用户下训练结论。 */
function sbHrStats(windowMs) {
  const s = sbState();
  const now = Date.now();
  const win = windowMs || 30 * 60 * 1000;
  const list = (s.hr || []).filter((x) => now - x.t <= win && now - x.t >= 0);
  if (!list.length) return null;
  const max = sbHrMax();
  const buckets = new Map();
  for (const x of list) {
    const k = Math.floor(x.t / 60000);
    const b = buckets.get(k) || { sum: 0, n: 0, peak: 0 };
    b.sum += x.v; b.n += 1; if (x.v > b.peak) b.peak = x.v;
    buckets.set(k, b);
  }
  let hard = 0, easy = 0;
  for (const b of buckets.values()) {
    const avg = b.sum / b.n;
    if (avg >= max * 0.8) hard += 2;
    else if (avg >= max * 0.6) easy += 1;
  }
  const peak = Math.max(...list.map((x) => x.v));
  const avg = list.reduce((a, x) => a + x.v, 0) / list.length;
  return { peak: Math.round(peak), avg: Math.round(avg), hard, easy, n: list.length };
}

function sbPaintHrStats() {
  const st = sbHrStats(30 * 60 * 1000);
  const pk = $("#sb-wo-peak"), av = $("#sb-wo-avg"), hd = $("#sb-wo-hard"), ez = $("#sb-wo-easy");
  const box = $("#sb-wo-stats");
  if (!pk) return;
  if (!st) {
    if (box) box.classList.add("idle");
    if (pk) pk.textContent = "—";
    if (av) av.textContent = "—";
    if (hd) hd.textContent = "—";
    if (ez) ez.textContent = "—";
    return;
  }
  if (box) box.classList.remove("idle");
  if (pk) pk.textContent = String(st.peak);
  if (av) av.textContent = String(st.avg);
  if (hd) hd.textContent = String(Math.round(st.hard));
  if (ez) ez.textContent = String(Math.round(st.easy));
}

function sbPaintHr() {
  const s = sbState();
  const now = Date.now();
  const list = (s.hr || []).filter((x) => now - x.t < 15 * 60 * 1000);
  const last = list.length ? list[list.length - 1] : null;
  const fresh = last && now - last.t < 120 * 1000;      // 小胶囊：两分钟内才算「在跳」
  const recent = last && now - last.t < 10 * 60 * 1000;  // 体能页：手表十分钟一条也算这一场的区间

  // 顶栏中间：心率数字 + 迷你曲线（90 秒没新样本就收起来，回到纯「待机 ›」）
  const th = $("#sb-hint-hr"), tb = $("#sb-hint-bpm"), tp = $("#sb-hint-path");
  if (th) {
    const lit = !!last && now - last.t < 90 * 1000;
    th.hidden = !lit;
    if (tb) tb.textContent = lit ? String(Math.round(last.v)) : "";
    if (tp) tp.setAttribute("d", lit ? sbHrPath(list.slice(-40), 120, 16, 2) : "");
    th.style.color = "";      // 颜色交给样式表（固定红，区间色只留在体能页）
  }

  // 今日盈亏页的小胶囊
  const box = $("#sb-hr");
  const path = $("#sb-hr-path");
  const bpmEl = $("#sb-hr-bpm");
  if (box) {
    box.classList.toggle("idle", !fresh);
    if (bpmEl) bpmEl.textContent = last ? String(Math.round(last.v)) : "—";
    if (path) path.setAttribute("d", list.length ? sbHrPath(list.slice(-60), 240, 28, 1) : "");
  }

  // 日历页左下：只要在跳就在，跟今日盈亏同款排布
  const cb = $("#sb-cal-hr"), cp = $("#sb-cal-hr-path"), cbp = $("#sb-cal-hr-bpm");
  if (cb) {
    cb.classList.toggle("idle", !fresh);
    if (cbp) cbp.textContent = last ? String(Math.round(last.v)) : "—";
    if (cp) cp.setAttribute("d", list.length ? sbHrPath(list.slice(-60), 240, 28, 2) : "");
  }

  // 体能训练页
  const wb = $("#sb-wo-bpm"), wz = $("#sb-wo-zone"), wp = $("#sb-wo-path");
  if (wb) wb.textContent = last ? String(Math.round(last.v)) : "—";
  if (wp) wp.setAttribute("d", list.length ? sbHrPath(list.slice(-60), 240, 56, 2) : "");
  const idx = last ? sbHrZoneIdx(last.v) : -1;
  if (wz) {
    const z = idx >= 0 ? SB_HR_ZONES[idx] : null;
    wz.textContent = z ? z.name : "未接入";
    wz.classList.toggle("stale", !!z && !recent);
    wz.style.color = z ? z.color : "";
    wz.style.borderColor = z ? z.color + "66" : "";
  }
  const zbox = $("#sb-wo-zones");
  if (zbox && !zbox.childElementCount) {
    zbox.innerHTML = SB_HR_ZONES.map((z) => `<i style="color:${z.color}"></i>`).join("");
  }
  if (zbox) {
    [...zbox.children].forEach((el, i) => el.classList.toggle("on", i === idx && !!recent));
  }
  s.hrZone = idx >= 0 && recent ? idx : -1;
  sbPaintHrStats();
  sbCpHeartPaint();
  sbCpHeartBandPaint();
}

function sbPaintWorkout() {
  const s = sbState();
  const run = s.work && s.work.focus && s.work.focus.run;
  const stepEl = $("#sb-wo-step"), timeEl = $("#sb-wo-time"), subEl = $("#sb-wo-sub"), noteEl = $("#sb-wo-note");
  const card = $("#sb .sb-wo-l");
  let info = null;
  if (run && run.status === "running" && typeof focusStepInfo === "function") {
    try { info = focusStepInfo(run); } catch (e) { info = null; }
  }
  if (card) card.classList.toggle("idle", !info);
  if (!info) {
    if (stepEl) stepEl.textContent = "没有进行中的训练";
    if (timeEl) timeEl.textContent = "—";
    if (subEl) subEl.textContent = "待机";
    if (noteEl) noteEl.textContent = "去工作台开一场专注，这里会跟着走";
  } else {
    const left = Math.max(0, info.endMs - (typeof wkNowMs === "function" ? wkNowMs() : Date.now()));
    const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
    if (timeEl) timeEl.textContent = s.still ? "–:–" : `${mm}:${sbPad(ss)}`;
    if (subEl) subEl.textContent = "剩余";
    if (stepEl) stepEl.textContent = `第 ${info.idx + 1}/${info.total} 步 · ${(info.step && info.step.title) || "专注"}`;
    if (noteEl) {
      const z = s.hrZone;
      noteEl.textContent = z >= 0 ? SB_HR_ZONES[z].tip : "心率还没接上，先按步走";
    }
  }
  // 区间条上的颜色也在提示「现在算有氧还是无氧」
  const z = s.hrZone;
  const zonePill = $("#sb-wo-zone");
  if (zonePill && z >= 0 && info) zonePill.title = SB_HR_ZONES[z].tip;
}

/* ---------- 健康指标（壳把 HealthKit 的今日汇总推上来） ----------
   只显示真实数值；某个字段没拿到就不出现，不拿 0 冒充。 */
var SB_HEALTH_CELLS = [
  { k: "active_energy", label: "活动", unit: "kcal", round: 0 },
  { k: "steps", label: "步数", unit: "", round: 0 },
  { k: "distance", label: "距离", unit: "km", round: 2 },
  { k: "exercise_min", label: "运动", unit: "分", round: 0 },
  { k: "stand_hours", label: "站立", unit: "时", round: 0 },
];

function sbHealthSnapshot(o) {
  const s = sbState();
  if (!o || typeof o !== "object") return;
  const m = o.metrics && typeof o.metrics === "object" ? o.metrics : o;
  s.health = Object.assign({}, s.health || {}, m);
  s.healthAt = Date.now();
  if (o.max_bpm) s.hrMax = Number(o.max_bpm);
  sbPaintHealth();
  // 推一份到服务端，换设备/重开页面也能看到同一组数
  try {
    api("health", { method: "POST", idempotent: true, body: { metrics: s.health, max_bpm: sbHrMax() } }, 8000).catch(() => {});
  } catch (e) {}
}

function sbHealthState(o) {
  const s = sbState();
  s.healthState = o || {};
  sbPaintHealth();
}

function sbPaintHealth() {
  const s = sbState();
  const box = $("#sb-wo-metrics");
  if (!box) return;
  const h = s.health || {};
  const cells = SB_HEALTH_CELLS.filter((c) => h[c.k] !== undefined && h[c.k] !== null && isFinite(Number(h[c.k])));
  // 2026-11-29 性能：值没变就不重建 DOM（原来一秒一次整块 innerHTML，等于每秒重新解析一遍 HTML）
  const sig = cells.map((c) => c.k + ":" + Number(h[c.k]).toFixed(2)).join("|");
  if (sig !== sbPaintHealth._sig) {
    sbPaintHealth._sig = sig;
    box.innerHTML = cells.map((c) => {
      const v = Number(h[c.k]);
      const txt = c.round === 0 ? String(Math.round(v)) : v.toFixed(c.round);
      return `<div><b>${txt}</b><span>${c.label}${c.unit ? " " + c.unit : ""}</span></div>`;
    }).join("");
  }
  box.classList.toggle("on", cells.length > 0);

  const st = s.healthState || {};
  const note = $("#sb-wo-note");
  if (note && (!s.hr || !s.hr.length)) {
    if (st.error) note.textContent = st.error;
    else if (st.ok === false) note.textContent = "还没收到心率 · 更多 → 心率接入";
  }
}

/* 给壳/外部一个稳定入口，命名沿用 sb 前缀 */
window.sbBattery = sbBattery;
window.sbHrSample = sbHrSample;
window.sbHealthSnapshot = sbHealthSnapshot;
window.sbHealthState = sbHealthState;

/* ---------- 另外三页的关键信息（班次 / 待办 / 专注 / 提醒） ---------- */
/* shiftInfo() 读的是全局 state.work；待机自己拉的那份在 s.work，借用时临时换一下再换回来 */
function sbShiftInfo(day) {
  const s = sbState();
  if (!s.work || typeof shiftInfo !== "function") return null;
  const save = state.work;
  state.work = s.work;
  try { return shiftInfo(day); } catch (e) { return null; } finally { state.work = save; }
}

function sbTodayStats() {
  const s = sbState();
  const day = sbNow().day;
  const wk = s.work || {};
  const tasks = (wk.tasks || []).filter((t) => String(t.due_at || "").slice(0, 10) === day);
  const open = tasks.filter((t) => !t.done);
  const run = (wk.focus && wk.focus.run) || null;
  const running = run && run.status === "running";
  const steps = running ? (run.snapshot || []) : [];
  const shift = sbShiftInfo(day);
  return {
    openN: open.length,
    shiftTxt: !shift ? "" : (shift.type
      ? `${shift.type.name} ${String(shift.type.start || "").slice(0, 5)}–${String(shift.type.end || "").slice(0, 5)}`
      : (shift.rest ? "休息" : "未排班")),
    shiftShort: shift && shift.type ? `${shift.type.name} ${String(shift.type.start || "").slice(0, 5)}` : (shift && shift.rest ? "休息" : ""),
    focusTxt: running ? `${Number(run.step_idx) + 1}/${steps.length || 0}` : "",
    alert: (sbState().dash ? Number(sbState().dash.alert_unread) || 0 : null),
  };
}

function sbPaintMeta() {
  const st = sbTodayStats();
  const box = $("#sb-cal-meta");
  if (box) {
    const rows = [];
    if (st.shiftTxt) rows.push(`<div data-sb-peek="shift">班次 <b>${esc(st.shiftTxt)}</b></div>`);
    rows.push(`<div data-sb-peek="${st.focusTxt ? "focus" : "work"}">待办 <b>${st.openN ? st.openN + " 项" : "没有"}</b>${st.focusTxt ? ` · 专注 <b>第 ${st.focusTxt} 步</b>` : ""}</div>`);
    rows.push(st.alert === null ? `<div>提醒 <b>—</b></div>`
      : `<div data-sb-peek="alerts">提醒 <b>${st.alert ? st.alert + " 条未读" : "没有未读"}</b></div>`);
    box.innerHTML = rows.join("");
  }
  const cm = $("#sb-c-meta");
  if (cm) {
    const hold = (sbState().dash && sbState().dash.hold) || null;
    const today = hold ? sbNum(hold.today) : null;
    const alertTxt = st.alert ? `提醒 ${st.alert}` : "无提醒";
    const alertBit = `<span data-sb-peek="alerts">${alertTxt}</span>`;
    cm.innerHTML = hold
      ? `<span data-sb-peek="hold" class="${today === null ? "" : today > 0 ? "up" : today < 0 ? "down" : ""}">今日 ${sbFmtSigned(today)}</span> · ${alertBit}`
      : `<span data-sb-peek="work">${esc(st.openN + " 项待办")}</span> · ${alertBit}`;
  }
  const df = $("#sb-duo-f");
  if (df) {
    df.dataset.sbPeek = "shift";
    df.textContent = [st.shiftTxt, st.alert === null ? "" : (st.alert ? `${st.alert} 条提醒` : "没有未读提醒")]
      .filter(Boolean).join(" · ");
  }
}

/* 待机第 5 页：镜像系统「音乐」的横屏播放器 */
function sbMuPaint() {
  const title = $("#sb-mu-title");
  if (!title) return;
  const m = (typeof muState === "function" ? muState() : {}) || {};
  const key = (typeof muKey === "function") ? muKey(m) : "";
  const art = $("#sb-mu-art");
  const a = state.musicArt;
  const url = a && a.url && a.key === key ? a.url : "";
  if (art) {
    if (url) {
      if (art.dataset.u !== url) { art.style.backgroundImage = `url("${url}")`; art.dataset.u = url; }
      art.classList.add("on");
    } else if (art.classList.contains("on")) {
      art.style.backgroundImage = ""; art.dataset.u = ""; art.classList.remove("on");
    }
  }
  // 壳没拿到 artwork（云端曲目经常是 nil）就自己按歌名+艺人抓一张，抓不到也隔 20 秒再试
  if (!url && m.title && typeof muFetchCover === "function") muFetchCover(m);
  // 分栏封面等这张图：地址一到就重新采点
  if (typeof SB_CV !== "undefined" && SB_CV.on && SB_LYR.open && url && url !== SB_CV.url) sbCvSync();
  if (typeof sbAmbSync === "function" && url !== SB_AMB.url) sbAmbSync(url);

  // 记录「最近在听」，播放列表就是它
  if (key && m.title) {
    if (SB_MUP.lastK !== key) { SB_MUP.lastK = key; sbMuHistPush(m, url); }
    if (url && SB_MUP.artK !== key) { SB_MUP.artK = key; sbMuHistArt(key, url); }
  }

  title.textContent = m.title || "未在播放";
  const ar = $("#sb-mu-artist");
  if (ar) ar.textContent = m.title ? [m.artist, m.album].filter(Boolean).join(" · ") : (m.auth === "denied" ? "媒体库权限被拒绝" : "在系统「音乐」里放一首");

  const dur = Number(m.dur) || 0, cur = Number(m.elapsed) || 0;
  const fill = $("#sb-mu-fill");
  if (fill) fill.style.width = dur > 0 ? Math.min(100, (cur / dur) * 100) + "%" : "0%";
  const el = $("#sb-mu-el"), du = $("#sb-mu-du"), tog = $("#sb-mu-toggle");
  if (el) el.textContent = muFmt(cur);
  if (du) du.textContent = muFmt(dur);
  if (tog && tog.dataset.st !== (m.state || "")) {
    tog.dataset.st = m.state || "";
    tog.innerHTML = m.state === "playing" ? MU_ICON.pause : MU_ICON.play;
  }

}

/* ---------- 整屏歌词：复用待机展开层的壳（.sheet-body / .sheet-head） ---------- */
/* 播放进度：壳每秒推一次 elapsed，两次推送之间用 muClockNow() 在本机连续外推，
   换句落在时间轴上的那一帧，而不是「下一次整秒才换」。 */
function sbLyrClock() {
  if (typeof muClockNow === "function") return muClockNow();
  const m = (typeof muState === "function" ? muState() : {}) || {};
  return Number(m.elapsed) || 0;
}

/* 当前句落点：视线上方一点，上面留一句、下面露一句（和手册的 44% 一致） */
function sbLyrAnchor(list, p) {
  if (!list || !p) return 0;
  const focus = list.clientHeight * 0.44;
  const max = Math.max(0, list.scrollHeight - list.clientHeight);
  return Math.max(0, Math.min(max, p.offsetTop - focus + p.offsetHeight / 2));
}

/* 每帧：换句只改类和目标，滚动按真实帧时长跟过去，
   没有「停三秒、动半秒」的顿挫，整列一直在走。 */
/* 歌词跟手：不再常驻 60fps 的 JS 循环。现在只在每秒一次的 tick 里算一次当前行，
   行一动就把新的 scrollTop 交给 CSS 的 scroll-behavior:smooth 去滑——
   滚动动画在合成层完成，主线程不再每帧读写 scrollTop。 */
function sbLyrFrame() {
  const list = $("#sb-mlyr-list");
  if (!SB_LYR.open || !list) return;
  const entries = (state.lyric && state.lyric.entries) || [];
  if (!entries.length || !SB_LYR.rendered) return;
  if (performance.now() < SB_LYR.holdUntil) return;      // 手指刚在这块上滑过，先不接管

  const t = sbLyrClock();
  let idx = -1;
  for (let i = 0; i < entries.length; i++) { if (entries[i].t <= t + 0.02) idx = i; else break; }
  const ps = list.children;
  if (idx !== SB_LYR.idx) {
    SB_LYR.idx = idx;
    for (let i = 0; i < ps.length; i++) {
      if (!ps[i].dataset || ps[i].dataset.t == null) continue;
      ps[i].classList.toggle("on", i === idx);
      ps[i].classList.toggle("past", idx >= 0 && i < idx);
    }
  }

  const target = (idx >= 0 && ps[idx] && ps[idx].dataset.t != null) ? sbLyrAnchor(list, ps[idx]) : 0;
  if (Math.abs((list.scrollTop || 0) - target) < 1) return;
  list.scrollTop = target;
  SB_LYR.y = target;
}

/* 首屏 / 换歌：直接落位，不从顶上滚下来 */
function sbLyrSeed() {
  const list = $("#sb-mlyr-list");
  if (!list) return;
  const entries = (state.lyric && state.lyric.entries) || [];
  const ps = list.children;
  if (!entries.length || !ps.length) return;
  const t = sbLyrClock();
  let idx = -1;
  for (let i = 0; i < entries.length; i++) { if (entries[i].t <= t + 0.02) idx = i; else break; }
  SB_LYR.idx = idx;
  for (let i = 0; i < ps.length; i++) {
    if (!ps[i].dataset || ps[i].dataset.t == null) continue;
    ps[i].classList.toggle("on", i === idx);
    ps[i].classList.toggle("past", idx >= 0 && i < idx);
  }
  SB_LYR.y = (idx >= 0 && ps[idx]) ? sbLyrAnchor(list, ps[idx]) : 0;
  // 一句一行的高度：手动翻远之后归位用它对量「是不是翻出去太多」。
  const a = ps[0], b2 = ps[1];
  SB_LYR.pitch = (a && b2 && b2.offsetTop > a.offsetTop) ? b2.offsetTop - a.offsetTop : 40;
  SB_LYR.lastAt = 0; SB_LYR.holdUntil = 0;
  list.scrollTop = SB_LYR.y;
}
/* ---------- 整屏歌词：封面分栏（照着苹果音乐的做法：模糊底色 + 清晰封面） ----------
   底色是同一张封面放大到溢出、重度高斯模糊，26 秒缓慢推拉；
   封面本身清晰，只有很轻的呼吸和按住时的倾斜，不再做粒子。 */
var SB_CV = { on: false, url: "", src: "" };

function sbCvEnabled() {
  try { return localStorage.getItem("sbLyrSplit") === "1"; } catch (e) { return false; }
}

function sbCvApply(on, silent) {
  const el = $("#sb-mlyr");
  if (!el) return;
  SB_CV.on = !!on;
  el.classList.toggle("split", SB_CV.on);
  const btn = $("#sb-mlyr-side");
  if (btn) btn.setAttribute("aria-pressed", SB_CV.on ? "true" : "false");
  if (!silent) { try { localStorage.setItem("sbLyrSplit", SB_CV.on ? "1" : "0"); } catch (e) {} }
  if (SB_CV.on) { if (SB_LYR.open) sbCvMount(); }
  // 列宽变了，行高和换行都跟着变：把当前句重新落位
  if (SB_LYR.open) setTimeout(() => { SB_LYR.idx = -2; SB_LYR.holdUntil = 0; sbLyrSeed(); }, 340);
}

function sbCvMount() {
  if (!SB_CV.on || !SB_LYR.open) return;
  sbCvSync();
}

/* 封面地址先问 state，没有就顺手催一次接口；拿到就同时喂给卡片和底色 */
function sbCvSync(force) {
  const m = (typeof muState === "function" ? muState() : {}) || {};
  const a = state.musicArt;
  const key = (typeof muKey === "function" ? muKey(m) : "");
  const url = a && a.url && a.key === key ? a.url : "";
  if (!url) {
    if (m.title && typeof muFetchCover === "function") muFetchCover(m);
    if (SB_CV.url) { SB_CV.url = ""; SB_CV.src = ""; const l = $("#sb-mlyr"); if (l) l.classList.remove("has-art"); }
    return;
  }
  if (!force && url && url === SB_CV.url) {
    // 退出歌词层会把 has-art 摘掉（占位 ♪ 回位）。再进来时地址没变会走到这里，
    // 以前直接 return，class 就永远补不回来——表现为「第一次有封面，退出去再进只剩 ♪」。
    // 图已解码就直接挂上；src 还没落过就重设一次，等 onload 自己挂。
    const l0 = $("#sb-mlyr"), a0 = $("#sb-mlyr-art");
    if (l0 && a0) {
      if (a0.getAttribute("src") !== SB_CV.src) { a0.src = SB_CV.src; }
      else if (a0.complete && a0.naturalWidth > 0) { l0.classList.add("has-art"); }
    }
    return;
  }
  // 图床带防盗链、也没有 CORS 头：统一走同源代理，顺带吃到本地缓存
  const src = !url ? ""
    : (/^http/i.test(url) && url.indexOf(location.origin) !== 0)
      ? API + "/cover_img?url=" + encodeURIComponent(url) : url;
  if (!src) return;
  SB_CV.url = url; SB_CV.src = src;
  const lyr = $("#sb-mlyr"), art = $("#sb-mlyr-art");
  if (lyr) lyr.classList.remove("has-art");
  for (const el of [art]) {
    if (!el) continue;
    el.onload = () => { if (SB_CV.src === el.getAttribute("src") || el.src === src) { const l = $("#sb-mlyr"); if (l) l.classList.add("has-art"); } };
    el.onerror = () => { const l = $("#sb-mlyr"); if (l) l.classList.remove("has-art"); };
    el.src = src;
  }
}

/* ---------- 待机全局氛围：正在播的封面重模糊铺一层，当作所有页面的底色 ----------
   取色再画渐变会露出球形的边，不如直接把封面糊掉：颜色天然是这张唱片的，也没有形状。
   图仍然走同源代理；没有封面就整层关掉，回原来的纯底。 */
var SB_AMB = { url: "", on: false };

function sbAmbSync(url) {
  const u = url || "";
  const el = $("#sb"), img = $("#sb-amb-img");
  if (u === SB_AMB.url) return;
  SB_AMB.url = u;
  if (!u || !img) {
    SB_AMB.on = false;
    if (el) { el.classList.remove("sb-amb-on"); el.style.removeProperty("--sb-amb-img"); }
    return;
  }
  // 氛围层要的是「一片糊开的颜色」，不需要细节：让服务器缩到 240 宽再模糊 12px，
  // 手机只负责把这张小图放大铺满。以前是 52–136px 的全屏实时模糊，每帧都在烧 GPU。
  const src = (/^http/i.test(u) && u.indexOf(location.origin) !== 0)
    ? API + "/cover_img?url=" + encodeURIComponent(u) + "&w=240&b=12" : u;
  img.onload = () => {
    if (SB_AMB.url !== u) return;
    SB_AMB.on = true;
    const box = $("#sb");
    if (box) {
      box.classList.add("sb-amb-on");
      // 把同一张封面交给 CSS：整屏弹层（设置/持仓/待处理/音乐列表）用它铺一层同款氛围
      box.style.setProperty("--sb-amb-img", 'url("' + new URL(src, location.href).href + '")');
    }
  };
  img.onerror = () => {
    SB_AMB.on = false;
    const box = $("#sb");
    if (box) { box.classList.remove("sb-amb-on"); box.style.removeProperty("--sb-amb-img"); }
  };
  img.src = src;
}

/* 手指压在封面上：卡片朝触点方向很轻地倾一下（≤3°），抬手回弹 */
function sbCvTilt(e, fast) {
  const card = $("#sb-mlyr-card"), art = $("#sb-mlyr-art");
  if (!card || !art) return;
  if (!e) {
    card.classList.remove("sb-tilt-fast");
    card.style.setProperty("--rx", "0deg");
    card.style.setProperty("--ry", "0deg");
    return;
  }
  if (fast) card.classList.add("sb-tilt-fast");
  const r = art.getBoundingClientRect();
  const nx = ((e.clientX - r.left) / (r.width || 1) - 0.5) * 2;
  const ny = ((e.clientY - r.top) / (r.height || 1) - 0.5) * 2;
  card.style.setProperty("--rx", (-ny * 2.4).toFixed(2) + "deg");
  card.style.setProperty("--ry", (nx * 3.2).toFixed(2) + "deg");
}

if (document.readyState === "complete") setTimeout(sbAutoRestore, 0);
else window.addEventListener("load", () => setTimeout(sbAutoRestore, 0));

var SB_LYR = { open: false, key: "", idx: -2, rendered: false, raf: 0,
               y: 0, pitch: 40, holdUntil: 0, lastAt: 0 };

function sbLyrOpen() {
  const m = (typeof muState === "function" ? muState() : {}) || {};
  const el = $("#sb-mlyr");
  // 第一次点开时镜像可能还没开（state.music 是空的）：先要一路 1Hz 推送再开层，
  // 否则首开只剩一层空壳，只能退出去再点第二次。
  if (typeof muSend === "function") { try { muSend("start"); } catch (e) {} sbState().muOn = true; }
  if (!el || SB_LYR.open) return;
  SB_LYR.open = true; SB_LYR.key = ""; SB_LYR.idx = -2; SB_LYR.rendered = false;
  if (typeof sbMuSync === "function") { try { sbMuSync(); } catch (e) {} }
  SB_LYR.y = 0; SB_LYR.lastAt = 0; SB_LYR.holdUntil = 0;
  const t = $("#sb-mlyr-t");
  if (t) t.textContent = m.title;
  el.classList.remove("hidden");
  // 歌词层是透明的（底交给氛围层），下面的页面和顶部 chrome 先让开，不然标题会透出来
  const root = $("#sb");
  if (root) root.classList.add("sb-lyr-on");
  // 必须先把层显示出来再算滚动：隐藏时 clientHeight 是 0，居中会算成「贴顶」
  requestAnimationFrame(() => {
    el.classList.add("on");
    requestAnimationFrame(() => {
      sbLyrPaint(true);
      // 上次开着分栏就直接恢复，不用每次手动再点一下
      if (sbCvEnabled()) sbCvApply(true, true);
    });
  });
}

function sbLyrClose(silent) {
  const el = $("#sb-mlyr");
  if (!el) return;
  // 不摘 has-art：层收起时带过渡，摘了会露出占位 ♪ 一帧；换歌无封面由 sbCvSync 的 !url 分支清。
  SB_LYR.open = false;
  if (typeof sbMuSync === "function") { try { sbMuSync(); } catch (e) {} }
  el.classList.remove("on");
  const root = $("#sb");
  if (root) root.classList.remove("sb-lyr-on");
  SB_LYR.idx = -2; SB_LYR.key = ""; SB_LYR.rendered = false;
  if (silent) el.classList.add("hidden");
  else setTimeout(() => { if (!SB_LYR.open) el.classList.add("hidden"); }, 180);
}

function sbLyrPaint(force) {
  if (!SB_LYR.open) return;
  const list = $("#sb-mlyr-list");
  if (!list) return;
  const m = (typeof muState === "function" ? muState() : {}) || {};
  const key = (typeof muKey === "function") ? muKey(m) : "";
  const ly = state.lyric;
  if (force || SB_LYR.key !== key || !SB_LYR.rendered) {
    SB_LYR.key = key;
    SB_LYR.rendered = false;
    if (!ly || ly.key !== key) {
      list.innerHTML = `<p class="sb-mlyr-empty">${m.title ? "歌词还没取到" : "还没在播"}</p>`;
      if (m.title && typeof muFetchLyric === "function") muFetchLyric(m);
      return;
    }
    if (!ly.entries || !ly.entries.length) {
      list.innerHTML = `<p class="sb-mlyr-empty">${esc(ly.msg || "这首没取到歌词")}</p>`;
      return;
    }
    SB_LYR.rendered = true;
    // 单层文字：LRC 只有整行时间戳，做不出真的逐字高亮，
    // 所以不铺那层从左往右扫的白字（看着像拿白条把上一句盖掉），只留整行点亮。
    list.innerHTML = ly.entries.slice(0, 400)
      .map((e) => '<p data-t="' + e.t + '"><span>' + esc(e.s) + "</span></p>").join("");
    sbLyrSeed();
  }
  // 结构建好后由 tick 每秒推进一次（sbLyrFrame 只算一次，不自己排帧）
  sbLyrFrame();
}



/* ---------- 播放列表 / 搜索专辑 ----------
   自签包没有 MusicKit 能力，所以「搜到就点播」不能自己来。这里的做法是：
   搜索走 Apple 的公开目录接口（iTunes Search，就是 Apple Music 的库），
   点结果把 music.apple.com 的地址交给壳 UIApplication.open 打开系统「音乐」，
   播起来之后待机这页继续镜像它 —— 声音始终是 Apple Music 在放。 */
var SB_MUP = { open: false, tab: "list", rows: [], term: "", busy: false, lastK: "", artK: "" };
var SB_LIB = { playlists: [], songs: [], auth: "", at: 0, songsAt: 0 };
var SB_MUP = { open: false, tab: "list", rows: [], term: "", busy: false, lastK: "", artK: "",
               cur: null, curName: "", tracks: [], tracksLoading: false };

window.sbMusicTracks = function (d) {
  SB_MUP.tracks = (d && d.tracks) || [];
  if (d && d.name) SB_MUP.curName = d.name;
  SB_MUP.tracksLoading = false;
  if (SB_MUP.open && SB_MUP.cur) sbMuPanePaint();
};

/* 壳把「音乐」资料库读上来（MPMediaQuery，只能看到这台设备上已有的内容） */
window.sbMusicLib = function (d) {
  SB_LIB.playlists = (d && d.playlists) || [];
  SB_LIB.auth = (d && d.auth) || "";
  SB_LIB.at = Date.now();
  if (SB_MUP.open) sbMuPanePaint();
};
window.sbMusicSongs = function (d) {
  SB_LIB.songs = (d && d.songs) || [];
  SB_LIB.auth = (d && d.auth) || SB_LIB.auth;
  SB_LIB.songsAt = Date.now();
  if (SB_MUP.open) sbMuPanePaint();
};
function sbMuWant(tab) {
  if (typeof muSend !== "function") return;
  if (tab === "list" && sbMuWantLib()) muSend("lib");
  if (tab === "songs" && sbMuWantSongs()) muSend("songs");
}
function sbMuWantLib() { return !SB_LIB.at || Date.now() - SB_LIB.at > 90e3; }
function sbMuWantSongs() { return !SB_LIB.songsAt || Date.now() - SB_LIB.songsAt > 90e3; }

function sbOpenUrl(u) {
  if (!u) return;
  try {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.wkNative;
    if (h) { h.postMessage({ cmd: "open", url: u }); return; }
  } catch (e) {}
  try { window.open(u, "_blank"); } catch (e) {}
}

function sbMuHistGet() {
  try { return JSON.parse(localStorage.getItem("sbMuHist") || "[]") || []; } catch (e) { return []; }
}
function sbMuHistSave(a) {
  try { localStorage.setItem("sbMuHist", JSON.stringify(a.slice(0, 30))); } catch (e) {}
}
function sbMuHistPush(m, art) {
  const key = (typeof muKey === "function") ? muKey(m) : "";
  if (!key || !m.title) return;
  const arr = sbMuHistGet();
  const i = arr.findIndex((x) => x.key === key);
  const old = i >= 0 ? arr.splice(i, 1)[0] : {};
  arr.unshift({ key: key, title: m.title, artist: m.artist || "", album: m.album || "",
                dur: Number(m.dur) || 0, art: art || old.art || "", at: Date.now() });
  sbMuHistSave(arr);
}
function sbMuHistArt(key, art) {
  if (!art) return;
  const arr = sbMuHistGet();
  const i = arr.findIndex((x) => x.key === key);
  if (i >= 0 && arr[i].art !== art) { arr[i].art = art; sbMuHistSave(arr); }
}

function sbMuPaneOpen(tab) {
  const el = $("#sb-mup");
  if (!el) return;
  SB_MUP.open = true;
  SB_MUP.tab = (tab === "search" || tab === "songs") ? tab : "list";
  SB_MUP.rows = [];
  SB_MUP.cur = null; SB_MUP.curName = ""; SB_MUP.tracks = []; SB_MUP.tracksLoading = false;
  el.classList.remove("hidden");
  sbMuWant(SB_MUP.tab);
  requestAnimationFrame(() => { el.classList.add("on"); sbMuPanePaint(); });
}

function sbMuPaneClose(silent) {
  const el = $("#sb-mup");
  if (!el) return;
  SB_MUP.open = false;
  el.classList.remove("on");
  const q = $("#sb-mup-qin");
  if (q) { try { q.blur(); } catch (e) {} }
  if (silent) el.classList.add("hidden");
  else setTimeout(() => { if (!SB_MUP.open) el.classList.add("hidden"); }, 180);
}

function sbMuRow(it, kind) {
  let name = "", sub = "", att = "";
  if (kind === "playlist") {
    name = it.name || "";
    sub = `${it.count || 0} 首` + (it.count ? "" : "");
    att = `data-pl="${esc(it.id)}"`;
  } else if (kind === "hist") {
    name = it.title || "";
    sub = [it.artist, it.album].filter(Boolean).join(" · ") || "最近在听";
    att = `data-hist="${esc(it.key)}"`;
  } else if (kind === "song") {
    name = it.title || "";
    sub = [it.artist, it.album].filter(Boolean).join(" · ") || "资料库";
    att = `data-song="${esc(it.id)}"`;
  } else if (kind === "track") {
    name = it.title || "";
    sub = [it.artist, it.album].filter(Boolean).join(" · ") || "资料库";
    att = `data-track="${esc(it.id)}"`;
  } else {
    name = it.name || "";
    sub = [it.artist, it.year].filter(Boolean).join(" · ") || "Apple Music";
    att = `data-url="${esc(it.url)}"`;
  }
  const art = it.art || "";
  const cls = art ? "sb-mup-art on" : "sb-mup-art";
  const bg = art ? ` style="background-image:url('${art}')"` : "";
  // 壳里没给封面（云端曲目常为 nil）就记下歌名/艺人/时长，由 sbMuArtFill 走 cover 接口补
  const artq = art ? "" : ` data-artq="${esc(sbArtKeyOf(it))}"`;
  return `<button type="button" class="sb-mup-row" ${att}${artq}>`
    + `<span class="${cls}"${bg}></span>`
    + `<span class="sb-mup-txt"><b>${esc(name)}</b><i>${esc(sub)}</i></span>`
    + `<span class="sb-mup-go">›</span></button>`;
}

/* ---------- 曲目封面补齐 ----------
   壳里的 playlistItems 只给歌名/艺人，云端曲目 artwork 常为 nil，于是这一级全是 ♪ 占位。
   这里复用播放页那支 cover 接口（title+artist+dur 查封面），按行懒加载、并发 3，
   命中就写进 localStorage 缓存，下次直接秒出；查不到就保持占位，不反复打接口。 */
const SB_ART_CK = "sbArtCacheV1";
const SB_ART_MAX = 240;

function sbArtKeyOf(it) {
  return [it.title || it.name || "", it.artist || "", Math.round(Number(it.dur) || 0)].join("|");
}
function sbArtCacheRead() {
  try { return JSON.parse(localStorage.getItem(SB_ART_CK) || "{}"); } catch (e) { return {}; }
}
function sbArtCacheWrite(k, url) {
  const c = sbArtCacheRead();
  c[k] = url;
  const ks = Object.keys(c);
  while (ks.length > SB_ART_MAX) delete c[ks.shift()];
  try { localStorage.setItem(SB_ART_CK, JSON.stringify(c)); } catch (e) {}
}
/* 44u 的格子最多 132px@3x：把服务端给的 500 大图换成 150 的小图，
   QQ 那套是 T002R500x500M… → T002R150x150M…，iTunes 是 …/100x100bb.jpg → 150x150bb.jpg */
function sbArtThumb(url) {
  return String(url)
    .replace(/R\d+x\d+M/, "R150x150M")
    .replace(/\/\d+x\d+bb\.jpg/, "/150x150bb.jpg");
}
function sbArtApply(row, url) {
  const box = row.querySelector(".sb-mup-art");
  if (!box) return;
  box.style.backgroundImage = `url("${sbArtThumb(url)}")`;
  box.style.backgroundSize = "cover";        // 行内只覆盖图片源，尺寸/位置显式补上，免得被 shorthand 重置
  box.style.backgroundPosition = "center";
  box.classList.add("on");
  row.removeAttribute("data-artq");
}
function sbMuArtFill() {
  const rows = [...document.querySelectorAll("#sb-mup-rows .sb-mup-row[data-artq]")];
  if (!rows.length) return;
  const cache = sbArtCacheRead();
  let idx = 0;
  const next = () => {
    if (idx >= rows.length) return;
    const row = rows[idx++];
    const key = row.getAttribute("data-artq") || "";
    if (!key) return;
    if (cache[key]) { sbArtApply(row, cache[key]); return next(); }
    const [title, artist, dur] = key.split("|");
    if (!title) { row.removeAttribute("data-artq"); return next(); }
    api(`cover?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}&dur=${dur || 0}`,
        { noRetry: true }, 9000)
      .then((d) => {
        if (d && d.ok && d.url) { sbArtCacheWrite(key, d.url); sbArtApply(row, d.url); }
        else row.removeAttribute("data-artq");
      })
      .catch(() => row.removeAttribute("data-artq"))
      .then(() => setTimeout(next, 120));
  };
  for (let i = 0; i < 3; i++) setTimeout(next, i * 60);
}

function sbMuPanePaint() {
  const el = $("#sb-mup");
  if (!el) return;
  const t = $("#sb-mup-t");
  const inList = !!SB_MUP.cur;
  if (t) t.textContent = inList ? (SB_MUP.curName || "播放列表") : "音乐";
  const tabs = el.querySelector(".sb-mup-tabs");
  if (tabs) tabs.classList.toggle("hidden", inList);
  const back = $("#sb-mup-back");
  if (back) back.classList.toggle("hidden", !inList);
  el.querySelectorAll("[data-mutab]").forEach((b) => b.classList.toggle("on", b.dataset.mutab === SB_MUP.tab));
  const q = $("#sb-mup-q");
  if (q) q.classList.toggle("hidden", inList || SB_MUP.tab !== "search");
  const rows = $("#sb-mup-rows");
  if (!rows) return;

  if (inList) {
    if (SB_MUP.tracksLoading) { rows.innerHTML = `<p class="sb-mup-empty">正在读这个列表…</p>`; return; }
    if (!SB_MUP.tracks.length) { rows.innerHTML = `<p class="sb-mup-empty">这个列表里没有可播放的曲目。</p>`; return; }
    rows.innerHTML = SB_MUP.tracks.map((x) => sbMuRow(x, "track")).join("");
    return;
  }

  if (SB_MUP.tab === "list") {
    if (!SB_LIB.playlists.length) {
      const hist = sbMuHistGet();
      const note = SB_LIB.at
        ? "「音乐」资料库没读出播放列表。<br>这里只能看到已下载或已同步到这台设备的内容；纯云端的列表要在「音乐」App 里先下载一首。"
        : "正在读「音乐」资料库…";
      rows.innerHTML = `<p class="sb-mup-empty">${note}</p>`
        + (hist.length ? `<p class="sb-mup-sub">最近在听</p>` + hist.map((x) => sbMuRow(x, "hist")).join("") : "");
      return;
    }
    rows.innerHTML = SB_LIB.playlists.map((x) => sbMuRow(x, "playlist")).join("");
    return;
  }

  if (SB_MUP.tab === "songs") {
    if (!SB_LIB.songs.length) {
      rows.innerHTML = `<p class="sb-mup-empty">${SB_LIB.songsAt ? "资料库里没有歌（只统计已同步到这台设备的）。" : "正在读「音乐」资料库…"}</p>`;
      return;
    }
    rows.innerHTML = SB_LIB.songs.map((x) => sbMuRow(x, "song")).join("");
    return;
  }

  if (SB_MUP.busy) { rows.innerHTML = `<p class="sb-mup-empty">正在搜…</p>`; return; }
  if (!SB_MUP.term) { rows.innerHTML = `<p class="sb-mup-empty">输入专辑或歌手，从 Apple Music 目录里找。</p>`; return; }
  if (!SB_MUP.rows.length) { rows.innerHTML = `<p class="sb-mup-empty">没搜到「${esc(SB_MUP.term)}」。</p>`; return; }
  rows.innerHTML = SB_MUP.rows.map((x) => sbMuRow(x, "album")).join("");
}

function sbMuSearch(term) {
  term = (term || "").trim();
  SB_MUP.term = term;
  SB_MUP.rows = [];
  if (!term) { SB_MUP.busy = false; sbMuPanePaint(); return; }
  SB_MUP.busy = true;
  sbMuPanePaint();
  api(`music/search?term=${encodeURIComponent(term)}&kind=album&limit=24`, { noRetry: true }, 12000)
    .then((d) => {
      if (SB_MUP.term !== term) return;
      SB_MUP.busy = false;
      SB_MUP.rows = (d && d.items) || [];
      sbMuPanePaint();
    })
    .catch(() => {
      if (SB_MUP.term !== term) return;
      SB_MUP.busy = false;
      SB_MUP.rows = [];
      sbMuPanePaint();
    });
}

function sbMuPlayHist(key) {
  const it = sbMuHistGet().find((x) => x.key === key);
  if (!it) return;
  const term = [it.title, it.artist].filter(Boolean).join(" ");
  api(`music/search?term=${encodeURIComponent(term)}&kind=song&limit=8`, { noRetry: true }, 12000)
    .then((d) => {
      const hit = ((d && d.items) || []).find((x) => x.url);
      if (hit) { sbOpenUrl(hit.url); sbMuPaneClose(); }
      else if (typeof toast === "function") toast("Apple Music 里没找到这首");
    })
    .catch(() => { if (typeof toast === "function") toast("搜索失败"); });
}

function sbPaintAgenda() {
  const s = sbState();
  const box = $("#sb-agenda");
  if (!box) return;
  const n = sbNow();
  const tasks = ((s.work && s.work.tasks) || [])
    .filter((t) => String(t.due_at || "").slice(0, 10) === n.day);
  const open = tasks.filter((t) => !t.done).sort((a, b) => (a.due_at < b.due_at ? -1 : 1));
  if (!open.length) {
    box.innerHTML = `<div class="sb-ag-empty">今天没有安排</div>`;
    return;
  }
  const maxRows = window.wkHD ? 4 : 2;   // iPad 大屏多放两条，iPhone 保持原来的两条
  box.innerHTML = open.slice(0, maxRows).map((t) => {
    const hm = String(t.due_at || "").slice(11, 16);
    return `<div class="sb-ag-row" data-sb-peek="work"><b>${hm}</b><span>${esc(t.title || "")}</span></div>`;
  }).join("") + `<div class="sb-ag-more" data-sb-peek="work">共 ${open.length} 项未完成</div>`;
}

function sbLeftText(ms) {
  const d = Math.max(0, ms);
  const h = Math.floor(d / 3600000);
  const m = Math.floor((d % 3600000) / 60000);
  const s = Math.floor((d % 60000) / 1000);
  // 超过一小时别再显示「76:28」这种分:秒，读起来像 76 分还是 76 秒说不清
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m}:${sbPad(s)}`;
}

function sbPaintFocus() {
  const s = sbState();
  const bar = $("#sb-focus");
  if (!bar) return;
  const run = s.work && s.work.focus && s.work.focus.run;
  if (!run || run.status !== "running" || typeof focusStepInfo !== "function") {
    bar.hidden = true;
    return;
  }
  let info = null;
  try { info = focusStepInfo(run); } catch (e) { info = null; }
  if (!info) { bar.hidden = true; return; }
  const left = s.still ? "–" : sbLeftText(info.endMs - (typeof wkNowMs === "function" ? wkNowMs() : Date.now()));
  const title = (info.step && info.step.title) || "专注";
  // 快照里没有 anchor 的老场次 endMs 会是 NaN：只报步次和标题，不硬编一个「剩 NaN」
  const leftOk = isFinite(info.endMs);
  const txt = `第 ${info.idx + 1}/${info.total} 步 · ${title}${leftOk ? ` · 剩 ${left}` : ""}`;
  const el = $("#sb-focus-t");
  if (el && el.textContent !== txt) el.textContent = txt;
  bar.hidden = false;
}

/* 脚本加载即补上顶栏入口提示；DOM 还没到时等一拍 */
(function sbHintOnLoad() {
  const add = () => {
    const mid = $("#top-mid");
    if (!mid || mid.querySelector(".sb-hint")) return;
    const h = document.createElement("span");
    h.className = "sb-hint";
    h.innerHTML = `待机 <i>›</i>`;
    mid.appendChild(h);
    mid.addEventListener("click", sbMidTap);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add);
  else add();
})();
