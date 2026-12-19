using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace Poe2AllInOne
{
    internal sealed class TrayAppContext : ApplicationContext
    {
        private readonly AppSettings _settings;
        private readonly CliBridge _cli;
        private readonly TradeApiClient _tradeClient;
        private readonly ScanLedger _ledger;
        private readonly HotkeyManager _hotkeys;
        private readonly ClientLogMonitor _logMonitor;
        private readonly OverlayForm _overlay;
        private readonly MainForm _mainForm;
        private readonly NotifyIcon _trayIcon;
        private Icon _trayOwnedIcon;
        private readonly System.Windows.Forms.Timer _stateTimer;
        private bool _lastGameRunning;

        private TrilingualDict _dict;
        private LocalMarketIndex _market;
        private DateTime _mapEnteredUtc = DateTime.MinValue;
        private string _currentZone = "";

        public TrayAppContext(AppSettings settings, bool startMinimized)
        {
            _settings = settings;
            _cli = new CliBridge(_settings);
            _tradeClient = new TradeApiClient(_settings);
            _ledger = new ScanLedger();
            _hotkeys = new HotkeyManager(_settings);
            _logMonitor = new ClientLogMonitor();
            _overlay = new OverlayForm(_settings, _tradeClient);
            _mainForm = new MainForm(
                _settings,
                _cli,
                GetOrLoadDict,
                GetOrLoadMarket,
                _tradeClient,
                _ledger,
                _hotkeys,
                _overlay);
            // Force Win32 handle creation immediately so --minimized startup still supports Invoke/BeginInvoke for hotkeys & whispers!
            IntPtr _ensureHandle = _mainForm.Handle;
            if (_ensureHandle == IntPtr.Zero) { }

            _trayIcon = new NotifyIcon();
            try
            {
                string icoPath = Path.Combine(_settings.RepoRoot, "client", "app_icon.ico");
                if (File.Exists(icoPath)) _trayOwnedIcon = new Icon(icoPath);
                else _trayOwnedIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                _trayIcon.Icon = _trayOwnedIcon ?? SystemIcons.Application;
            }
            catch { _trayIcon.Icon = SystemIcons.Application; }
            _trayIcon.Text = "POE2 全能助手 v3.0.0";
            _trayIcon.Visible = true;
            _trayIcon.ContextMenuStrip = BuildTrayMenu();
            _trayIcon.DoubleClick += delegate(object s, EventArgs e) { ShowMainWindow(); };

            _hotkeys.ActionTriggered += OnHotkeyAction;
            _hotkeys.ShowMainWindowRequested += ShowMainWindow;
            _hotkeys.Start();

            _overlay.OverlayActionRequested += OnOverlayAction;
            _overlay.LoginStateSynced += delegate(bool loggedIn)
            {
                _mainForm.PushLoginStateChanged(loggedIn, null);
            };

            _logMonitor.WhisperReceived += OnWhisperReceived;
            _logMonitor.ZoneChanged += OnZoneChanged;
            if (!string.IsNullOrEmpty(_settings.GameDir) && !_settings.IsSandbox)
            {
                _logMonitor.Start(_settings.GameDir);
            }

            _mainForm.ProxySettingsChanged += delegate()
            {
                _overlay.DisposeWebViewNow();
            };
            _mainForm.CliTaskCompleted += delegate()
            {
                // Python CLI rewrote config.json / prices.csv / dict -> drop caches so next lookup hot-reloads from disk
                _market = null;
                _dict = null;
                if (!string.IsNullOrEmpty(_settings.GameDir) && !_settings.IsSandbox)
                {
                    _logMonitor.Start(_settings.GameDir);
                }
            };
            _mainForm.MarketReloadRequested += delegate()
            {
                _market = null;
            };
            _mainForm.RestartForUpdateRequested += delegate()
            {
                ExitAll();
            };

            _lastGameRunning = NativeMethods.IsPoe2Running();
            _stateTimer = new System.Windows.Forms.Timer();
            _stateTimer.Interval = 3000;
            _stateTimer.Tick += delegate(object s, EventArgs e)
            {
                bool nowRunning = NativeMethods.IsPoe2Running();
                if (nowRunning != _lastGameRunning)
                {
                    _lastGameRunning = nowRunning;
                    _mainForm.PushGameStateChanged(nowRunning, NativeMethods.DetectPoe2WindowMode());
                }
            };
            _stateTimer.Start();

            if (!startMinimized)
            {
                ShowMainWindow();
            }
        }

        private ContextMenuStrip BuildTrayMenu()
        {
            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("显示主控台 (F7)", null, delegate(object s, EventArgs e) { ShowMainWindow(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("每日一键同步（物价 + 过滤 + 音效）", null, delegate(object s, EventArgs e) { RunQuickTrayCli("--daily-sync", "每日一键同步"); });
            menu.Items.Add("同步 5 档过滤器与 151 项音效", null, delegate(object s, EventArgs e) { RunQuickTrayCli("--sync-filters", "同步过滤器与音效"); });
            menu.Items.Add("网络测速诊断", null, delegate(object s, EventArgs e) { RunQuickTrayCli("--net-diag", "网络诊断"); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出 POE2 全能助手", null, delegate(object s, EventArgs e) { ExitAll(); });
            return menu;
        }

        private async void RunQuickTrayCli(string flag, string label)
        {
            try
            {
                _trayIcon.ShowBalloonTip(2000, "POE2 全能助手", "正在后台执行：" + label + "...", ToolTipIcon.Info);
                CliRunResult r = await _cli.RunAsync(new List<string> { flag }, null, true);
                if (r.ExitCode == 0)
                {
                    _settings.ReloadFromDisk();
                    _market = null;
                }
                _trayIcon.ShowBalloonTip(
                    3000,
                    "POE2 全能助手",
                    r.ExitCode == 0 ? (label + " 完成！") : (label + " 失败，请打开主控台查看详情。"),
                    r.ExitCode == 0 ? ToolTipIcon.Info : ToolTipIcon.Warning);
            }
            catch { }
        }

        private async void ShowMainWindow()
        {
            try
            {
                await _mainForm.ShowAndEnsureWebViewAsync();
            }
            catch { }
        }

        private TrilingualDict GetOrLoadDict()
        {
            if (_dict == null)
            {
                string path = Path.Combine(_settings.RepoRoot, "assets", "i18n", "poe2_trilingual_dict.json");
                _dict = TrilingualDict.LoadFromFile(path);
            }
            return _dict;
        }

        private LocalMarketIndex GetOrLoadMarket()
        {
            if (_market == null)
            {
                _market = LocalMarketIndex.Load(_settings.RepoRoot, _settings.CacheRoot);
            }
            return _market;
        }

        private async void OnHotkeyAction(string action)
        {
            try
            {
                if (action == "toggle_main")
                {
                    if (_mainForm.Visible) _mainForm.HideToTrayAndDisposeWebView();
                    else await _mainForm.ShowAndEnsureWebViewAsync();
                    return;
                }
                if (action == "hideout")
                {
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, "/hideout");
                    return;
                }
                if (action == "leave_party")
                {
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, "/leave");
                    return;
                }
                if (action == "thank_trade")
                {
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, _settings.ThankYouMessage);
                    return;
                }
                if (action == "cheat_sheet")
                {
                    TrilingualDict dict = GetOrLoadDict();
                    Dictionary<string, object> p = new Dictionary<string, object>();
                    p["mappins_rewards"] = dict.MappinsRewards;
                    p["world_areas"] = dict.WorldAreas;
                    await _overlay.ShowOverlayPayloadAsync("cheat_sheet", p, null);
                    return;
                }

                // Item-based hotkeys: capture Ctrl+Alt+C -> fallback Ctrl+C
                string clip = await HotkeyManager.CaptureItemClipboardAsync(_mainForm);
                if (string.IsNullOrWhiteSpace(clip)) return;

                if (_settings.ClipboardSampleCapture)
                {
                    SaveSanitizedClipboardSample(clip);
                }

                TrilingualDict d = GetOrLoadDict();
                ParsedItem item = ItemParser.Parse(clip, d);
                if (!item.Valid) return;

                if (action == "wiki_lookup")
                {
                    string q = !string.IsNullOrEmpty(item.NameEn) ? item.NameEn : item.BaseTypeEn;
                    string url = "https://poe2db.tw/cn/search?q=" + Uri.EscapeDataString(q ?? "");
                    Process.Start(url);
                    return;
                }

                LocalMarketIndex mkt = GetOrLoadMarket();
                string league = !string.IsNullOrEmpty(_settings.LastKnownLeague) ? _settings.LastKnownLeague : mkt.League;

                if (action == "trade_search")
                {
                    // Alt+Q: POST the parsed Trade2 query to obtain a queryId, then open the exact result page.
                    Dictionary<string, object> q = await _tradeClient.SearchQueryOnlyAsync(league, item, null);
                    string exactUrl = q.ContainsKey("search_url") && q["search_url"] != null ? q["search_url"].ToString() : "";
                    bool okQ = q.ContainsKey("ok") && q["ok"] is bool && (bool)q["ok"];
                    if (okQ && !string.IsNullOrEmpty(exactUrl))
                    {
                        Process.Start(exactUrl);
                    }
                    else
                    {
                        string baseUrl = q.ContainsKey("base_url") && q["base_url"] != null ? q["base_url"].ToString() : ("https://www.pathofexile.com/trade2/search/poe2/" + Uri.EscapeDataString(league));
                        string warn = q.ContainsKey("warning") && q["warning"] != null ? q["warning"].ToString() : "已降级为基础搜索页";
                        try { Process.Start(baseUrl); } catch { }
                        try { _trayIcon.ShowBalloonTip(3500, "POE2 全能助手 - 查价已降级", warn, ToolTipIcon.Warning); } catch { }
                        Dictionary<string, object> notice = new Dictionary<string, object>();
                        notice["message"] = warn;
                        notice["url"] = baseUrl;
                        try { await _overlay.ShowOverlayPayloadAsync("notice", notice, Cursor.Position); } catch { }
                    }
                    return;
                }

                if (action == "ledger_add")
                {
                    string lp; string ls;
                    mkt.TryLookupLocalPrice(item, out lp, out ls);
                    _ledger.AddItem(item, lp, mkt.DivineExalted, mkt.ChaosExalted);
                    await _overlay.ShowOverlayPayloadAsync("ledger", _ledger.ToSummaryDto(mkt.DivineExalted), Cursor.Position);
                    return;
                }

                if (action == "price_check")
                {
                    Dictionary<string, object> tradeRes = await _tradeClient.SearchAndFetchAsync(league, item, null, mkt);
                    _mainForm.RecordPriceHistory(item, tradeRes);
                    Dictionary<string, object> payload = new Dictionary<string, object>();
                    payload["item"] = item.ToDto();
                    payload["trade"] = tradeRes;
                    payload["raw_clipboard"] = clip;
                    Dictionary<string, object> rates1 = new Dictionary<string, object>();
                    rates1["divine_exalted"] = mkt.DivineExalted;
                    rates1["chaos_exalted"] = mkt.ChaosExalted;
                    payload["rates"] = rates1;
                    await _overlay.ShowOverlayPayloadAsync("price_check", payload, Cursor.Position);
                }
            }
            catch { }
        }

        private async void OnOverlayAction(Dictionary<string, object> msg)
        {
            string act = msg.ContainsKey("action") && msg["action"] != null ? msg["action"].ToString() : "";
            try
            {
                if (act == "whisper_cmd")
                {
                    string cmd = msg.ContainsKey("command") && msg["command"] != null ? msg["command"].ToString() : "";
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, cmd);
                }
                else if (act == "copy_whisper")
                {
                    string txt = msg.ContainsKey("text") && msg["text"] != null ? msg["text"].ToString() : "";
                    try { Clipboard.SetText(txt); } catch { }
                }
                else if (act == "open_url")
                {
                    string url = msg.ContainsKey("url") && msg["url"] != null ? msg["url"].ToString() : "";
                    if (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) Process.Start(url);
                }
                else if (act == "requery_trade")
                {
                    string raw = msg.ContainsKey("raw_clipboard") && msg["raw_clipboard"] != null ? msg["raw_clipboard"].ToString() : "";
                    List<Dictionary<string, object>> ovs = new List<Dictionary<string, object>>();
                    System.Collections.ArrayList arr = msg.ContainsKey("mod_overrides") ? msg["mod_overrides"] as System.Collections.ArrayList : null;
                    if (arr != null)
                    {
                        for (int i = 0; i < arr.Count; i++)
                        {
                            Dictionary<string, object> m = arr[i] as Dictionary<string, object>;
                            if (m != null) ovs.Add(m);
                        }
                    }
                    ParsedItem item = ItemParser.Parse(raw, GetOrLoadDict());
                    if (item.Valid)
                    {
                        LocalMarketIndex mkt = GetOrLoadMarket();
                        string league = !string.IsNullOrEmpty(_settings.LastKnownLeague) ? _settings.LastKnownLeague : mkt.League;
                        Dictionary<string, object> tradeRes = await _tradeClient.SearchAndFetchAsync(league, item, ovs, mkt);
                        Dictionary<string, object> payload = new Dictionary<string, object>();
                        payload["item"] = item.ToDto();
                        payload["trade"] = tradeRes;
                        payload["raw_clipboard"] = raw;
                        payload["mod_overrides"] = ovs;
                        Dictionary<string, object> rates2 = new Dictionary<string, object>();
                        rates2["divine_exalted"] = mkt.DivineExalted;
                        rates2["chaos_exalted"] = mkt.ChaosExalted;
                        payload["rates"] = rates2;
                        await _overlay.ShowOverlayPayloadAsync("price_check", payload, null, true);
                    }
                }
            }
            catch { }
        }

        private void OnWhisperReceived(TradeWhisperEvent ev)
        {
            if (_mainForm.IsDisposed) return;
            try
            {
                _mainForm.BeginInvoke(new Action(async delegate()
                {
                    Dictionary<string, object> payload = new Dictionary<string, object>();
                    payload["whisper"] = ev.ToDto();
                    payload["thank_you"] = _settings.ThankYouMessage;
                    payload["current_zone"] = _currentZone;
                    payload["map_elapsed_sec"] = _mapEnteredUtc != DateTime.MinValue ? (int)(DateTime.UtcNow - _mapEnteredUtc).TotalSeconds : 0;
                    await _overlay.ShowOverlayPayloadAsync("whisper_bar", payload, null);
                }));
            }
            catch { }
        }

        private void OnZoneChanged(ZoneChangeEvent ev)
        {
            _currentZone = ev.ZoneName;
            _mapEnteredUtc = ev.IsHideoutOrTown ? DateTime.MinValue : ev.EnteredUtc;
        }

        private void SaveSanitizedClipboardSample(string raw)
        {
            try
            {
                string dir = Path.Combine(_settings.CacheRoot, "clipboard_samples");
                Directory.CreateDirectory(dir);
                string fname = "real_" + DateTime.Now.ToString("yyyyMMdd_HHmmss_fff") + ".txt";
                File.WriteAllText(Path.Combine(dir, fname), ItemParser.SanitizeClipboardSample(raw), new System.Text.UTF8Encoding(false));
            }
            catch { }
        }

        private void ExitAll()
        {
            try { _stateTimer.Stop(); _stateTimer.Dispose(); } catch { }
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            if (_trayOwnedIcon != null)
            {
                try { _trayOwnedIcon.Dispose(); } catch { }
                _trayOwnedIcon = null;
            }
            _logMonitor.Dispose();
            _hotkeys.Dispose();
            _overlay.HideAndDisposeNow();
            _overlay.Dispose();
            _mainForm.AllowExit();
            _mainForm.DisposeWebViewNow();
            _mainForm.Close();
            _mainForm.Dispose();
            _tradeClient.Dispose();
            _cli.Dispose();
            ExitThread();
        }
    }

    internal static class Program
    {
        private const string SingleInstanceMutexName = @"Local\POE2_AllInOne_Helper_V2_Mutex";

        [STAThread]
        private static int Main(string[] args)
        {
            DpiHelper.EnablePerMonitorV2();
            try
            {
                ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
                try { ServicePointManager.SecurityProtocol |= (SecurityProtocolType)12288; } catch { } // Tls13 when supported by OS/.NET
                ServicePointManager.DefaultConnectionLimit = 64;
                ServicePointManager.Expect100Continue = false;
            }
            catch { }

            string cacheRoot = null;
            string configPath = null;
            string dataDir = null;
            string proxyOverride = null;
            string smokeReportPath = null;
            string smokeMutexOverride = null;
            bool noProxy = false;
            bool startMinimized = false;
            bool smokeTest = false;
            bool checkSingleInstanceOnly = false;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--data-dir" && i + 1 < args.Length) { dataDir = args[++i]; }
                else if (a == "--cache-root" && i + 1 < args.Length) { cacheRoot = args[++i]; }
                else if (a == "--config-path" && i + 1 < args.Length) { configPath = args[++i]; }
                else if (a == "--proxy" && i + 1 < args.Length) { proxyOverride = args[++i]; }
                else if (a == "--smoke-report" && i + 1 < args.Length) { smokeReportPath = args[++i]; }
                else if (a == "--smoke-mutex" && i + 1 < args.Length) { smokeMutexOverride = args[++i]; }
                else if (a == "--no-proxy") { noProxy = true; }
                else if (a == "--minimized") { startMinimized = true; }
                else if (a == "--smoke-test") { smokeTest = true; }
                else if (a == "--check-single-instance") { checkSingleInstanceOnly = true; }
            }

            // Isolate --smoke-test mutex from any live user instance running on the host machine.
            string activeMutexName = SingleInstanceMutexName;
            if (!string.IsNullOrEmpty(smokeMutexOverride))
            {
                activeMutexName = smokeMutexOverride;
            }
            else if (smokeTest)
            {
                activeMutexName = @"Local\POE2_AllInOne_Smoke_" + Guid.NewGuid().ToString("N");
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, activeMutexName, out createdNew))
            {
                if (!createdNew)
                {
                    if (!checkSingleInstanceOnly && !smokeTest)
                    {
                        NativeMethods.PostMessage(NativeMethods.HWND_BROADCAST, NativeMethods.WM_SHOW_MAIN_WINDOW, IntPtr.Zero, IntPtr.Zero);
                    }
                    return 2; // Single-instance guard triggered cleanly
                }

                if (checkSingleInstanceOnly)
                {
                    return 0;
                }

                string repoRoot = Path.GetDirectoryName(Application.ExecutablePath);
                AppSettings settings = new AppSettings(repoRoot, cacheRoot, configPath, dataDir);
                if (noProxy)
                {
                    settings.ProxyMode = "direct";
                    settings.CustomProxy = "";
                }
                else if (!string.IsNullOrEmpty(proxyOverride))
                {
                    settings.ProxyMode = "custom";
                    settings.CustomProxy = proxyOverride;
                }

                CrashLogger.Initialize(settings.DataDir);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += delegate(object s, ThreadExceptionEventArgs e)
                {
                    CrashLogger.Write("Application.ThreadException", e.Exception);
                };
                AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e)
                {
                    CrashLogger.Write("AppDomain.UnhandledException", e.ExceptionObject as Exception);
                };
                TaskScheduler.UnobservedTaskException += delegate(object s, UnobservedTaskExceptionEventArgs e)
                {
                    CrashLogger.Write("TaskScheduler.UnobservedTaskException", e.Exception);
                    try { e.SetObserved(); } catch { }
                };

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                if (!WebView2Runtime.EnsureAvailableOrPrompt(null))
                {
                    return 1;
                }

                if (smokeTest)
                {
                    return RunSmokeTest(settings, smokeReportPath, activeMutexName);
                }

                TrayAppContext ctx = new TrayAppContext(settings, startMinimized);
                Application.Run(ctx);
                GC.KeepAlive(mutex);
                return 0;
            }
        }

        private static int RunSmokeTest(AppSettings settings, string reportPath, string smokeMutexName)
        {
            Dictionary<string, object> rep = new Dictionary<string, object>();
            rep["sandbox_cache_root"] = settings.CacheRoot;
            rep["data_dir"] = settings.DataDir;
            rep["dpi_awareness_mode"] = DpiHelper.Mode;
            rep["dpi_awareness_query"] = DpiHelper.QueryCurrentAwareness();
            rep["webview2_runtime_version"] = WebView2Runtime.AvailableVersion;
            rep["proxy_mode"] = settings.ProxyMode;
            rep["webview2_proxy_args"] = settings.GetWebView2ProxyArguments();
            rep["python_proxy_args"] = settings.GetPythonCliProxyArgs();

            bool ok = true;
            try
            {
                // 1. Verify single-instance mutex blocks a second instance
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = Application.ExecutablePath;
                psi.Arguments = "--check-single-instance --smoke-mutex \"" + smokeMutexName + "\"";
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                using (Process p2 = Process.Start(psi))
                {
                    p2.WaitForExit(5000);
                    rep["second_instance_exit_code"] = p2.ExitCode;
                    if (p2.ExitCode != 2) ok = false;
                }

                // 2. Verify WinRT OCR zh-Hans-CN available
                OcrStatusInfo ocr = OcrHelper.ProbeStatus();
                rep["ocr_languages"] = ocr.AvailableLanguages;
                rep["ocr_zh_hans_usable"] = ocr.HasZhHans && ocr.Usable;
                if (!ocr.HasZhHans || !ocr.Usable) ok = false;

                // 3. Verify Python CLI bridge receives proxy args & sandbox cache-root (zero external writes)
                using (CliBridge cli = new CliBridge(settings))
                {
                    CliRunResult cr = cli.RunSync(new List<string> { "--backup-list" }, null, true);
                    rep["cli_exit_code"] = cr.ExitCode;
                    rep["cli_cmdline"] = cr.FullCommandLine;
                    rep["cli_ndjson_count"] = cr.NdjsonLines.Count;
                    if (cr.ExitCode != 0 || cr.NdjsonLines.Count == 0) ok = false;

                    // 4. Open MainForm WebView2 -> verify loaded -> close to tray (Dispose WebView2) -> verify memory <= 30 MB & 0 lingering WebView2 browser proc
                    TradeApiClient tc = new TradeApiClient(settings);
                    ScanLedger ledger = new ScanLedger();
                    HotkeyManager hk = new HotkeyManager(settings);
                    OverlayForm ov = new OverlayForm(settings, tc);
                    MainForm mf = new MainForm(
                        settings,
                        cli,
                        delegate() { return TrilingualDict.LoadFromFile(Path.Combine(settings.RepoRoot, "assets", "i18n", "poe2_trilingual_dict.json")); },
                        delegate() { return LocalMarketIndex.Load(settings.RepoRoot, settings.CacheRoot); },
                        tc, ledger, hk, ov);

                    bool formDone = false;
                    mf.Shown += async delegate(object s, EventArgs ev)
                    {
                        try
                        {
                            await mf.EnsureWebViewAsync();
                            uint browserPid = mf.WebViewBrowserPid;
                            rep["webview2_browser_pid"] = browserPid;
                            rep["ws_with_webview_mb"] = Math.Round(Process.GetCurrentProcess().WorkingSet64 / (1024.0 * 1024.0), 2);

                            // 4a. Real icons.poe2helper.local reachability check inside WebView2 (manifest + official .webp)
                            string iconProbeJs = "(async function(){try{var r1=await fetch('https://icons.poe2helper.local/icon_manifest.json');var j=await r1.json();var r2=await fetch('https://icons.poe2helper.local/game/poe2-divine.webp');window.__iconProbe=JSON.stringify({m:r1.status,w:r2.status,sfx:j&&j.stats?j.stats.sfx:0,webp:j&&j.stats?j.stats.official_webp_count:0});}catch(e){window.__iconProbe='ERR:'+e;}})();";
                            await mf.ExecuteScriptForSmokeAsync(iconProbeJs);
                            string probeVal = "";
                            for (int pTry = 0; pTry < 20; pTry++)
                            {
                                await Task.Delay(150);
                                probeVal = await mf.ExecuteScriptForSmokeAsync("window.__iconProbe || ''");
                                if (!string.IsNullOrEmpty(probeVal) && probeVal != "\"\"" && probeVal != "null") break;
                            }
                            rep["icons_virtual_host_probe"] = probeVal;
                            if (probeVal.IndexOf("\\\"m\\\":200", StringComparison.Ordinal) < 0 || probeVal.IndexOf("\\\"w\\\":200", StringComparison.Ordinal) < 0)
                            {
                                ok = false;
                            }

                            // 4a-2. Verify boot()/init completed cleanly (no stuck topbar/blank palette/missing home currencies)
                            string uiBootProbe = "";
                            for (int bTry = 0; bTry < 25; bTry++)
                            {
                                uiBootProbe = await mf.ExecuteScriptForSmokeAsync(
                                    "(function(){var g=document.getElementById('chipGameText');var d=document.getElementById('chipDpiText');var p=document.querySelectorAll('#paletteBar .palette-card').length;var hc=document.querySelectorAll('#homeCoreCurrencies .home-curr-card').length;return JSON.stringify({game:g?g.textContent:'',dpi:d?d.textContent:'',palettes:p,home_curr:hc,gtb:!!document.getElementById('globalTaskBar')});})()");
                                if (uiBootProbe.IndexOf("\\\"palettes\\\":2", StringComparison.Ordinal) >= 0 &&
                                    uiBootProbe.IndexOf("\\\"dpi\\\":\\\"…\\\"", StringComparison.Ordinal) < 0 &&
                                    uiBootProbe.IndexOf("\\\"game\\\":\\\"检测中", StringComparison.Ordinal) < 0 &&
                                    uiBootProbe.IndexOf("\\\"home_curr\\\":0", StringComparison.Ordinal) < 0)
                                {
                                    break;
                                }
                                await Task.Delay(150);
                            }
                            rep["ui_boot_probe"] = uiBootProbe;
                            if (uiBootProbe.IndexOf("\\\"palettes\\\":2", StringComparison.Ordinal) < 0 ||
                                uiBootProbe.IndexOf("\\\"dpi\\\":\\\"…\\\"", StringComparison.Ordinal) >= 0 ||
                                uiBootProbe.IndexOf("\\\"game\\\":\\\"检测中", StringComparison.Ordinal) >= 0 ||
                                uiBootProbe.IndexOf("\\\"home_curr\\\":0", StringComparison.Ordinal) >= 0 ||
                                uiBootProbe.IndexOf("\\\"gtb\\\":true", StringComparison.Ordinal) < 0)
                            {
                                ok = false;
                            }

                            // 4b. Verify OverlayForm HideAndScheduleDispose actually disposes its WebView2 cleanly (M2-02 regression)
                            Dictionary<string, object> ovPay = new Dictionary<string, object>();
                            ovPay["message"] = "smoke_check";
                            await ov.ShowOverlayPayloadAsync("notice", ovPay, null);
                            uint ovPid = ov.WebViewBrowserPid;
                            ov.HideAndScheduleDispose();
                            await Task.Delay(3800);
                            rep["overlay_alive_after_scheduled_dispose"] = ov.IsWebViewAlive;
                            rep["overlay_webview_pid"] = ovPid;
                            if (ov.IsWebViewAlive) ok = false;

                            // 4c. Hide to tray -> pre-warm wake (ShowAndEnsureWebViewAsync) -> hide again -> verify 0 lingering WebView2 & <=30MB
                            mf.HideToTrayAndDisposeWebView();
                            await Task.Delay(1200);
                            await mf.ShowAndEnsureWebViewAsync();
                            uint wakeBrowserPid = mf.WebViewBrowserPid;
                            rep["wake_webview_alive"] = mf.IsWebViewAlive;
                            rep["wake_webview_pid"] = wakeBrowserPid;
                            if (!mf.IsWebViewAlive) ok = false;
                            browserPid = wakeBrowserPid != 0 ? wakeBrowserPid : browserPid;

                            mf.HideToTrayAndDisposeWebView();
                            await Task.Delay(1800);

                            bool browserAlive = false;
                            if (browserPid != 0)
                            {
                                try
                                {
                                    using (Process bp = Process.GetProcessById((int)browserPid))
                                    {
                                        browserAlive = !bp.HasExited;
                                    }
                                }
                                catch { browserAlive = false; }
                            }
                            NativeMethods.TrimWorkingSet();
                            await Task.Delay(300);

                            double wsTrayMb = Math.Round(Process.GetCurrentProcess().WorkingSet64 / (1024.0 * 1024.0), 2);
                            rep["webview2_alive_after_tray_dispose"] = browserAlive;
                            rep["ws_tray_standby_mb"] = wsTrayMb;
                            if (browserAlive || wsTrayMb > 30.0) ok = false;
                        }
                        catch (Exception ex)
                        {
                            ok = false;
                            rep["webview_error"] = ex.ToString();
                        }
                        finally
                        {
                            formDone = true;
                            hk.Dispose();
                            ov.Dispose();
                            tc.Dispose();
                            mf.AllowExit();
                            mf.Close();
                        }
                    };
                    Application.Run(mf);
                    rep["smoke_ui_completed"] = formDone;
                    if (!formDone) ok = false;
                }
            }
            catch (Exception ex)
            {
                ok = false;
                rep["fatal_error"] = ex.ToString();
            }

            rep["ok"] = ok;
            if (!string.IsNullOrEmpty(reportPath))
            {
                string dir = Path.GetDirectoryName(reportPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                File.WriteAllText(reportPath, ser.Serialize(rep), new System.Text.UTF8Encoding(false));
            }
            return ok ? 0 : 1;
        }
    }

    internal static class WebView2Runtime
    {
        public const string EvergreenDownloadUrl = "https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/#download-section";
        private static string _available;
        private static bool _prompted;

        public static string AvailableVersion
        {
            get
            {
                if (_available == null)
                {
                    try { _available = Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString() ?? ""; }
                    catch { _available = ""; }
                }
                return _available;
            }
        }

        /// <summary>Returns true when WebView2 Runtime is present; otherwise shows a friendly download prompt without crashing.</summary>
        public static bool EnsureAvailableOrPrompt(IWin32Window owner)
        {
            if (!string.IsNullOrEmpty(AvailableVersion)) return true;
            PromptInstallOnce(owner);
            return false;
        }

        public static void PromptInstallOnce(IWin32Window owner)
        {
            if (_prompted) return;
            _prompted = true;
            try
            {
                DialogResult r = MessageBox.Show(
                    owner,
                    "未检测到 Microsoft Edge WebView2 Runtime（微软官方 WebView 运行库）。\r\n\r\n主控台与查价悬浮窗依赖它渲染界面。\r\n是否打开微软官方下载页？安装后重新启动 POE2 全能助手即可。",
                    "POE2 全能助手 - 缺少 WebView2 Runtime",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning);
                if (r == DialogResult.Yes)
                {
                    try { Process.Start(EvergreenDownloadUrl); } catch { }
                }
            }
            catch
            {
            }
        }
    }
}
