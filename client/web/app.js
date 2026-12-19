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
    windowMode: "not_running"
  };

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
      pending[id] = resolve;
      pending[id + "_ev"] = onEvent || null;
      window.chrome.webview.postMessage({ cmd: "run_cli", req_id: id, args: args });
    });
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
      }
    });
  }

  function applyTheme(resolvedTheme) {
    document.documentElement.setAttribute("data-theme", resolvedTheme === "light" ? "light" : "dark");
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
      document.getElementById("cardPriceRates").textContent =
        "1D = " + (pl.divine_exalted || "?") + "E | 1C = " + (pl.chaos_exalted || "?") + "E";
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
    document.getElementById("extStatusBox").innerHTML =
      "<div><b>仓库三语词典：</b>" + (assetsD.exists ? escapeHtml("v" + assetsD.schema_version + " · " + assetsD.game_version + " (" + assetsD.generated_at + ")") : "未导出") + "</div>" +
      "<div style='margin-top:4px;'><b>扩展内置词典：</b>" + (extD.exists ? escapeHtml("已同步 (" + extD.generated_at + ")") : "尚未同步到 extension/dist/data/") + "</div>" +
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

    renderHotkeys(s.hotkeys || {}, conflicts || {});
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
        '<td class="mono">' + escapeHtml(it.filename) + '</td>' +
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
        var rr = await runCli(["--restore-sfx", fn]);
        toast(rr.ok ? ("已恢复官方版：" + fn) : ("恢复失败：" + fn));
        loadSfxList();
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
        var rr = await runCli(["--restore", name]);
        toast(rr.ok ? ("已恢复备份：" + name) : "恢复失败（若跨版本请先确认）");
        refreshStatus();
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
      var r = await runCli(["--daily-sync"]);
      toast(r.ok ? "每日一键同步完成！" : "每日同步失败，请查看实时日志");
      refreshStatus();
    });
    document.getElementById("btnApplyPatch").addEventListener("click", async function () {
      var fv = document.querySelector('input[name="fontVariant"]:checked').value;
      var r = await runCli(["--apply-patch", "--font", fv]);
      toast(r.ok ? "1219 融合补丁安装完成！" : "安装失败，请查看实时日志");
      refreshStatus();
    });
    document.getElementById("btnApplyPatchNoPrice").addEventListener("click", async function () {
      var fv = document.querySelector('input[name="fontVariant"]:checked').value;
      var r = await runCli(["--apply-patch", "--font", fv, "--no-prices"]);
      toast(r.ok ? "纯汉化补丁安装完成！" : "安装失败");
      refreshStatus();
    });
    document.getElementById("btnPriceOnly").addEventListener("click", async function () {
      var r = await runCli(["--price-only"]);
      toast(r.ok ? "三项实时物价更新完成！" : "物价更新失败");
      refreshStatus();
    });
    document.getElementById("btnCleanPrice").addEventListener("click", async function () {
      var r = await runCli(["--clean-price"]);
      toast(r.ok ? "三张表物价层已无损清除！" : "清除失败");
      refreshStatus();
    });
    document.getElementById("btnRestoreBaseline").addEventListener("click", async function () {
      var r = await runCli(["--restore", "baseline"]);
      toast(r.ok ? "已完全还原到首次基线！" : "还原失败");
      refreshStatus();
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
      var r = await runCli(["--sync-filters"]);
      toast(r.ok ? "5 档过滤器与 151 项四源音效同步完成！" : "同步失败");
      loadSfxList();
      refreshStatus();
    });
    document.getElementById("btnUninstallFilters").addEventListener("click", async function () {
      var r = await runCli(["--uninstall-filters"]);
      toast(r.ok ? "已安全卸载托管过滤与官方语音（保留用户自改）" : "卸载失败");
      refreshStatus();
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
      var r = await runCli(["--export-dict", "--sync-extension"]);
      toast(r.ok ? "三语词典已导出并同步到扩展！" : "词典同步失败");
      refreshStatus();
    });
    document.getElementById("btnCopyExtPath").addEventListener("click", function () {
      callHost("copy_text", { text: state.extensionDir });
      toast("已复制扩展目录路径：" + state.extensionDir);
    });

    document.getElementById("btnReloadBackups").addEventListener("click", loadBackups);
    document.getElementById("btnRunAudit").addEventListener("click", async function () {
      var r = await runCli(["--audit"]);
      var last = parseLastCliResult(r);
      document.getElementById("auditOutputBox").textContent = JSON.stringify(last ? last.data : r, null, 2);
      toast(r.ok ? "只读审计完成！" : "审计失败");
    });

    document.getElementById("btnSaveProxy").addEventListener("click", async function () {
      var r = await callHost("save_settings", {
        patch: {
          proxy_mode: document.getElementById("selProxyMode").value,
          custom_proxy: document.getElementById("txtCustomProxy").value.trim()
        }
      });
      if (r.ok) toast("代理配置已保存并热应用到 WebView2 与 CLI！");
    });
    document.getElementById("btnNetDiag").addEventListener("click", async function () {
      var r = await runCli(["--net-diag"]);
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
      var r = await runCli(["--check-update"]);
      var last = parseLastCliResult(r);
      toast(last && last.data && last.data.code_update_available ? "发现新版本，请在主控台执行更新！" : "当前已是最新版本");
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
  }

  async function boot() {
    bindNav();
    bindEvents();
    var init = await callHost("init");
    if (init.ok && init.data) {
      state.extensionDir = init.data.extension_dir || "";
      state.windowMode = init.data.window_mode || "not_running";
      populateSettingsUi(init.data.settings || {}, init.data.hotkey_conflicts || {});
      renderOcr(init.data.ocr);
      renderBrowsers(init.data.browsers);
      renderHistory(init.data.price_history || []);
      renderLedger(init.data.ledger);
      await refreshStatus();
      if (!state.settings.first_run_completed) {
        openWizard();
      }
    }
  }

  boot();
})();
