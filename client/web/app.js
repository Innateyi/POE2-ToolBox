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
    browsers: [],
    ocr: null,
    windowMode: "not_running",
    iconManifest: null,
    palette: "vivid",
    marketLoaded: false,
    marketItems: [],
    gameRunning: false,
    officialLoggedIn: false
  };

  var ICON_BASE = "https://icons.poe2helper.local/";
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
  // Mirrors real assets/filter/filter_config.json vivid & velvet [bg, text, border, priceTagColor] pills
  var PALETTES = {
    vivid: {
      title: "vivid · 鲜艳高亮 v4.0（默认）",
      desc: "高饱和鲜艳实底 + 亮色粗边框（全部 78 组边框色距 ≥ 48），暗金/碑牌/通货 5 色 [价格] 后缀对比度全达标。",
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
      title: "velvet · 经典丝绒（备选）",
      desc: "经典 AA 丝绒色板：低饱和沉稳深底质感，长时间刷图护眼，同样通过暗金/碑牌/通货 5 色 [价格] 可读性校验。",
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

  function toast(msg) {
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
    if (!box) return;
    box.textContent += (box.textContent ? "\n" : "") + line;
    box.scrollTop = box.scrollHeight;
  }

  function setProgress(pct, msg) {
    var bar = document.getElementById("globalProgressBar");
    var lbl = document.getElementById("globalProgressMsg");
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + "%";
    if (lbl && msg) lbl.textContent = msg;
  }

  function callHost(cmd, payload) {
    return new Promise(function (resolve) {
      var id = "r_" + (++reqSeq);
      pending[id] = resolve;
      var msg = Object.assign({ cmd: cmd, req_id: id }, payload || {});
      if (window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage(msg);
      } else {
        resolve({ ok: false, data: { error: "WebView2 bridge unavailable" } });
      }
    });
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
    if (btn) btn.disabled = true;
    try {
      var r = await runCli(args);
      if (r && r.ok) {
        if (okMsg) toast(okMsg);
      } else {
        setProgress(0, failPrefix || "任务失败");
        toast((failPrefix ? failPrefix + "：" : "") + extractCliError(r));
      }
      return r;
    } finally {
      cliBusy = false;
      if (btn) btn.disabled = false;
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
        return;
      }
      if (msg.type === "game_state_changed") {
        state.gameRunning = !!msg.game_running;
        if (msg.window_mode) state.windowMode = msg.window_mode;
        updateGameChip();
        return;
      }
    });
  }

  function applyTheme(resolvedTheme) {
    document.documentElement.setAttribute("data-theme", resolvedTheme === "light" ? "light" : "dark");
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
    txt.textContent = state.officialLoggedIn ? "已登录（仅内存）" : "未登录";
    if (btnLogin) btnLogin.style.display = state.officialLoggedIn ? "none" : "";
    if (btnLogout) btnLogout.style.display = state.officialLoggedIn ? "" : "none";
  }
  function applyProxyWarning(text) {
    var chip = document.getElementById("chipProxyWarn");
    var box = document.getElementById("proxyWarnBox");
    if (chip) {
      if (text) { chip.textContent = "⚠ 代理提示"; chip.style.display = ""; chip.title = text; }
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
      return '<div class="palette-card' + (active ? " active" : "") + '" data-palette="' + k + '">' +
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
    }
    var hint = document.getElementById("paletteHint");
    if (hint) hint.textContent = "当前选择：" + PALETTES[state.palette].title + "（点击卡片切换预览；点击右侧按钮保存并重新生成过滤器生效）";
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
  function marketIconFor(it, cat) {
    var hay = [it.metadata_path, it.en, it.cn].join(" ").toLowerCase();
    if (hay.indexOf("mirror") >= 0 || hay.indexOf("魔镜") >= 0) return "game/poe2-mirror.webp";
    if (hay.indexOf("divine") >= 0 || hay.indexOf("神圣") >= 0) return "game/poe2-divine.webp";
    if (hay.indexOf("exalted") >= 0 || hay.indexOf("崇高") >= 0) return "game/poe2-exalted.webp";
    if (hay.indexOf("chaos") >= 0 || hay.indexOf("混沌") >= 0) return "game/poe2-chaos.webp";
    if (hay.indexOf("vaal") >= 0 || hay.indexOf("瓦尔") >= 0) return "game/poe2-vaal.webp";
    if (hay.indexOf("regal") >= 0 || hay.indexOf("富豪") >= 0) return "game/poe2-regal.webp";
    if (hay.indexOf("alchemy") >= 0 || hay.indexOf("点金") >= 0) return "game/poe2-alchemy.webp";
    if (hay.indexOf("fractur") >= 0 || hay.indexOf("破溃") >= 0) return "game/poe2-fracturing.webp";
    if (hay.indexOf("essence") >= 0 || hay.indexOf("精华") >= 0) return "game/poe2-essence.webp";
    if (hay.indexOf("breach") >= 0 || hay.indexOf("裂隙") >= 0) return "game/atlas-breach.webp";
    if (hay.indexOf("omen") >= 0 || hay.indexOf("预兆") >= 0 || hay.indexOf("ritual") >= 0) return "game/atlas-ritual.webp";
    if (hay.indexOf("delirium") >= 0 || hay.indexOf("emotion") >= 0 || hay.indexOf("精炼") >= 0) return "game/atlas-delirium.webp";
    if (hay.indexOf("waystone") >= 0 || hay.indexOf("引路石") >= 0) return "game/poe2-waystone.webp";
    if (cat === "tablet") return "game/atlas-boss.webp";
    if (cat === "unique") return "game/atlas-unique-map.webp";
    if (cat === "currency") return "game/item-coin.webp";
    return "game/poe2-rarity.webp";
  }
  function renderMarketResults(data, query) {
    var items = (data && data.items) || [];
    var tb = document.getElementById("mktBody");
    var sum = document.getElementById("mktSummary");
    var dRate = data && data.divine_exalted ? data.divine_exalted : 250;
    if (sum) {
      sum.textContent = "联赛：" + (data.league || "—") + " · 快照时间：" + ((data.fetched_at || "").slice(0, 19).replace("T", " ")) +
        " · 1D = " + dRate + "E · 命中 " + items.length + " 条" + (query ? "（关键词：" + query + "）" : "");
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
      var ico = marketIconFor(it, cat);
      var div = it.divine != null ? Number(it.divine).toFixed(2) + " D" : "—";
      return '<tr><td><img class="mkt-icon" src="' + iconUrl(ico) + '" onerror="this.onerror=null;this.style.display=\'none\'" alt="" />' + escapeHtml(it.cn || it.en || "—") + '</td>' +
        '<td class="mono">' + escapeHtml(it.en || "—") + '</td><td>' + catLabel + '</td>' +
        '<td class="mkt-price">' + escapeHtml(it.price || "—") + '</td><td>' + escapeHtml(div) + '</td></tr>';
    }).join("");
  }
  async function searchMarket(forceReload) {
    var q = (document.getElementById("txtMktQuery").value || "").trim();
    var budget = parseFloat(document.getElementById("numMktBudget").value);
    var unit = document.getElementById("selMktBudgetUnit").value;
    var cat = document.getElementById("selMktCategory").value;
    var sort = document.getElementById("selMktSort").value;
    var r = await callHost("search_market", { query: q, limit: 2000, reload: !!forceReload });
    if (!r.ok) { toast("行情查询失败：" + ((r.data && r.data.error) || "请重试")); return; }
    var meta = r.data || {};
    var dRate = meta.divine_exalted || 250;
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
    var view = { league: meta.league, fetched_at: meta.fetched_at, divine_exalted: meta.divine_exalted, items: list.slice(0, 200) };
    renderMarketResults(view, q);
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

  function bindNav() {
    var btns = document.querySelectorAll(".nav-item");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function () {
        var target = this.getAttribute("data-page");
        for (var j = 0; j < btns.length; j++) btns[j].classList.remove("active");
        this.classList.add("active");
        var pages = document.querySelectorAll(".page");
        for (var k = 0; k < pages.length; k++) pages[k].classList.remove("active");
        var el = document.getElementById("page-" + target);
        if (el) el.classList.add("active");
        if (target === "filters" && state.sfxItems.length === 0) loadSfxList();
        if (target === "farm") ensureMarketLoaded();
        if (target === "backups") loadBackups();
      });
    }
  }

  function parseLastCliResult(cliReply) {
    if (!cliReply || !cliReply.data || !cliReply.data.last_event) return null;
    try { return JSON.parse(cliReply.data.last_event); } catch (e) { return null; }
  }

  async function refreshStatus() {
    setProgress(15, "正在读取补丁、物价与过滤状态...");
    var r = await runCli(["--status"]);
    var last = parseLastCliResult(r);
    setProgress(100, "状态已刷新");
    if (!last || last.type !== "result") {
      toast("状态刷新失败：" + (last && last.msg ? last.msg : "未知错误"));
      return;
    }
    var d = last.data || {};
    state.status = d;
    var g = d.game || {};
    var ver = g.version || {};
    document.getElementById("cardGameVer").innerHTML =
      escapeHtml(ver.version_tag || "未探测") + " " +
      (g.buildid_compatible ? '<span class="badge badge-ok">1.0.0c 精确锁</span>' : '<span class="badge badge-warn">跨版本</span>');
    document.getElementById("cardGamePath").textContent = g.path || g.error || "请在设置或游戏安装后刷新";

    var patchEl = document.getElementById("cardPatchState");
    var alertBanner = document.getElementById("patchAlertBanner");
    if (g.patch_is_latest_1219) {
      patchEl.innerHTML = '<span class="badge badge-ok">1219 融合版生效中</span>';
      alertBanner.style.display = "none";
    } else if (g.patch_active) {
      patchEl.innerHTML = '<span class="badge badge-warn">旧版补丁（建议升级）</span>';
      alertBanner.textContent = g.patch_status_reason || "检测到旧版补丁，建议升级到 1219 融合版。";
      alertBanner.style.display = "block";
    } else {
      patchEl.innerHTML = '<span class="badge badge-err">未生效 / 需要重新安装</span>';
      alertBanner.textContent = g.patch_status_reason || "检测到补丁未生效（Steam 更新或验证文件后需要重新安装）。";
      alertBanner.style.display = "block";
    }
    document.getElementById("cardFontState").textContent = "当前字体：" + (g.active_font_variant === "original" ? "原版字体" : (g.active_font_variant === "sarasa" ? "更纱黑体" : "未知"));

    var pl = d.price_layer || {};
    var staleBanner = document.getElementById("stalePriceBanner");
    if (pl.has_snapshot) {
      var icoStyle = 'width:18px;height:18px;vertical-align:-3px;margin-right:3px;';
      document.getElementById("cardPriceRates").innerHTML =
        '<img src="' + iconUrl("game/poe2-divine.webp") + '" style="' + icoStyle + '" onerror="this.onerror=null;this.style.display=\'none\'" alt="D" />1D = ' +
        '<img src="' + iconUrl("game/poe2-exalted.webp") + '" style="' + icoStyle + '" onerror="this.onerror=null;this.style.display=\'none\'" alt="E" />' + escapeHtml(pl.divine_exalted || "?") + 'E' +
        ' &nbsp;|&nbsp; ' +
        '<img src="' + iconUrl("game/poe2-chaos.webp") + '" style="' + icoStyle + '" onerror="this.onerror=null;this.style.display=\'none\'" alt="C" />1C = ' + escapeHtml(pl.chaos_exalted || "?") + 'E';
      if (pl.is_stale_24h) {
        staleBanner.textContent = "物价快照已过期（超过 24 小时，上次更新：" + pl.updated_at + "），建议点击「每日一键同步」刷新最新行情。";
        staleBanner.style.display = "block";
      } else {
        staleBanner.style.display = "none";
      }
    } else {
      document.getElementById("cardPriceRates").textContent = "尚未同步本地物价快照";
      staleBanner.style.display = "none";
    }

    var fl = d.filters || {};
    document.getElementById("cardFilterSummary").textContent =
      "过滤 " + (fl.installed_filters || 0) + "/" + (fl.expected_filters || 5) + " 档 · 音效 " +
      (fl.installed_sfx || 0) + "/" + (fl.expected_sfx || 151) + " 项 · 自改 " + ((d.custom_sfx || []).length) + " 项";

    // Update extension dict box
    var dictInfo = d.dictionary || {};
    var assetsD = dictInfo.assets || {};
    var extD = dictInfo.extension || {};
    var extRt = dictInfo.extension_runtime || {};
    document.getElementById("extStatusBox").innerHTML =
      "<div><b>仓库三语词典：</b>" + (assetsD.exists ? escapeHtml("v" + assetsD.schema_version + " · " + assetsD.game_version + " (" + assetsD.generated_at + ")") : "未导出") + "</div>" +
      "<div style='margin-top:4px;'><b>扩展全量词典：</b>" + (extD.exists ? escapeHtml("已同步 (" + extD.generated_at + ")") : "尚未同步到 extension/dist/data/") + "</div>" +
      "<div style='margin-top:4px;'><b>扩展运行轻量词典：</b>" + (extRt.exists ? escapeHtml("已同步 (" + (extRt.generated_at || "OK") + ", " + Math.round((extRt.size_bytes || 0) / 1024) + " KB)") : "缺失 poe2_runtime_i18n.json") + "</div>" +
      "<div style='margin-top:4px;' class='mono'>目录：" + escapeHtml(state.extensionDir) + "</div>";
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
    document.getElementById("chkStashWheel").checked = !!s.stash_wheel_enabled;

    state.palette = (s.filter_palette === "velvet") ? "velvet" : "vivid";
    renderPalettes();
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
        legacy.textContent = "检测到旧版程序目录 config.json（%程序目录%\\config.json）。已启用纯安装版数据目录，旧配置仅作只读参考，不会写入新数据目录。";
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
      ledger_add: "加入连扫记账板"
    };
    var html = "";
    Object.keys(labels).forEach(function (k) {
      html += '<div class="toggle-row"><span>' + labels[k] + '</span>' +
        '<input type="text" data-hk="' + k + '" value="' + escapeHtml(hk[k] || "") + '" style="width:130px;text-align:center;" /></div>';
    });
    document.getElementById("hotkeyEditorBox").innerHTML = html;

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
      var badge = it.is_custom ? '<span class="badge badge-warn">用户自改 (SHA保护)</span>' : '<span class="badge badge-ok">官方四源</span>';
      return '<tr>' +
        '<td><span class="sfx-name"><img class="sfx-ico" src="' + escapeHtml(renderSfxIcon(it.filename)) + '" onerror="this.style.display=\'none\'" alt="" /><span class="mono">' + escapeHtml(it.filename) + '</span></span></td>' +
        '<td>' + escapeHtml(it.source_pack) + '</td>' +
        '<td>' + escapeHtml(it.calibrated_vol) + '</td>' +
        '<td>' + badge + '</td>' +
        '<td>' +
          '<button class="btn btn-sm" data-play="' + escapeHtml(it.preview_url) + '">试听</button> ' +
          '<span class="dropzone" data-drop="' + escapeHtml(it.filename) + '">拖入MP3替换</span> ' +
          '<button class="btn btn-sm" data-restore="' + escapeHtml(it.filename) + '">恢复官方</button>' +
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
        if (rr) loadSfxList();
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
        if (rr) refreshStatus();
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
      var price = tr.local_price || ((tr.listings && tr.listings[0]) ? (tr.listings[0].amount + " " + tr.listings[0].currency) : (tr.source_label || ""));
      return '<div class="toggle-row"><span>[' + escapeHtml(h.time) + '] <b>' + escapeHtml(label) + '</b> (' + escapeHtml(it.rarity) + ')</span><span class="badge badge-info">' + escapeHtml(price) + '</span></div>';
    }).join("");
  }

  function openWizard() {
    var g = (state.status && state.status.game) || {};
    var ocr = state.ocr || {};
    var wmText = state.windowMode === "exclusive_fullscreen"
      ? '<span class="badge badge-err">检测到独占全屏，请改为「无边框窗口」以便显示悬浮窗</span>'
      : (state.windowMode === "borderless_windowed" ? '<span class="badge badge-ok">无边框窗口（最佳）</span>' : '<span class="badge badge-info">游戏当前未运行或窗口化</span>');
    document.getElementById("wizardBody").innerHTML =
      '<div class="toggle-row"><span>1. 游戏目录探测</span><span class="mono">' + escapeHtml(g.path || "自动探测中") + '</span></div>' +
      '<div class="toggle-row"><span>2. 游戏窗口模式检测</span>' + wmText + '</div>' +
      '<div class="toggle-row"><span>3. WinRT OCR 语言包</span><span>' + escapeHtml((ocr.available_languages || []).join(", ") || "无") + '</span></div>' +
      '<div class="toggle-row"><span>4. 代理模式</span><span>' + escapeHtml(state.settings.proxy_mode || "system") + '</span></div>';
    document.getElementById("wizardModal").classList.add("open");
  }

  function bindEvents() {
    document.getElementById("btnRefreshStatus").addEventListener("click", refreshStatus);
    document.getElementById("btnShowCheatSheet").addEventListener("click", function () { callHost("show_cheat_sheet"); });
    document.getElementById("btnToggleLog").addEventListener("click", function () {
      var b = document.getElementById("liveLogBox");
      b.style.display = b.style.display === "none" ? "block" : "none";
    });
    document.getElementById("btnDailySync").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--daily-sync"], "每日一键同步完成！", "每日同步失败");
      if (r) refreshStatus();
    });
    document.getElementById("btnApplyPatch").addEventListener("click", async function () {
      var fv = document.querySelector('input[name="fontVariant"]:checked').value;
      var r = await runCliGuarded(this, ["--apply-patch", "--font", fv], "1219 融合补丁安装完成！", "补丁安装失败");
      if (r) refreshStatus();
    });
    document.getElementById("btnApplyPatchNoPrice").addEventListener("click", async function () {
      var fv = document.querySelector('input[name="fontVariant"]:checked').value;
      var r = await runCliGuarded(this, ["--apply-patch", "--font", fv, "--no-prices"], "纯汉化补丁安装完成！", "纯汉化安装失败");
      if (r) refreshStatus();
    });
    document.getElementById("btnPriceOnly").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--price-only"], "三项实时物价更新完成！", "物价更新失败");
      if (r) refreshStatus();
    });
    document.getElementById("btnCleanPrice").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--clean-price"], "三张表物价层已无损清除！", "清除物价失败");
      if (r) refreshStatus();
    });
    document.getElementById("btnRestoreBaseline").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--restore", "baseline"], "已完全还原到首次基线！", "还原失败");
      if (r) refreshStatus();
    });
    document.getElementById("btnSavePriceCfg").addEventListener("click", async function () {
      var patch = {
        font_variant: document.querySelector('input[name="fontVariant"]:checked').value,
        price_patch_currency: document.getElementById("chkPriceCurrency").checked,
        price_patch_uniques: document.getElementById("chkPriceUniques").checked,
        price_patch_tablets: document.getElementById("chkPriceTablets").checked,
        price_patch_island_rumours: document.getElementById("chkPriceRumours").checked,
        unique_min_listing_count: parseInt(document.getElementById("numMinListings").value, 10) || 3,
        unique_low_confidence_mode: document.getElementById("selLowConfMode").value
      };
      var r = await callHost("save_settings", { patch: patch });
      if (r.ok) toast("物价配置已保存！");
    });
    document.getElementById("btnSyncFilters").addEventListener("click", async function () {
      if (state.palette && state.settings && state.palette !== state.settings.filter_palette) {
        var sr = await callHost("save_settings", { patch: { filter_palette: state.palette } });
        if (sr && sr.ok && sr.data && sr.data.settings) state.settings = sr.data.settings;
      }
      var r = await runCliGuarded(this, ["--sync-filters", "--filter-palette", state.palette || "vivid"], "5 档过滤器与 151 项四源音效同步完成！", "过滤同步失败");
      if (r) { loadSfxList(); refreshStatus(); }
    });
    document.getElementById("btnUninstallFilters").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--uninstall-filters"], "已安全卸载托管过滤与官方语音（保留用户自改）", "卸载失败");
      if (r) refreshStatus();
    });
    document.getElementById("chkAutoSyncFilter").addEventListener("change", function () {
      callHost("save_settings", { patch: { filter_auto_sync: this.checked } });
    });

    var pills = document.querySelectorAll("#sfxSourcePills .pill");
    for (var i = 0; i < pills.length; i++) {
      pills[i].addEventListener("click", function () {
        for (var j = 0; j < pills.length; j++) pills[j].classList.remove("active");
        this.classList.add("active");
        state.sfxSourceFilter = this.getAttribute("data-src");
        renderSfxTable();
      });
    }
    document.getElementById("txtSfxSearch").addEventListener("input", renderSfxTable);

    document.getElementById("btnSyncDictExt").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--export-dict", "--sync-extension"], "三语词典与轻量运行词库已导出并同步到扩展！", "词典同步失败");
      if (r) refreshStatus();
    });
    document.getElementById("btnCopyExtPath").addEventListener("click", function () {
      callHost("copy_text", { text: state.extensionDir });
      toast("已复制扩展目录路径：" + state.extensionDir);
    });

    document.getElementById("btnReloadBackups").addEventListener("click", loadBackups);
    document.getElementById("btnRunAudit").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--audit"], "只读审计完成！", "审计失败");
      if (!r) return;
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
      var r = await runCliGuarded(this, ["--net-diag"], null, "网络测速失败");
      if (!r) return;
      var last = parseLastCliResult(r);
      var targets = (last && last.data && last.data.targets) || [];
      document.getElementById("netDiagBox").innerHTML = targets.map(function (t) {
        var b = t.ok ? '<span class="badge badge-ok">HTTP ' + t.status_code + '</span>' : '<span class="badge badge-err">' + escapeHtml(t.error || ("HTTP " + t.status_code)) + '</span>';
        return '<div class="toggle-row"><span class="mono">' + escapeHtml(t.host) + '</span><span>' + t.latency_ms + ' ms ' + b + '</span></div>';
      }).join("");
    });
    document.getElementById("btnOfficialLogin").addEventListener("click", function () { callHost("open_official_login"); });
    document.getElementById("btnSaveUiCfg").addEventListener("click", async function () {
      var r = await callHost("save_settings", {
        patch: {
          theme: document.getElementById("selTheme").value,
          overlay_opacity: parseFloat(document.getElementById("numOpacity").value) || 0.94,
          overlay_scale: parseFloat(document.getElementById("numScale").value) || 1.0,
          clipboard_sample_capture: document.getElementById("chkSampleCapture").checked,
          auto_start: document.getElementById("chkAutoStart").checked,
          stash_wheel_enabled: document.getElementById("chkStashWheel").checked
        }
      });
      if (r.ok && r.data && r.data.settings) {
        applyTheme(r.data.settings.resolved_theme);
        toast("界面与系统设置已保存！");
      }
    });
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
      var r = await callHost("save_settings", { patch: { hotkeys: hk } });
      if (r.ok) {
        renderHotkeys(r.data.settings.hotkeys, r.data.hotkey_conflicts);
        toast("快捷键已保存并完成冲突检测！");
      }
    });
    document.getElementById("btnCheckUpdate").addEventListener("click", async function () {
      var r = await runCliGuarded(this, ["--check-update"], null, "检查更新失败");
      if (!r || !r.ok) return;
      var last = parseLastCliResult(r);
      if (last && last.data && (last.data.code_update_available || last.data.patch_bins_update_available)) {
        toast("发现新版本，请在主控台或 CLI 执行更新！");
      } else {
        toast("当前已是最新版本");
      }
    });
    document.getElementById("btnExportDiag").addEventListener("click", async function () {
      var r = await callHost("export_diagnostics");
      toast(r.ok ? ("已导出诊断包：" + r.data.path) : "导出失败");
    });
    document.getElementById("btnOpenWizard").addEventListener("click", openWizard);
    document.getElementById("btnWizardDone").addEventListener("click", function () {
      document.getElementById("wizardModal").classList.remove("open");
      callHost("save_settings", { patch: { first_run_completed: true } });
    });
    document.getElementById("btnWizardDiag").addEventListener("click", function () {
      document.getElementById("btnNetDiag").click();
    });

    document.getElementById("btnParsePrice").addEventListener("click", async function () {
      var txt = document.getElementById("txtClipInput").value;
      var r = await callHost("parse_and_price", { clipboard_text: txt });
      var box = document.getElementById("parseResultBox");
      if (!r.ok) { box.innerHTML = '<span class="badge badge-err">' + escapeHtml(r.data && r.data.error) + '</span>'; return; }
      var it = r.data.item || {};
      var tr = r.data.trade || {};
      var html = '<div class="banner banner-ok"><b>' + escapeHtml(it.name_cn || it.base_type_cn || it.base_type_en) +
        '</b> (' + escapeHtml(it.base_type_en) + ') · ' + escapeHtml(it.rarity) + ' · 语言=' + escapeHtml(it.language) + ' · 格式=' + escapeHtml(it.clipboard_format) + '</div>';
      if (it.total_dps > 0) html += '<div class="muted">总 DPS: <b>' + it.total_dps + '</b> (物理 ' + it.phys_dps + ' / 元素 ' + it.ele_dps + ')</div>';
      if (it.armour || it.evasion || it.energy_shield) html += '<div class="muted">防御: 护甲 ' + it.armour + ' / 闪避 ' + it.evasion + ' / 护盾 ' + it.energy_shield + '</div>';
      if (tr.local_price) html += '<div style="margin-top:6px;"><b>估价：</b><span class="badge badge-ok">' + escapeHtml(tr.local_price) + '</span> (' + escapeHtml(tr.source_label) + ')</div>';
      if (tr.warning) html += '<div class="muted" style="margin-top:4px;">' + escapeHtml(tr.warning) + '</div>';
      if (tr.listings && tr.listings.length > 0) {
        html += '<div style="margin-top:8px;">' + tr.listings.slice(0, 6).map(function (l) {
          return '<div class="toggle-row"><span>' + escapeHtml(l.amount + " " + l.currency) + ' · ' + escapeHtml(l.account) + '</span>' +
            '<button class="btn btn-sm" data-wh="' + escapeHtml(l.whisper) + '">复制密语</button></div>';
        }).join("") + '</div>';
      }
      box.innerHTML = html;
      var whBtns = box.querySelectorAll("button[data-wh]");
      for (var i = 0; i < whBtns.length; i++) {
        whBtns[i].addEventListener("click", function () {
          callHost("copy_text", { text: this.getAttribute("data-wh") });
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
    if (topLogin) topLogin.addEventListener("click", function () { callHost("open_official_login"); toast("已打开官网登录窗口；登录完成后自动捕获会话（仅内存保存）"); });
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
      var sr = await callHost("save_settings", { patch: { filter_palette: state.palette } });
      if (!sr.ok) { toast("保存配色失败"); return; }
      toast("已保存配色「" + state.palette + "」，正在重新生成 5 档过滤器…");
      var r = await runCliGuarded(this, ["--sync-filters", "--filter-palette", state.palette], "5 档过滤器已按「" + state.palette + "」配色重新生成并部署！", "过滤器重新生成失败");
      if (r) refreshStatus();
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

  async function boot() {
    bindNav();
    bindEvents();
    await loadIconManifest();
    var init = await callHost("init");
    if (init.ok && init.data) {
      state.extensionDir = init.data.extension_dir || "";
      state.windowMode = init.data.window_mode || "not_running";
      state.gameRunning = !!init.data.game_running;
      state.officialLoggedIn = !!init.data.official_logged_in;
      populateSettingsUi(init.data.settings || {}, init.data.hotkey_conflicts || {});
      updateGameChip();
      updateLoginChip();
      renderOcr(init.data.ocr);
      renderBrowsers(init.data.browsers);
      renderHistory(init.data.price_history || []);
      renderLedger(init.data.ledger);
      await refreshStatus();
      if (!state.settings.first_run_completed) {
        openWizard();
      }
      setInterval(pollRuntimeState, 15000);
    }
  }

  boot();
})();
