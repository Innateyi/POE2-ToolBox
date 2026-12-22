using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace Poe2AllInOne
{
    internal sealed class WhisperQueueItem
    {
        public string Id;
        public string Player;
        public string Item;
        public string Price;
        public string Message;
        public string StashPage;
        public int StashX = -1;
        public int StashY = -1;
        public bool HasStash;
        public string Status = "waiting"; // waiting | invited | arrived | done
        public DateTime ReceivedUtc = DateTime.UtcNow;
        public DateTime DoneUtc = DateTime.MinValue;
        public List<string> BuyerMessages = new List<string>();

        private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["id"] = Id ?? "";
            d["player"] = Player ?? "";
            d["item"] = Item ?? "";
            d["price"] = Price ?? "";
            d["message"] = Message ?? "";
            d["stash_page"] = StashPage ?? "";
            d["stash_x"] = StashX;
            d["stash_y"] = StashY;
            d["has_stash"] = HasStash;
            d["status"] = Status ?? "waiting";
            d["received_epoch"] = (ReceivedUtc - Epoch).TotalSeconds;
            d["elapsed_sec"] = Math.Max(0, (int)(DateTime.UtcNow - ReceivedUtc).TotalSeconds);
            d["done_elapsed_sec"] = DoneUtc != DateTime.MinValue ? Math.Max(0, (int)(DoneUtc - ReceivedUtc).TotalSeconds) : 0;
            d["buyer_messages"] = BuyerMessages != null ? new List<string>(BuyerMessages) : new List<string>();
            d["size_guess"] = (HasStash && (StashX > 12 || StashY > 12)) ? "24" : "12";
            return d;
        }
    }

    internal sealed class TrayAppContext : ApplicationContext
    {
        private readonly AppSettings _settings;
        private readonly CliBridge _cli;
        private readonly TradeApiClient _tradeClient;
        private readonly ScanLedger _ledger;
        private readonly HotkeyManager _hotkeys;
        private readonly ClientLogMonitor _logMonitor;
        private readonly OverlayForm _overlay;
        private readonly WhisperOverlayForm _whisperOverlay;
        private readonly StashHighlightForm _stashHighlight;
        private readonly MainForm _mainForm;
        private readonly ForegroundWindowMonitor _fgMonitor;
        private readonly TrayMenuForm _trayMenu;
        private DateTime _trayMenuHideUtc = DateTime.MinValue;
        private readonly NotifyIcon _trayIcon;
        private Icon _trayOwnedIcon;
        private readonly System.Windows.Forms.Timer _stateTimer;
        private bool _lastGameRunning;
        private bool _prewarmStarted;
        // P0-13：单实例异步加载任务 —— 热键/日志/托盘预加载/UI 并发触发只加载一次，结果共享，绝不重复读 7MB 词典
        private readonly object _dictLock = new object();
        private readonly object _marketLock = new object();
        private Task<TrilingualDict> _dictTask;
        private Task<LocalMarketIndex> _marketTask;
        private bool _calibrationOpen;

        private TrilingualDict _dict;
        private LocalMarketIndex _market;
        private DateTime _mapEnteredUtc = DateTime.MinValue;
        private string _currentZone = "";
        private readonly DateTime _farmStartUtc = DateTime.UtcNow;

        private readonly object _whisperLock = new object();
        private readonly List<WhisperQueueItem> _whisperQueue = new List<WhisperQueueItem>();
        private string _whisperActiveId = "";

        private readonly List<Dictionary<string, object>> _completedTrades = new List<Dictionary<string, object>>();
        // P0-10：成交收入只记入 _ledger 一处，不再单独累计 _tradeIncomeExalted（与台账重复计算）
        // P2-3：独立累计总成交笔数 —— 不因 _completedTrades 的 80 条展示上限被静默封顶（读写均在 _whisperLock 内）
        private int _totalCompletedTradeCount = 0;

        private int _priceCheckSeq = 0;
        // P1-7：CTS 引用交接/取消/释放统一在 _priceCheckCtsLock 下进行（Cancel 与 Dispose 永不竞态）
        private readonly object _priceCheckCtsLock = new object();
        private CancellationTokenSource _priceCheckCts;
        // v3.4：翻页按需拉取上下文（上次 search_id + result_ids + 已消费偏移），供悬浮窗「下一页」fetch_more 使用；
        // 同时保存本次结果对应的原始剪贴板 / 查询 JSON / 联赛，供「官网」按钮在条件未变时直接复用 search_id（不再白耗 Search 限流）
        private sealed class TradeFetchContext
        {
            public string SearchId;
            public List<string> Ids;
            public int Offset;
            public string StatusOption;
            public TrilingualDict Dict;
            public string RawClipboard;
            public TradePageGate Gate;
            public TradeSearchOptions Options; public List<Dictionary<string,object>> Overrides,Rows;
            public LocalMarketIndex Market;public int NextRelax,Epoch;
            public string QuerySnapshot;
            public string League;
        }
        private readonly object _tradeFetchCtxLock = new object();
        private TradeFetchContext _tradeFetchCtx;
        private bool _exiting;

        public TrayAppContext(AppSettings settings, bool startMinimized)
        {
            _settings = settings;
            _cli = new CliBridge(_settings);
            _tradeClient = new TradeApiClient(_settings);
            _ledger = new ScanLedger();
            _hotkeys = new HotkeyManager(_settings);
            _logMonitor = new ClientLogMonitor();
            _overlay = new OverlayForm(_settings, _tradeClient);
            _whisperOverlay = new WhisperOverlayForm(_settings);
            _stashHighlight = new StashHighlightForm(_settings);
            _mainForm = new MainForm(
                _settings,
                _cli,
                GetOrLoadDict,
                GetOrLoadMarket,
                _tradeClient,
                _ledger,
                _hotkeys,
                _overlay);
            // P1-11：MainForm 的 show_cheat_sheet（Alt+C Tab 6 刷图收益）通过委托注入 Program.BuildFarmStats()
            _mainForm.FarmStatsProvider = delegate() { return BuildFarmStats(); };
            // Force Win32 handle creation immediately so --minimized startup still supports Invoke/BeginInvoke for hotkeys & whispers!
            IntPtr _ensureHandle = _mainForm.Handle;
            if (_ensureHandle == IntPtr.Zero) { }
            // 强制创建悬浮窗句柄，把 OverlayForm / WhisperOverlayForm 纳入“游戏活动上下文”（不注销游戏热键）
            IntPtr ovHandle = _overlay.Handle;
            IntPtr whHandle = _whisperOverlay.Handle;
            if (ovHandle == IntPtr.Zero || whHandle == IntPtr.Zero) { }
            _hotkeys.SetOverlayHandles(new IntPtr[] { ovHandle, whHandle });

            // 「仅游戏中显示」前台监控：复用 HotkeyManager 既有的 EVENT_SYSTEM_FOREGROUND 单一钩子（见 docs/decisions.md D7 / D8）
            _fgMonitor = new ForegroundWindowMonitor();
            string[] gamePrefixes = ForegroundWindowMonitor.ParsePrefixes(_settings.GameProcessNames);
            _fgMonitor.SetGameProcessPrefixes(gamePrefixes);
            NativeMethods.SetGameProcessPrefixes(gamePrefixes);
            _fgMonitor.RegisterWhitelistHandle(ovHandle);
            _fgMonitor.RegisterWhitelistHandle(whHandle);
            try { _fgMonitor.RegisterWhitelistHandle(_stashHighlight.Handle); } catch { }
            _fgMonitor.ActiveChanged += OnGameContextChanged;
            _hotkeys.ForegroundMayHaveChanged += _fgMonitor.NotifyForegroundMayHaveChanged;
            _hotkeys.SetPriceCheckHotkeysEnabled(_settings.OverlayEnabled);

            // 自绘现代圆角托盘菜单（单例常驻、隐藏复用；彻底替代原生系统右键菜单）
            _trayMenu = new TrayMenuForm();
            _trayMenu.ItemClicked += OnTrayMenuAction;
            _trayMenu.Hidden += delegate() { _trayMenuHideUtc = DateTime.UtcNow; };

            _trayIcon = new NotifyIcon();
            try
            {
                string icoPath = Path.Combine(_settings.RepoRoot, "client", "app_icon.ico");
                // 托盘按 SmallIconSize（随 DPI 为 16/20/24px）选取对应帧，避免 32px 帧缩小发虚
                if (File.Exists(icoPath)) _trayOwnedIcon = new Icon(icoPath, SystemInformation.SmallIconSize);
                else _trayOwnedIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                _trayIcon.Icon = _trayOwnedIcon ?? SystemIcons.Application;
            }
            catch { _trayIcon.Icon = SystemIcons.Application; }
            _trayIcon.Text = "POE2 全能助手";
            _trayIcon.Visible = true;
            _trayIcon.MouseUp += OnTrayIconMouseUp;
            _trayIcon.DoubleClick += delegate(object s, EventArgs e) { ShowMainWindow(); };

            _hotkeys.ActionTriggered += OnHotkeyAction;
            _hotkeys.ShowMainWindowRequested += ShowMainWindow;
            _hotkeys.EscapeSwallowed += OnEscapeSwallowed;
            _hotkeys.GlobalMouseDown += OnGlobalMouseDown;
            // P0-11：ESC 吞键门控——仅 OverlayForm.Visible && 无模态校准窗 && 前台为 POE2/OverlayForm
            _hotkeys.EscGate = ComputeEscGate;
            _hotkeys.Start();
            _fgMonitor.Start();

            _overlay.OverlayActionRequested += OnOverlayAction;
            _overlay.OverlayVisibilityChanged += OnOverlayVisibilityChanged;
            _overlay.LoginStateSynced += delegate(bool loggedIn)
            {
                _mainForm.PushLoginStateChanged(loggedIn, null);
            };
            _whisperOverlay.WhisperVisibilityChanged += OnOverlayVisibilityChanged;
            _whisperOverlay.WhisperActionRequested += OnWhisperOverlayAction;

            _logMonitor.WhisperReceived += OnWhisperReceived;
            _logMonitor.ZoneChanged += OnZoneChanged;
            _logMonitor.PlayerAreaChanged += OnPlayerAreaChanged;
            _logMonitor.TradeCompleted += OnTradeCompleted;
            if (!string.IsNullOrEmpty(_settings.GameDir) && !_settings.IsSandbox)
            {
                _logMonitor.Start(_settings.GameDir);
            }

            _mainForm.ProxySettingsChanged += delegate()
            {
                _overlay.DisposeWebViewNow();
                _whisperOverlay.DisposeWebViewNow();
            };
            _mainForm.CliTaskCompleted += delegate()
            {
                // Python CLI rewrote config.json / prices.csv / dict -> 后台异步热重载，不阻塞 UI 主线程
                ReloadDictAndMarketAsync();
                if (!string.IsNullOrEmpty(_settings.GameDir) && !_settings.IsSandbox)
                {
                    _logMonitor.Start(_settings.GameDir);
                }
            };
            _mainForm.MarketReloadRequested += delegate()
            {
                InvalidateMarketCache();
            };
            _mainForm.RestartForUpdateRequested += delegate()
            {
                ExitAll();
            };

            // 后台预加载重词典（快速缓存优先）与本地行情索引，绝不阻塞托盘/UI 启动
            PrewarmDictAndMarketAsync();

            _lastGameRunning = NativeMethods.IsPoe2Running();
            if (_lastGameRunning)
            {
                TryStartAsyncPrewarm();
            }
            _stateTimer = new System.Windows.Forms.Timer();
            _stateTimer.Interval = 2500;
            _stateTimer.Tick += delegate(object s, EventArgs e)
            {
                bool nowRunning = NativeMethods.IsPoe2Running();
                if (nowRunning != _lastGameRunning)
                {
                    _lastGameRunning = nowRunning;
                    _mainForm.PushGameStateChanged(nowRunning, NativeMethods.DetectPoe2WindowMode());
                    if (nowRunning)
                    {
                        // 游戏启动：游戏感知预热隐藏 OverlayForm + WhisperOverlayForm，Alt+E 秒弹
                        TryStartAsyncPrewarm();
                    }
                    else
                    {
                        // 游戏退出：释放悬浮窗常驻 WebView2 并 TrimWorkingSet 到 <=30MB
                        // P0-11：退游瞬间立即关闭 ESC 吞键钩子，避免游戏退出后 ESC 仍被吞掉
                        try { _hotkeys.SetEscSwallowEnabled(false); } catch { }
                        try { _stashHighlight.HideNow(); } catch { }
                        try { _overlay.ReleaseForTray(); } catch { }
                        try { _whisperOverlay.ReleaseForTray(); } catch { }
                        _prewarmStarted = false;
                    }
                }
            };
            _stateTimer.Start();

            if (!startMinimized)
            {
                ShowMainWindow();
            }
        }

        private void TryStartAsyncPrewarm()
        {
            if (_prewarmStarted) return;
            _prewarmStarted = true;
            try
            {
                _mainForm.BeginInvoke(new Action(async delegate()
                {
                    try { await _overlay.PreWarmAsync(); } catch { }
                    try { await _whisperOverlay.PreWarmAsync(); } catch { }
                }));
            }
            catch { }
        }

        private TrilingualDict LoadDictCached()
        {
            try
            {
                string sourcePath = "";
                TrilingualDict d = TrilingualDict.LoadWithFastCache(_settings.RepoRoot, _settings.CacheRoot, out sourcePath);
                if (d != null) return d;
            }
            catch { }
            string path = Path.Combine(_settings.RepoRoot, "assets", "i18n", "poe2_trilingual_dict.json");
            return TrilingualDict.LoadFromFile(path);
        }

        // ================= 自绘托盘菜单（见 docs/decisions.md D5 / D6） =================
        private void OnTrayIconMouseUp(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Right) return;
            try
            {
                if (_trayMenu.Visible)
                {
                    _trayMenu.HideMenu();
                    return;
                }
                // 右键唤出托盘菜单时，点击任务栏会让菜单先 Deactivate 隐藏，再触发 MouseUp —— 250ms 内不立即重开
                if ((DateTime.UtcNow - _trayMenuHideUtc).TotalMilliseconds < 250) return;
                _trayMenu.ShowMenu(BuildTrayMenuModel(), Cursor.Position);
            }
            catch { }
        }

        private TrayMenuModel BuildTrayMenuModel()
        {
            TrayMenuModel m = new TrayMenuModel();
            m.GameRunning = _lastGameRunning;
            m.LoggedIn = _tradeClient.HasSessionCookie;
            m.OverlayEnabled = _settings.OverlayEnabled;
            m.OverlayHotkey = ResolvePriceCheckHotkeyLabel();
            m.Theme = _settings.ResolveEffectiveTheme();
            return m;
        }

        /// <summary>读取当前绑定的查价热键用于托盘文案（不写死 Alt+E；未绑定返回空串）。</summary>
        private string ResolvePriceCheckHotkeyLabel()
        {
            try
            {
                if (_settings.Hotkeys != null)
                {
                    string spec = "";
                    if (_settings.Hotkeys.TryGetValue("price_check", out spec) && spec != null)
                    {
                        return spec.Trim();
                    }
                }
            }
            catch { }
            return "";
        }

        private void OnTrayMenuAction(string id)
        {
            try
            {
                if (id == "open") { ShowMainWindow(); return; }
                if (id == "sync") { RunQuickTrayCli("--daily-sync", "每日一键同步"); return; }
                if (id == "overlay_toggle") { ToggleOverlayFeature(); return; }
                if (id == "exit") { ExitAll(); return; }
            }
            catch { }
        }

        /// <summary>托盘「悬浮查价」总开关：持久化 overlay_enabled，只影响查价类热键与查价悬浮窗（密语提醒不受影响）。</summary>
        private void ToggleOverlayFeature()
        {
            _settings.OverlayEnabled = !_settings.OverlayEnabled;
            _settings.Save();
            ApplyOverlayEnabled();
        }

        private void ApplyOverlayEnabled()
        {
            bool enabled = _settings.OverlayEnabled;
            try { _hotkeys.SetPriceCheckHotkeysEnabled(enabled); } catch { }
            if (!enabled)
            {
                try { if (_overlay.Visible) _overlay.HideAndScheduleDispose(); } catch { }
            }
        }

        /// <summary>
        /// 前台离开游戏上下文（切到其它软件 / Alt+Tab 过渡空句柄 / 游戏最小化 / 点链接跳浏览器）：
        /// 立即隐藏查价悬浮窗、密语队列窗与仓库高亮；图钉 _pinned 不阻止此隐藏（见 docs/decisions.md D7）。
        /// 切回游戏不自动恢复，需再次按热键。
        /// </summary>
        private void OnGameContextChanged(bool active)
        {
            if (active) return;
            try { if (_overlay.Visible) _overlay.HideAndScheduleDispose(); } catch { }
            try { if (_whisperOverlay.Visible) _whisperOverlay.HideAndScheduleDispose(); } catch { }
            try { _stashHighlight.HideNow(); } catch { }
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
                    // P1-2：统一走 InvalidateMarketCache()（加锁同时清空 _market 与 _marketTask），
                    // 并让词典也走热重载，避免每日同步后行情缓存永久卡死
                    ReloadDictAndMarketAsync();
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
            // P1-6：无锁读 _dict 可能撞上 Reload/Invalidate 并发置空；统一在 _dictLock 下读取，
            // 且返回任务局部结果 d（绝不再二次读共享字段 _dict），仅在任务仍为当前代次时回写。
            Task<TrilingualDict> t;
            lock (_dictLock)
            {
                if (_dict != null) return _dict;
                t = EnsureDictTaskLocked();
            }
            TrilingualDict d = null;
            try { d = t.GetAwaiter().GetResult(); }
            catch { }
            if (d != null)
            {
                lock (_dictLock)
                {
                    if (ReferenceEquals(_dictTask, t)) _dict = d;
                }
                return d;
            }
            lock (_dictLock) { return _dict; }
        }

        private LocalMarketIndex GetOrLoadMarket()
        {
            Task<LocalMarketIndex> t;
            lock (_marketLock)
            {
                if (_market != null) return _market;
                t = EnsureMarketTaskLocked();
            }
            LocalMarketIndex m = null;
            try { m = t.GetAwaiter().GetResult(); }
            catch { }
            if (m != null)
            {
                lock (_marketLock)
                {
                    // P1-6：仅当任务仍为当前代次（未被 InvalidateMarketCache 置空换新）时才写回，旧任务绝不覆盖新缓存
                    if (ReferenceEquals(_marketTask, t)) _market = m;
                }
                return m; // 返回局部变量，绝不 return _market（可能已被并发置空为 null）
            }
            lock (_marketLock) { return _market; }
        }

        private Task<TrilingualDict> EnsureDictTaskLocked()
        {
            if (_dict != null) return Task.FromResult(_dict);
            if (_dictTask == null || _dictTask.IsFaulted || _dictTask.IsCanceled)
            {
                _dictTask = Task.Run(delegate() { return LoadDictCached(); });
            }
            return _dictTask;
        }

        private Task<LocalMarketIndex> EnsureMarketTaskLocked()
        {
            if (_market != null) return Task.FromResult(_market);
            if (_marketTask == null || _marketTask.IsFaulted || _marketTask.IsCanceled)
            {
                _marketTask = Task.Run(delegate() { return LocalMarketIndex.Load(_settings.RepoRoot, _settings.CacheRoot); });
            }
            return _marketTask;
        }

        /// <summary>P0-13：全局唯一词典加载任务——并发调用只真正加载一次。</summary>
        private Task<TrilingualDict> EnsureDictTask()
        {
            lock (_dictLock) { return EnsureDictTaskLocked(); }
        }

        /// <summary>P0-13：全局唯一本地行情索引加载任务。</summary>
        private Task<LocalMarketIndex> EnsureMarketTask()
        {
            lock (_marketLock) { return EnsureMarketTaskLocked(); }
        }

        private void PrewarmDictAndMarketAsync()
        {
            Task.Run(delegate()
            {
                try
                {
                    Task<TrilingualDict> t = EnsureDictTask();
                    TrilingualDict d = t.GetAwaiter().GetResult();
                    if (d != null)
                    {
                        lock (_dictLock) { if (ReferenceEquals(_dictTask, t)) _dict = d; }
                    }
                }
                catch { }
                try
                {
                    Task<LocalMarketIndex> t = EnsureMarketTask();
                    LocalMarketIndex m = t.GetAwaiter().GetResult();
                    if (m != null)
                    {
                        // P1-6：在途旧任务完成后必须校验 ReferenceEquals(_marketTask, t)，否则会把旧快照回写覆盖刚同步的新缓存
                        lock (_marketLock) { if (ReferenceEquals(_marketTask, t)) _market = m; }
                    }
                }
                catch { }
            });
        }

        /// <summary>P1-2：统一行情缓存失效入口 —— 加锁同时清空 _market 与 _marketTask（防止旧任务回填）。</summary>
        private void InvalidateMarketCache()
        {
            lock (_marketLock) { _market = null; _marketTask = null; }
        }

        private void ReloadDictAndMarketAsync()
        {
            lock (_dictLock) { _dict = null; _dictTask = null; }
            InvalidateMarketCache();
            PrewarmDictAndMarketAsync();
        }

        /// <summary>P0-11：ESC 吞键门控。仅当查价悬浮窗可见、未打开模态校准窗，且前台是 POE2 或 OverlayForm 时才吞 ESC（零进程表枚举，避免阻塞低级键盘钩子）。</summary>
        private bool ComputeEscGate()
        {
            if (_calibrationOpen) return false;
            if (!_overlay.Visible) return false;
            IntPtr fg = IntPtr.Zero;
            try { fg = NativeMethods.GetForegroundWindow(); } catch { fg = IntPtr.Zero; }
            if (fg == IntPtr.Zero) return false;
            if (_hotkeys != null && _hotkeys.IsPoeForegroundCached) return true;
            if (_fgMonitor != null && _fgMonitor.IsActive) return true;
            try
            {
                IntPtr ovHwnd = _overlay.Handle;
                if (ovHwnd != IntPtr.Zero)
                {
                    if (fg == ovHwnd) return true;
                    IntPtr root = NativeMethods.GetAncestor(fg, NativeMethods.GA_ROOT);
                    if (root != IntPtr.Zero && root == ovHwnd) return true;
                }
            }
            catch { }
            return false;
        }

        private static Dictionary<string, object> BuildOptsDto(TradeSearchOptions o)
        {
            if (o == null) o = new TradeSearchOptions();
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["include_runes"]=o.IncludeRunes;d["gem_level_cap"]=o.GemLevelCap;
            d["quality_mode"]=o.QualityMode;d["resist_mode"]=o.ResistMode;d["currency_mode"]=o.CurrencyMode;d["indexed_window"]=o.IndexedWindow;d["hide_suspects"]=o.HideSuspects;d["match_speed_crit"]=o.MatchSpeedCrit;
            d["status_option"] = o.StatusOption ?? "securable";
            d["use_category"] = o.UseCategory;
            d["lock_base_type"] = o.LockBaseType;
            d["lock_item_level"] = o.LockItemLevel;
            d["use_equipment_filters"] = o.UseEquipmentFilters;
            d["use_pseudo"] = o.UsePseudo;
            d["value_factor"] = o.ValueFactor;
            d["min_item_level"] = o.MinItemLevel;
            d["min_quality"] = o.MinQuality;
            d["min_rune_sockets"] = o.MinRuneSockets;
            d["search_stat_range"] = o.SearchStatRange;
            // P0-5：区分 auto（未手动选择 → 按物品自身腐化状态）与 any（显式不限 → 绝不发 misc_filters.corrupted）
            d["corrupted_filter"] = string.IsNullOrEmpty(o.CorruptedFilter) ? "auto" : o.CorruptedFilter;
            d["exclude_crafted_split"] = o.ExcludeCraftedSplit;
            return d;
        }

        /// <summary>记录本次搜索的 search_id / result_ids / 已消费偏移，供后续翻页按需 fetch 下一批 10 条；
        /// v3.4 边界加固：同时记录 raw 剪贴板 + 实际 query_json 快照 + 联赛，供「官网」按钮在条件未变时直接复用 search_id。</summary>
        private void RememberTradeFetchContext(Dictionary<string, object> tradeRes, TrilingualDict dict, string fallbackStatus, string rawClipboard, string league, TradeSearchOptions options, List<Dictionary<string,object>> overrides, LocalMarketIndex market, int epoch)
        {
            try
            {
                if (tradeRes == null) return;
                string sid = tradeRes.ContainsKey("search_id") && tradeRes["search_id"] != null ? tradeRes["search_id"].ToString() : "";
                List<string> ids = new List<string>();
                if (tradeRes.ContainsKey("result_ids") && tradeRes["result_ids"] != null)
                {
                    System.Collections.IEnumerable seq = tradeRes["result_ids"] as System.Collections.IEnumerable;
                    if (seq != null && !(tradeRes["result_ids"] is string))
                    {
                        foreach (object o in seq) { if (o != null) ids.Add(o.ToString()); }
                    }
                }
                int fetched = 0;
                if (tradeRes.ContainsKey("fetched_ids") && tradeRes["fetched_ids"] != null)
                {
                    try { fetched = Convert.ToInt32(tradeRes["fetched_ids"], CultureInfo.InvariantCulture); } catch { fetched = 0; }
                }
                string st = tradeRes.ContainsKey("status_option") && tradeRes["status_option"] != null ? tradeRes["status_option"].ToString() : (fallbackStatus ?? "securable");
                string qjson = tradeRes.ContainsKey("query_json") && tradeRes["query_json"] != null ? tradeRes["query_json"].ToString() : "";
                TradeFetchContext ctx = new TradeFetchContext();
                ctx.SearchId = sid;
                ctx.Ids = ids;
                ctx.Offset = fetched;
                ctx.StatusOption = st;
                ctx.Dict = dict;
                ctx.RawClipboard = rawClipboard ?? "";
                ctx.League = league ?? "";
                ctx.QuerySnapshot = (rawClipboard ?? "") + "\n" + qjson;
                ctx.Options=options;ctx.Overrides=overrides;ctx.Market=market;ctx.Epoch=epoch;ctx.Gate=new TradePageGate(fetched);
                object nr;ctx.NextRelax=tradeRes.TryGetValue("next_relax_level",out nr)?Convert.ToInt32(nr):0;
                object rawList; ctx.Rows=PriceEngine.Rows(tradeRes.TryGetValue("_raw_listings",out rawList)?rawList:(tradeRes.TryGetValue("listings",out rawList)?rawList:null));tradeRes.Remove("_raw_listings");
                lock (_tradeFetchCtxLock) {if(epoch!=_priceCheckSeq){ctx.Gate.Cancel();return;} if(_tradeFetchCtx!=null)_tradeFetchCtx.Gate.Cancel();_tradeFetchCtx=ctx;}
            }
            catch { }
        }

        private static TradeSearchOptions ParseOptsFromMessage(Dictionary<string, object> msg)
        {
            return TradeOptsParser.FromMessage(msg);
        }

        /// <summary>v3.2.2：从持久化设置还原悬浮窗查价筛选选项（未保存过则返回默认 TradeSearchOptions）。</summary>
        private TradeSearchOptions BuildDefaultOverlayTradeOpts()
        {
            try
            {
                if (_settings != null && _settings.OverlayTradeOpts != null && _settings.OverlayTradeOpts.Count > 0)
                {
                    return TradeOptsParser.FromOptsDictionary(_settings.OverlayTradeOpts);
                }
            }
            catch { }
            return new TradeSearchOptions();
        }

        /// <summary>v3.2.2：悬浮窗 requery_trade 携带的规范化选项写回 config.json（仅变更时落盘）。</summary>
        private void RememberOverlayTradeOpts(TradeSearchOptions opts)
        {
            try
            {
                if (_settings == null || opts == null) return;
                Dictionary<string, object> dto = BuildOptsDto(opts);
                bool same = _settings.OverlayTradeOpts != null && _settings.OverlayTradeOpts.Count == dto.Count;
                if (same)
                {
                    foreach (KeyValuePair<string, object> kv in dto)
                    {
                        object old;
                        if (!_settings.OverlayTradeOpts.TryGetValue(kv.Key, out old) ||
                            !string.Equals(Convert.ToString(old, CultureInfo.InvariantCulture), Convert.ToString(kv.Value, CultureInfo.InvariantCulture), StringComparison.Ordinal))
                        {
                            same = false;
                            break;
                        }
                    }
                }
                if (same) return;
                _settings.OverlayTradeOpts = new Dictionary<string, object>(dto, StringComparer.OrdinalIgnoreCase);
                _settings.Save();
            }
            catch { }
        }

        private static bool ToBool(object o, bool def)
        {
            if (o == null) return def;
            if (o is bool) return (bool)o;
            bool b;
            if (bool.TryParse(o.ToString(), out b)) return b;
            return def;
        }

        private static double ToDouble(object o, double def)
        {
            if (o == null) return def;
            try { return Convert.ToDouble(o, CultureInfo.InvariantCulture); } catch { return def; }
        }

        private static int ToInt(object o, int def)
        {
            if (o == null) return def;
            try { return Convert.ToInt32(o, CultureInfo.InvariantCulture); } catch { return def; }
        }

        private static string FmtElapsed(int sec)
        {
            if (sec < 60) return sec + "秒";
            int m = sec / 60, s = sec % 60;
            if (m < 60) return m + "分" + (s < 10 ? "0" : "") + s + "秒";
            return (m / 60) + "时" + ((m % 60) < 10 ? "0" : "") + (m % 60) + "分";
        }

        private Dictionary<string, object> BuildFarmStats()
        {
            LocalMarketIndex mkt = GetOrLoadMarket();
            Dictionary<string, object> sum = null;
            try
            {
                sum = _ledger.ToSummaryDto(mkt.DivineExalted);
            }
            catch { }
            int elapsed = Math.Max(0, (int)(DateTime.UtcNow - _farmStartUtc).TotalSeconds);
            // P2-3：_completedTrades 由成交线程在 _whisperLock 内修改，这里必须锁内做快照再计算，避免 List 并发读写异常；
            // trade_count 使用独立 _totalCompletedTradeCount（不受 80 条展示上限影响）
            List<Dictionary<string, object>> tradesSnapshot;
            int completedCount;
            lock (_whisperLock)
            {
                tradesSnapshot = new List<Dictionary<string, object>>(_completedTrades);
                completedCount = _totalCompletedTradeCount;
            }
            // P0-10：stats 全部走 FarmStatsMath.BuildFarmStatsDto（单一数据源 = _ledger 汇总），
            // 成交记账已写入 _ledger（见 CompleteWhisperItem），不再叠加 _tradeIncomeExalted / _completedTrades.Count
            Dictionary<string, object> fs = FarmStatsMath.BuildFarmStatsDto(sum, completedCount, tradesSnapshot, elapsed, mkt != null ? mkt.DivineExalted : 0);
            fs["elapsed_label"] = FmtElapsed(elapsed);
            return fs;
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
                if (action == "dnd")
                {
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, string.IsNullOrEmpty(_settings.DndCommand) ? "/dnd" : _settings.DndCommand);
                    return;
                }
                if (action == "remaining")
                {
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, string.IsNullOrEmpty(_settings.RemainingCommand) ? "/remaining" : _settings.RemainingCommand);
                    return;
                }
                if (action == "kick")
                {
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, string.IsNullOrEmpty(_settings.KickCommand) ? "/leave" : _settings.KickCommand);
                    return;
                }
                if (action == "next_whisper")
                {
                    WhisperQueueNext();
                    return;
                }
                if (action == "cheat_sheet")
                {
                    // P1-9：复用与主界面统一的完整 6-tab 构造器（含 Tab4 油/符文/合成速查 oils/runes/crafts）
                    Dictionary<string, object> p = BuildCheatSheetPayload(GetOrLoadDict(), GetOrLoadMarket());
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
                    // P1-1：切到新版查询引擎（TradeSearchOptions + 三语词典 → category / 伪词缀 / securable）
                    TradeSearchOptions altQOpts = new TradeSearchOptions();
                    Dictionary<string, object> q = await _tradeClient.SearchQueryOnlyAsync(league, item, null, altQOpts, d);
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
                        string qid = q.ContainsKey("query_id") && q["query_id"] != null ? q["query_id"].ToString() : "";
                        if (!string.IsNullOrEmpty(qid))
                        {
                            try { Process.Start("https://www.pathofexile.com/trade2/search/poe2/" + Uri.EscapeDataString(league) + "/" + qid); } catch { }
                        }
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
                    // 取消上一次尚未返回的实时查价，避免过期结果覆盖
                    int seq = Interlocked.Increment(ref _priceCheckSeq);
                    CancelPriceCheckCts();
                    CancellationTokenSource cts = new CancellationTokenSource();
                    lock (_priceCheckCtsLock) { _priceCheckCts = cts; }
                    // P1-7：捕获不可变的 CancellationToken 供后台任务与 UI 回调使用（CTS 被释放后 Token 属性会抛 ODE，CancellationToken 结构体不会）
                    CancellationToken ct = cts.Token;

                    // v3.2.2：骨架/后台实时查价沿用悬浮窗上次保存的筛选选项（范围搜索等），避免重开悬浮窗被重置为默认值
                    TradeSearchOptions defOpts = BuildDefaultOverlayTradeOpts();
                    // v3.4：物品相关元属性（物等/插槽/品质/腐化/未破裂未分裂）按当前物品重新计算默认值，避免沿用上一件物品的过滤
                    ItemParser.ApplyDefaultMetaFilters(item, defOpts);
                    // Page context is retired by CancelPriceCheckCts().
                    Dictionary<string, object> rates1 = new Dictionary<string, object>();
                    rates1["divine_exalted"] = mkt.DivineExalted;
                    rates1["chaos_exalted"] = mkt.ChaosExalted;
                    // P1-12：悬浮窗换算也带上完整实时汇率表（mirror 等不再写死 1248）
                    rates1["ratios"] = TradeApiClient.BuildCurrencyRatesDto(mkt);

                    // 第一阶段：立即弹骨架（含本地秒价，如有），绝不等网络
                    Dictionary<string, object> skelTrade = new Dictionary<string, object>();
                    skelTrade["league"] = league;
                    skelTrade["status_option"] = defOpts.StatusOption;
                    skelTrade["query_json"] = ItemParser.BuildTrade2QueryJson(item,null,defOpts,d);
                    skelTrade["listings"] = new object[0];
                    skelTrade["trade_url"] = "https://www.pathofexile.com/trade2/search/poe2/" + Uri.EscapeDataString(league ?? "");
                    string lp0; string ls0;
                    string exCat=null;var quick=mkt.Exchange==null?null:mkt.Exchange.ForLeague(league).Quote(item,league,out exCat);
                    if(quick!=null){TradeApiClient.ApplyExchangeQuote(skelTrade,quick);rates1["divine_exalted"]=quick["divine_exalted"];rates1["chaos_exalted"]=quick["chaos_exalted"];rates1["ratios"]=skelTrade["currency_rates"];}
                    else if (exCat==null && mkt.League==league && mkt.TryLookupLocalPrice(item, out lp0, out ls0) && !string.IsNullOrEmpty(lp0))
                    {
                        int stackN0 = item.StackSize > 0 ? item.StackSize : 1;
                        skelTrade["local_price"] = lp0;
                        skelTrade["local_price_source"] = ls0;
                        skelTrade["source_label"] = ls0;
                        skelTrade["local_price_exalted"] = Math.Round(ScanLedger.ParsePriceToExalted(lp0, mkt.DivineExalted, mkt.ChaosExalted), 2);
                        skelTrade["local_total_exalted"] = mkt.ComputeStackTotalExalted(lp0, stackN0);
                        skelTrade["stack_size"] = stackN0;
                        try
                        {
                            Dictionary<string, object> hist0 = mkt.LookupPriceHistory(item);
                            if (hist0 != null) skelTrade["price_history"] = hist0;
                        }
                        catch { }
                    }
                    Dictionary<string, object> payload = new Dictionary<string, object>();
                    payload["item"] = item.ToDto(defOpts);
                    payload["trade"] = skelTrade;
                    payload["raw_clipboard"] = clip;
                    payload["rates"] = rates1;
                    payload["skeleton"] = true;
                    payload["request_seq"] = seq;
                    payload["opts"] = BuildOptsDto(defOpts);
                    await _overlay.ShowOverlayPayloadAsync("price_check", payload, Cursor.Position);

                    // 第二阶段：异步实时查询官网挂单 + 0 命中自动阶梯放宽，原地流式刷新
                    int capturedSeq = seq;
                    TrilingualDict dictCap = d;
                    LocalMarketIndex mktCap = mkt;
                    string leagueCap = league;
                    Task bgPrice = Task.Run(async delegate()
                    {
                        // P1-7：拥有者异步任务在 finally 中确定性 Dispose CTS（删除旧的 1500ms 延迟释放）
                        try
                        {
                            Dictionary<string, object> tradeRes = null;
                            try
                            {
                                tradeRes = await _tradeClient.SearchAndFetchAdvancedAsync(leagueCap, item, null, mktCap, defOpts, dictCap, true, ct);
                            }
                            catch (OperationCanceledException)
                            {
                                return;
                            }
                            catch (Exception ex)
                            {
                                if (ct.IsCancellationRequested || capturedSeq != _priceCheckSeq) return;
                                tradeRes = new Dictionary<string, object>();
                                tradeRes["warning"] = "实时查价异常：" + ex.Message;
                                tradeRes["listings"] = new object[0];
                                tradeRes["league"] = leagueCap;
                                tradeRes["ok"] = false;
                            }
                            if (tradeRes == null || ct.IsCancellationRequested || capturedSeq != _priceCheckSeq) return;
                            if (tradeRes.ContainsKey("cancelled") && tradeRes["cancelled"] is bool && (bool)tradeRes["cancelled"]) return;
                            RememberTradeFetchContext(tradeRes, dictCap, defOpts.StatusOption, clip, leagueCap, defOpts,null,mktCap,capturedSeq);
                            try
                            {
                                _mainForm.BeginInvoke(new Action(delegate()
                                {
                                    if (capturedSeq != _priceCheckSeq || ct.IsCancellationRequested) return;
                                    // P1-4：等待期间悬浮窗已关闭 → 放弃弹窗，不复活已关闭的悬浮窗
                                    if (!_overlay.Visible) return;
                                    try { _mainForm.RecordPriceHistory(item, tradeRes); } catch { }
                                    try { _overlay.UpdateTradeResultAsync(capturedSeq, tradeRes); } catch { }
                                }));
                            }
                            catch { }
                        }
                        finally
                        {
                            DisposePriceCheckCts(cts);
                        }
                    });
                    if (bgPrice == null) { }
                }
            }
            catch { }
        }

        /// <summary>P1-7：在 _priceCheckCtsLock 下摘除引用并 Cancel（与 Dispose 互斥，永不对已释放对象调用 Cancel）。</summary>
        private void CancelPriceCheckCts()
        {
            lock(_tradeFetchCtxLock){if(_tradeFetchCtx!=null){_tradeFetchCtx.Gate.Cancel();_tradeFetchCtx=null;}}
            lock (_priceCheckCtsLock)
            {
                CancellationTokenSource old = _priceCheckCts;
                _priceCheckCts = null;
                if (old != null)
                {
                    try { old.Cancel(); } catch (ObjectDisposedException) { } catch { }
                }
            }
        }

        /// <summary>P1-7：拥有者异步任务结束时确定性释放 CTS —— 若仍为当前引用则先摘除，全程持锁防止与 Cancel 竞态。</summary>
        private void DisposePriceCheckCts(CancellationTokenSource cts)
        {
            if (cts == null) return;
            lock (_priceCheckCtsLock)
            {
                if (ReferenceEquals(_priceCheckCts, cts)) _priceCheckCts = null;
                try { cts.Dispose(); } catch { }
            }
        }

        private Dictionary<string, object> BuildCheatSheetPayload(TrilingualDict dict, LocalMarketIndex mkt)
        {
            return CheatSheetPayloads.Build(dict, mkt, BuildFarmStats(), _settings.ActRewardProgress ?? "");
        }

        private async void OnOverlayAction(Dictionary<string, object> msg)
        {
            string act = msg.ContainsKey("action") && msg["action"] != null ? msg["action"].ToString() : "";
            try
            {
                if (act == "whisper_cmd")
                {
                    string cmd = msg.ContainsKey("command") && msg["command"] != null ? msg["command"].ToString() : "";
                    string targetId = msg.ContainsKey("id") && msg["id"] != null ? msg["id"].ToString() : "";
                    await HotkeyManager.SendSingleChatCommandAsync(_mainForm, cmd);
                    UpdateWhisperStatusFromCommand(cmd, targetId);
                }
                else if (act == "copy_whisper")
                {
                    string txt = msg.ContainsKey("text") && msg["text"] != null ? msg["text"].ToString() : "";
                    try { Clipboard.SetText(txt); } catch { }
                }
                else if (act == "open_url")
                {
                    string url = msg.ContainsKey("url") && msg["url"] != null ? msg["url"].ToString() : "";
                    // v3.2.2：绝对 URI + 仅 https（与主窗体 open_url 同口径）
                    Uri openUri;
                    if (Uri.TryCreate(url, UriKind.Absolute, out openUri) && openUri.Scheme == Uri.UriSchemeHttps)
                    {
                        try { Process.Start(openUri.AbsoluteUri); } catch { }
                    }
                }
                else if (act == "open_trade")
                {
                    // 官网和实时搜索只能复用已验证的当前搜索。
                    string raw = msg.ContainsKey("raw_clipboard") && msg["raw_clipboard"] != null ? msg["raw_clipboard"].ToString() : "";
                    string league = !string.IsNullOrEmpty(_settings.LastKnownLeague) ? _settings.LastKnownLeague : GetOrLoadMarket().League;
                    string reuseId = msg.ContainsKey("reuse_search_id") && msg["reuse_search_id"] != null ? msg["reuse_search_id"].ToString() : "";
                    bool queryDirty = ToBool(msg.ContainsKey("query_dirty") ? msg["query_dirty"] : null, true);
                    TradeFetchContext openCtx = null;
                    lock (_tradeFetchCtxLock) { openCtx = _tradeFetchCtx; }
                    bool reused = openCtx != null && TradeApiClient.CanReuseTradeSearch(reuseId, queryDirty, raw, league, openCtx.SearchId, openCtx.RawClipboard, openCtx.League);
                    if (!reused) {
                        _overlay.PostOverlayMessage(new Dictionary<string,object>{{"type","toast"},{"message","请先按当前条件重查"}});
                        return;
                    }
                    string url = TradeApiClient.BuildSearchUrl(league, openCtx.SearchId);
                    if(ToBool(msg.ContainsKey("live")?msg["live"]:null,false))url+="/live";
                    Uri openUri;
                    if (Uri.TryCreate(url, UriKind.Absolute, out openUri) && openUri.Scheme == Uri.UriSchemeHttps)
                    {
                        try { Process.Start(openUri.AbsoluteUri); } catch { }
                    }
                }
                else if (act == "filter_sellers")
                {
                    TradeFetchContext ctx;
                    Dictionary<string,object> view;
                    lock (_tradeFetchCtxLock)
                    {
                        ctx = _tradeFetchCtx;
                        if (ctx==null || ctx.Epoch!=_priceCheckSeq || PriceEngine.S(msg,"request_seq")!=ctx.Epoch.ToString(CultureInfo.InvariantCulture)
                            || PriceEngine.S(msg,"search_id")!=ctx.SearchId) return;
                        ctx.Options.HideSuspects = ToBool(msg["hide_suspects"],false);
                        view=PriceEngine.View(ctx.Rows,ctx.Options,ctx.Market,DateTimeOffset.UtcNow,ctx.League);
                    }
                    RememberOverlayTradeOpts(ctx.Options);
                    view["type"]="seller_view";
                    view["request_seq"]=ctx.Epoch;
                    view["search_id"]=ctx.SearchId;
                    view["hide_suspects"]=ctx.Options.HideSuspects;
                    _overlay.PostOverlayMessage(view);
                }
                else if (act == "fetch_more")
                {
                    TradeFetchContext ctx; int offset,seqBefore;
                    lock(_tradeFetchCtxLock){
                        ctx=_tradeFetchCtx;if(ctx==null||ctx.Offset>=ctx.Ids.Count||string.IsNullOrEmpty(ctx.SearchId))return;
                        object sid, requested, epoch;if(msg.TryGetValue("request_seq",out epoch)&&Convert.ToString(epoch)!=ctx.Epoch.ToString(CultureInfo.InvariantCulture))return;
                        if(msg.TryGetValue("search_id",out sid) && Convert.ToString(sid)!=ctx.SearchId)return;
                        if(msg.TryGetValue("cursor",out requested) && Convert.ToString(requested)!=ctx.Offset.ToString(CultureInfo.InvariantCulture))return;
                        offset=ctx.Offset;seqBefore=_priceCheckSeq;if(!ctx.Gate.TryBegin(offset))return;
                    }
                    bool released=false;
                    try {
                        var more=await _tradeClient.FetchMoreListingsAsync(ctx.SearchId,ctx.Ids,offset,TradeRateLimiter.MaxFetchBatchSize,ctx.Dict,ctx.StatusOption,ctx.Gate.Token);
                        int next=offset; object n;if(more.TryGetValue("next_offset",out n))int.TryParse(Convert.ToString(n,CultureInfo.InvariantCulture),out next);
                        lock(_tradeFetchCtxLock){
                            released=ctx.Gate.Finish(offset,next);
                            if(!released || !ReferenceEquals(ctx,_tradeFetchCtx) || seqBefore!=_priceCheckSeq)return;
                            ctx.Offset=next;
                            var delta=PriceEngine.Rows(more["listings"]);ctx.Rows.AddRange(delta);
                            var view=PriceEngine.View(ctx.Rows,ctx.Options,ctx.Market,DateTimeOffset.UtcNow,ctx.League);
                            more["display_listings"]=view["listings"];more["summary"]=view["summary"];
                            var visible=(List<Dictionary<string,object>>)view["listings"];var keys=new HashSet<string>(StringComparer.Ordinal);
                            foreach(var row in delta)keys.Add(PriceEngine.Id(row));
                            more["listings"]=visible.FindAll(delegate(Dictionary<string,object> row){return keys.Contains(PriceEngine.Id(row));});
                            more["cursor"]=offset;more["search_id"]=ctx.SearchId;more["request_seq"]=seqBefore;
                        }
                        if(!_overlay.Visible||ctx.Gate.Token.IsCancellationRequested)return;
                        more["type"] = "trade_listings_more";_overlay.PostOverlayMessage(more);
                    } catch (Exception) {
                        if(!ctx.Gate.Token.IsCancellationRequested && _overlay.Visible)
                            _overlay.PostOverlayMessage(new Dictionary<string,object>{{"type","trade_listings_more"},{"request_seq",seqBefore},{"cursor",offset},{"search_id",ctx.SearchId},{"ok",false},{"warning","挂单加载失败，可重试"}});
                    } finally { if(!released)ctx.Gate.Finish(offset,offset); }
                }
                else if (act == "requery_trade" || act == "continue_relax")
                {
                    string raw = msg.ContainsKey("raw_clipboard") && msg["raw_clipboard"] != null ? msg["raw_clipboard"].ToString() : "";
                    TradeFetchContext continuation=null;int startLevel=0;
                    if(act=="continue_relax"){
                        lock(_tradeFetchCtxLock){object ee;continuation=_tradeFetchCtx;
                            if(continuation==null||continuation.NextRelax<=0||!msg.TryGetValue("request_seq",out ee)||Convert.ToString(ee)!=continuation.Epoch.ToString(CultureInfo.InvariantCulture))return;
                            startLevel=continuation.NextRelax;continuation.NextRelax=0;raw=continuation.RawClipboard;}
                    }
                    // P1-3：区分「未携带 mod_overrides」（null → 走默认勾选）与「显式空数组 []」（用户手动全不勾 → 保持空数组，不退回 null）
                    bool hasOvKey = msg.ContainsKey("mod_overrides") && msg["mod_overrides"] != null;
                    List<Dictionary<string, object>> ovs = hasOvKey ? new List<Dictionary<string, object>>() : null;
                    System.Collections.ArrayList arr = hasOvKey ? msg["mod_overrides"] as System.Collections.ArrayList : null;
                    if (arr != null)
                    {
                        for (int i = 0; i < arr.Count; i++)
                        {
                            Dictionary<string, object> m = arr[i] as Dictionary<string, object>;
                            if (m != null) ovs.Add(m);
                        }
                    }
                    TradeSearchOptions opts = ParseOptsFromMessage(msg);
                    if(continuation!=null){opts=continuation.Options;ovs=continuation.Overrides;}
                    // v3.2.2：悬浮窗筛选开关（范围搜索/腐化/物等/品质/插槽等）持久化到 config.json
                    RememberOverlayTradeOpts(opts);
                    // P1-4：C# 侧 Interlocked 单调自增 seq（绝不信任前端回传的 request_seq，避免重复/回退/超时错配）
                    CancelPriceCheckCts();
                    CancellationTokenSource rqCts = new CancellationTokenSource();
                    lock (_priceCheckCtsLock) { _priceCheckCts = rqCts; }
                    CancellationToken rqCt = rqCts.Token; // P1-7：捕获不可变 token，CTS 释放后仍可安全查询
                    try
                    {
                        int seq = Interlocked.Increment(ref _priceCheckSeq);
                        TrilingualDict d = GetOrLoadDict();
                        ParsedItem item = ItemParser.Parse(raw, d);
                        if (item.Valid && !rqCt.IsCancellationRequested)
                        {
                            LocalMarketIndex mkt = GetOrLoadMarket();
                            string league = !string.IsNullOrEmpty(_settings.LastKnownLeague) ? _settings.LastKnownLeague : mkt.League;
                            Dictionary<string, object> tradeRes = null;
                            try
                            {
                                tradeRes = await _tradeClient.SearchAndFetchAdvancedAsync(league, item, ovs, mkt, opts, d, true, rqCt,startLevel);
                            }
                            catch (OperationCanceledException)
                            {
                                return;
                            }
                            // 过期/已取消：静默丢弃，绝不弹窗覆盖新请求结果
                            if (rqCt.IsCancellationRequested || seq != _priceCheckSeq) return;
                            if (tradeRes == null) return;
                            if (tradeRes.ContainsKey("cancelled") && tradeRes["cancelled"] is bool && (bool)tradeRes["cancelled"]) return;
                            RememberTradeFetchContext(tradeRes, d, opts.StatusOption, raw, league,opts,ovs,mkt,seq);
                            // 等待期间悬浮窗已关闭 → 放弃弹窗（不重新拉起已关闭的悬浮窗）
                            if (!_overlay.Visible) return;
                            Dictionary<string, object> payload = new Dictionary<string, object>();
                            payload["item"] = item.ToDto(opts);
                            payload["trade"] = tradeRes;
                            payload["raw_clipboard"] = raw;
                            payload["mod_overrides"] = ovs;
                            payload["opts"] = BuildOptsDto(opts);
                            payload["request_seq"] = seq;
                            payload["skeleton"] = false;
                            if (tradeRes.ContainsKey("relax_reason") && tradeRes["relax_reason"] != null)
                            {
                                payload["relax_reason"] = tradeRes["relax_reason"];
                            }
                            if (tradeRes.ContainsKey("relax_warning") && tradeRes["relax_warning"] != null)
                            {
                                payload["relax_warning"] = tradeRes["relax_warning"];
                            }
                            if (tradeRes.ContainsKey("relax_info") && tradeRes["relax_info"] != null)
                            {
                                payload["relax_info"] = tradeRes["relax_info"];
                            }
                            Dictionary<string, object> rates2 = new Dictionary<string, object>();
                            rates2["divine_exalted"] = mkt.DivineExalted;
                            rates2["chaos_exalted"] = mkt.ChaosExalted;
                            rates2["ratios"] = TradeApiClient.BuildCurrencyRatesDto(mkt);
                            object qout;if(tradeRes.TryGetValue("exchange_quote",out qout)&&qout is Dictionary<string,object>){var eq=(Dictionary<string,object>)qout;rates2["divine_exalted"]=eq["divine_exalted"];rates2["chaos_exalted"]=eq["chaos_exalted"];rates2["ratios"]=tradeRes["currency_rates"];}
                            payload["rates"] = rates2;
                            // 保留窗口原位置与大小（不重排），仅原地刷新内容
                            await _overlay.ShowOverlayPayloadAsync("price_check", payload, null, true);
                        }
                    }
                    finally
                    {
                        // P1-7：拥有者异步路径确定性释放 CTS（含取消/异常/提前 return 的所有出口）
                        DisposePriceCheckCts(rqCts);
                    }
                }
            }
            catch { }
        }

        // ================= 独立交易密语队列 + 仓库格高亮 =================
        private void OnOverlayVisibilityChanged(bool visible)
        {
            try
            {
                // P0-11：ESC 仅服务于查价悬浮窗 OverlayForm；密语条可见时不启用 ESC 吞键
                _hotkeys.SetEscSwallowEnabled(_overlay.Visible);
                // P1-13：全局鼠标钩子仅在查价悬浮窗可见时开启（密语条可见不触发全屏点击监视）
                _hotkeys.ExternalClickWatchEnabled = _overlay.Visible;
                if (!_overlay.Visible)
                {
                    CancelPriceCheckCts();
                }
            }
            catch { }
        }

        private void OnEscapeSwallowed()
        {
            // P0-11：ESC 只关查价悬浮窗，绝不误关交易密语条
            try { _overlay.HandleEscapePressed(); } catch { }
        }

        private void OnGlobalMouseDown(int x, int y)
        {
            // P0-11：密语条绝不因点击 POE2 窗口而自动隐藏；只对查价悬浮窗做外部点击检测
            try { _overlay.HandleGlobalMouseDown(x, y); } catch { }
        }

        private List<Dictionary<string, object>> BuildWhisperQueueDtosLocked()
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            for (int i = 0; i < _whisperQueue.Count; i++) list.Add(_whisperQueue[i].ToDto());
            return list;
        }

        private Dictionary<string, object> BuildWhisperStateLocked()
        {
            Dictionary<string, object> st = new Dictionary<string, object>();
            st["thank_you"] = _settings.ThankYouMessage;
            st["current_zone"] = _currentZone ?? "";
            st["map_elapsed_sec"] = _mapEnteredUtc != DateTime.MinValue ? (int)(DateTime.UtcNow - _mapEnteredUtc).TotalSeconds : 0;
            st["active_id"] = _whisperActiveId ?? "";
            st["whisper_volume"] = _settings.WhisperSoundMuted ? 0 : _settings.WhisperSoundVolume;
            st["stash_cell_size"] = _settings.StashCellSize;
            return st;
        }

        private void PushWhisperQueue(bool show)
        {
            List<Dictionary<string, object>> dtos;
            Dictionary<string, object> st;
            lock (_whisperLock)
            {
                dtos = BuildWhisperQueueDtosLocked();
                st = BuildWhisperStateLocked();
            }
            // 「仅游戏上下文显示」：不在游戏前台时只更新队列数据，不把置顶密语窗弹到浏览器/微信上（见 docs/decisions.md D7）
            if (show && _fgMonitor != null && !_fgMonitor.IsActive) show = false;
            if (show)
            {
                Task qt = _whisperOverlay.ShowQueueAsync(dtos, st);
                if (qt != null)
                {
                    qt.ContinueWith(delegate(Task t) { var ignored = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
                }
            }
            else _whisperOverlay.PushQueue(dtos, st);
        }

        private void CompleteWhisperItem(string id, string player, string itemName, string price, bool fromUser)
        {
            bool removed = false;
            lock (_whisperLock)
            {
                int foundIdx = -1;
                for (int i = 0; i < _whisperQueue.Count; i++)
                {
                    WhisperQueueItem q = _whisperQueue[i];
                    if (!string.IsNullOrEmpty(id) && q.Id == id) { foundIdx = i; break; }
                    if (string.IsNullOrEmpty(id) && !string.IsNullOrEmpty(player) && string.Equals(q.Player, player, StringComparison.OrdinalIgnoreCase)) { foundIdx = i; break; }
                }
                if (foundIdx < 0 && string.IsNullOrEmpty(id) && string.IsNullOrEmpty(player) && _whisperQueue.Count > 0)
                {
                    // P1-5：无玩家名的普通系统成交（`: Trade accepted.`）→ 优先匹配 Status == "arrived" 买家，再退当前选中项，再退首项
                    List<string> stList = new List<string>();
                    List<string> idList = new List<string>();
                    for (int i = 0; i < _whisperQueue.Count; i++) { stList.Add(_whisperQueue[i].Status ?? ""); idList.Add(_whisperQueue[i].Id ?? ""); }
                    foundIdx = WhisperQueueOps.FindIndexForUnnamedTrade(stList, idList, _whisperActiveId);
                }
                if (foundIdx >= 0)
                {
                    int i = foundIdx;
                    {
                        WhisperQueueItem q = _whisperQueue[i];
                        q.Status = "done";
                        q.DoneUtc = DateTime.UtcNow;
                        Dictionary<string, object> rec = new Dictionary<string, object>();
                        rec["player"] = q.Player ?? "";
                        rec["item"] = !string.IsNullOrEmpty(q.Item) ? q.Item : (itemName ?? "");
                        rec["price"] = !string.IsNullOrEmpty(q.Price) ? q.Price : (price ?? "");
                        rec["time"] = DateTime.Now.ToString("HH:mm:ss");
                        _completedTrades.Add(rec);
                        _totalCompletedTradeCount++; // P2-3：总成交笔数独立累计
                        if (_completedTrades.Count > 80) _completedTrades.RemoveAt(0);
                        try
                        {
                            LocalMarketIndex mkt = GetOrLoadMarket();
                            double ex = ScanLedger.ParsePriceToExalted((string)rec["price"], mkt.DivineExalted, mkt.ChaosExalted);
                            // P0-10：成交记账只写入 _ledger（成交记录与连扫记账同账本，单一收入来源），不再叠加 _tradeIncomeExalted
                            if (ex > 0 && ex < 10000000)
                            {
                                ParsedItem sold = new ParsedItem();
                                sold.NameCn = (string)rec["item"];
                                sold.BaseTypeCn = (string)rec["item"];
                                sold.BaseTypeEn = (string)rec["item"];
                                sold.Rarity = "Rare";
                                sold.ItemLevel = 0;
                                sold.StackSize = 1;
                                _ledger.AddItem(sold, (string)rec["price"], mkt.DivineExalted, mkt.ChaosExalted);
                            }
                        }
                        catch { }
                        _whisperQueue.RemoveAt(i);
                        if (_whisperActiveId == q.Id)
                        {
                            _whisperActiveId = _whisperQueue.Count > 0 ? _whisperQueue[0].Id : "";
                        }
                        removed = true;
                    }
                }
            }
            if (removed)
            {
                PushWhisperQueue(false);
                if (fromUser) _whisperOverlay.PushToast("已成交记账并移出队列");
            }
        }

        private void WhisperQueueNext()
        {
            lock (_whisperLock)
            {
                if (_whisperQueue.Count == 0) return;
                if (_whisperQueue.Count > 1)
                {
                    WhisperQueueItem first = _whisperQueue[0];
                    _whisperQueue.RemoveAt(0);
                    _whisperQueue.Add(first);
                }
                _whisperActiveId = _whisperQueue[0].Id;
            }
            PushWhisperQueue(true);
        }

        private void UpdateWhisperStatusFromCommand(string cmd, string targetId)
        {
            if (string.IsNullOrEmpty(cmd)) return;
            string low = cmd.ToLowerInvariant();
            bool changed = false;
            lock (_whisperLock)
            {
                if (_whisperQueue.Count == 0) return;
                string wantId = !string.IsNullOrEmpty(targetId) ? targetId : _whisperActiveId;
                WhisperQueueItem active = _whisperQueue[0];
                for (int i = 0; i < _whisperQueue.Count; i++)
                {
                    if (_whisperQueue[i].Id == wantId) { active = _whisperQueue[i]; break; }
                }
                if (low.StartsWith("/invite"))
                {
                    if (active.Status != "arrived") active.Status = "invited";
                    changed = true;
                }
                else if (low.StartsWith("/kick"))
                {
                    if (active.Status != "waiting") active.Status = "waiting";
                    changed = true;
                }
                else if (low.StartsWith("/tradewith"))
                {
                    if (active.Status == "waiting") active.Status = "invited";
                    changed = true;
                }
            }
            if (changed) PushWhisperQueue(false);
        }

        private void OnWhisperOverlayAction(Dictionary<string, object> msg)
        {
            string act = msg.ContainsKey("action") && msg["action"] != null ? msg["action"].ToString() : "";
            try
            {
                if (act == "whisper_ready")
                {
                    PushWhisperQueue(false);
                    return;
                }
                if (act == "whisper_select")
                {
                    string selId = msg.ContainsKey("id") && msg["id"] != null ? msg["id"].ToString() : "";
                    if (!string.IsNullOrEmpty(selId))
                    {
                        lock (_whisperLock)
                        {
                            for (int i = 0; i < _whisperQueue.Count; i++)
                            {
                                if (_whisperQueue[i].Id == selId) { _whisperActiveId = selId; break; }
                            }
                        }
                    }
                    return;
                }
                if (act == "whisper_cmd")
                {
                    string cmd = msg.ContainsKey("command") && msg["command"] != null ? msg["command"].ToString() : "";
                    string targetId = msg.ContainsKey("id") && msg["id"] != null ? msg["id"].ToString() : "";
                    Action run = delegate()
                    {
                        try
                        {
                            HotkeyManager.SendSingleChatCommandAsync(_mainForm, cmd).ContinueWith(delegate(Task t)
                            {
                                var ignored = t.Exception;
                                try { _mainForm.BeginInvoke(new Action(delegate() { UpdateWhisperStatusFromCommand(cmd, targetId); })); } catch { }
                            });
                        }
                        catch { }
                    };
                    run();
                    return;
                }
                if (act == "whisper_locate")
                {
                    int x = ToInt(msg.ContainsKey("x") ? msg["x"] : null, 0);
                    int y = ToInt(msg.ContainsKey("y") ? msg["y"] : null, 0);
                    string size = msg.ContainsKey("size") && msg["size"] != null ? msg["size"].ToString() : "12";
                    string page = msg.ContainsKey("page") && msg["page"] != null ? msg["page"].ToString() : "";
                    bool big24 = size == "24";
                    bool okCell = _stashHighlight.ShowCell(x, y, big24, page);
                    if (!okCell) _whisperOverlay.PushToast("未检测到 POE2 游戏窗口，无法计算仓库格位置；可在游戏窗口化/无边框模式下重试");
                    return;
                }
                if (act == "whisper_set_cell_size")
                {
                    // 双向持久化：密语队列里的 12↔24 切换立即写入配置，下次打开以配置为准
                    string sz = msg.ContainsKey("size") && msg["size"] != null ? msg["size"].ToString() : "12";
                    _settings.StashCellSize = sz == "24" ? "24" : "12";
                    _settings.Save();
                    PushWhisperQueue(false);
                    _whisperOverlay.PushToast("仓库网格已切换：" + _settings.StashCellSize + "×" + _settings.StashCellSize);
                    return;
                }
                if (act == "whisper_calibrate")
                {
                    if (_calibrationOpen) return;
                    // P0-16：通过 _mainForm.BeginInvoke 异步打开校准窗，并暂停 ESC 吞键钩子；将校准窗加入白名单防止前台监控误隐藏密语条
                    int cellSize = 12;
                    if (msg.ContainsKey("size") && msg["size"] != null)
                    {
                        int csParsed;
                        if (int.TryParse(msg["size"].ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out csParsed) && csParsed == 24) cellSize = 24;
                    }
                    _calibrationOpen = true;
                    try { _hotkeys.SetEscSwallowEnabled(false); } catch { }
                    try
                    {
                        _mainForm.BeginInvoke(new Action(delegate()
                        {
                            IntPtr calHandle = IntPtr.Zero;
                            try
                            {
                                using (StashCalibrationForm cal = new StashCalibrationForm(_settings, cellSize))
                                {
                                    calHandle = cal.Handle;
                                    if (calHandle != IntPtr.Zero)
                                    {
                                        _fgMonitor.RegisterWhitelistHandle(calHandle);
                                        _hotkeys.AddOverlayHandle(calHandle);
                                    }
                                    cal.ShowDialog();
                                    if (cal.Saved)
                                    {
                                        _settings.StashCellSize = cal.CellSize == 24 ? "24" : "12";
                                        _settings.Save();
                                        _whisperOverlay.PushToast("仓库网格校准已保存（" + cal.CellSize + "×" + cal.CellSize + "）");
                                    }
                                }
                            }
                            catch { }
                            finally
                            {
                                if (calHandle != IntPtr.Zero)
                                {
                                    try { _fgMonitor.UnregisterWhitelistHandle(calHandle); } catch { }
                                    try { _hotkeys.RemoveOverlayHandle(calHandle); } catch { }
                                }
                                _calibrationOpen = false;
                                try { _hotkeys.SetEscSwallowEnabled(_overlay.Visible); } catch { }
                            }
                        }));
                    }
                    catch
                    {
                        _calibrationOpen = false;
                        try { _hotkeys.SetEscSwallowEnabled(_overlay.Visible); } catch { }
                    }
                    return;
                }
                if (act == "whisper_trade_done")
                {
                    string id = msg.ContainsKey("id") && msg["id"] != null ? msg["id"].ToString() : "";
                    string player = msg.ContainsKey("player") && msg["player"] != null ? msg["player"].ToString() : "";
                    string itemName = msg.ContainsKey("item") && msg["item"] != null ? msg["item"].ToString() : "";
                    string price = msg.ContainsKey("price") && msg["price"] != null ? msg["price"].ToString() : "";
                    CompleteWhisperItem(id, player, itemName, price, true);
                    return;
                }
                if (act == "whisper_dismiss")
                {
                    string id = msg.ContainsKey("id") && msg["id"] != null ? msg["id"].ToString() : "";
                    string player = msg.ContainsKey("player") && msg["player"] != null ? msg["player"].ToString() : "";
                    lock (_whisperLock)
                    {
                        for (int i = _whisperQueue.Count - 1; i >= 0; i--)
                        {
                            if ((!string.IsNullOrEmpty(id) && _whisperQueue[i].Id == id) || (string.IsNullOrEmpty(id) && string.Equals(_whisperQueue[i].Player, player, StringComparison.OrdinalIgnoreCase)))
                            {
                                if (_whisperActiveId == _whisperQueue[i].Id) _whisperActiveId = "";
                                _whisperQueue.RemoveAt(i);
                            }
                        }
                    }
                    PushWhisperQueue(false);
                    return;
                }
            }
            catch { }
        }

        private void OnWhisperReceived(TradeWhisperEvent ev)
        {
            if (ev == null || _mainForm.IsDisposed) return;
            try
            {
                _mainForm.BeginInvoke(new Action(delegate() { HandleWhisperEventOnUi(ev); }));
            }
            catch { }
        }

        private void HandleWhisperEventOnUi(TradeWhisperEvent ev)
        {
            bool isNewIncoming = false;
            bool changed = false;
            lock (_whisperLock)
            {
                string dir = (ev.Direction ?? "incoming").ToLowerInvariant();
                string player = ev.PlayerName ?? "";
                if (dir == "outgoing")
                {
                    string cmd = (ev.Message ?? ev.RawLine ?? "").ToLowerInvariant();
                    for (int i = 0; i < _whisperQueue.Count; i++)
                    {
                        WhisperQueueItem q = _whisperQueue[i];
                        if (!string.Equals(q.Player, player, StringComparison.OrdinalIgnoreCase)) continue;
                        if (cmd.IndexOf("/invite", StringComparison.Ordinal) >= 0 && q.Status != "arrived") { q.Status = "invited"; changed = true; }
                        else if (cmd.IndexOf("/kick", StringComparison.Ordinal) >= 0) { q.Status = "waiting"; changed = true; }
                        else if (cmd.IndexOf("/tradewith", StringComparison.Ordinal) >= 0) { if (q.Status == "waiting") q.Status = "invited"; changed = true; }
                        break;
                    }
                }
                else
                {
                    bool isTradeWhisper = !string.IsNullOrEmpty(ev.ItemName) || !string.IsNullOrEmpty(ev.PriceText);
                    if (!isTradeWhisper)
                    {
                        for (int i = _whisperQueue.Count - 1; i >= 0; i--)
                        {
                            WhisperQueueItem q = _whisperQueue[i];
                            if (string.Equals(q.Player, player, StringComparison.OrdinalIgnoreCase))
                            {
                                string txt = !string.IsNullOrEmpty(ev.Message) ? ev.Message : (ev.RawLine ?? "");
                                if (!string.IsNullOrEmpty(txt) && q.BuyerMessages.Count < 12 && !q.BuyerMessages.Contains(txt))
                                {
                                    q.BuyerMessages.Add(txt);
                                    changed = true;
                                }
                                break;
                            }
                        }
                    }
                    else
                    {
                        WhisperQueueItem target = null;
                        for (int i = _whisperQueue.Count - 1; i >= 0; i--)
                        {
                            WhisperQueueItem q = _whisperQueue[i];
                            if (string.Equals(q.Player, player, StringComparison.OrdinalIgnoreCase) &&
                                string.Equals(q.Item ?? "", ev.ItemName ?? "", StringComparison.OrdinalIgnoreCase) &&
                                (DateTime.UtcNow - q.ReceivedUtc).TotalMinutes < 30)
                            {
                                target = q;
                                break;
                            }
                        }
                        if (target == null)
                        {
                            target = new WhisperQueueItem();
                            target.Id = DateTime.UtcNow.Ticks.ToString() + "-" + Guid.NewGuid().ToString("N").Substring(0, 6);
                            target.Player = player;
                            target.ReceivedUtc = DateTime.UtcNow;
                            _whisperQueue.Add(target);
                            isNewIncoming = true;
                            if (_whisperQueue.Count > 24) _whisperQueue.RemoveAt(0);
                        }
                        target.Item = ev.ItemName ?? target.Item ?? "";
                        target.Price = ev.PriceText ?? target.Price ?? "";
                        target.Message = ev.Message ?? target.Message ?? "";
                        if (!string.IsNullOrEmpty(ev.Message) && !target.BuyerMessages.Contains(ev.Message) && target.BuyerMessages.Count < 12) target.BuyerMessages.Add(ev.Message);
                        if (ev.HasStashPosition || (ev.StashX >= 1 && ev.StashY >= 1))
                        {
                            target.HasStash = true;
                            target.StashPage = ev.StashPage ?? "";
                            target.StashX = ev.StashX;
                            target.StashY = ev.StashY;
                        }
                        _whisperActiveId = target.Id;
                        changed = true;
                    }
                }
                if (_whisperActiveId.Length == 0 && _whisperQueue.Count > 0) _whisperActiveId = _whisperQueue[0].Id;
            }
            if (isNewIncoming)
            {
                PlayWhisperNotification();
                PushWhisperQueue(true);
            }
            else if (changed)
            {
                PushWhisperQueue(false);
            }
        }

        private void PlayWhisperNotification()
        {
            try
            {
                if (_settings.WhisperSoundMuted || _settings.WhisperSoundVolume <= 0) return;
                SfxPlayer.PlayWhisper(_settings.RepoRoot, _settings.WhisperSoundVolume);
            }
            catch { }
        }

        private void OnPlayerAreaChanged(PlayerAreaEvent ev)
        {
            if (ev == null || _mainForm.IsDisposed) return;
            try
            {
                _mainForm.BeginInvoke(new Action(delegate()
                {
                    bool changed = false;
                    lock (_whisperLock)
                    {
                        for (int i = 0; i < _whisperQueue.Count; i++)
                        {
                            WhisperQueueItem q = _whisperQueue[i];
                            if (!string.Equals(q.Player, ev.PlayerName ?? "", StringComparison.OrdinalIgnoreCase)) continue;
                            if (ev.Joined)
                            {
                                if (q.Status != "arrived") { q.Status = "arrived"; changed = true; }
                            }
                            else
                            {
                                if (q.Status == "arrived") { q.Status = "invited"; changed = true; }
                            }
                        }
                    }
                    if (changed) PushWhisperQueue(false);
                }));
            }
            catch { }
        }

        private void OnTradeCompleted(TradeCompletedEvent ev)
        {
            if (ev == null || _mainForm.IsDisposed) return;
            try
            {
                _mainForm.BeginInvoke(new Action(delegate()
                {
                    if (ev.IsMerchantAsync)
                    {
                        // P1-5：商人页 / 通货交易所异步成交 —— 单独记录独立成交流水，绝不误删队列中等待中的普通买家密语
                        RecordMerchantTrade(ev);
                        return;
                    }
                    // P1-5：普通 `: Trade accepted.` / 带玩家名成交 → 走普通密语队列完成（arrived 优先 → 当前选中）
                    CompleteWhisperItem("", ev.PlayerName ?? "", "", "", false);
                }));
            }
            catch { }
        }

        /// <summary>P1-5：商人页/通货交易所异步成交流水（不触碰密语队列、不入账本收入）。</summary>
        private void RecordMerchantTrade(TradeCompletedEvent ev)
        {
            // P1-4：`Purchase completed with <player>` 已捕获玩家名时优先使用，空才回退「商人页」
            string merchantPlayer = ev != null && !string.IsNullOrEmpty(ev.PlayerName) ? ev.PlayerName.Trim() : "商人页";
            Dictionary<string, object> rec = new Dictionary<string, object>();
            rec["player"] = merchantPlayer;
            rec["item"] = "商人页/交易所异步成交";
            rec["price"] = "";
            rec["time"] = DateTime.Now.ToString("HH:mm:ss");
            rec["merchant_async"] = true;
            lock (_whisperLock)
            {
                _completedTrades.Add(rec);
                _totalCompletedTradeCount++; // P2-3：总成交笔数独立累计
                if (_completedTrades.Count > 80) _completedTrades.RemoveAt(0);
            }
            PushWhisperQueue(false);
        }

        private void OnZoneChanged(ZoneChangeEvent ev)
        {
            if (ev == null) return;
            // P0-12：日志线程触发 —— 不再直接读写 UI 控件 / _whisperOverlay（跨线程访问可能抛异常或崩溃），改由 _mainForm.BeginInvoke 切回 UI 线程
            if (_mainForm.IsDisposed) return;
            try
            {
                _mainForm.BeginInvoke(new Action(delegate()
                {
                    _currentZone = ev.ZoneName;
                    _mapEnteredUtc = ev.IsHideoutOrTown ? DateTime.MinValue : ev.EnteredUtc;
                    if (ev.IsHideoutOrTown)
                    {
                        // P1-6：记录最近进入藏身处时正在处理的密语项（成交系统消息无玩家名时优先匹配）
                        lock (_whisperLock)
                        {
                            if (_whisperQueue.Count > 0)
                            {
                                bool activeExists = false;
                                for (int i = 0; i < _whisperQueue.Count; i++) { if (_whisperQueue[i].Id == _whisperActiveId) { activeExists = true; break; } }
                                if (!activeExists) _whisperActiveId = _whisperQueue[0].Id;
                            }
                        }
                    }
                    try { if (_whisperOverlay.Visible) PushWhisperQueue(false); } catch { }
                }));
            }
            catch { }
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
            if (_exiting) return;
            _exiting = true;
            try { _stateTimer.Stop(); _stateTimer.Dispose(); } catch { }
            // P1-7：退出时在锁内同步 Cancel + Dispose 当前 CTS（与拥有者任务的 finally Dispose 互斥）
            try
            {
                lock (_priceCheckCtsLock)
                {
                    CancellationTokenSource ctsExit = _priceCheckCts;
                    _priceCheckCts = null;
                    if (ctsExit != null)
                    {
                        try { ctsExit.Cancel(); } catch { }
                        try { ctsExit.Dispose(); } catch { }
                    }
                }
            }
            catch { }
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            if (_trayOwnedIcon != null)
            {
                try { _trayOwnedIcon.Dispose(); } catch { }
                _trayOwnedIcon = null;
            }
            _logMonitor.Dispose();
            try { _hotkeys.SetEscSwallowEnabled(false); } catch { }
            try { _hotkeys.ForegroundMayHaveChanged -= _fgMonitor.NotifyForegroundMayHaveChanged; } catch { }
            _hotkeys.Dispose();
            try { _fgMonitor.Dispose(); } catch { }
            try
            {
                _trayMenu.ItemClicked -= OnTrayMenuAction;
                _trayMenu.HideMenu();
                _trayMenu.Dispose();
            }
            catch { }
            try { SfxPlayer.Shutdown(); } catch { }
            try { _stashHighlight.HideNow(); _stashHighlight.Dispose(); } catch { }
            _overlay.HideAndDisposeNow();
            _overlay.Dispose();
            _whisperOverlay.HideAndDisposeNow();
            _whisperOverlay.Dispose();
            _mainForm.AllowExit();
            _mainForm.DisposeWebViewNow();
            _mainForm.Close();
            _mainForm.Dispose();
            _tradeClient.Dispose();
            _cli.Dispose();
            ExitThread();
        }
    }

    /// <summary>P1-9：涂油速查 / 作弊条 6-tab 统一 payload 构造器（MainForm 的 show_cheat_sheet 与托盘热键 Alt+C 共用，避免两份实现漂移）。</summary>
    internal static class CheatSheetPayloads
    {
        public static Dictionary<string, object> Build(TrilingualDict dict, LocalMarketIndex mkt, Dictionary<string, object> farmStats, string actRewardProgress)
        {
            Dictionary<string, object> p = new Dictionary<string, object>();
            p["mappins_rewards"] = dict != null && dict.MappinsRewards != null ? dict.MappinsRewards : new List<Dictionary<string, object>>();
            p["world_areas"] = dict != null && dict.WorldAreas != null ? dict.WorldAreas : new List<Dictionary<string, object>>();
            Dictionary<string, object> ratesC = new Dictionary<string, object>();
            ratesC["divine_exalted"] = mkt != null ? mkt.DivineExalted : 250.0;
            ratesC["chaos_exalted"] = mkt != null ? mkt.ChaosExalted : 14.0;
            // P1-11：Tab 3 换算器改用完整实时汇率表（ratios：alch/vaal/regal/annul/mirror... 不再写死 0.25/1248）
            ratesC["ratios"] = TradeApiClient.BuildCurrencyRatesDto(mkt);
            p["rates"] = ratesC;
            p["act_reward_progress"] = actRewardProgress ?? "";
            p["farm_stats"] = farmStats ?? new Dictionary<string, object>();

            List<Dictionary<string, object>> lookupAll = new List<Dictionary<string, object>>();
            string[] buckets = new string[] { "oils", "anoints", "runes", "crafts" };
            for (int b = 0; b < buckets.Length; b++)
            {
                string bk = buckets[b];
                List<Dictionary<string, object>> normalized = new List<Dictionary<string, object>>();
                List<Dictionary<string, object>> src = null;
                if (dict != null && dict.CheatSheet != null) dict.CheatSheet.TryGetValue(bk, out src);
                if (src != null)
                {
                    for (int i = 0; i < src.Count; i++)
                    {
                        Dictionary<string, object> raw = src[i];
                        if (raw == null) continue;
                        string cn = PickStr(raw, "name_cn", "zh_cn", "cn", "name");
                        string en = PickStr(raw, "name_en", "en", "en_name");
                        string group = PickStr(raw, "group", "desc", "category");
                        Dictionary<string, object> item = new Dictionary<string, object>();
                        item["name_cn"] = cn;
                        item["zh_cn"] = cn;
                        item["name_en"] = en;
                        item["en"] = en;
                        item["name"] = cn.Length > 0 ? cn : en;
                        item["desc"] = bk == "anoints" ? "涂油核心天赋" : group;
                        item["cat"] = bk;
                        normalized.Add(item);
                        lookupAll.Add(item);
                    }
                }
                p[bk] = normalized;
            }
            p["lookup"] = lookupAll;
            return p;
        }

        private static string PickStr(Dictionary<string, object> m, string k1, string k2, string k3)
        {
            return PickStr(m, k1, k2, k3, null);
        }

        private static string PickStr(Dictionary<string, object> m, string k1, string k2, string k3, string k4)
        {
            string[] ks = new string[] { k1, k2, k3, k4 };
            for (int i = 0; i < ks.Length; i++)
            {
                if (ks[i] == null) continue;
                object v;
                if (m.TryGetValue(ks[i], out v) && v != null)
                {
                    string s = v.ToString().Trim();
                    if (s.Length > 0) return s;
                }
            }
            return "";
        }
    }

    /// <summary>轻量 MCI MP3 播放器（winmm，独占别名，自动关闭；用于密语提示音与设置页试听）。</summary>
    internal static class SfxPlayer
    {
        private static readonly object _lock = new object();
        private static System.Windows.Forms.Timer _closeTimer;

        public static void PlayWhisper(string repoRoot, int volumePercent)
        {
            string[] candidates = new string[]
            {
                Path.Combine(repoRoot ?? "", "assets", "sounds", "whisper_notify.mp3"),
                Path.Combine(repoRoot ?? "", "assets", "filter", "AA音效", "神圣石.mp3"),
                Path.Combine(repoRoot ?? "", "assets", "filter", "AA音效", "崇高石.mp3")
            };
            string file = null;
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) { file = candidates[i]; break; }
            }
            if (file == null)
            {
                string dir = Path.Combine(repoRoot ?? "", "assets", "filter", "AA音效");
                try
                {
                    if (Directory.Exists(dir))
                    {
                        string[] mp3s = Directory.GetFiles(dir, "*.mp3");
                        if (mp3s.Length > 0) file = mp3s[0];
                    }
                }
                catch { }
            }
            if (file == null) return;
            PlayMp3(file, volumePercent);
        }

        /// <summary>P1-10：退出时释放 _closeTimer 并关闭 MCI 别名。</summary>
        public static void Shutdown()
        {
            lock (_lock)
            {
                try
                {
                    if (_closeTimer != null)
                    {
                        _closeTimer.Stop();
                        _closeTimer.Dispose();
                        _closeTimer = null;
                    }
                }
                catch { }
                try { NativeMethods.mciSendString("close poe2sfx", null, 0, IntPtr.Zero); } catch { }
                try { NativeMethods.mciSendString("close poe2filter", null, 0, IntPtr.Zero); } catch { }
            }
        }

        private static void PlayMp3(string file, int volumePercent)
        {
            lock (_lock)
            {
                try
                {
                    int vol = Math.Max(0, Math.Min(100, volumePercent));
                    if (vol <= 0) return;
                    const string alias = "poe2sfx";
                    NativeMethods.mciSendString("close " + alias, null, 0, IntPtr.Zero);
                    string openCmd = "open \"" + file + "\" type mpegvideo alias " + alias;
                    if (NativeMethods.mciSendString(openCmd, null, 0, IntPtr.Zero) != 0) return;
                    NativeMethods.mciSendString("setaudio " + alias + " volume to " + (vol * 10), null, 0, IntPtr.Zero);
                    NativeMethods.mciSendString("play " + alias, null, 0, IntPtr.Zero);
                    if (_closeTimer == null)
                    {
                        _closeTimer = new System.Windows.Forms.Timer();
                        _closeTimer.Interval = 2500;
                        _closeTimer.Tick += delegate(object s, EventArgs e)
                        {
                            _closeTimer.Stop();
                            lock (_lock) { NativeMethods.mciSendString("close " + alias, null, 0, IntPtr.Zero); }
                        };
                    }
                    _closeTimer.Stop();
                    _closeTimer.Start();
                }
                catch { }
            }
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
                    WhisperOverlayForm wvForm = new WhisperOverlayForm(settings);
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
                            uint initialMainBrowserPid = browserPid;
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
                                if (uiBootProbe.IndexOf("\\\"palettes\\\":3", StringComparison.Ordinal) >= 0 &&
                                    uiBootProbe.IndexOf("\\\"dpi\\\":\\\"…\\\"", StringComparison.Ordinal) < 0 &&
                                    uiBootProbe.IndexOf("\\\"game\\\":\\\"检测中", StringComparison.Ordinal) < 0 &&
                                    uiBootProbe.IndexOf("\\\"home_curr\\\":0", StringComparison.Ordinal) < 0)
                                {
                                    break;
                                }
                                await Task.Delay(150);
                            }
                            rep["ui_boot_probe"] = uiBootProbe;
                            if (uiBootProbe.IndexOf("\\\"palettes\\\":3", StringComparison.Ordinal) < 0 ||
                                uiBootProbe.IndexOf("\\\"dpi\\\":\\\"…\\\"", StringComparison.Ordinal) >= 0 ||
                                uiBootProbe.IndexOf("\\\"game\\\":\\\"检测中", StringComparison.Ordinal) >= 0 ||
                                uiBootProbe.IndexOf("\\\"home_curr\\\":0", StringComparison.Ordinal) >= 0 ||
                                uiBootProbe.IndexOf("\\\"gtb\\\":true", StringComparison.Ordinal) < 0)
                            {
                                ok = false;
                            }

                            // 4b. 游戏运行期间悬浮窗热备：Hide 后 WebView2 保留不销毁，再次 Alt+E 秒弹复用同一 browser PID
                            OverlayForm.ForceGameRunningForTests = true;
                            Dictionary<string, object> ovPay = new Dictionary<string, object>();
                            ovPay["message"] = "smoke_check";
                            await ov.ShowOverlayPayloadAsync("notice", ovPay, null);
                            uint ovPid = ov.WebViewBrowserPid;
                            ov.HideAndScheduleDispose();
                            await Task.Delay(3800);
                            bool aliveHot = ov.IsWebViewAlive;
                            rep["overlay_hot_standby_alive"] = aliveHot;
                            rep["overlay_webview_pid"] = ovPid;
                            if (!aliveHot) ok = false;
                            await ov.ShowOverlayPayloadAsync("notice", ovPay, null);
                            bool reusedSamePid = ov.IsWebViewAlive && ov.WebViewBrowserPid == ovPid;
                            rep["overlay_hot_reuse_same_pid"] = reusedSamePid;
                            if (!reusedSamePid) ok = false;

                            // Exercise the price page itself, including local font loading and the pinned ESC path.
                            IntPtr beforePrice=NativeMethods.GetForegroundWindow();
                            var demoRows=new List<Dictionary<string,object>>();
                            for(int n=0;n<8;n++) demoRows.Add(new Dictionary<string,object>{
                                {"id","smoke"+n},{"amount",n+1},{"currency","exalted"},{"account","fixture"+n}});
                            var demoTrade=PriceEngine.View(demoRows,new TradeSearchOptions(),null,DateTimeOffset.UtcNow);
                            var demoPayload=new Dictionary<string,object>{
                                {"request_seq",1},{"opts",new Dictionary<string,object>()},{"trade",demoTrade},
                                {"item",new Dictionary<string,object>{{"rarity","Rare"},{"base_type_cn","冒烟验证"},{"item_class","Boots"}}}};
                            await ov.ShowOverlayPayloadAsync("price_check",demoPayload,Cursor.Position);
                            bool ready=false;
                            for(int n=0;n<20 && !ready;n++) {
                                await Task.Delay(100);
                                ready=await ov.PricePageReadyForSmokeAsync();
                            }
                            rep["overlay_price_dom"]=ready;
                            bool focusUnchanged=NativeMethods.GetForegroundWindow()==beforePrice;
                            rep["overlay_foreground_unchanged"]=focusUnchanged;
                            ov.SetPinned(true);
                            ov.HandleEscapePressed();
                            rep["overlay_pinned_esc"]=!ov.Visible;
                            if(!ready || !focusUnchanged || ov.Visible) ok=false;

                            // 4b-2. 退游释放：模拟 POE2 退出后自动释放热备 WebView2 并 TrimWorkingSet
                            OverlayForm.ForceGameRunningForTests = false;
                            ov.ReleaseForTray();
                            await Task.Delay(1900);
                            bool ovAliveAfterExit = ov.IsWebViewAlive;
                            bool ovProcAliveAfterExit = false;
                            if (ovPid != 0)
                            {
                                try { using (Process op = Process.GetProcessById((int)ovPid)) { ovProcAliveAfterExit = !op.HasExited; } } catch { ovProcAliveAfterExit = false; }
                            }
                            bool sharedWithMain = (ovPid != 0 && ovPid == initialMainBrowserPid && mf.IsWebViewAlive);
                            rep["overlay_controller_released_on_game_exit"] = !ovAliveAfterExit;
                            rep["overlay_release_shared_browser_with_main"] = sharedWithMain;
                            rep["overlay_browser_proc_alive_after_release"] = ovProcAliveAfterExit;
                            rep["overlay_released_on_game_exit"] = !ovAliveAfterExit && (!ovProcAliveAfterExit || sharedWithMain);
                            if (ovAliveAfterExit || (ovProcAliveAfterExit && !sharedWithMain)) ok = false;
                            OverlayForm.ForceGameRunningForTests = null;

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
                            bool initialAlive = false;
                            if (initialMainBrowserPid != 0)
                            {
                                try
                                {
                                    using (Process ip = Process.GetProcessById((int)initialMainBrowserPid))
                                    {
                                        initialAlive = !ip.HasExited;
                                    }
                                }
                                catch { initialAlive = false; }
                            }
                            NativeMethods.TrimWorkingSet();
                            await Task.Delay(300);

                            double wsTrayMb = Math.Round(Process.GetCurrentProcess().WorkingSet64 / (1024.0 * 1024.0), 2);
                            rep["webview2_alive_after_tray_dispose"] = browserAlive;
                            rep["initial_webview2_alive_after_tray_dispose"] = initialAlive;
                            rep["ws_tray_standby_mb"] = wsTrayMb;
                            if (browserAlive || initialAlive || wsTrayMb > 30.0) ok = false;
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
                            wvForm.Dispose();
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
                    "未检测到 Microsoft Edge WebView2 Runtime。\n\n是否打开官方下载页面？（安装后重新启动 POE2 全能助手即可）",
                    "POE2 全能助手 - 需要 WebView2 Runtime",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning);
                if (r == DialogResult.Yes)
                {
                    try { Process.Start(EvergreenDownloadUrl); } catch { }
                }
            }
            catch { }
        }
    }
}