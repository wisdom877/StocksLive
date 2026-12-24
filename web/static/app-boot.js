/* 启动每秒心跳（页面不可见时自动跳过） */
if (!window.__wkTickStarted) {
  window.__wkTickStarted = true;
  window.__wkTickAlive = false;
  // 只有倒计时或工作台页需要 1 秒级刷新；其余时间 4 秒一次，别让 1Hz 定时器一直把进程叫醒
  const tickLoop = () => {
    // 行情页在后台：心跳整条停（不排下一拍），回前台由 app-base 的 visibilitychange 调 __wkTickRun 接回
    const holdBg = document.hidden && typeof state !== "undefined" && state.view === "hold"
      && !(typeof sbIsOn === "function" && sbIsOn());
    if (holdBg) { window.__wkTickAlive = false; return; }
    window.__wkTickAlive = true;
    try { wkTickAll(); } catch (e) {}
    const strip = document.getElementById("wk-next");
    const cd = !!(strip && strip.querySelector("[data-cd]"));
    // 页面不可见时不再按 1 秒走：隐藏的界面没有秒要看，后台只留 20 秒一次的空转兜底
    const sbOn = typeof sbIsOn === "function" && sbIsOn();
    const fast = !document.hidden && !sbOn && (typeof state !== "undefined" && (state.view === "work" || state.wkRing || cd));
    // 待机整屏盖着时主界面没人看：降回 20 秒，别和待机自己的拍子叠成两套 1Hz
    setTimeout(tickLoop, (document.hidden || sbOn) ? 20000 : (fast ? 1000 : 4000));
  };
  window.__wkTickRun = () => { if (!window.__wkTickAlive) tickLoop(); };
  setTimeout(tickLoop, 1000);
  setTimeout(() => { if (typeof wkRenderNext === "function") wkRenderNext(); }, 800);
  state.wkNowPlay = !!window.wkNowPlayReady;
}

/* 壳回到前台会主动调 sbForeground（iOS 冻结后 visibilitychange 不一定派发）：顺带把行情页接回 */
if (typeof window.sbForeground === "function" && !window.__wkHoldResumeHooked) {
  window.__wkHoldResumeHooked = true;
  const sbFg = window.sbForeground;
  window.sbForeground = function () {
    const r = sbFg.apply(this, arguments);
    try { if (typeof window.wkHoldResume === "function") window.wkHoldResume(); } catch (e) { /* 接回失败不打断壳回调 */ }
    return r;
  };
}
window.addEventListener("pageshow", () => {
  if (document.hidden) return;
  try { if (typeof window.wkHoldResume === "function") window.wkHoldResume(); } catch (e) { /* 同上 */ }
});

