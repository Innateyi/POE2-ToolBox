(function () {
  "use strict";

  var reqSeq = 0;
  var pending = {};
  var state = {
    settings: {},
    status: null,
    sfxItems: [],
    sfxSourceFilter: "ALL",
    extensionDir: "",
    extensionVersion: "",
    browsers: [],
    ocr: null,
    windowMode: "not_running",
    iconManifest: null,
    itemArt: { bases: {}, uniques: {} },
    palette: "neversink",
    marketLoaded: false,
    marketItems: [],
    homeMarket: null,
    homeHotTab: "hot",
    pendingHostManifest: "",
    lastUpdateCheck: null,
    rollbackAvailable: false,
    globalTaskActive: false,
    globalTaskPct: 0,
    globalTaskAutoHideTimer: null,
    gameRunning: false,
    officialLoggedIn: false
  };

  var ICON_BASE = "https://icons.poe2helper.local/";
  var ART_BASE = "https://art.poe2helper.local/";
  var ART_CDN_PREFIX = "https://yehshune.github.io/poexd-art/poe2/";
  var cliBusy = false;
  var SITE_CHECKBOX_MAP = {
    chkSiteTrade2: "trade2",
    chkSitePoeNinja: "poe_ninja",
    chkSitePobbin: "pobbin",
    chkSitePoe2Scout: "poe2scout",
    chkSiteMaxroll: "maxroll",
    chkSiteMobalytics: "mobalytics",
    chkSiteFilterBlade: "filterblade",
    chkSiteCraftOfExile: "craftofexile"
  };
  var PALETTES = {
    neversink: {
      title: "NeverSink 官方原版（默认）",
      desc: "100% 对齐 NeverSink PoE2 1.0 标签规范：!apex 白底纯红字框、!currency 珊瑚/蜜桃/暖金圆点、!xeno 征服者钴蓝系、!fragments 紫罗兰六边形/裂片风筝、!uniques 暗金褐/青绿框紫星与四阶引路石。",
      swatches: ["rgb(255,255,255)", "rgb(245,105,90)", "rgb(245,139,87)", "rgb(240,180,100)", "rgb(28,55,135)", "rgb(220,0,255)", "rgb(188,96,37)", "rgb(235,235,235)"],
      lines: [
        ["T0 卡兰德的魔镜 / 神圣石 [1D]", "rgb(255,255,255)", "rgb(255,0,0)", "rgb(255,0,0)"],
        ["T1 剥离石 / 稀有材料 [12C]", "rgb(245,105,90)", "rgb(255,255,255)", "rgb(255,255,255)"],
        ["T2 混沌石 / 高级崇高 [2C]", "rgb(245,105,90)", "rgb(0,0,0)", "rgb(0,0,0)"],
        ["T3 崇高石 / 实用通货 [1E]", "rgb(245,139,87)", "rgb(0,0,0)", "rgb(0,0,0)"],
        ["征服者赛季通货 / 维金", "rgb(28,55,135)", "rgb(255,255,255)", "rgb(255,255,255)"],
        ["碎片 · 碑牌 · 裂片 [15C]", "rgb(220,0,255)", "rgb(255,255,255)", "rgb(255,255,255)"],
        ["双瓦/多孔传奇 · T15 引路石", "rgb(188,96,37)", "rgb(0,0,0)", "rgb(0,240,190)"]
      ]
    },
    vivid: {
      title: "鲜艳高亮",
      desc: "高饱和鲜艳底色配亮边框，明暗地图背景与价格后缀均清晰醒目。",
      swatches: ["rgb(224,14,38)", "rgb(212,8,104)", "rgb(184,22,10)", "rgb(96,18,188)", "rgb(168,54,8)", "rgb(154,18,92)", "rgb(16,104,200)", "rgb(110,245,148)"],
      lines: [
        ["T0 卡兰德的魔镜 [12D]", "rgb(224,14,38)", "rgb(255,252,220)", "rgb(255,236,60)"],
        ["T0 神圣石 [1D]", "rgb(212,8,104)", "rgb(255,255,255)", "rgb(255,255,255)"],
        ["T0 传奇 · 猎首 [85D]", "rgb(184,22,10)", "rgb(255,252,224)", "rgb(255,224,64)"],
        ["T1 剥离石 / 完美崇高 [3D]", "rgb(96,18,188)", "rgb(255,255,255)", "rgb(255,255,255)"],
        ["T2 瓦尔宝珠 / 先驱石板 [3C]", "rgb(168,54,8)", "rgb(255,255,255)", "rgb(255,216,64)"],
        ["T2 稀有先驱石板 [4C]", "rgb(154,18,92)", "rgb(255,255,255)", "rgb(255,162,224)"],
        ["T3 机会石 / 小通货 [9E]", "rgb(16,104,200)", "rgb(255,255,255)", "rgb(170,224,255)"]
      ]
    },
    velvet: {
      title: "经典丝绒",
      desc: "沉稳深底质感，适合长时间刷图。",
      swatches: ["rgb(142,24,42)", "rgb(122,22,68)", "rgb(132,22,14)", "rgb(74,34,118)", "rgb(118,52,18)", "rgb(108,20,68)", "rgb(32,76,124)", "rgb(56,110,74)"],
      lines: [
        ["T0 卡兰德的魔镜 [12D]", "rgb(142,24,42)", "rgb(255,246,216)", "rgb(235,196,92)"],
        ["T0 神圣石 [1D]", "rgb(122,22,68)", "rgb(255,250,240)", "rgb(225,180,205)"],
        ["T0 传奇 · 猎首 [85D]", "rgb(132,22,14)", "rgb(255,246,216)", "rgb(235,96,40)"],
        ["T1 剥离石 / 完美崇高 [3D]", "rgb(74,34,118)", "rgb(245,240,255)", "rgb(180,150,225)"],
        ["T2 瓦尔宝珠 [3C]", "rgb(118,52,18)", "rgb(255,242,220)", "rgb(212,158,86)"],
        ["T2 稀有先驱石板 [4C]", "rgb(108,20,68)", "rgb(255,232,244)", "rgb(210,92,152)"],
        ["T3 机会石 / 小通货 [9E]", "rgb(32,76,124)", "rgb(235,246,255)", "rgb(132,176,220)"]
      ]
    }
  };

  function iconUrl(rel) {
    return ICON_BASE + String(rel || "").replace(/^\/+/, "");
  }

  var _lastToastMsg = "";
  var _lastToastAt = 0;
  function toast(msg) {
    var now = Date.now();
    if (msg === _lastToastMsg && now - _lastToastAt < 600) return;
    _lastToastMsg = msg;
    _lastToastAt = now;
    var bar = document.getElementById("toastBar");
    var el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    bar.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3600);
  }

  function appendLog(line) {
    var box = document.getElementById("liveLogBox");
    if (box) {
      box.textContent += (box.textContent ? "\n" : "") + line;
      box.scrollTop = box.scrollHeight;
    }
    var gtbLog = document.getElementById("gtbLogBox");
    if (gtbLog && state.globalTaskActive) {
      gtbLog.textContent += (gtbLog.textContent ? "\n" : "") + line;
      gtbLog.scrollTop = gtbLog.scrollHeight;
    }
  }

  function setProgress(pct, msg, syncGlobalBar) {
    var clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    var bar = document.getElementById("globalProgressBar");
    var lbl = document.getElementById("globalProgressMsg");
    if (bar) bar.style.width = clamped + "%";
    if (lbl && msg) lbl.textContent = msg;
    if (syncGlobalBar || state.globalTaskActive) {
      state.globalTaskPct = clamped;
      var fill = document.getElementById("gtbFill");
      var pctEl = document.getElementById("gtbPct");
      var msgEl = document.getElementById("gtbMsg");
      if (fill) fill.style.width = clamped + "%";
      if (pctEl) pctEl.textContent = clamped + "%";
      if (msgEl && msg) msgEl.textContent = msg;
    }
  }

  function describeCliTask(args) {
    var list = Array.isArray(args) ? args : [];
    var joined = list.join(" ");
    if (joined.indexOf("--apply-patch") >= 0) {
      return joined.indexOf("--no-prices") >= 0 ? "安装纯汉化补丁" : "安装 / 修复安全融合补丁";
    }
    if (joined.indexOf("--daily-sync") >= 0) return "每日一键同步（物价 + 过滤 + 音效）";
    if (joined.indexOf("--price-only") >= 0) return "更新三项实时物价";
    if (joined.indexOf("--clean-price") >= 0) return "清除物价层";
    if (joined.indexOf("--restore-sfx") >= 0) return "恢复官方音效";
    if (joined.indexOf("--restore") >= 0) return "还原游戏备份";
    if (joined.indexOf("--sync-filters") >= 0) return "同步 5 档过滤与 151 项音效";
    if (joined.indexOf("--uninstall-filters") >= 0) return "安全卸载托管过滤器";
    if (joined.indexOf("--export-dict") >= 0) return "导出并同步三语词典";
    if (joined.indexOf("--repair-system-font") >= 0) return "修复系统字体";
    if (joined.indexOf("--audit") >= 0) return "检测补丁状态";
    if (joined.indexOf("--net-diag") >= 0) return "网络测速";
    if (joined.indexOf("--check-update") >= 0) return "检查更新";
    if (joined.indexOf("--rollback-update") >= 0) return "回滚上次更新";
    if (joined.indexOf("--update") >= 0) return "在线更新";
    return "执行后台任务";
  }

  function startGlobalTask(title) {
    if (state.globalTaskAutoHideTimer) {
      clearTimeout(state.globalTaskAutoHideTimer);
      state.globalTaskAutoHideTimer = null;
    }
    state.globalTaskActive = true;
    state.globalTaskPct = 5;
    var bar = document.getElementById("globalTaskBar");
    var titleEl = document.getElementById("gtbTitle");
    var dismissBtn = document.getElementById("btnGtbDismiss");
    var gtbLog = document.getElementById("gtbLogBox");
    var toggleBtn = document.getElementById("btnGtbToggleLog");
    if (bar) bar.setAttribute("data-state", "running");
    if (titleEl) titleEl.textContent = title || "后台任务";
    if (dismissBtn) dismissBtn.style.display = "none";
    if (gtbLog) {
      gtbLog.textContent = "";
      gtbLog.style.display = "none";
    }
    if (toggleBtn) toggleBtn.textContent = "查看日志";
    setProgress(5, "正在执行：" + (title || "后台任务") + "…", true);
    appendLog("── 开始任务：" + (title || "后台任务") + " ──");
  }

  function finishGlobalTask(ok, summaryMsg) {
    var bar = document.getElementById("globalTaskBar");
    var dismissBtn = document.getElementById("btnGtbDismiss");
    var gtbLog = document.getElementById("gtbLogBox");
    var toggleBtn = document.getElementById("btnGtbToggleLog");
    if (ok) {
      setProgress(100, summaryMsg || "任务已完成", true);
      if (bar) bar.setAttribute("data-state", "done");
      if (dismissBtn) dismissBtn.style.display = "";
      state.globalTaskActive = false;
      state.globalTaskAutoHideTimer = setTimeout(function () {
        var b = document.getElementById("globalTaskBar");
        var lg = document.getElementById("gtbLogBox");
        if (b && b.getAttribute("data-state") === "done" && (!lg || lg.style.display === "none")) {
          b.setAttribute("data-state", "idle");
        }
      }, 6500);
    } else {
      var errPct = Math.max(10, state.globalTaskPct || 10);
      setProgress(errPct, summaryMsg || "任务执行失败", true);
      if (bar) bar.setAttribute("data-state", "error");
      if (dismissBtn) dismissBtn.style.display = "";
      if (gtbLog) {
        if (!gtbLog.textContent) gtbLog.textContent = summaryMsg || "任务失败";
        gtbLog.style.display = "block";
        gtbLog.scrollTop = gtbLog.scrollHeight;
      }
      if (toggleBtn) toggleBtn.textContent = "收起日志";
      state.globalTaskActive = false;
    }
  }

  function dismissGlobalTask() {
    if (state.globalTaskAutoHideTimer) {
      clearTimeout(state.globalTaskAutoHideTimer);
      state.globalTaskAutoHideTimer = null;
    }
    var bar = document.getElementById("globalTaskBar");
    if (bar && bar.getAttribute("data-state") !== "running") {
      bar.setAttribute("data-state", "idle");
    }
  }

  function callHost(cmd, payload) {
    return new Promise(function (resolve) {
      var id = "r_" + (++reqSeq);
      pending[id] = resolve;
      var msg = Object.assign({ cmd: cmd, req_id: id }, payload || {});
      if (window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage(msg);
      } else {
        delete pending[id];
        resolve({ ok: false, data: { error: "WebView2 bridge unavailable" } });
      }
    });
  }

  function callHostWithTimeout(cmd, payload, timeoutMs) {
    return new Promise(function (resolve) {
      var id = "r_" + (++reqSeq);
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        delete pending[id];
        resolve({ ok: false, timeout: true, data: { error: "IPC timeout: " + cmd } });
      }, timeoutMs || 3500);
      pending[id] = function (res) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };
      var msg = Object.assign({ cmd: cmd, req_id: id }, payload || {});
      if (window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage(msg);
      } else {
        settled = true;
        clearTimeout(timer);
        delete pending[id];
        resolve({ ok: false, data: { error: "WebView2 bridge unavailable" } });
      }
    });
  }

  async function callHostWithRetry(cmd, payload, timeoutMs, maxAttempts) {
    var attempts = Math.max(1, maxAttempts || 3);
    var last = { ok: false, data: { error: "IPC unavailable" } };
    for (var i = 0; i < attempts; i++) {
      last = await callHostWithTimeout(cmd, payload, timeoutMs || 3500);
      if (last && last.ok) return last;
      if (!last || !last.timeout) break;
      await new Promise(function (res) { setTimeout(res, 250 * (i + 1)); });
    }
    return last;
  }

  function runCli(args, onEvent) {
    var id = "r_" + (++reqSeq);
    return new Promise(function (resolve) {
      if (!window.chrome || !window.chrome.webview) {
        resolve({ ok: false, data: { error: "WebView2 bridge unavailable" } });
        return;
      }
      pending[id] = resolve;
      pending[id + "_ev"] = onEvent || null;
      window.chrome.webview.postMessage({ cmd: "run_cli", req_id: id, args: args });
    });
  }

  function toNum(v, fallback) {
    // P1-10：空串 / null / undefined / 纯空白必须回退 fallback（旧实现 Number("") === 0 会错返回 0 而非 fallback）
    if (v === null || v === undefined || String(v).trim() === "") return Number(fallback) || 0;
    var n = Number(v);
    return isFinite(n) ? n : (Number(fallback) || 0);
  }

  function extractCliError(r, fallback) {
    var last = parseLastCliResult(r);
    if (last && last.msg) return last.msg;
    if (r && r.data && r.data.error) return r.data.error;
    if (r && r.data && r.data.stderr) return String(r.data.stderr).trim().slice(0, 180);
    return fallback || "执行失败，请查看实时日志";
  }

  async function runCliGuarded(btn, args, okMsg, failPrefix) {
    if (cliBusy) {
      toast("已有后台任务正在运行，请等待当前任务完成");
      return null;
    }
    cliBusy = true;
    var taskTitle = describeCliTask(args);
    var origHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "执行中…";
    }
    startGlobalTask(taskTitle);
    try {
      var r = await runCli(args);
      if (r && r.ok) {
        finishGlobalTask(true, okMsg || (taskTitle + " 已完成"));
        if (okMsg) toast(okMsg);
      } else {
        var errMsg = extractCliError(r);
        appendLog("[FAILED] " + errMsg);
        finishGlobalTask(false, (failPrefix ? failPrefix + "：" : "") + errMsg);
        toast((failPrefix ? failPrefix + "：" : "") + errMsg);
      }
      return r;
    } finally {
      cliBusy = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  if (window.chrome && window.chrome.webview) {
    window.chrome.webview.addEventListener("message", function (ev) {
      var msg = ev.data;
      if (typeof msg === "string") {
        try { msg = JSON.parse(msg); } catch (e) { return; }
      }
      if (!msg || !msg.type) return;
      if (msg.type === "cli_event") {
        var evObj = null;
        try { evObj = JSON.parse(msg.raw); } catch (e) {}
        if (evObj) {
          if (evObj.type === "progress") {
            setProgress(evObj.pct || 0, evObj.msg || "");
            appendLog("[" + evObj.task + " " + evObj.pct + "%] " + evObj.msg);
          } else if (evObj.type === "log") {
            appendLog("[" + (evObj.level || "info") + "] " + evObj.msg);
            if (state.globalTaskActive && evObj.msg) {
              var nextPct = state.globalTaskPct < 88 ? Math.min(88, state.globalTaskPct + 4) : state.globalTaskPct;
              setProgress(nextPct, String(evObj.msg).trim().slice(0, 120), true);
            }
          } else if (evObj.type === "error") {
            appendLog("[ERROR " + evObj.code + "] " + evObj.msg);
          }
          var cb = pending[msg.req_id + "_ev"];
          if (cb) cb(evObj);
        }
        return;
      }
      if (msg.type === "reply") {
        var fn = pending[msg.req_id];
        delete pending[msg.req_id];
        delete pending[msg.req_id + "_ev"];
        if (fn) fn({ ok: !!msg.ok, data: msg.data });
        return;
      }
      if (msg.type === "price_history_update") {
        renderHistory(msg.history || []);
        return;
      }
      if (msg.type === "toast") {
        toast(msg.msg || "");
        return;
      }
      if (msg.type === "theme_changed") {
        applyTheme(msg.theme || "dark");
        return;
      }
      if (msg.type === "proxy_changed") {
        var pcs = msg.settings || {};
        applyProxyWarning(msg.proxy_warning || pcs.proxy_warning || "");
        if (pcs.resolved_theme) applyTheme(pcs.resolved_theme);
        return;
      }
      if (msg.type === "login_state_changed") {
        state.officialLoggedIn = !!msg.official_logged_in;
        updateLoginChip();
        if (msg.msg) toast(msg.msg);
        return;
      }
      if (msg.type === "game_state_changed") {
        state.gameRunning = !!msg.game_running;
        if (msg.window_mode) state.windowMode = msg.window_mode;
        updateGameChip();
        return;
      }
      if (msg.type === "window_state_changed") {
        setWindowMaximized(!!msg.maximized);
        return;
      }
    });
  }

  function applyTheme(resolvedTheme) {
    var t = resolvedTheme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    document.documentElement.style.backgroundColor = t === "light" ? "#F4EFE6" : "#121316";
  }

  // ---------- 无边框一体化标题栏（HTML 标题栏 → 宿主 Win32，见 docs/decisions.md D9） ----------
  function setWindowMaximized(maximized) {
    var btn = document.getElementById("btnWinMax");
    if (!btn) return;
    if (maximized) btn.classList.add("is-max"); else btn.classList.remove("is-max");
    btn.title = maximized ? "还原" : "最大化";
    btn.setAttribute("aria-label", maximized ? "还原" : "最大化");
  }

  function wireTitlebar() {
    var bar = document.getElementById("titlebar");
    var btnMin = document.getElementById("btnWinMin");
    var btnMax = document.getElementById("btnWinMax");
    var btnClose = document.getElementById("btnWinClose");
    if (btnMin) btnMin.addEventListener("click", function () { callHost("window_minimize"); });
    if (btnMax) btnMax.addEventListener("click", function () { callHost("window_toggle_maximize"); });
    if (btnClose) btnClose.addEventListener("click", function () { callHost("window_close"); });
    var ver = document.getElementById("verLabel");
    if (ver) ver.addEventListener("click", function () { switchToPage("settings"); });
    if (!bar) return;
    var drag = null;
    function isInteractive(target) {
      if (!target || !target.closest) return false;
      return !!target.closest("button, a, input, select, textarea, .status-chip, [data-no-drag]");
    }
    bar.addEventListener("mousedown", function (e) {
      if (e.button !== 0 || isInteractive(e.target)) return;
      drag = { x: e.screenX, y: e.screenY, dragging: false };
    });
    window.addEventListener("mousemove", function (e) {
      if (!drag || drag.dragging) return;
      if (Math.abs(e.screenX - drag.x) > 4 || Math.abs(e.screenY - drag.y) > 4) {
        drag.dragging = true;
        callHost("window_drag");
      }
    });
    window.addEventListener("mouseup", function () { drag = null; });
    bar.addEventListener("dblclick", function (e) {
      if (isInteractive(e.target)) return;
      callHost("window_toggle_maximize");
    });
  }

  // ---------- P1-12：简体中文展示辅助（稀有度 / 通货名+简写） ----------
  function rarityZh(r) {
    var k = String(r || "").trim().toLowerCase();
    if (k === "normal" || k === "普通") return "普通";
    if (k === "magic" || k === "魔法") return "魔法";
    if (k === "rare" || k === "稀有") return "稀有";
    if (k === "unique" || k === "传奇" || k === "傳奇") return "传奇";
    if (k === "currency" || k === "通货") return "通货";
    if (k === "gem" || k === "宝石") return "宝石";
    if (k === "divination") return "命运卡";
    return r ? String(r) : "未知";
  }
  // P1-1：与 overlay.html CURRENCY_META 对齐的通货中英文映射（[中文名, 简写]）
  var CURRENCY_ZH_MAP = {
    exalted: ["崇高石", "E"], exalt: ["崇高石", "E"], ex: ["崇高石", "E"], e: ["崇高石", "E"],
    divine: ["神圣石", "D"], div: ["神圣石", "D"], d: ["神圣石", "D"],
    chaos: ["混沌石", "C"], c: ["混沌石", "C"],
    alch: ["点金石", "A"], alchemy: ["点金石", "A"], al: ["点金石", "A"],
    vaal: ["瓦尔宝珠", "V"], regal: ["富豪石", "R"],
    annul: ["剥离石", "Ann"], annulment: ["剥离石", "Ann"],
    chance: ["机会石", "Ch"],
    transmute: ["蜕变石", "T"], transmutation: ["蜕变石", "T"], aug: ["增幅石", "Aug"], augmentation: ["增幅石", "Aug"],
    gcp: ["宝石匠的棱镜", "GCP"], gemcutter: ["宝石匠的棱镜", "GCP"],
    mirror: ["卡兰德的魔镜", "M"], "mirror-shard": ["魔镜碎片", "魔镜碎片"],
    artificer: ["巧匠石", "巧匠"], "artificers-orb": ["巧匠石", "巧匠"],
    jeweller: ["低等工匠石", "低等工匠"], "jewellers-orb": ["低等工匠石", "低等工匠"],
    "greater-jewellers-orb": ["高等工匠石", "高等工匠"],
    "perfect-jewellers-orb": ["完美工匠石", "完美工匠"],
    fracturing: ["破溃宝珠", "破溃"], "fracturing-orb": ["破溃宝珠", "破溃"],
    hinekora: ["辛格拉的发辫", "发辫"], "hinekoras-lock": ["辛格拉的发辫", "发辫"]
  };
  function currencyZhMeta(c) {
    var k = String(c || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(CURRENCY_ZH_MAP, k)) return CURRENCY_ZH_MAP[k];
    return [String(c || ""), String(c || "")];
  }
  // v3.2.3：价格/汇率展示文本统一为「数字 + 半角空格 + 单位简称（D/E/C）」，
  // 仅做展示归一化（如 "1248D" → "1248 D"、"1D = 264E" → "1 D = 264 E"），不改变内部币种键名与请求逻辑。
  // v3.2.4：同时归一化中文单位（神圣/崇高/混沌 → D/E/C）与低置信度前缀 ~/～ → ≈ ，且对已有格式幂等。
  function fmtPriceUnit(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return "—";
    // 1) 中文单位（可带「石」后缀）→ 简称；前缀 ~/～ → ≈
    s = s.replace(/([~～]\s*)?([<＜]?\s*\d+(?:\.\d+)?)\s*(神圣石?|崇高石?|混沌石?)/g, function (_, tilde, num, unit) {
      var head = unit.charAt(0);
      var code = head === "神" ? "D" : (head === "崇" ? "E" : "C");
      return (tilde ? "≈ " : "") + String(num).replace(/\s+/g, "") + " " + code;
    });
    // 2) 行首低置信度前缀 ~/～ → ≈ （如 "~1440D" → "≈ 1440 D"）
    s = s.replace(/^[~～]\s*/, "≈ ");
    // 3) 数字与 D/E/C 之间补一个半角空格；跳过 [12D] 这类方括号标记与 1Divine 这类英文词
    s = s.replace(/(\d)\s*([DEC])(?![A-Za-z\]])/g, "$1 $2");
    return s;
  }
  // 从展示文本提取币种代码（D/E/C），用于主副价格同币种去重；无法识别返回空串。
  function priceCurrencyCode(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return "";
    var m = s.match(/(神圣石?|崇高石?|混沌石?)\s*$/);
    if (m) {
      var h = m[1].charAt(0);
      return h === "神" ? "D" : (h === "崇" ? "E" : "C");
    }
    m = s.match(/([DEC])(?![A-Za-z])\s*$/);
    if (m) return m[1];
    return "";
  }
  function fmtPriceCn(amount, currency) {
    var m = currencyZhMeta(currency);
    var a = (typeof amount === "number") ? (Math.round(amount * 100) / 100) : amount;
    return a + " " + m[0] + "(" + m[1] + ")";
  }
  function localPriceCn(lp) {
    var s = String(lp || "").trim();
    if (!s) return "";
    // 已是中文单位（如 "~1440神圣" / "15崇高石"）：统一为「[≈]数值 中文名(简写)」，避免裸中文单位混排
    var cn = s.match(/^([~～＜<]?\s*\d+(?:\.\d+)?)\s*(神圣石?|崇高石?|混沌石?)$/);
    if (cn) {
      var h = cn[2].charAt(0);
      var ccode = h === "神" ? "D" : (h === "崇" ? "E" : "C");
      var cmeta = CURRENCY_ZH_MAP[ccode.toLowerCase()];
      var cpre = /^[~～]/.test(cn[1]) ? "≈ " : (/^[＜<]/.test(cn[1]) ? "<" : "");
      var cnum = cn[1].replace(/^[~～＜<]\s*/, "").replace(/\s+/g, "");
      return cpre + cnum + " " + cmeta[0] + "(" + cmeta[1] + ")";
    }
    // "15 exalted" / "2 divines" / "30 chaos orbs" → "15 崇高石(E)"
    var m = s.match(/^([<~＜～]?\s*\d+(?:\.\d+)?)\s*([A-Za-z][A-Za-z'\.\-\s]*)$/);
    if (!m) return s;
    var raw = m[2].trim().toLowerCase().replace(/\s+/g, " ");
    // 去掉尾部 orb/orbs（"15 exalted orbs" → "exalted"、"30 chaos orbs" → "chaos"）
    var base = raw.replace(/\s*orbs?\b.*$/, "").trim();
    var cands = [];
    function pushCand(v) { v = String(v || "").trim(); if (v && cands.indexOf(v) < 0) cands.push(v); }
    pushCand(base);
    // Trade2 官方长名兼容：orb of alchemy / mirror of kalandra / gemcutter's prism / hinekora's lock
    if (/^orbs? of /.test(raw)) pushCand(raw.replace(/^orbs? of /, ""));
    if (/^mirror of kalandra/.test(raw)) pushCand("mirror");
    if (/^gemcutter'?s?(\s+prism)?$/.test(raw) || /^gemcutter'?s prism/.test(raw)) pushCand("gemcutter");
    if (/^hinekora'?s?(\s+lock)?$/.test(raw) || /^hinekora'?s lock/.test(raw)) { pushCand("hinekoras-lock"); pushCand("hinekora"); }
    // P1-1：仅当未命中且长度 > 3 且以 s 结尾且不是 chaos 时才去尾 s 再查（"divines"→"divine"），
    // 绝不再把 "chaos" 截成 "chao" —— 旧实现导致 localPriceCn("30 chaos") 输出乱码 "30 chao(chao)"。
    if (base.length > 3 && base.slice(-1) === "s" && base !== "chaos") pushCand(base.slice(0, -1));
    var meta = null;
    for (var ci = 0; ci < cands.length && !meta; ci++) {
      if (Object.prototype.hasOwnProperty.call(CURRENCY_ZH_MAP, cands[ci])) meta = CURRENCY_ZH_MAP[cands[ci]];
    }
    // 用布尔命中标记判定：未命中直接原样返回 s，不再比对 meta[0] === 原词
    if (!meta) return s;
    var leadTxt = m[1].replace(/\s+/g, "");
    if (/^[~～]/.test(leadTxt)) leadTxt = "≈ " + leadTxt.replace(/^[~～]/, "");
    return leadTxt + " " + meta[0] + "(" + meta[1] + ")";
  }

  // ---------- topbar runtime chips (V2 顶栏运行状态) ----------
  function updateGameChip() {
    var chip = document.getElementById("chipGame");
    var txt = document.getElementById("chipGameText");
    if (!chip || !txt) return;
    chip.className = "status-chip " + (state.gameRunning ? "on" : "off");
    txt.textContent = state.gameRunning ? "运行中" : "未运行";
  }
  function updateLoginChip() {
    var chip = document.getElementById("chipLogin");
    var txt = document.getElementById("chipLoginText");
    var btnLogin = document.getElementById("btnTopLogin");
    var btnLogout = document.getElementById("btnTopLogout");
    if (!chip || !txt) return;
    chip.className = "status-chip " + (state.officialLoggedIn ? "on" : "off");
    txt.textContent = state.officialLoggedIn ? "已登录" : "未登录";
    chip.title = state.officialLoggedIn
      ? "官网账号已登录（重启自动续期，绝不写入配置与日志；点击退出可清除会话）"
      : "未登录官网，点击登录可在查价时获得更高频次额度（重启自动续期）";
    if (btnLogin) btnLogin.style.display = state.officialLoggedIn ? "none" : "";
    if (btnLogout) btnLogout.style.display = state.officialLoggedIn ? "" : "none";
  }
  function applyProxyWarning(text) {
    var chip = document.getElementById("chipProxyWarn");
    var box = document.getElementById("proxyWarnBox");
    if (chip) {
      if (text) { chip.textContent = "代理提示"; chip.style.display = ""; chip.title = text; }
      else { chip.style.display = "none"; chip.title = ""; }
    }
    if (box) {
      if (text) { box.textContent = text; box.style.display = "block"; }
      else { box.style.display = "none"; }
    }
  }
  async function pollRuntimeState() {
    if (!window.chrome || !window.chrome.webview) return;
    var r = await callHost("get_runtime_state");
    if (r && r.ok && r.data) {
      state.gameRunning = !!r.data.game_running;
      state.officialLoggedIn = !!r.data.official_logged_in;
      updateGameChip();
      updateLoginChip();
      if (r.data.proxy_warning !== undefined) applyProxyWarning(r.data.proxy_warning);
    }
  }

  // ---------- palette preview (V2/V3) ----------
  function renderPalettes() {
    var bar = document.getElementById("paletteBar");
    if (!bar) return;
    var keys = Object.keys(PALETTES);
    bar.innerHTML = keys.map(function (k) {
      var p = PALETTES[k];
      var active = k === state.palette;
      var sw = p.swatches.map(function (c) { return '<span style="background:' + c + ';"></span>'; }).join("");
      var lines = p.lines.map(function (l) {
        return '<div class="pl" style="background:' + l[1] + ';color:' + l[2] + ';border:2px solid ' + l[3] + ';border-radius:4px;padding:2px 8px;margin-bottom:4px;font-weight:700;display:inline-block;margin-right:6px;">' + escapeHtml(l[0]) + '</div>';
      }).join("");
      return '<div class="palette-card' + (active ? " active" : "") + '" data-palette="' + k + '" role="button" tabindex="0" aria-pressed="' + (active ? "true" : "false") + '" aria-label="选择配色：' + escapeHtml(p.title) + '">' +
        '<h4><span>' + escapeHtml(p.title) + '</span>' + (active ? '<span class="badge badge-ok">当前使用</span>' : '') + '</h4>' +
        '<div class="palette-swatches">' + sw + '</div>' +
        '<div class="palette-preview">' + lines + '</div>' +
        '<div class="palette-meta">' + escapeHtml(p.desc) + '</div></div>';
    }).join("");
    var cards = bar.querySelectorAll(".palette-card");
    for (var i = 0; i < cards.length; i++) {
      cards[i].addEventListener("click", function () {
        state.palette = this.getAttribute("data-palette");
        renderPalettes();
      });
      cards[i].addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          state.palette = this.getAttribute("data-palette");
          renderPalettes();
          var again = bar.querySelector('.palette-card[data-palette="' + state.palette + '"]');
          if (again) again.focus();
        }
      });
    }
    var hint = document.getElementById("paletteHint");
    if (hint) hint.textContent = "已选：" + PALETTES[state.palette].title + "，点击右上角「应用配色」生效";
  }

  // ---------- 找货工作台 (V5) ----------
  function marketCategory(it) {
    var c = String(it.category || "").toLowerCase();
    if (c === "currency" || c === "unique" || c === "tablet" || c === "other") return c;
    var mp = String(it.metadata_path || "").toLowerCase();
    if (mp.indexOf("unique") >= 0) return "unique";
    if (mp.indexOf("currency") >= 0 || mp.indexOf("essence") >= 0 || mp.indexOf("omen") >= 0 || mp.indexOf("catalyst") >= 0) return "currency";
    if (mp.indexOf("waystone") >= 0 || mp.indexOf("tablet") >= 0 || mp.indexOf("toweraugment") >= 0) return "tablet";
    return "other";
  }
  function fallbackIconForArtPath(artPath, cat) {
    var p = String(artPath || "").toLowerCase();
    if (p.indexOf("belts/") === 0) return "game/poe2-belt.webp";
    if (p.indexOf("jewels/") === 0) return "game/poe2-jewel.webp";
    if (p.indexOf("rings/") === 0) return "game/poe2-ring.webp";
    if (p.indexOf("amulets/") === 0) return "game/poe2-amulet.webp";
    if (p.indexOf("armours/helmets/") === 0) return "game/poe2-helmet.webp";
    if (p.indexOf("armours/boots/") === 0) return "game/poe2-boots.webp";
    if (p.indexOf("armours/gloves/") === 0) return "game/poe2-gloves.webp";
    if (p.indexOf("armours/shields/") === 0) return "game/poe2-shield.webp";
    if (p.indexOf("armours/") === 0) return "game/poe2-armour.webp";
    if (p.indexOf("weapons/") === 0 || p.indexOf("quivers/") === 0) return "game/poe2-weapon.webp";
    if (p.indexOf("gems/") === 0) return "game/poe2-gem.webp";
    if (cat === "unique") return "game/poe2-rarity.webp";
    if (cat === "tablet") return "game/atlas-boss.webp";
    if (cat === "currency") return "game/item-coin.webp";
    return "game/poe2-rarity.webp";
  }
  function marketIconFor(it, cat) {
    var hay = [it.metadata_path, it.en, it.cn].join(" ").toLowerCase();
    if (hay.indexOf("mirror") >= 0 || hay.indexOf("魔镜") >= 0) return "game/poe2-mirror.webp";
    if (hay.indexOf("hinekora") >= 0 || hay.indexOf("辛格拉") >= 0 || hay.indexOf("发辫") >= 0) return "game/poe2-hinekora-lock.webp";
    if (hay.indexOf("divine") >= 0 || hay.indexOf("神圣") >= 0) return "game/poe2-divine.webp";
    if (hay.indexOf("exalted") >= 0 || hay.indexOf("崇高") >= 0) return "game/poe2-exalted.webp";
    if (hay.indexOf("chaos") >= 0 || hay.indexOf("混沌") >= 0) return "game/poe2-chaos.webp";
    if (hay.indexOf("annul") >= 0 || hay.indexOf("剥离") >= 0) return "game/poe2-annulment.webp";
    if (hay.indexOf("perfect jeweller") >= 0 || hay.indexOf("完美工匠") >= 0) return "game/poe2-perfect-jeweller.webp";
    if (hay.indexOf("greater jeweller") >= 0 || hay.indexOf("高等工匠") >= 0) return "game/poe2-greater-jeweller.webp";
    if (hay.indexOf("jeweller") >= 0 || hay.indexOf("工匠石") >= 0) return "game/poe2-jeweller.webp";
    if (hay.indexOf("chance") >= 0 || hay.indexOf("机会石") >= 0) return "game/poe2-chance.webp";
    if (hay.indexOf("vaal") >= 0 || hay.indexOf("瓦尔") >= 0) return "game/poe2-vaal.webp";
    if (hay.indexOf("regal") >= 0 || hay.indexOf("富豪") >= 0) return "game/poe2-regal.webp";
    if (hay.indexOf("alchemy") >= 0 || hay.indexOf("点金") >= 0) return "game/poe2-alchemy.webp";
    if (hay.indexOf("gemcutter") >= 0 || hay.indexOf("棱镜") >= 0) return "game/poe2-gcp.webp";
    if (hay.indexOf("fractur") >= 0 || hay.indexOf("破溃") >= 0) return "game/poe2-fracturing.webp";
    if (hay.indexOf("essence") >= 0 || hay.indexOf("精华") >= 0) return "game/poe2-essence.webp";
    if (hay.indexOf("breach") >= 0 || hay.indexOf("catalyst") >= 0 || hay.indexOf("裂隙") >= 0 || hay.indexOf("催化剂") >= 0) return "game/atlas-breach.webp";
    if (hay.indexOf("omen") >= 0 || hay.indexOf("预兆") >= 0 || hay.indexOf("ritual") >= 0) return "game/atlas-ritual.webp";
    if (hay.indexOf("delirium") >= 0 || hay.indexOf("emotion") >= 0 || hay.indexOf("精炼") >= 0) return "game/atlas-delirium.webp";
    if (hay.indexOf("waystone") >= 0 || hay.indexOf("引路石") >= 0) return "game/poe2-waystone.webp";
    if (hay.indexOf("supportgem") >= 0 || hay.indexOf("/gem/") >= 0) return "game/poe2-gem.webp";
    if (hay.indexOf("expedition") >= 0 || hay.indexOf("logbook") >= 0 || hay.indexOf("日志") >= 0) return "game/atlas-expedition.webp";
    if (cat === "tablet") return "game/atlas-boss.webp";
    if (cat === "unique") return "game/poe2-rarity.webp";
    if (cat === "currency") return "game/item-coin.webp";
    return "game/poe2-rarity.webp";
  }
  function resolveMarketIcon(it, cat) {
    var enKey = String(it.en || "").trim().toLowerCase();
    var localDirect = marketIconFor(it, cat);
    // Exact local core currency icons load instantly offline with 100% accuracy
    var exactLocalCurrencies = {
      "mirror of kalandra": "game/poe2-mirror.webp",
      "hinekora's lock": "game/poe2-hinekora-lock.webp",
      "divine orb": "game/poe2-divine.webp",
      "exalted orb": "game/poe2-exalted.webp",
      "fracturing orb": "game/poe2-fracturing.webp",
      "chaos orb": "game/poe2-chaos.webp",
      "orb of annulment": "game/poe2-annulment.webp",
      "perfect jeweller's orb": "game/poe2-perfect-jeweller.webp",
      "greater jeweller's orb": "game/poe2-greater-jeweller.webp",
      "orb of chance": "game/poe2-chance.webp",
      "vaal orb": "game/poe2-vaal.webp",
      "gemcutter's prism": "game/poe2-gcp.webp",
      "orb of alchemy": "game/poe2-alchemy.webp",
      "regal orb": "game/poe2-regal.webp"
    };
    if (enKey && exactLocalCurrencies[enKey]) {
      var u = iconUrl(exactLocalCurrencies[enKey]);
      return { src: u, fallback: u };
    }
    var art = state.itemArt || { bases: {}, uniques: {} };
    var relicOverrides = {
      "the last flame": "Relics/RelicBase4x1",
      "the desperate alliance": "Relics/RelicBase1x4",
      "the burden of leadership": "Relics/RelicBase1x2",
      "the changing seasons": "Relics/RelicBase1x3",
      "the peacemaker's draught": "Relics/RelicBase2x1"
    };
    var artPath = "";
    if (enKey) {
      if (cat === "unique") artPath = art.uniques[enKey] || art.bases[enKey] || relicOverrides[enKey] || "";
      else artPath = art.bases[enKey] || art.uniques[enKey] || relicOverrides[enKey] || "";
    }
    if (artPath && /^[A-Za-z0-9_' -]+(?:\/[A-Za-z0-9_' -]+)*$/.test(artPath)) {
      var fb = iconUrl(fallbackIconForArtPath(artPath, cat));
      return { src: ART_CDN_PREFIX + artPath + ".webp", fallback: fb, isFlask: artPath.indexOf("Flasks/") === 0 };
    }
    var localUrl = iconUrl(localDirect);
    return { src: localUrl, fallback: localUrl, isFlask: false };
  }
  function renderMarketImgTag(cls, it, cat) {
    var ico = resolveMarketIcon(it, cat);
    var fullCls = ico.isFlask ? (cls + " flask-crop") : cls;
    if (ico.src === ico.fallback) {
      return '<img class="' + fullCls + '" src="' + escapeHtml(ico.src) + '" width="22" height="22" alt="" aria-hidden="true" onerror="this.onerror=null;this.style.display=\'none\'" />';
    }
    return '<img class="' + fullCls + '" src="' + escapeHtml(ico.src) + '" width="22" height="22" alt="" aria-hidden="true" data-fb="' + escapeHtml(ico.fallback) + '" onerror="if(!this.dataset.f){this.dataset.f=1;this.src=this.dataset.fb;}else{this.onerror=null;this.style.display=\'none\';}" />';
  }
  function cleanMarketLabel(s) {
    var PRICE = "[<~]?\\d+(?:\\.\\d+)?\\s*(?:[DECdec]|神圣石?|崇高石?|混沌石?)";
    var reBracket = new RegExp("\\s*\\[[^\\]]*(?:<[^>]+>|" + PRICE + ")[^\\]]*\\][^\\[]*$", "g");
    var reTilt = new RegExp("\\s*◆\\s*" + PRICE + ".*$", "g");
    var reTail = new RegExp("\\s*" + PRICE + "\\s*$", "g");
    var out = String(s || "");
    for (var p = 0; p < 5; p++) {
      var next = out
        .replace(reBracket, "")
        .replace(/\s*<[^>]+>\{.*$/g, "")
        .replace(reTilt, "")
        .replace(reTail, "")
        .trim();
      if (next === out) break;
      out = next;
    }
    return out
      .replace(/^[♥★☆◆\s]+/g, "")
      .replace(/\s*◆\s*/g, " ")
      .replace(/\s*\[L[1-4]\]\s*$/i, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  function renderMarketResults(data, query, totalMatched) {
    var items = (data && data.items) || [];
    var total = typeof totalMatched === "number" ? totalMatched : items.length;
    var tb = document.getElementById("mktBody");
    var sum = document.getElementById("mktSummary");
    var dRate = data && data.divine_exalted ? data.divine_exalted : 250;
    if (sum) {
      var shownNote = total > items.length ? ("（展示前 " + items.length + " 条）") : "";
      sum.textContent = "联赛：" + (data.league || "—") + " · 快照时间：" + ((data.fetched_at || "").slice(0, 19).replace("T", " ")) +
        " · 1 D = " + dRate + " E · 共命中 " + total + " 条" + shownNote + (query ? "（关键词：" + query + "）" : "");
    }
    if (items.length === 0) {
      tb.innerHTML = '<tr><td colspan="5" class="muted">没有符合条件的物品，请放宽预算或关键词。</td></tr>';
      return;
    }
    tb.innerHTML = items.map(function (it) {
      var cat = marketCategory(it);
      var catLabel = cat === "currency"
        ? '<span class="badge badge-warn">通货</span>'
        : cat === "unique"
          ? '<span class="badge badge-err">暗金</span>'
          : cat === "tablet"
            ? '<span class="badge badge-info">碑牌/引路石</span>'
            : '<span class="badge badge-ok">其他</span>';
      var label = cleanMarketLabel(it.cn || it.en || "—");
      var div = it.divine != null ? Number(it.divine).toFixed(2) + " D" : "—";
      return '<tr><td>' + renderMarketImgTag("mkt-icon", it, cat) + escapeHtml(label) + '</td>' +
        '<td class="mono">' + escapeHtml(it.en || "—") + '</td><td>' + catLabel + '</td>' +
        '<td class="mkt-price">' + escapeHtml(fmtPriceUnit(it.price || "—")) + '</td><td>' + escapeHtml(div) + '</td></tr>';
    }).join("");
  }
  async function searchMarket(forceReload) {
    var q = (document.getElementById("txtMktQuery").value || "").trim();
    var budget = parseFloat(document.getElementById("numMktBudget").value);
    var unit = document.getElementById("selMktBudgetUnit").value;
    var cat = document.getElementById("selMktCategory").value;
    var sort = document.getElementById("selMktSort").value;
    var tbSkel = document.getElementById("mktBody");
    if (tbSkel) {
      var sk = "";
      for (var s = 0; s < 5; s++) sk += '<tr><td colspan="5"><span class="skel" style="display:inline-block;width:' + (34 + s * 7) + '%;height:12px;">.</span></td></tr>';
      tbSkel.innerHTML = sk;
    }
    var r = await callHost("search_market", { query: q, limit: 2000, reload: !!forceReload });
    if (!r.ok) { toast("行情查询失败：" + ((r.data && r.data.error) || "请重试")); return; }
    var meta = r.data || {};
    var dRateNum = Number(meta.divine_exalted);
    var dRate = (isFinite(dRateNum) && dRateNum > 0) ? dRateNum : 250;
    var list = (meta.items || []).slice();
    if (isFinite(budget) && budget > 0) {
      var maxD = unit === "divine" ? budget : budget / dRate;
      list = list.filter(function (it) { return Number(it.divine || 0) <= maxD + 1e-9; });
    }
    if (cat !== "ALL") list = list.filter(function (it) { return marketCategory(it) === cat; });
    if (sort === "price_desc") list.sort(function (a, b) { return Number(b.exalted || 0) - Number(a.exalted || 0); });
    else if (sort === "name") list.sort(function (a, b) { return String(a.cn || a.en || "").localeCompare(String(b.cn || b.en || ""), "zh-CN"); });
    else list.sort(function (a, b) { return Number(a.exalted || 0) - Number(b.exalted || 0); });
    state.marketLoaded = true;
    state.marketItems = list;
    state.marketMeta = meta;
    var view = { league: meta.league, fetched_at: meta.fetched_at, divine_exalted: meta.divine_exalted, items: list.slice(0, 650) };
    renderMarketResults(view, q, list.length);
  }

  // ---------- 首页热门通货与核心行情 (零网络本地快照) ----------
  var CORE_CURRENCY_SPECS = [
    { en: "Mirror of Kalandra", cn: "卡兰德的魔镜", icon: "game/poe2-mirror.webp" },
    { en: "Hinekora's Lock", cn: "辛格拉的发辫", icon: "game/poe2-hinekora-lock.webp" },
    { en: "Divine Orb", cn: "神圣石", icon: "game/poe2-divine.webp" },
    { en: "Fracturing Orb", cn: "破溃宝珠", icon: "game/poe2-fracturing.webp" },
    { en: "Chaos Orb", cn: "混沌石", icon: "game/poe2-chaos.webp" },
    { en: "Orb of Annulment", cn: "剥离石", icon: "game/poe2-annulment.webp" },
    { en: "Perfect Jeweller's Orb", cn: "完美工匠石", icon: "game/poe2-perfect-jeweller.webp" },
    { en: "Orb of Chance", cn: "机会石", icon: "game/poe2-chance.webp" },
    { en: "Vaal Orb", cn: "瓦尔宝珠", icon: "game/poe2-vaal.webp" },
    { en: "Gemcutter's Prism", cn: "宝石匠的棱镜", icon: "game/poe2-gcp.webp" },
    { en: "Orb of Alchemy", cn: "点金石", icon: "game/poe2-alchemy.webp" },
    { en: "Regal Orb", cn: "富豪石", icon: "game/poe2-regal.webp" }
  ];

  function buildPriceRatesHtml(divE, chaosE, sourceBadge) {
    var icoStyle = 'width:18px;height:18px;vertical-align:-3px;margin-right:3px;';
    var dStr = divE ? (Number(divE) % 1 === 0 ? String(Number(divE)) : Number(divE).toFixed(1)) : "?";
    var cStr = chaosE ? (Number(chaosE) % 1 === 0 ? String(Number(chaosE)) : Number(chaosE).toFixed(1)) : "?";
    return '<img src="' + iconUrl("game/poe2-divine.webp") + '" width="18" height="18" style="' + icoStyle + '" onerror="this.onerror=null;this.style.display=\'none\'" alt="神圣石" title="神圣石" />1 D = ' +
      '<img src="' + iconUrl("game/poe2-exalted.webp") + '" width="18" height="18" style="' + icoStyle + '" onerror="this.onerror=null;this.style.display=\'none\'" alt="崇高石" title="崇高石" />' + escapeHtml(dStr) + ' E' +
      ' &nbsp;|&nbsp; ' +
      '<img src="' + iconUrl("game/poe2-chaos.webp") + '" width="18" height="18" style="' + icoStyle + '" onerror="this.onerror=null;this.style.display=\'none\'" alt="混沌石" title="混沌石" />1 C = ' + escapeHtml(cStr) + ' E' +
      (sourceBadge ? (' ' + sourceBadge) : '');
  }

  function jumpToMarketItem(queryText, cat) {
    switchToPage("farm");
    var qEl = document.getElementById("txtMktQuery");
    var catEl = document.getElementById("selMktCategory");
    var sortEl = document.getElementById("selMktSort");
    var budgetEl = document.getElementById("numMktBudget");
    if (qEl) qEl.value = queryText || "";
    if (catEl) catEl.value = cat || "ALL";
    if (budgetEl) budgetEl.value = "";
    if (sortEl) sortEl.value = "price_desc";
    searchMarket(false);
  }

  function renderHomeHotTab() {
    var box = document.getElementById("homeHotList");
    if (!box) return;
    var m = state.homeMarket;
    var items = (m && m.items) || [];
    var tab = state.homeHotTab || "hot";
    var filtered = [];
    if (tab === "unique") {
      filtered = items.filter(function (it) { return marketCategory(it) === "unique"; });
    } else if (tab === "tablet") {
      filtered = items.filter(function (it) {
        var cat = marketCategory(it);
        var mp = String(it.metadata_path || "").toLowerCase();
        return cat === "tablet" || mp.indexOf("mapfragments") >= 0 || mp.indexOf("pinnacle") >= 0 || mp.indexOf("expedition") >= 0 || mp.indexOf("ultimatum") >= 0;
      });
    } else if (tab === "currency") {
      filtered = items.filter(function (it) {
        var mp = String(it.metadata_path || "").toLowerCase();
        var en = String(it.en || "").toLowerCase();
        return mp.indexOf("omen") >= 0 || mp.indexOf("essence") >= 0 || mp.indexOf("catalyst") >= 0 || en.indexOf("omen ") >= 0 || en.indexOf("essence ") >= 0;
      });
    } else {
      filtered = items.slice();
    }
    filtered.sort(function (a, b) { return Number(b.exalted || 0) - Number(a.exalted || 0); });
    if (filtered.length === 0) {
      box.innerHTML = '<div class="banner banner-info" style="margin:4px 0 0;">当前内置快照暂未包含该分类条目；点击上方 <b>「每日一键同步」</b> 即可实时拉取并叠加暗金与先驱碑牌行情。</div>';
      return;
    }
    box.innerHTML = filtered.slice(0, 8).map(function (it) {
      var cat = marketCategory(it);
      var label = cleanMarketLabel(it.cn || it.en || "—");
      var divVal = Number(it.divine || 0);
      var exVal = Number(it.exalted || 0);
      var divTxt = divVal >= 0.05 ? (divVal.toFixed(divVal >= 10 ? 1 : 2) + " D") : (exVal > 0 ? (exVal.toFixed(1) + " E") : "");
      // v3.2.4：主副价格同币种时隐藏副列，避免重复显示（如 1248 D 与 1248 D）
      if (divTxt && priceCurrencyCode(divTxt) === priceCurrencyCode(it.price)) divTxt = "";
      var subHtml = divTxt ? (' <span class="muted mono">' + escapeHtml(divTxt) + '</span>') : '';
      var queryKey = it.en || label;
      return '<button type="button" class="home-hot-row" data-jump-q="' + escapeHtml(queryKey) + '">' +
        '<span class="home-hot-left">' +
          renderMarketImgTag("mkt-icon", it, cat) +
          '<span class="home-hot-name">' + escapeHtml(label) + '</span>' +
        '</span>' +
        '<span class="home-hot-right">' +
          '<span class="mkt-price">' + escapeHtml(fmtPriceUnit(it.price || "—")) + '</span>' + subHtml +
        '</span></button>';
    }).join("");
    var rows = box.querySelectorAll(".home-hot-row");
    for (var i = 0; i < rows.length; i++) {
      rows[i].addEventListener("click", function () {
        jumpToMarketItem(this.getAttribute("data-jump-q"), "ALL");
      });
    }
  }

  function renderHomeMarket() {
    var grid = document.getElementById("homeCoreCurrencies");
    var metaEl = document.getElementById("homeMarketMeta");
    var m = state.homeMarket;
    if (!grid || !m) return;
    var items = m.items || [];
    var dRateRaw = Number(m.divine_exalted);
    var cRateRaw = Number(m.chaos_exalted);
    var dRate = (isFinite(dRateRaw) && dRateRaw > 0) ? dRateRaw : 0;
    var cRate = (isFinite(cRateRaw) && cRateRaw > 0) ? cRateRaw : 0;
    var byEn = {};
    for (var i = 0; i < items.length; i++) {
      var enKey = String(items[i].en || "").trim().toLowerCase();
      if (enKey && !byEn[enKey]) byEn[enKey] = items[i];
    }
    var snapTime = (m.fetched_at || "").slice(5, 16).replace("T", " ");
    if (metaEl) {
      metaEl.textContent = (m.league || "—") +
        (snapTime ? (" · 更新于 " + snapTime) : "") +
        " · " + (m.has_live_cache ? "实时物价" : "内置快照") + " (" + items.length + " 项)";
    }

    var cards = [];
    for (var j = 0; j < CORE_CURRENCY_SPECS.length; j++) {
      var spec = CORE_CURRENCY_SPECS[j];
      var hit = byEn[spec.en.toLowerCase()];
      if (!hit) continue;
      var subText = "";
      if (spec.en === "Divine Orb") {
        if (dRate > 0) subText = "≈ " + (dRate % 1 === 0 ? dRate : dRate.toFixed(1)) + " E";
      } else if (spec.en === "Chaos Orb") {
        if (cRate > 0) subText = "≈ " + cRate.toFixed(1) + " E";
      } else {
        var dVal = Number(hit.divine || 0);
        var exVal = Number(hit.exalted || 0);
        if (dVal >= 0.05) subText = "≈ " + dVal.toFixed(dVal >= 10 ? 1 : 2) + " D";
        else if (exVal > 0) subText = "≈ " + exVal.toFixed(1) + " E";
      }
      // v3.2.4：主副价格同币种时隐藏副列（如主价 1 D、副价 ≈ 1 D），异币种才保留换算值
      if (subText && priceCurrencyCode(subText) === priceCurrencyCode(hit.price)) subText = "";
      var subHtml = subText
        ? ('</span> <span class="home-curr-sub">' + escapeHtml(subText) + '</span>')
        : '</span>';
      cards.push(
        '<button type="button" class="home-curr-card" data-jump-q="' + escapeHtml(spec.en) + '" title="点击在找货工作台定位 ' + escapeHtml(spec.cn) + '">' +
          '<img class="home-curr-ico" src="' + iconUrl(spec.icon) + '" width="32" height="32" onerror="this.onerror=null;this.style.display=\'none\'" alt="" />' +
          '<div class="home-curr-info">' +
            '<div class="home-curr-name">' + escapeHtml(cleanMarketLabel(hit.cn || spec.cn)) + '</div>' +
            '<div class="home-curr-en mono">' + escapeHtml(spec.en) + '</div>' +
            '<div class="home-curr-price"><span class="home-curr-val">' + escapeHtml(fmtPriceUnit(hit.price || "—")) + subHtml + '</div>' +
          '</div>' +
        '</button>'
      );
    }
    grid.innerHTML = cards.length > 0 ? cards.join("") : '<div class="muted">暂无行情数据</div>';
    var cardBtns = grid.querySelectorAll(".home-curr-card");
    for (var k = 0; k < cardBtns.length; k++) {
      cardBtns[k].addEventListener("click", function () {
        jumpToMarketItem(this.getAttribute("data-jump-q"), "ALL");
      });
    }
    renderHomeHotTab();

    // If --status hasn't populated a live price snapshot yet, show built-in snapshot rates immediately on top-right card
    var pl = (state.status && state.status.price_layer) || {};
    var rateEl = document.getElementById("cardPriceRates");
    if (rateEl && !pl.has_snapshot && m.divine_exalted) {
      var badge = m.has_live_cache ? '<span class="badge badge-ok">实时缓存</span>' : '<span class="badge badge-info">内置快照</span>';
      rateEl.innerHTML = buildPriceRatesHtml(m.divine_exalted, m.chaos_exalted, badge);
    }
  }

  async function loadHomeMarket(forceReload) {
    var r = await callHost("search_market", { query: "", limit: 2000, reload: !!forceReload });
    if (!r || !r.ok || !r.data) return;
    state.homeMarket = r.data;
    renderHomeMarket();
  }

  function renderHomeHotkeys(hk) {
    var box = document.getElementById("homeHotkeysBox");
    if (!box) return;
    hk = hk || {};
    var rows = [
      ["price_check", "悬浮查价", "Alt+E"],
      ["trade_search", "官网精确搜索", "Alt+Q"],
      ["wiki_lookup", "查看百科", "Alt+W"],
      ["hideout", "回藏身处", "F5"],
      ["toggle_main", "显示 / 隐藏窗口", "F7"],
      ["cheat_sheet", "奖励与地图速查", "Alt+C"],
      ["ledger_add", "加入拾取记账", "Alt+Shift+E"]
    ];
    box.innerHTML = rows.map(function (r) {
      var val = hk[r[0]] || r[2];
      return '<div class="toggle-row"><span>' + escapeHtml(r[1]) + '</span><kbd>' + escapeHtml(val || "未设置") + '</kbd></div>';
    }).join("");
  }
  // ---------- 找货工作台 (V5)：一键生成精确 trade2 搜索链接 ----------
  function buildTrade2SearchUrl(opts) {
    opts = opts || {};
    var base = String(opts.type || "").trim();
    var sockets = Number(opts.sockets);
    var maxPrice = Number(opts.maxPrice);
    var unit = opts.unit === "divine" ? "divine" : "exalted";
    var league = String(opts.league || "Standard").trim() || "Standard";
    var query = { status: { option: "online" } };
    if (base) query.type = base;
    var filters = {};
    if (isFinite(sockets) && sockets > 0) {
      filters.equipment_filters = { filters: { rune_sockets: { min: Math.round(sockets) } } };
    }
    if (isFinite(maxPrice) && maxPrice > 0) {
      filters.trade_filters = { filters: { price: { option: unit, max: maxPrice } } };
    }
    if (Object.keys(filters).length > 0) query.filters = filters;
    var payload = { query: query, sort: { price: "asc" } };
    return "https://www.pathofexile.com/trade2/search/poe2/" + encodeURIComponent(league) + "?q=" + encodeURIComponent(JSON.stringify(payload));
  }
  function currentTrade2Url() {
    var baseEl = document.getElementById("txtTrade2Base");
    var sockEl = document.getElementById("numTrade2Sockets");
    var budgetEl = document.getElementById("numMktBudget");
    var unitEl = document.getElementById("selMktBudgetUnit");
    var base = baseEl ? (baseEl.value || "").trim() : "";
    if (!base) {
      var qEl = document.getElementById("txtMktQuery");
      var qv = qEl ? (qEl.value || "").trim() : "";
      if (qv && /^[\x20-\x7e]+$/.test(qv)) base = qv; // 纯英文关键词可直接作为底材
    }
    var league = (state.marketMeta && state.marketMeta.league) || "Standard";
    return buildTrade2SearchUrl({
      type: base,
      sockets: sockEl ? sockEl.value : "",
      maxPrice: budgetEl ? budgetEl.value : "",
      unit: unitEl ? unitEl.value : "exalted",
      league: league
    });
  }
  function updateTrade2LinkOut(url) {
    var out = document.getElementById("trade2LinkOut");
    if (out) out.textContent = url;
    var warn = document.getElementById("trade2Warn");
    if (warn) {
      var baseEl = document.getElementById("txtTrade2Base");
      var hasBase = (baseEl && (baseEl.value || "").trim()) || (document.getElementById("txtMktQuery") && /^[\x20-\x7e]+$/.test((document.getElementById("txtMktQuery").value || "").trim()));
      warn.textContent = hasBase ? "" : "提示：未填写底材/暗金英文名，链接仅带在线状态与预算过滤（适合先看全站低价）；建议填写精确英文底材名。";
    }
  }
  async function openTrade2Search() {
    var url = currentTrade2Url();
    updateTrade2LinkOut(url);
    var r = await callHost("open_url", { url: url });
    toast(r && r.ok ? "已打开 trade2 精确搜索（在线 · 底材/符文孔 · 价格上限 · 升序）" : "无法打开浏览器链接");
  }
  async function copyTrade2Search() {
    var url = currentTrade2Url();
    updateTrade2LinkOut(url);
    await callHost("copy_text", { text: url });
    toast("已复制 trade2 精确搜索链接");
  }
  async function ensureMarketLoaded() {
    if (state.marketLoaded) return;
    await searchMarket();
  }

  async function loadWaystoneRules(showToast) {
    try {
      var r = await callHost("get_waystone_rules");
      if (!r.ok || !r.data) return;
      var box = document.getElementById("txtWaystoneRules");
      if (box) box.value = r.data.text || "";
      var hint = document.getElementById("waystoneRulesHint");
      if (hint) hint.textContent = r.data.has_user_override ? ("当前生效：用户覆盖（" + (r.data.user_path || "") + "）") : "当前生效：内置默认规则（assets/rules/waystone_mod_rules.json）";
      state.waystoneRulesLoaded = true;
      if (showToast) toast("已读取当前引路石危险词缀规则");
    } catch (e) {}
  }

  function switchToPage(target) {
    var btns = document.querySelectorAll(".nav-item");
    for (var j = 0; j < btns.length; j++) {
      if (btns[j].getAttribute("data-page") === target) btns[j].classList.add("active");
      else btns[j].classList.remove("active");
    }
    var pages = document.querySelectorAll(".page");
    for (var k = 0; k < pages.length; k++) pages[k].classList.remove("active");
    var el = document.getElementById("page-" + target);
    if (el) el.classList.add("active");
    if (target === "filters" && state.sfxItems.length === 0) loadSfxList();
    if (target === "settings" && !state.waystoneRulesLoaded) loadWaystoneRules();
    if (target === "farm") ensureMarketLoaded();
    if (target === "backups") loadBackups();
  }

  function bindNav() {
    var btns = document.querySelectorAll(".nav-item");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function () {
        switchToPage(this.getAttribute("data-page"));
      });
    }
  }

  function parseLastCliResult(cliReply) {
    if (!cliReply || !cliReply.data || !cliReply.data.last_event) return null;
    try { return JSON.parse(cliReply.data.last_event); } catch (e) { return null; }
  }

  async function refreshStatus() {
    if (!state.globalTaskActive) setProgress(15, "正在读取补丁、物价与过滤状态…");
    var r = await runCli(["--status"]);
    var last = parseLastCliResult(r);
    if (!state.globalTaskActive) setProgress(100, "状态已刷新");
    if (!last || last.type !== "result") {
      toast("状态刷新失败：" + (last && last.msg ? last.msg : "未知错误"));
      return;
    }
    var d = last.data || {};
    state.status = d;
    var g = d.game || {};
    var ver = g.version || {};
    document.getElementById("cardGameVer").innerHTML =
      escapeHtml(ver.version_tag || "未检测到游戏") + " " +
      (g.buildid_compatible ? '<span class="badge badge-ok">已适配</span>' : '<span class="badge badge-warn">跨版本</span>');
    var gpEl = document.getElementById("cardGamePath");
    gpEl.textContent = g.path || g.error || "请确认游戏已安装后刷新";
    gpEl.title = g.path || g.error || "";

    var patchEl = document.getElementById("cardPatchState");
    var alertBanner = document.getElementById("patchAlertBanner");
    if (g.patch_is_latest_1219) {
      patchEl.innerHTML = '<span class="badge badge-ok">已生效</span>';
      alertBanner.style.display = "none";
    } else if (g.patch_active) {
      patchEl.innerHTML = '<span class="badge badge-warn">有新版补丁</span>';
      alertBanner.textContent = g.patch_status_reason || "检测到旧版补丁，建议前往「汉化与物价」更新。";
      alertBanner.style.display = "block";
    } else {
      patchEl.innerHTML = '<span class="badge badge-err">未安装</span>';
      alertBanner.textContent = g.patch_status_reason || "游戏未安装汉化补丁，或已被游戏更新覆盖，可前往「汉化与物价」一键安装。";
      alertBanner.style.display = "block";
    }
    document.getElementById("cardFontState").textContent = "字体：" + (g.active_font_variant === "original" ? "游戏原版" : (g.active_font_variant === "sarasa" ? "狮尾珍珠完全体（Shiwei Pearl SC）" : "未知"));
    // v3.2.3：系统字体版本与内置字体不一致时警示并提供「修复系统字体」入口（兼容深/浅双色板 banner）
    var sf = d.system_font || {};
    var sfBanner = document.getElementById("systemFontBanner");
    var sfWarnText = document.getElementById("systemFontWarnText");
    if (sfBanner && sfWarnText) {
      if (sf.bundle_match === false) {
        var misFiles = (sf.mismatched_files || []).map(function (f) { return escapeHtml(f); }).join("、");
        sfWarnText.textContent = "检测到系统字体与内置字体版本不一致" + (misFiles ? "（" + misFiles + "）" : "") + "（当前底板使用字体文件名 ShiweiPearlSC-*.ttf），可能导致时钟/字形显示异常，请点击右侧修复；若一键修复失败，请从系统托盘彻底退出工具箱后重试。";
        sfBanner.style.display = "block";
      } else {
        sfWarnText.textContent = "";
        sfBanner.style.display = "none";
      }
    }

    var pl = d.price_layer || {};
    var staleBanner = document.getElementById("stalePriceBanner");
    if (pl.has_snapshot) {
      document.getElementById("cardPriceRates").innerHTML = buildPriceRatesHtml(pl.divine_exalted, pl.chaos_exalted, "");
      if (pl.is_stale_24h) {
        staleBanner.textContent = "本地物价已超过 24 小时未更新（上次：" + pl.updated_at + "），建议点「每日一键同步」。";
        staleBanner.style.display = "block";
      } else {
        staleBanner.style.display = "none";
      }
    } else if (state.homeMarket && state.homeMarket.divine_exalted) {
      document.getElementById("cardPriceRates").innerHTML = buildPriceRatesHtml(
        state.homeMarket.divine_exalted,
        state.homeMarket.chaos_exalted,
        '<span class="badge badge-info">内置快照</span>'
      );
      staleBanner.style.display = "none";
    } else {
      document.getElementById("cardPriceRates").textContent = "暂无物价快照";
      staleBanner.style.display = "none";
    }

    var fl = d.filters || {};
    document.getElementById("cardFilterSummary").textContent =
      "过滤 " + (fl.installed_filters || 0) + "/" + (fl.expected_filters || 5) + " 档 · 音效 " +
      (fl.installed_sfx || 0) + "/" + (fl.expected_sfx || 151) +
      (((d.custom_sfx || []).length > 0) ? (" · 自定义 " + d.custom_sfx.length) : "");

    // Update extension dict box
    var dictInfo = d.dictionary || {};
    var extD = dictInfo.extension || {};
    var extRt = dictInfo.extension_runtime || {};
    var dictReady = extD.exists && extRt.exists;
    var extVerTxt = state.extensionVersion ? ("v" + escapeHtml(state.extensionVersion)) : "未检测到";
    document.getElementById("extStatusBox").innerHTML =
      "<div><b>词典状态：</b>" + (dictReady ? ('<span class="badge badge-ok">已同步</span> ' + escapeHtml((extD.generated_at || "").slice(0, 16).replace("T", " "))) : '<span class="badge badge-warn">待同步</span>') + "</div>" +
      "<div style='margin-top:6px;'><b>内置扩展版本：</b>" + extVerTxt + "</div>" +
      "<div style='margin-top:4px;' class='mono muted'>" + escapeHtml(state.extensionDir) + "</div>";

    // Sync update center state
    if (d.update_state) {
      syncUpdateStateUi(d.update_state);
    }
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function populateSettingsUi(s, conflicts) {
    state.settings = s || {};
    applyTheme(s.resolved_theme || "dark");
    var radios = document.querySelectorAll('input[name="fontVariant"]');
    for (var i = 0; i < radios.length; i++) radios[i].checked = (radios[i].value === (s.font_variant || "sarasa"));
    document.getElementById("chkPriceCurrency").checked = s.price_patch_currency !== false;
    document.getElementById("chkPriceUniques").checked = s.price_patch_uniques !== false;
    document.getElementById("chkPriceTablets").checked = s.price_patch_tablets !== false;
    document.getElementById("chkPriceRumours").checked = s.price_patch_island_rumours !== false;
    document.getElementById("numMinListings").value = s.unique_min_listing_count || 3;
    document.getElementById("selLowConfMode").value = s.unique_low_confidence_mode || "tilde";
    document.getElementById("chkAutoSyncFilter").checked = s.filter_auto_sync !== false;
    document.getElementById("selProxyMode").value = s.proxy_mode || "system";
    document.getElementById("txtCustomProxy").value = s.custom_proxy || "";
    document.getElementById("selTheme").value = s.theme || "system";
    document.getElementById("numOpacity").value = s.overlay_opacity || 0.94;
    document.getElementById("numScale").value = s.overlay_scale || 1.0;
    document.getElementById("chkSampleCapture").checked = !!s.clipboard_sample_capture;
    document.getElementById("chkAutoStart").checked = !!s.auto_start;
    document.getElementById("chkStashWheel").checked = s.stash_wheel_enabled !== false;
    var pushSel = function (id, val) { var el = document.getElementById(id); if (el) el.value = val; };
    pushSel("selOverlayTheme", s.overlay_theme === "light" ? "light" : "dark");
    pushSel("selOverlayPosMode", s.overlay_position_mode === "cursor" ? "cursor" : "remember");
    var wv = (typeof s.whisper_sound_volume === "number") ? s.whisper_sound_volume : 80;
    var rngW = document.getElementById("rngWhisperVol");
    if (rngW) { rngW.value = wv; rngW.disabled = !!s.whisper_sound_muted; }
    var lblW = document.getElementById("lblWhisperVol");
    if (lblW) lblW.textContent = (s.whisper_sound_muted ? "静音" : (wv + "%"));
    var chkM = document.getElementById("chkWhisperMute");
    if (chkM) chkM.checked = !!s.whisper_sound_muted;

    state.palette = (s.filter_palette === "vivid" || s.filter_palette === "velvet") ? s.filter_palette : "neversink";
    renderPalettes();
    var cmdPairs = [["txtDndCommand", "/dnd"], ["txtRemainingCommand", "/remaining"], ["txtKickCommand", "/leave"]];
    cmdPairs.forEach(function (pr) {
      var el = document.getElementById(pr[0]);
      if (el) el.value = s[pr[0].replace("txt", "").replace("Command", "").toLowerCase() + "_command"] || pr[1];
    });
    var sites = String(s.extension_sites || "trade2,poe_ninja,pobbin,poe2scout").split(",");
    Object.keys(SITE_CHECKBOX_MAP).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.checked = sites.indexOf(SITE_CHECKBOX_MAP[id]) >= 0;
    });

    // data dir & topbar chips
    var dd = document.getElementById("chipDataDirText");
    if (dd) dd.textContent = s.data_dir || "—";
    var chipDd = document.getElementById("chipDataDir");
    if (chipDd) chipDd.title = s.data_dir || "";
    var sd = document.getElementById("setDataDir");
    if (sd) sd.textContent = s.data_dir || "—";
    var scr = document.getElementById("setCacheRoot");
    if (scr) scr.textContent = s.cache_root || "—";
    var scp = document.getElementById("setConfigPath");
    if (scp) scp.textContent = s.config_path || "—";
    var scl = document.getElementById("setCrashLog");
    if (scl) scl.textContent = s.crash_log || "—";
    var chipDpi = document.getElementById("chipDpiText");
    if (chipDpi) chipDpi.textContent = s.dpi_awareness || "—";
    var legacy = document.getElementById("legacyConfigBanner");
    if (legacy) {
      if (s.legacy_config_found) {
        legacy.textContent = "检测到旧版配置文件，当前已改用独立数据目录保存设置，旧配置不会覆盖当前设置。";
        legacy.style.display = "block";
      } else {
        legacy.style.display = "none";
      }
    }
    if (typeof s.official_logged_in === "boolean") {
      state.officialLoggedIn = s.official_logged_in;
      updateLoginChip();
    }
    if (s.proxy_warning !== undefined) applyProxyWarning(s.proxy_warning);

    renderHotkeys(s.hotkeys || {}, conflicts || {});
    renderHomeHotkeys(s.hotkeys || {});
  }

  function renderSfxIcon(filename) {
    var m = state.iconManifest;
    var rel = "";
    if (m && m.sfx && m.sfx[filename]) {
      var entry = m.sfx[filename];
      rel = typeof entry === "string" ? entry : (entry && entry.icon ? entry.icon : "");
    }
    if (!rel) {
      rel = "game/item-coin.webp";
    }
    return iconUrl(rel);
  }

  // ---------- 快捷键录制器：点击输入框后直接按下组合键即可，无需手写 "Alt+E" ----------
  var HK_MODIFIER_KEYS = { Control: 1, Shift: 1, Alt: 1, Meta: 1, OS: 1, AltGraph: 1, CapsLock: 1 };
  var HK_CODE_FIXED = {
    Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
    Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
    Space: "Space", Escape: "Esc", Enter: "Enter", NumpadEnter: "Enter", Tab: "Tab",
    Backspace: "Backspace", Delete: "Delete", Insert: "Insert", Home: "Home", End: "End",
    PageUp: "PgUp", PageDown: "PgDn", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
    CapsLock: "CapsLock", NumpadAdd: "Num+", NumpadSubtract: "Num-", NumpadMultiply: "Num*",
    NumpadDivide: "Num/", NumpadDecimal: "Num."
  };
  var HK_KEY_FIXED = {
    " ": "Space", Escape: "Esc", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete",
    Insert: "Insert", Home: "Home", End: "End", PageUp: "PgUp", PageDown: "PgDn",
    ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", CapsLock: "CapsLock"
  };
  var HK_KEY_PUNCT = {
    "`": "`", "~": "`", "-": "-", "_": "-", "=": "=", "+": "=", "[": "[", "{": "[", "]": "]", "}": "]",
    "\\": "\\", "|": "\\", ";": ";", ":": ";", "'": "'", "\"": "'", ",": ",", "<": ",", ".": ".", ">": ".", "/": "/", "?": "/"
  };
  function hkCodeToKey(code, key) {
    var m;
    if (code) {
      if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
      if ((m = /^Digit([0-9])$/.exec(code))) return m[1];
      if ((m = /^F([1-9]|1[0-9]|2[0-4])$/.exec(code))) return code;
      if ((m = /^Numpad([0-9])$/.exec(code))) return "Num" + m[1];
      if (HK_CODE_FIXED[code]) return HK_CODE_FIXED[code];
    }
    if (!key) return "";
    if (key.length === 1) {
      if (/[a-z]/i.test(key)) return key.toUpperCase();
      if (/[0-9]/.test(key)) return key;
      if (HK_KEY_PUNCT[key]) return HK_KEY_PUNCT[key];
      return "";
    }
    if (HK_KEY_FIXED[key]) return HK_KEY_FIXED[key];
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key;
    return "";
  }
  // 纯函数：把 keydown 事件转成规范化热键字符串（无法识别/只按了修饰键时返回空串）
  function hotkeyFromEvent(e) {
    if (!e) return "";
    var keyName = hkCodeToKey(e.code || "", e.key || "");
    if (!keyName) return "";
    if (e.key && HK_MODIFIER_KEYS[e.key] && !/^F[0-9]+$/.test(keyName)) return "";
    var parts = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Win");
    parts.push(keyName);
    return parts.join("+");
  }
  function attachHotkeyRecorder(input) {
    if (!input || input.getAttribute("data-hk-bound") === "1") return;
    input.setAttribute("data-hk-bound", "1");
    input.setAttribute("readonly", "readonly");
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");
    input.addEventListener("focus", function () { input.classList.add("hk-recording"); input.select && input.select(); });
    input.addEventListener("blur", function () { input.classList.remove("hk-recording"); });
    input.addEventListener("keydown", function (e) {
      // 阻止 WebView 默认行为（Ctrl+R 刷新 / 空格滚动 / Tab 跳走等），把按键用于录制
      e.preventDefault();
      e.stopPropagation();
      var k = e.key || "";
      if (k === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        if (input.value) { input.value = ""; input.setAttribute("data-hk-dirty", "1"); toast("已清除该快捷键（保存后生效）"); }
        else input.blur();
        return;
      }
      if (k === "Tab" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        input.blur();
        return;
      }
      var combo = hotkeyFromEvent(e);
      if (!combo) return; // 仅按修饰键：继续等待主键
      input.value = combo;
      input.setAttribute("data-hk-dirty", "1");
      input.classList.remove("hk-bad");
      input.blur();
    });
  }
  function wireHotkeyRecorders() {
    var ins = document.querySelectorAll("input[data-hk]");
    for (var i = 0; i < ins.length; i++) attachHotkeyRecorder(ins[i]);
  }

  function renderHotkeys(hk, conflicts) {
    var labels = {
      price_check: "悬浮查价",
      trade_search: "官网精确搜索",
      wiki_lookup: "打开 PoE2DB / Wiki",
      hideout: "回藏身处 (/hideout)",
      toggle_main: "显示/隐藏主控台",
      cheat_sheet: "速查表 (奖励/星级)",
      leave_party: "退出队伍 (/leave)",
      thank_trade: "发送感谢语",
      ledger_add: "加入连扫记账板",
      dnd: "勿扰 (/dnd)",
      remaining: "剩余怪物 (/remaining)",
      kick: "踢出队员（默认 /leave，可改 /kick <角色名>）",
      next_whisper: "下一条交易密语"
    };
    var html = "";
    Object.keys(labels).forEach(function (k) {
      var bad = conflicts && conflicts[k] ? " hk-bad" : "";
      html += '<div class="toggle-row"><span>' + labels[k] + '</span>' +
        '<input type="text" readonly data-hk="' + k + '" class="hk-input' + bad + '" aria-label="热键：' + escapeHtml(labels[k]) + '" placeholder="点击后按键" title="点击后直接按下组合键即可录制；Esc 清除绑定；留空表示不绑定" value="' + escapeHtml(hk[k] || "") + '" style="width:130px;text-align:center;" /></div>';
    });
    html += '<div class="toggle-desc" style="margin-top:6px;">点击输入框后直接按下组合键录制（如 Alt+E、Ctrl+1、F5、鼠标不可用）；按 Esc 清除绑定；留空表示不绑定该动作。点击下方预设可一键恢复。</div>';
    document.getElementById("hotkeyEditorBox").innerHTML = html;
    wireHotkeyRecorders();
    // P1-16：重绘热键编辑器后重跑可访问性增强（为全部 13 个热键输入框补齐 aria-label/说明）
    if (typeof enhanceA11y === "function") enhanceA11y();

    var cKeys = Object.keys(conflicts || {});
    var cBox = document.getElementById("hotkeyConflictBox");
    if (cKeys.length > 0) {
      cBox.innerHTML = '<div class="banner banner-warn">' +
        cKeys.map(function (k) { return escapeHtml((labels[k] || k) + "：" + conflicts[k]); }).join("<br/>") +
        '</div>';
    } else {
      cBox.innerHTML = '<span class="badge badge-ok">当前热键无冲突</span>';
    }
  }

  function renderOcr(ocr) {
    state.ocr = ocr;
    var box = document.getElementById("ocrStatusBox");
    if (!ocr) return;
    var langs = (ocr.available_languages || []).join(", ") || "无";
    var html = '<div><b>已安装 OCR 语言包：</b><span class="mono">' + escapeHtml(langs) + '</span> ' +
      (ocr.usable ? '<span class="badge badge-ok">可用</span>' : '<span class="badge badge-err">不可用</span>') + '</div>';
    if (!ocr.has_en || !ocr.has_zh_hant) {
      html += '<div class="banner banner-info" style="margin-top:8px;">当前缺少英文/繁体 OCR 语言包（中文识别器仍可识别数字与常见英文）。如需补充，请以管理员身份打开 PowerShell 执行：<br/>' +
        '<code class="mono">' + escapeHtml(ocr.install_hint_en) + '</code> ' +
        '<button class="btn btn-sm" id="btnCopyOcrCmd">复制命令</button></div>';
    }
    box.innerHTML = html;
    var copyBtn = document.getElementById("btnCopyOcrCmd");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        callHost("copy_text", { text: ocr.install_hint_en });
        toast("已复制 PowerShell OCR 安装命令");
      });
    }
  }

  function renderBrowsers(browsers) {
    state.browsers = browsers || [];
    var box = document.getElementById("browserButtons");
    if (!browsers || browsers.length === 0) {
      box.innerHTML = '<span class="muted">未自动探测到 Chrome / Edge / Brave，请点击左侧「复制扩展目录路径」手动加载。</span>';
      return;
    }
    box.innerHTML = browsers.map(function (b, idx) {
      return '<button class="btn btn-primary" data-bidx="' + idx + '">添加到 ' + escapeHtml(b.name) + '</button>';
    }).join("");
    var btns = box.querySelectorAll("button[data-bidx]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", async function () {
        var b = state.browsers[parseInt(this.getAttribute("data-bidx"), 10)];
        await callHost("open_browser_extensions", { exe_path: b.exe_path, url: b.extensions_url });
        toast("已复制 extension\\dist 路径并打开 " + b.name + " 扩展管理页！");
      });
    }
  }

  async function loadSfxList() {
    var r = await callHost("list_sfx");
    if (r.ok && r.data && r.data.items) {
      state.sfxItems = r.data.items;
      renderSfxTable();
    }
  }

  function renderSfxTable() {
    var q = (document.getElementById("txtSfxSearch").value || "").trim().toLowerCase();
    var srcF = state.sfxSourceFilter;
    var rows = state.sfxItems.filter(function (it) {
      if (srcF !== "ALL" && it.source_pack !== srcF) return false;
      if (q && it.filename.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var tb = document.getElementById("sfxTableBody");
    tb.innerHTML = rows.map(function (it) {
      var badge = it.is_custom ? '<span class="badge badge-warn">自定义</span>' : '<span class="badge badge-ok">官方</span>';
      return '<tr>' +
        '<td><span class="sfx-name"><img class="sfx-ico" src="' + escapeHtml(renderSfxIcon(it.filename)) + '" width="22" height="22" alt="" aria-hidden="true" onerror="this.style.display=\'none\'" /><span class="mono">' + escapeHtml(it.filename) + '</span></span></td>' +
        '<td>' + escapeHtml(it.source_pack) + '</td>' +
        '<td>' + escapeHtml(it.calibrated_vol) + '</td>' +
        '<td>' + badge + '</td>' +
        '<td>' +
          '<button class="btn btn-sm" data-play="' + escapeHtml(it.preview_url) + '">试听</button> ' +
          '<span class="dropzone" data-drop="' + escapeHtml(it.filename) + '">拖入替换</span> ' +
          '<button class="btn btn-sm" data-restore="' + escapeHtml(it.filename) + '">恢复</button>' +
        '</td></tr>';
    }).join("");

    var playBtns = tb.querySelectorAll("button[data-play]");
    var player = document.getElementById("sfxPreviewPlayer");
    for (var i = 0; i < playBtns.length; i++) {
      playBtns[i].addEventListener("click", function () {
        player.src = this.getAttribute("data-play");
        player.play().catch(function () {});
      });
    }
    var resBtns = tb.querySelectorAll("button[data-restore]");
    for (var j = 0; j < resBtns.length; j++) {
      resBtns[j].addEventListener("click", async function () {
        var fn = this.getAttribute("data-restore");
        var rr = await runCliGuarded(this, ["--restore-sfx", fn], "已恢复官方版：" + fn, "恢复失败");
        if (rr && rr.ok) loadSfxList();
      });
    }
    var drops = tb.querySelectorAll(".dropzone");
    for (var k = 0; k < drops.length; k++) {
      (function (dz) {
        var fn = dz.getAttribute("data-drop");
        dz.addEventListener("dragover", function (e) { e.preventDefault(); dz.classList.add("dragover"); });
        dz.addEventListener("dragleave", function () { dz.classList.remove("dragover"); });
        dz.addEventListener("drop", function (e) {
          e.preventDefault(); dz.classList.remove("dragover");
          var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (!file) return;
          var reader = new FileReader();
          reader.onload = async function () {
            var b64 = String(reader.result || "").split(",")[1] || "";
            var rr = await callHost("replace_sfx_file", { filename: fn, base64_mp3: b64 });
            toast(rr.ok ? ("已替换自定义语音：" + fn) : ("替换失败：" + (rr.data && rr.data.error)));
            loadSfxList();
          };
          reader.readAsDataURL(file);
        });
      })(drops[k]);
    }
  }

  async function loadBackups() {
    var r = await runCli(["--backup-list"]);
    var last = parseLastCliResult(r);
    var list = (last && last.data && last.data.backups) ? last.data.backups : [];
    var tb = document.getElementById("backupTableBody");
    if (list.length === 0) {
      tb.innerHTML = '<tr><td colspan="4" class="muted">暂无备份记录</td></tr>';
      return;
    }
    tb.innerHTML = list.map(function (b) {
      var tag = b.protected ? '<span class="badge badge-ok">首次基线 · 永久保护</span>' : '<span class="badge badge-info">' + escapeHtml(b.backup_kind) + '</span>';
      return '<tr><td class="mono">' + escapeHtml(b.folder_name) + '</td><td>' + tag + '</td><td>' + escapeHtml(b.created_at) + '</td>' +
        '<td><button class="btn btn-sm" data-bkp="' + escapeHtml(b.folder_name) + '">一键还原</button></td></tr>';
    }).join("");
    var btns = tb.querySelectorAll("button[data-bkp]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", async function () {
        var name = this.getAttribute("data-bkp");
        var rr = await runCliGuarded(this, ["--restore", name], "已恢复备份：" + name, "恢复失败");
        if (rr && rr.ok) refreshStatus();
      });
    }
  }

  function renderLedger(dto) {
    if (!dto) return;
    document.getElementById("ledgerSummary").textContent =
      "总计：" + (dto.total_items || 0) + " 项 | " + (dto.total_divine || 0) + " D (" + (dto.total_exalted || 0) + " E)";
    var tb = document.getElementById("ledgerBody");
    tb.innerHTML = (dto.entries || []).map(function (e) {
      return '<tr><td>' + escapeHtml(e.name) + '</td><td>' + e.count + '</td><td>' + escapeHtml(e.price_label || "—") + '</td><td>' + e.subtotal_exalted + '</td></tr>';
    }).join("");
  }

  function renderHistory(list) {
    var box = document.getElementById("priceHistoryBox");
    if (!list || list.length === 0) { box.textContent = "暂无查价记录"; return; }
    box.innerHTML = list.slice(0, 15).map(function (h) {
      var it = h.item || {};
      var tr = h.trade || {};
      var label = it.name_cn || it.base_type_cn || it.base_type_en || "";
      var price = tr.local_price ? localPriceCn(tr.local_price) : ((tr.listings && tr.listings[0]) ? fmtPriceCn(tr.listings[0].amount, tr.listings[0].currency) : (tr.source_label || ""));
      return '<div class="toggle-row"><span>[' + escapeHtml(h.time) + '] <b>' + escapeHtml(label) + '</b> (' + escapeHtml(rarityZh(it.rarity)) + ')</span><span class="badge badge-info">' + escapeHtml(price) + '</span></div>';
    }).join("");
  }

  function renderNetDiagTargetsHtml(targets, errMsg) {
    if (errMsg) {
      return '<div class="banner banner-err" style="margin:0;">网络连通性测试失败：' + escapeHtml(errMsg) + '</div>';
    }
    if (!targets || targets.length === 0) {
      return '<div class="banner banner-warn" style="margin:0;">未返回测速结果，请检查网络连接或代理设置。</div>';
    }
    var okCount = targets.filter(function (t) { return !!t.ok; }).length;
    var summaryClass = okCount === targets.length ? "banner-ok" : (okCount > 0 ? "banner-warn" : "banner-err");
    var summaryHtml = '<div class="banner ' + summaryClass + '" style="margin-bottom:8px;"><b>网络测速完成：</b>' +
      okCount + ' / ' + targets.length + ' 项可达</div>';
    var rowsHtml = targets.map(function (t) {
      var b = t.ok ? '<span class="badge badge-ok">HTTP ' + t.status_code + '</span>' : '<span class="badge badge-err">' + escapeHtml(t.error || ("HTTP " + t.status_code)) + '</span>';
      return '<div class="toggle-row"><span class="mono">' + escapeHtml(t.host) + '</span><span>' + t.latency_ms + ' ms ' + b + '</span></div>';
    }).join("");
    return summaryHtml + rowsHtml;
  }

  function applyNetDiagResult(r, includeWizard) {
    var netBox = document.getElementById("netDiagBox");
    var wizBox = document.getElementById("wizardDiagBox");
    var modal = document.getElementById("wizardModal");
    var syncWizard = !!includeWizard || (modal && modal.classList.contains("open"));
    var html = "";
    if (!r || !r.ok) {
      html = renderNetDiagTargetsHtml([], extractCliError(r, "网络测速执行失败"));
    } else {
      var last = parseLastCliResult(r);
      var targets = (last && last.data && last.data.targets) || [];
      html = renderNetDiagTargetsHtml(targets, null);
    }
    if (netBox) netBox.innerHTML = html;
    if (syncWizard && wizBox) wizBox.innerHTML = html;
  }

  function syncUpdateStateUi(u) {
    if (!u) return;
    if (u.version) {
      var vc = document.getElementById("chipVersion");
      var vl = document.getElementById("verLabel");
      var ucv = document.getElementById("updateCurrentVer");
      if (vc) vc.textContent = "v" + u.version;
      if (vl) vl.textContent = "v" + u.version;
      if (ucv) ucv.textContent = "当前版本：v" + u.version + " · 支持在线更新查价器、汉化补丁、物价引擎、过滤器与扩展";
    }
    state.rollbackAvailable = !!u.rollback_available;
    var rbBtn = document.getElementById("btnRollbackUpdate");
    if (rbBtn) {
      rbBtn.style.display = state.rollbackAvailable ? "" : "none";
      if (u.rollback_from_version) rbBtn.title = "回滚至 v" + u.rollback_from_version;
    }
    var pm = (u.pending_host_update && u.pending_host_update.manifest_path) || u.pending_host_manifest || "";
    if (pm) setPendingHostManifest(pm);
  }

  function setPendingHostManifest(manifestPath) {
    state.pendingHostManifest = manifestPath || "";
    var hasPending = !!state.pendingHostManifest;
    var btnR = document.getElementById("btnRestartForUpdate");
    var banR = document.getElementById("pendingRestartBanner");
    var chipU = document.getElementById("chipUpdateAvail");
    if (btnR) btnR.style.display = hasPending ? "" : "none";
    if (banR) banR.style.display = hasPending ? "block" : "none";
    if (chipU && hasPending) {
      chipU.textContent = "待重启更新";
      chipU.style.display = "";
    }
  }

  function renderUpdateCheckSummary(chk) {
    var box = document.getElementById("updateStatusBox");
    var chipU = document.getElementById("chipUpdateAvail");
    if (!box || !chk) return;
    state.lastUpdateCheck = chk;
    var lv = (chk.local_version && chk.local_version.toolbox_version) || "3.3.0";
    var rv = (chk.remote_version && chk.remote_version.toolbox_version) || lv;
    var hasCode = !!chk.code_update_available;
    var hasBins = !!chk.patch_bins_update_available;
    var hasAny = hasCode || hasBins;
    if (chipU) {
      if (state.pendingHostManifest) {
        chipU.textContent = "待重启更新";
        chipU.style.display = "";
      } else if (hasAny) {
        chipU.textContent = "发现新版本 v" + rv;
        chipU.style.display = "";
      } else {
        chipU.style.display = "none";
      }
    }
    if (typeof chk.rollback_available === "boolean") {
      state.rollbackAvailable = chk.rollback_available;
      var rbBtn = document.getElementById("btnRollbackUpdate");
      if (rbBtn) rbBtn.style.display = state.rollbackAvailable ? "" : "none";
    }
    if (chk.pending_host_update && chk.pending_host_update.manifest_path) {
      setPendingHostManifest(chk.pending_host_update.manifest_path);
    }
    var lines = [];
    if (hasAny) {
      lines.push('<div class="banner banner-ok" style="margin:0;"><b>发现可用更新：</b>v' + escapeHtml(lv) + ' → v' + escapeHtml(rv) +
        (chk.code_update_reason ? ('（' + escapeHtml(chk.code_update_reason) + '）') : '') +
        (hasBins ? ' · 包含新版游戏补丁底板' : '') + '</div>');
    } else {
      lines.push('<div class="banner banner-info" style="margin:0;">当前已是最新版本（v' + escapeHtml(lv) + '）' +
        (chk.code_update_reason ? (' · ' + escapeHtml(chk.code_update_reason)) : '') + '</div>');
    }
    if (chk.install_dir_writable === false) {
      lines.push('<div class="muted" style="margin-top:6px;">提示：当前安装目录为系统保护路径，应用更新时将自动请求管理员权限。</div>');
    }
    box.innerHTML = lines.join("");
  }

  async function triggerRestartForHostUpdate() {
    if (!state.pendingHostManifest) {
      toast("当前没有待重启应用的程序更新");
      return;
    }
    var r = await callHost("apply_pending_host_update", { manifest_path: state.pendingHostManifest });
    if (!r || !r.ok) {
      toast("启动更新重启失败：" + ((r && r.data && r.data.error) || "请重试"));
      return;
    }
    toast("正在关闭并替换为新版本，客户端将在几秒后自动重新打开…");
  }

  function openWizard() {
    var g = (state.status && state.status.game) || {};
    var ocr = state.ocr || {};
    var wmText = state.windowMode === "exclusive_fullscreen"
      ? '<span class="badge badge-err">检测到独占全屏，请改为「无边框窗口」以便显示悬浮窗</span>'
      : (state.windowMode === "borderless_windowed" ? '<span class="badge badge-ok">无边框窗口</span>' : '<span class="badge badge-info">游戏未运行或窗口化</span>');
    document.getElementById("wizardBody").innerHTML =
      '<div class="toggle-row"><span>1. 游戏目录</span><span class="mono">' + escapeHtml(g.path || "自动检测中") + '</span></div>' +
      '<div class="toggle-row"><span>2. 窗口模式</span>' + wmText + '</div>' +
      '<div class="toggle-row"><span>3. 文字识别 (OCR)</span><span>' + escapeHtml((ocr.available_languages || []).join(", ") || "未安装") + '</span></div>' +
      '<div class="toggle-row"><span>4. 网络代理</span><span>' + escapeHtml(state.settings.proxy_mode || "system") + '</span></div>';
    document.getElementById("wizardModal").classList.add("open");
  }

  function bindEvents() {
    var btnGtbToggleLog = document.getElementById("btnGtbToggleLog");
    if (btnGtbToggleLog) {
      btnGtbToggleLog.addEventListener("click", function () {
        var box = document.getElementById("gtbLogBox");
        if (!box) return;
        var open = box.style.display === "none";
        box.style.display = open ? "block" : "none";
        this.textContent = open ? "收起日志" : "查看日志";
        if (open) box.scrollTop = box.scrollHeight;
      });
    }
    var btnGtbDismiss = document.getElementById("btnGtbDismiss");
    if (btnGtbDismiss) btnGtbDismiss.addEventListener("click", dismissGlobalTask);

    var btnHomeRefreshMarket = document.getElementById("btnHomeRefreshMarket");
    if (btnHomeRefreshMarket) {
      btnHomeRefreshMarket.addEventListener("click", async function () {
        await loadHomeMarket(true);
        toast("已刷新首页本地行情快照");
      });
    }
    var btnHomeOpenFarm = document.getElementById("btnHomeOpenFarm");
    if (btnHomeOpenFarm) btnHomeOpenFarm.addEventListener("click", function () { switchToPage("farm"); });
    var btnHomeEditHotkeys = document.getElementById("btnHomeEditHotkeys");
    if (btnHomeEditHotkeys) btnHomeEditHotkeys.addEventListener("click", function () { switchToPage("settings"); });
    var hotPills = document.querySelectorAll("#homeHotTabs .pill");
    for (var hp = 0; hp < hotPills.length; hp++) {
      hotPills[hp].addEventListener("click", function () {
        for (var j = 0; j < hotPills.length; j++) { hotPills[j].classList.remove("active"); hotPills[j].setAttribute("aria-pressed", "false"); }
        this.classList.add("active");
        this.setAttribute("aria-pressed", "true");
        state.homeHotTab = this.getAttribute("data-hottab") || "hot";
        renderHomeHotTab();
      });
    }

    document.getElementById("btnRefreshStatus").addEventListener("click", function () {
      refreshStatus();
      loadHomeMarket(true);
    });
    document.getElementById("btnShowCheatSheet").addEventListener("click", function () { callHost("show_cheat_sheet"); });
    var btnRepairFont = document.getElementById("btnRepairSystemFont");
    if (btnRepairFont) btnRepairFont.addEventListener("click", async function () {
      try {
        await runCliGuarded(this, ["--repair-system-font"], "系统字体已修复", "修复系统字体失败");
      } finally {
        // v3.2.4：无论成功或失败都重新拉取 --status，及时刷新黄色警示条
        await refreshStatus();
      }
    });
    var btnToggleLog = document.getElementById("btnToggleLog");
    if (btnToggleLog) {
      btnToggleLog.addEventListener("click", function () {
        var b = document.getElementById("liveLogBox");
        if (b) b.style.display = b.style.display === "none" ? "block" : "none";
      });
    }
    var chipVer = document.getElementById("chipVersion");
    if (chipVer) chipVer.addEventListener("click", function () { switchToPage("settings"); });
    var chipUp = document.getElementById("chipUpdateAvail");
    if (chipUp) chipUp.addEventListener("click", function () { switchToPage("settings"); });
    var btnBannerRestart = document.getElementById("btnBannerRestart");
    if (btnBannerRestart) btnBannerRestart.addEventListener("click", triggerRestartForHostUpdate);
    var btnRestartForUpdate = document.getElementById("btnRestartForUpdate");
    if (btnRestartForUpdate) btnRestartForUpdate.addEventListener("click", triggerRestartForHostUpdate);
    document.getElementById("btnDailySync").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--daily-sync"], "每日一键同步完成！", "每日同步失败");
      if (r && r.ok) { await loadHomeMarket(true); refreshStatus(); }
    });
    document.getElementById("btnApplyPatch").addEventListener("click", async function () {
      var fv = document.querySelector('input[name="fontVariant"]:checked').value;
      var r = await runCliGuarded(this, ["--apply-patch", "--font", fv], "安全融合补丁安装完成！", "补丁安装失败");
      if (r && r.ok) { await loadHomeMarket(true); refreshStatus(); }
    });
    document.getElementById("btnApplyPatchNoPrice").addEventListener("click", async function () {
      var fv = document.querySelector('input[name="fontVariant"]:checked').value;
      var r = await runCliGuarded(this, ["--apply-patch", "--font", fv, "--no-prices"], "纯汉化补丁安装完成！", "纯汉化安装失败");
      if (r && r.ok) refreshStatus();
    });
    document.getElementById("btnPriceOnly").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--price-only"], "三项实时物价更新完成！", "物价更新失败");
      if (r && r.ok) { await loadHomeMarket(true); refreshStatus(); }
    });
    document.getElementById("btnCleanPrice").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--clean-price"], "三张表物价层已无损清除！", "清除物价失败");
      if (r && r.ok) { await loadHomeMarket(true); refreshStatus(); }
    });
    document.getElementById("btnRestoreBaseline").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--restore", "baseline"], "已完全还原到首次基线！", "还原失败");
      if (r && r.ok) refreshStatus();
    });
    document.getElementById("btnSavePriceCfg").addEventListener("click", async function () {
      var patch = {
        font_variant: document.querySelector('input[name="fontVariant"]:checked').value,
        price_patch_currency: document.getElementById("chkPriceCurrency").checked,
        price_patch_uniques: document.getElementById("chkPriceUniques").checked,
        price_patch_tablets: document.getElementById("chkPriceTablets").checked,
        price_patch_island_rumours: document.getElementById("chkPriceRumours").checked,
        unique_min_listing_count: parseInt(document.getElementById("numMinListings").value, 10) || 3,
        unique_low_confidence_mode: document.getElementById("selLowConfMode").value,
        price_unit_style: "abbr"
      };
      var r = await callHost("save_settings", { patch: patch });
      if (r.ok) {
        if (r.data && r.data.settings) state.settings = r.data.settings;
        toast("物价配置已保存！");
      } else {
        toast("物价配置保存失败：" + extractCliError(r, "请重试"));
      }
    });
    document.getElementById("btnSyncFilters").addEventListener("click", async function () {
      var pal = state.palette || "neversink";
      if (state.settings && pal !== state.settings.filter_palette) {
        var sr = await callHost("save_settings", { patch: { filter_palette: pal } });
        if (!sr || !sr.ok) { toast("保存配色设置失败：" + extractCliError(sr, "请重试")); return; }
        if (sr.data && sr.data.settings) state.settings = sr.data.settings;
      }
      var r = await runCliGuarded(this, ["--sync-filters", "--filter-palette", pal], "5 档过滤器与 151 项四源音效同步完成！", "过滤同步失败");
      // P1-10：忙碌/失败的 toast 统一交由 runCliGuarded 处理（旧实现又手写第二次文案不同的 toast，绕过 600ms 去重导致双弹窗）
      if (r && r.ok) {
        loadSfxList();
        refreshStatus();
      }
    });
    document.getElementById("btnUninstallFilters").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--uninstall-filters"], "已安全卸载托管过滤与官方语音（保留用户自改）", "卸载失败");
      if (r && r.ok) refreshStatus();
    });
    document.getElementById("chkAutoSyncFilter").addEventListener("change", function () {
      callHost("save_settings", { patch: { filter_auto_sync: this.checked } });
    });

    var pills = document.querySelectorAll("#sfxSourcePills .pill");
    for (var i = 0; i < pills.length; i++) {
      pills[i].addEventListener("click", function () {
        for (var j = 0; j < pills.length; j++) { pills[j].classList.remove("active"); pills[j].setAttribute("aria-selected", "false"); }
        this.classList.add("active");
        this.setAttribute("aria-selected", "true");
        state.sfxSourceFilter = this.getAttribute("data-src");
        renderSfxTable();
      });
      pills[i].addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.click(); }
      });
    }
    document.getElementById("txtSfxSearch").addEventListener("input", renderSfxTable);

    document.getElementById("btnSyncDictExt").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--export-dict", "--sync-extension"], "三语词典与轻量运行词库已导出并同步到扩展！", "词典同步失败");
      if (r && r.ok) refreshStatus();
    });
    document.getElementById("btnCopyExtPath").addEventListener("click", function () {
      callHost("copy_text", { text: state.extensionDir });
      toast("已复制扩展目录路径：" + state.extensionDir);
    });
    var btnOpenExtDir = document.getElementById("btnOpenExtDir");
    if (btnOpenExtDir) btnOpenExtDir.addEventListener("click", function () {
      callHost("open_extension_dir").then(function (r) {
        if (!r || !r.ok) toast("打开扩展目录失败：" + ((r && r.error) || "未知错误"));
      });
    });

    document.getElementById("btnReloadBackups").addEventListener("click", loadBackups);
    document.getElementById("btnRunAudit").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--audit"], "只读审计完成！", "审计失败");
      if (!r || !r.ok) return;
      var last = parseLastCliResult(r);
      document.getElementById("auditOutputBox").textContent = JSON.stringify(last ? last.data : r, null, 2);
    });

    document.getElementById("btnSaveProxy").addEventListener("click", async function () {
      var r = await callHost("save_settings", {
        patch: {
          proxy_mode: document.getElementById("selProxyMode").value,
          custom_proxy: document.getElementById("txtCustomProxy").value.trim()
        }
      });
      if (r.ok) {
        if (r.data && r.data.settings && r.data.settings.proxy_warning !== undefined) {
          applyProxyWarning(r.data.settings.proxy_warning);
        }
        toast("代理配置已保存并热应用到 WebView2 与 CLI！");
      }
    });
    document.getElementById("btnNetDiag").addEventListener("click", async function () {
      var loadingHtml = '<div class="banner banner-info" style="margin:0;">正在测试网络连通性，请稍候…</div>';
      var netBox = document.getElementById("netDiagBox");
      if (netBox) netBox.innerHTML = loadingHtml;
      var r = await runCliGuarded(this, ["--net-diag"], null, "网络测速失败");
      if (!r || !r.ok) return;
      applyNetDiagResult(r, false);
    });
    document.getElementById("btnOfficialLogin").addEventListener("click", function () { callHost("open_official_login"); });
    document.getElementById("btnSaveUiCfg").addEventListener("click", async function () {
      var r = await callHost("save_settings", {
        patch: {
          theme: document.getElementById("selTheme").value,
          overlay_opacity: parseFloat(document.getElementById("numOpacity").value) || 0.94,
          overlay_scale: parseFloat(document.getElementById("numScale").value) || 1.0,
          overlay_theme: document.getElementById("selOverlayTheme").value,
          overlay_position_mode: document.getElementById("selOverlayPosMode").value,
          whisper_sound_volume: parseInt(document.getElementById("rngWhisperVol").value, 10) || 0,
          whisper_sound_muted: document.getElementById("chkWhisperMute").checked,
          clipboard_sample_capture: document.getElementById("chkSampleCapture").checked,
          auto_start: document.getElementById("chkAutoStart").checked,
          stash_wheel_enabled: document.getElementById("chkStashWheel").checked
        }
      });
      if (r.ok && r.data && r.data.settings) {
        applyTheme(r.data.settings.resolved_theme);
        populateSettingsUi(r.data.settings, r.data.hotkey_conflicts || r.data.settings.hotkey_conflicts || {});
        toast("界面与系统设置已保存！");
      } else {
        toast("界面设置保存失败：" + extractCliError(r, "请重试"));
      }
    });
    var btnResetOverlayPos = document.getElementById("btnResetOverlayPos");
    if (btnResetOverlayPos) {
      btnResetOverlayPos.addEventListener("click", async function () {
        var r = await callHost("reset_overlay_position");
        if (r.ok) toast("悬浮窗与密语栏位置已复位！");
      });
    }
    var rngWhisperVol = document.getElementById("rngWhisperVol");
    if (rngWhisperVol) {
      rngWhisperVol.addEventListener("input", function () {
        var lbl = document.getElementById("lblWhisperVol");
        if (lbl) lbl.textContent = this.value + "%";
      });
      rngWhisperVol.addEventListener("change", function () {
        callHost("save_settings", { patch: { whisper_sound_volume: parseInt(this.value, 10) || 0 } });
      });
    }
    var chkWhisperMute = document.getElementById("chkWhisperMute");
    if (chkWhisperMute) {
      chkWhisperMute.addEventListener("change", async function () {
        var muted = this.checked;
        var rng = document.getElementById("rngWhisperVol");
        if (rng) rng.disabled = muted;
        var lbl = document.getElementById("lblWhisperVol");
        if (lbl) lbl.textContent = muted ? "静音" : (rng ? rng.value + "%" : "80%");
        await callHost("save_settings", { patch: { whisper_sound_muted: muted } });
      });
    }
    var btnPreviewWhisperSfx = document.getElementById("btnPreviewWhisperSfx");
    if (btnPreviewWhisperSfx) {
      btnPreviewWhisperSfx.addEventListener("click", async function () {
        await callHost("save_settings", {
          patch: {
            whisper_sound_volume: parseInt(document.getElementById("rngWhisperVol").value, 10) || 0,
            whisper_sound_muted: document.getElementById("chkWhisperMute").checked
          }
        });
        await callHost("preview_whisper_sound");
        toast("已播放密语提示音试听");
      });
    }
    var btnLoadWaystoneRules = document.getElementById("btnLoadWaystoneRules");
    if (btnLoadWaystoneRules) {
      btnLoadWaystoneRules.addEventListener("click", function () { loadWaystoneRules(true); });
    }
    var btnSaveWaystoneRules = document.getElementById("btnSaveWaystoneRules");
    if (btnSaveWaystoneRules) {
      btnSaveWaystoneRules.addEventListener("click", async function () {
        var txt = document.getElementById("txtWaystoneRules").value;
        var hint = document.getElementById("waystoneRulesHint");
        var r = null;
        try {
          r = await callHostWithTimeout("save_waystone_rules", { text: txt }, 8000);
        } catch (e) {
          if (hint) hint.textContent = "保存失败：请求超时，请检查规则 JSON 或稍后重试";
          toast("规则保存失败：请求超时");
          return;
        }
        if (r && r.ok && r.data) {
          state.waystoneRulesLoaded = true;
          if (hint) hint.textContent = "已保存用户覆盖：" + (r.data.path || "");
          toast("引路石危险词缀规则已保存并立即生效！");
        } else {
          var why = (r && r.error) ? r.error : extractCliError(r, "请检查 JSON 格式");
          if (hint) hint.textContent = "保存失败：" + why;
          toast("规则保存失败：" + why);
        }
      });
    }
    var btnResetWaystoneRules = document.getElementById("btnResetWaystoneRules");
    if (btnResetWaystoneRules) {
      btnResetWaystoneRules.addEventListener("click", async function () {
        var r = await callHost("reset_waystone_rules");
        if (r.ok) {
          toast("已清除用户覆盖，恢复内置危险词缀规则");
          loadWaystoneRules(true);
        }
      });
    }
    document.getElementById("btnPresetOverlay").addEventListener("click", async function () {
      var r = await callHost("apply_hotkey_preset", { preset: "poe_overlay" });
      if (r.ok) { populateSettingsUi(r.data.settings, r.data.hotkey_conflicts); toast("已切换到 PoE Overlay II 热键预设"); }
    });
    document.getElementById("btnPresetEe2").addEventListener("click", async function () {
      var r = await callHost("apply_hotkey_preset", { preset: "ee2" });
      if (r.ok) { populateSettingsUi(r.data.settings, r.data.hotkey_conflicts); toast("已切换到 EE2 热键预设"); }
    });
    document.getElementById("btnSaveHotkeys").addEventListener("click", async function () {
      var hk = {};
      var ins = document.querySelectorAll("input[data-hk]");
      for (var i = 0; i < ins.length; i++) hk[ins[i].getAttribute("data-hk")] = ins[i].value.trim();
      var normCmd = function (id, def) {
        var el = document.getElementById(id);
        var v = el ? String(el.value || "").trim() : "";
        if (!v) v = def;
        if (v.charAt(0) !== "/") v = "/" + v;
        return v;
      };
      var patch = {
        hotkeys: hk,
        dnd_command: normCmd("txtDndCommand", "/dnd"),
        remaining_command: normCmd("txtRemainingCommand", "/remaining"),
        kick_command: normCmd("txtKickCommand", "/leave")
      };
      var r = await callHost("save_settings", { patch: patch });
      if (r.ok) {
        var hkErr = (r.data && r.data.hotkey_errors) || {};
        var errKeys = Object.keys(hkErr);
        renderHotkeys(r.data.settings.hotkeys, r.data.hotkey_conflicts);
        renderHomeHotkeys(r.data.settings.hotkeys);
        populateSettingsUi(r.data.settings, r.data.hotkey_conflicts);
        if (errKeys.length > 0) {
          var eb = document.getElementById("hotkeyConflictBox");
          if (eb) {
            var prev = eb.innerHTML || "";
            eb.innerHTML = '<div class="banner banner-err">以下快捷键格式无法识别，已保留原值：<br/>' +
              errKeys.map(function (k) { return escapeHtml(k + "：" + hkErr[k]); }).join("<br/>") + '</div>' + prev;
          }
          toast("部分快捷键格式无法识别，已保留原值：" + hkErr[errKeys[0]]);
        } else {
          toast("快捷键与自定义单指令已保存并完成冲突检测！");
        }
      } else {
        toast("快捷键保存失败：" + extractCliError(r, "请检查按键格式"));
      }
    });
    document.getElementById("btnCheckUpdate").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--check-update"], null, "检查更新失败");
      if (!r || !r.ok) return;
      var last = parseLastCliResult(r);
      if (last && last.data) {
        renderUpdateCheckSummary(last.data);
        if (last.data.code_update_available || last.data.patch_bins_update_available) {
          toast("发现新版本，可点击「立即更新」升级");
        } else {
          toast("当前已是最新版本");
        }
      }
    });
    var btnApplyUpdate = document.getElementById("btnApplyUpdate");
    if (btnApplyUpdate) {
      btnApplyUpdate.addEventListener("click", async function () {
        var args = ["--update", "--defer-host-binaries"];
        var chkBins = document.getElementById("chkUpdateBins");
        var chkMirror = document.getElementById("chkAllowMirror");
        if (chkBins && !chkBins.checked) args.push("--code-only");
        if (chkMirror && chkMirror.checked) args.push("--allow-mirror-code");
        var r = await runCliGuarded(this, args, null, "更新失败");
        if (!r || !r.ok) return;
        var last = parseLastCliResult(r);
        var data = (last && last.data) || {};
        var cu = data.code_update || {};
        var pb = data.patch_bins_update || null;
        var box = document.getElementById("updateStatusBox");
        if (cu.restart_required && cu.pending_host_manifest) {
          setPendingHostManifest(cu.pending_host_manifest);
          if (box) {
            box.innerHTML = '<div class="banner banner-ok" style="margin:0;"><b>更新已下载：</b>程序与查价器已准备就绪，请点击上方 <b>「重启完成更新」</b> 自动替换并重启。</div>';
          }
          toast("更新已下载，点击「重启完成更新」即可生效");
          await refreshStatus();
          return;
        }
        var updatedCnt = (cu.updated_files || []).length + (cu.added_files || []).length;
        var binsCnt = (pb && pb.downloaded) ? pb.downloaded.length : 0;
        if (updatedCnt > 0 || binsCnt > 0) {
          if (box) {
            box.innerHTML = '<div class="banner banner-ok" style="margin:0;"><b>更新完成：</b>已更新 ' + updatedCnt + ' 项文件' +
              (binsCnt > 0 ? ('，同步 ' + binsCnt + ' 份游戏底板') : '') + '。</div>';
          }
          toast("更新完成！");
          if (cu.web_changed) {
            await callHost("reload_ui");
            return;
          }
          await loadHomeMarket(true);
          await refreshStatus();
        } else {
          if (box) box.innerHTML = '<div class="banner banner-info" style="margin:0;">当前已是最新版本，无需更新。</div>';
          toast("当前已是最新版本");
        }
      });
    }
    var btnRollbackUpdate = document.getElementById("btnRollbackUpdate");
    if (btnRollbackUpdate) {
      btnRollbackUpdate.addEventListener("click", async function () {
        var r = await runCliGuarded(this, ["--rollback-update", "--defer-host-binaries"], null, "回滚失败");
        if (!r || !r.ok) return;
        var last = parseLastCliResult(r);
        var rb = (last && last.data) || {};
        var box = document.getElementById("updateStatusBox");
        if (rb.restart_required && rb.pending_host_manifest) {
          setPendingHostManifest(rb.pending_host_manifest);
          if (box) box.innerHTML = '<div class="banner banner-warn" style="margin:0;">已恢复程序文件，点击「重启完成更新」即可完成回滚。</div>';
          toast("回滚已就绪，请点击「重启完成更新」");
          return;
        }
        if (box) box.innerHTML = '<div class="banner banner-ok" style="margin:0;">已回滚至上一版本（v' + escapeHtml(rb.restored_version || "") + '）。</div>';
        toast("已回滚到上一版本");
        await refreshStatus();
      });
    }
    document.getElementById("btnExportDiag").addEventListener("click", async function () {
      var r = await callHost("export_diagnostics");
      toast(r.ok ? ("已导出诊断包：" + r.data.path) : "导出失败");
    });
    document.getElementById("btnOpenWizard").addEventListener("click", openWizard);
    document.getElementById("btnWizardDone").addEventListener("click", function () {
      document.getElementById("wizardModal").classList.remove("open");
      callHost("save_settings", { patch: { first_run_completed: true } });
    });
    document.getElementById("btnWizardDiag").addEventListener("click", async function () {
      var loadingHtml = '<div class="banner banner-info" style="margin:0;">正在测试网络连通性，请稍候…</div>';
      var wizBox = document.getElementById("wizardDiagBox");
      var netBox = document.getElementById("netDiagBox");
      if (wizBox) wizBox.innerHTML = loadingHtml;
      if (netBox) netBox.innerHTML = loadingHtml;
      var r = await runCliGuarded(this, ["--net-diag"], null, "网络测速失败");
      if (!r) {
        if (wizBox) wizBox.innerHTML = '<div class="banner banner-warn" style="margin:0;">已有后台任务正在运行，请等待当前任务完成后重试。</div>';
        return;
      }
      if (!r.ok) return;
      applyNetDiagResult(r, true);
    });

    document.getElementById("btnParsePrice").addEventListener("click", async function () {
      var txt = document.getElementById("txtClipInput").value;
      var r = await callHost("parse_and_price", { clipboard_text: txt });
      var box = document.getElementById("parseResultBox");
      if (!r.ok) { box.innerHTML = '<span class="badge badge-err">' + escapeHtml(r.data && r.data.error) + '</span>'; return; }
      var it = r.data.item || {};
      var tr = r.data.trade || {};
      var html = '<div class="banner banner-ok"><b>' + escapeHtml(it.name_cn || it.base_type_cn || it.base_type_en) +
        '</b> (' + escapeHtml(it.base_type_en) + ') · ' + escapeHtml(rarityZh(it.rarity)) + ' · 语言=' + escapeHtml(it.language) + ' · 格式=' + escapeHtml(it.clipboard_format) + '</div>';
      if (it.total_dps > 0) html += '<div class="muted">总 DPS: <b>' + it.total_dps + '</b> (物理 ' + it.phys_dps + ' / 元素 ' + it.ele_dps + ')</div>';
      if (it.armour || it.evasion || it.energy_shield) html += '<div class="muted">防御: 护甲 ' + it.armour + ' / 闪避 ' + it.evasion + ' / 护盾 ' + it.energy_shield + '</div>';
      if (tr.local_price) html += '<div style="margin-top:6px;"><b>估价：</b><span class="badge badge-ok">' + escapeHtml(localPriceCn(tr.local_price)) + '</span> (' + escapeHtml(tr.source_label) + ')</div>';
      if (tr.warning) html += '<div class="muted" style="margin-top:4px;">' + escapeHtml(tr.warning) + '</div>';
      if (tr.listings && tr.listings.length > 0) {
        html += '<div style="margin-top:8px;">' + tr.listings.slice(0, 6).map(function (l) {
          return '<div class="toggle-row"><span>' + escapeHtml(fmtPriceCn(l.amount, l.currency)) + ' · ' + escapeHtml(l.account) + '</span>' +
            '<button class="btn btn-sm" data-wh="' + escapeHtml(l.whisper) + '">复制密语</button></div>';
        }).join("") + '</div>';
      }
      box.innerHTML = html;
      var whBtns = box.querySelectorAll("button[data-wh]");
      for (var i = 0; i < whBtns.length; i++) {
        whBtns[i].addEventListener("click", function () {
          var whText = String(this.getAttribute("data-wh") || "").trim();
          if (!whText) { toast("该挂单暂无密语文本（卖家可能已下线或关闭密语）"); return; }
          callHost("copy_text", { text: whText });
          toast("已复制交易密语！");
        });
      }
    });
    document.getElementById("btnAddLedger").addEventListener("click", async function () {
      var r = await callHost("ledger_add", { clipboard_text: document.getElementById("txtClipInput").value });
      if (r.ok) { renderLedger(r.data); toast("已加入连扫记账板！"); }
    });
    document.getElementById("btnLedgerClear").addEventListener("click", async function () {
      var r = await callHost("ledger_clear");
      if (r.ok) renderLedger(r.data);
    });
    document.getElementById("btnLedgerExport").addEventListener("click", async function () {
      var r = await callHost("ledger_export_csv");
      if (r.ok) toast("记账板 CSV 已导出：" + r.data.path);
    });

    // ---------- V2/V4/V5 additions ----------
    var topLogin = document.getElementById("btnTopLogin");
    if (topLogin) topLogin.addEventListener("click", function () { callHost("open_official_login"); toast("已打开官网登录窗口，登录后重启自动保持登录"); });
    var topLogout = document.getElementById("btnTopLogout");
    if (topLogout) topLogout.addEventListener("click", async function () {
      var r = await callHost("logout_official");
      if (r.ok) { state.officialLoggedIn = false; updateLoginChip(); toast("已退出官网登录并清除会话"); }
    });
    var logout2 = document.getElementById("btnLogoutOfficial");
    if (logout2) logout2.addEventListener("click", async function () {
      var r = await callHost("logout_official");
      if (r.ok) { state.officialLoggedIn = false; updateLoginChip(); toast("已退出官网登录并清除会话"); }
    });
    var openDataDirBtns = ["btnTopOpenDataDir", "btnOpenDataDir2"];
    openDataDirBtns.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener("click", function () { callHost("open_data_dir"); });
    });

    var btnApplyPalette = document.getElementById("btnApplyPalette");
    if (btnApplyPalette) btnApplyPalette.addEventListener("click", async function () {
      var pal = state.palette || "neversink";
      var palTitle = (PALETTES[pal] && PALETTES[pal].title) || pal;
      var sr = await callHost("save_settings", { patch: { filter_palette: pal } });
      if (!sr || !sr.ok) { toast("保存配色失败：" + extractCliError(sr, "请重试")); return; }
      if (sr.data && sr.data.settings) state.settings = sr.data.settings;
      toast("已保存配色「" + palTitle + "」，正在重新生成 5 档过滤器…");
      var r = await runCliGuarded(this, ["--sync-filters", "--filter-palette", pal], "5 档过滤器已按「" + palTitle + "」配色重新生成并部署！", "过滤器重新生成失败");
      if (r && r.ok) refreshStatus();
    });

    var btnSaveExtSites = document.getElementById("btnSaveExtSites");
    if (btnSaveExtSites) btnSaveExtSites.addEventListener("click", async function () {
      var ids = [];
      Object.keys(SITE_CHECKBOX_MAP).forEach(function (id) {
        var el = document.getElementById(id);
        if (el && el.checked) ids.push(SITE_CHECKBOX_MAP[id]);
      });
      var r = await callHost("save_settings", { patch: { extension_sites: ids.join(",") } });
      var hint = document.getElementById("extSitesHint");
      if (r.ok) {
        if (hint) hint.textContent = "已保存：" + (ids.length ? ids.join(" / ") : "全部关闭") + "（扩展选项页可同步开关）";
        toast("站点开关已保存（" + ids.length + " 个启用）");
      }
    });

    var btnMktSearch = document.getElementById("btnMktSearch");
    if (btnMktSearch) btnMktSearch.addEventListener("click", function () { searchMarket(false); });
    var btnMktReload = document.getElementById("btnMktReload");
    if (btnMktReload) btnMktReload.addEventListener("click", async function () { await searchMarket(true); toast("已从磁盘重新加载本地行情快照"); });
    var btnMakeTrade2 = document.getElementById("btnMakeTrade2");
    if (btnMakeTrade2) btnMakeTrade2.addEventListener("click", openTrade2Search);
    var btnCopyTrade2 = document.getElementById("btnCopyTrade2");
    if (btnCopyTrade2) btnCopyTrade2.addEventListener("click", copyTrade2Search);
    var txtTrade2Base = document.getElementById("txtTrade2Base");
    if (txtTrade2Base) txtTrade2Base.addEventListener("keydown", function (e) { if (e.key === "Enter") openTrade2Search(); });
    var txtMktQuery = document.getElementById("txtMktQuery");
    if (txtMktQuery) txtMktQuery.addEventListener("keydown", function (e) { if (e.key === "Enter") searchMarket(); });
  }

  async function loadIconManifest() {
    try {
      var resp = await fetch(ICON_BASE + "icon_manifest.json", { cache: "no-store" });
      if (resp && resp.ok) {
        state.iconManifest = await resp.json();
      }
    } catch (e) {
      state.iconManifest = null;
    }
  }

  async function loadItemArtIndex() {
    try {
      var resp = await fetch(ART_BASE + "item-art.json", { cache: "no-store" });
      if (!resp || !resp.ok) return;
      var doc = await resp.json();
      if (!doc || typeof doc !== "object") return;
      var bases = {}, uniques = {};
      var bs = doc.bases || {}, us = doc.uniques || {};
      Object.keys(bs).forEach(function (k) {
        if (Array.isArray(bs[k]) && bs[k][0]) bases[k.toLowerCase()] = String(bs[k][0]);
      });
      Object.keys(us).forEach(function (k) {
        if (Array.isArray(us[k]) && us[k][0]) uniques[k.toLowerCase()] = String(us[k][0]);
      });
      state.itemArt = { bases: bases, uniques: uniques };
    } catch (e) {
      state.itemArt = { bases: {}, uniques: {} };
    }
  }

  function enhanceA11y() {
    var els = document.querySelectorAll("input, select, textarea");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")) continue;
      if (el.id) {
        try { if (document.querySelector('label[for="' + el.id + '"]')) continue; } catch (e) {}
      }
      var row = el.closest ? el.closest(".toggle-row, .row, .between") : null;
      var txt = "";
      if (row) {
        var cands = row.querySelectorAll("b, .toggle-desc, span, label");
        for (var c = 0; c < cands.length; c++) {
          if (cands[c] === el || cands[c].contains(el)) continue;
          var s = (cands[c].textContent || "").trim();
          if (s) { txt = s; break; }
        }
      }
      if (txt) el.setAttribute("aria-label", txt.slice(0, 40));
    }
    var toastBar = document.getElementById("toastBar");
    if (toastBar && !toastBar.getAttribute("aria-live")) { toastBar.setAttribute("role", "status"); toastBar.setAttribute("aria-live", "polite"); }
    // 纯开关行：由 <label> 包裹形成单一完整热区（含输入框的行保持 div）
    var trows = document.querySelectorAll("div.toggle-row");
    for (var r = 0; r < trows.length; r++) {
      var row = trows[r];
      var chk = row.querySelector(':scope > input[type="checkbox"]');
      if (!chk) continue;
      if (row.querySelector('input:not([type="checkbox"]), select, textarea, button')) continue;
      var lab = document.createElement("label");
      lab.className = row.className;
      while (row.firstChild) lab.appendChild(row.firstChild);
      row.parentNode.replaceChild(lab, row);
      if (!chk.getAttribute("aria-label")) {
        var txtEl = lab.querySelector("b, span, div");
        var t = txtEl ? (txtEl.textContent || "").trim() : "";
        if (t) chk.setAttribute("aria-label", t.slice(0, 40));
      }
    }
  }

  async function boot() {
    bindNav();
    wireTitlebar();
    bindEvents();
    enhanceA11y();
    renderPalettes();
    renderHomeHotkeys({});
    try {
      await Promise.all([loadIconManifest(), loadItemArtIndex()]);
      var init = await callHostWithRetry("init", {}, 3500, 3);
      if (init && init.ok && init.data) {
        state.extensionDir = init.data.extension_dir || "";
        state.extensionVersion = init.data.extension_version || "";
        state.windowMode = init.data.window_mode || "not_running";
        setWindowMaximized(!!init.data.window_maximized);
        state.gameRunning = !!init.data.game_running;
        state.officialLoggedIn = !!init.data.official_logged_in;
        if (init.data.pending_host_manifest) setPendingHostManifest(init.data.pending_host_manifest);
        populateSettingsUi(init.data.settings || {}, init.data.hotkey_conflicts || {});
        updateGameChip();
        updateLoginChip();
        renderOcr(init.data.ocr);
        renderBrowsers(init.data.browsers);
        renderHistory(init.data.price_history || []);
        renderLedger(init.data.ledger);
        await loadHomeMarket(false);
        callHost("ui_ready");
        await refreshStatus();
        if (!state.settings.first_run_completed) {
          openWizard();
        }
        setInterval(pollRuntimeState, 15000);
      } else {
        callHost("ui_ready");
        toast("初始化通信超时，正在尝试重新连接…");
        setTimeout(pollRuntimeState, 1500);
      }
    } catch (e) {
      callHost("ui_ready");
    }
  }

  boot();
})();
