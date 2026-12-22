using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Poe2AllInOne
{
    /// <summary>
    /// 深色高对比、非激活、游戏感知常驻热备的 WebView2 查价悬浮窗：
    /// - 独立深色主题（OverlayTheme 默认 dark，与主控台/Windows 浅色模式解耦）
    /// - 记住窗口坐标与宽高（OverlayPositionMode=remember）或跟随鼠标（cursor），支持标题栏拖动与右/下/右下角缩放
    /// - 游戏运行期间关闭仅 Hide() 保留 WebView2 热备，绝不 GC.Collect/TrimWorkingSet；退游后由 Program 释放
    /// - 两阶段流式刷新：先骨架弹窗，再通过 UpdateTradeResultAsync 原地刷新实时挂单
    /// - 可见时挂载 ESC 吞键钩子 + <60ms 低级鼠标外部点击检测 + 防抖持久化
    /// </summary>
    internal sealed class OverlayForm : Form
    {
        private readonly AppSettings _settings;
        private readonly TradeApiClient _tradeClient;
        private readonly SemaphoreSlim _gate = new SemaphoreSlim(1, 1);
        private WebView2 _webView;
        private uint _browserPid;
        private bool _webReady;
        private int _disposeEpoch;
        private bool _interactive;
        private bool _pinned;
        private bool _priceMode;
        private Point _hoverOrigin;
        private DateTime _lastHoverUtc;
        private bool _mouseDownOutside;
        private bool _dragging;
        private bool _resizing;
        private Point _dragStartCursor;
        private Point _dragStartLocation;
        private Size _resizeStartSize;
        private Point _resizeStartCursor;
        private readonly System.Windows.Forms.Timer _idleTimer;
        private readonly System.Windows.Forms.Timer _saveDebounceTimer;
        private DateTime _lastActivityUtc = DateTime.UtcNow;
        private bool _pendingHiddenDispose;
        private DateTime _hiddenDisposeUtc = DateTime.MaxValue;
        private string _pendingJsonMessage;
        private string _pendingTradeResultJson;
        private bool _preWarmed;
        /// <summary>仅冒烟测试用：覆盖“游戏正在运行”判定，用于验证热备复用而无需真的启动 POE2。</summary>
        internal static bool? ForceGameRunningForTests;

        internal static bool IsGameRunningNow()
        {
            return ForceGameRunningForTests.HasValue ? ForceGameRunningForTests.Value : NativeMethods.IsPoe2Running();
        }

        public bool IsPinned { get { return _pinned; } }
        public bool IsInteractive { get { return _interactive; } }
        public bool IsWebViewAlive { get { return _webView != null; } }
        public uint WebViewBrowserPid { get { return _browserPid; } }
        public bool IsPreWarmed { get { return _preWarmed; } }

        public event Action<Dictionary<string, object>> OverlayActionRequested;
        public event Action<bool> LoginStateSynced;
        /// <summary>悬浮窗显示/隐藏状态变化（true=可见，false=隐藏），供 Program 挂载/卸载 ESC 钩子与外部点击检测。</summary>
        public event Action<bool> OverlayVisibilityChanged;

        public OverlayForm(AppSettings settings) : this(settings, null)
        {
        }

        public OverlayForm(AppSettings settings, TradeApiClient tradeClient)
        {
            _settings = settings;
            _tradeClient = tradeClient;
            this.FormBorderStyle = FormBorderStyle.None;
            this.StartPosition = FormStartPosition.Manual;
            this.TopMost = true;
            this.ShowInTaskbar = false;
            this.BackColor = ThemeSurface.ResolveBgColor(_settings != null ? _settings.ResolveOverlayTheme() : "dark");
            this.Size = new Size(520, 680);
            this.KeyPreview = true;
            this.DoubleBuffered = true;

            _idleTimer = new System.Windows.Forms.Timer();
            _idleTimer.Interval = 100;
            _idleTimer.Tick += OnIdleTick;

            _saveDebounceTimer = new System.Windows.Forms.Timer();
            _saveDebounceTimer.Interval = 350;
            _saveDebounceTimer.Tick += delegate(object s, EventArgs e)
            {
                _saveDebounceTimer.Stop();
                SaveBoundsToSettings();
            };
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeMethods.WS_EX_NOACTIVATE | NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_TOPMOST;
                cp.ExStyle &= ~NativeMethods.WS_EX_LAYERED;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.MARGINS m = new NativeMethods.MARGINS();
            m.Left = -1;
            m.Right = -1;
            m.Top = -1;
            m.Bottom = -1;
            NativeMethods.DwmExtendFrameIntoClientArea(this.Handle, ref m);
        }

        private void SetNoActivateStyle(bool noActivate)
        {
            if (!this.IsHandleCreated || this.IsDisposed) return;
            NativeMethods.ApplyNoActivateStyle(this.Handle, noActivate);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeMethods.WM_MOUSEACTIVATE)
            {
                if (_priceMode)
                {
                    m.Result = new IntPtr(NativeMethods.MA_NOACTIVATE);
                    return;
                }
                // Only let an intentional click on an interactive control steal focus from the game.
                // Temporarily clear WS_EX_NOACTIVATE when _interactive is true so Win32 allows <input> keyboard focus & ESC.
                if (_interactive)
                {
                    SetNoActivateStyle(false);
                    m.Result = new IntPtr(NativeMethods.MA_ACTIVATE);
                }
                else
                {
                    SetNoActivateStyle(true);
                    m.Result = new IntPtr(NativeMethods.MA_NOACTIVATE);
                }
                return;
            }
            if (m.Msg == NativeMethods.WM_KEYDOWN && m.WParam.ToInt32() == NativeMethods.VK_ESCAPE)
            {
                HideAndScheduleDispose();
                return;
            }
            base.WndProc(ref m);
        }

        public Task ShowOverlayPayloadAsync(string mode, Dictionary<string, object> payload, Point? anchor)
        {
            return ShowOverlayPayloadAsync(mode, payload, anchor, false);
        }

        public async Task ShowOverlayPayloadAsync(string mode, Dictionary<string, object> payload, Point? anchor, bool preserveLocation)
        {
            _lastActivityUtc = DateTime.UtcNow;
            _pendingHiddenDispose = false;
            _hiddenDisposeUtc = DateTime.MaxValue;

            _priceMode = mode=="price_check";
            if (!preserveLocation || !this.Visible)
            {
                _hoverOrigin = anchor ?? Cursor.Position;
                _lastHoverUtc = DateTime.UtcNow;
                Rectangle targetBounds = ResolveTargetBounds(mode, anchor);
                this.Bounds = targetBounds;
            }
            if (_settings != null)
            {
                this.BackColor = ThemeSurface.ResolveBgColor(_settings.ResolveOverlayTheme());
            }

            Dictionary<string, object> env = BuildRenderEnvelope(mode, payload);
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 16 * 1024 * 1024;
            string json = ser.Serialize(env);

            if (!this.Visible)
            {
                _interactive = false;
                SetNoActivateStyle(true);
                this.Show();
                if (OverlayVisibilityChanged != null)
                {
                    try { OverlayVisibilityChanged(true); } catch { }
                }
            }
            else if (!preserveLocation)
            {
                _interactive = false;
                SetNoActivateStyle(true);
            }
            _idleTimer.Start();

            await EnsureWebViewAsync();
            if (_webReady && _webView != null && _webView.CoreWebView2 != null)
            {
                _pendingTradeResultJson = null;
                ApplyOverlayZoom(_webView);
                _webView.CoreWebView2.PostWebMessageAsJson(json);
            }
            else
            {
                _pendingJsonMessage = json;
                _pendingTradeResultJson = null;
            }
        }

        private Dictionary<string, object> BuildRenderEnvelope(string mode, Dictionary<string, object> payload)
        {
            Dictionary<string, object> env = new Dictionary<string, object>();
            env["type"] = "overlay_render";
            env["mode"] = mode;
            env["theme"] = _settings != null ? _settings.ResolveOverlayTheme() : "dark";
            env["opacity"] = _settings != null ? _settings.OverlayOpacity : 0.94;
            env["pinned"] = _pinned;
            env["position_mode"] = _settings != null ? _settings.OverlayPositionMode : "remember";
            env["price_unit_style"] = _settings != null ? _settings.PriceUnitStyle : "abbr";
            env["payload"] = payload;
            return env;
        }

        /// <summary>
        /// 两阶段流式刷新第二阶段：拿到官网实时挂单后在原地流式刷新挂单/直方图/均价/链接，绝不重排窗口或抢焦点。
        /// </summary>
        public void UpdateTradeResultAsync(int requestSeq, Dictionary<string, object> trade)
        {
            try
            {
                Dictionary<string, object> msg = new Dictionary<string, object>();
                msg["type"] = "trade_result_update";
                msg["request_seq"] = requestSeq;
                msg["trade"] = trade;
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                string json = ser.Serialize(msg);
                if (!_webReady || _webView == null || _webView.CoreWebView2 == null)
                {
                    _pendingTradeResultJson = json;
                    return;
                }
                _pendingTradeResultJson = null;
                _webView.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch
            {
            }
        }

        internal async Task<bool> PricePageReadyForSmokeAsync()
        {
            if (!_webReady || _webView==null) return false;
            const string check="document.querySelectorAll('.lrow').length===8 && document.querySelectorAll('.quartiles b').length===4 && document.fonts.check('14px GlowSansSC-Normal') && !!document.querySelector('.pager')";
            return await _webView.CoreWebView2.ExecuteScriptAsync(check)=="true";
        }

        private void ApplyOverlayZoom(WebView2 wv)
        {
            if (wv == null || _settings == null) return;
            try
            {
                double scale = AppSettings.ClampDouble(_settings.OverlayScale, 0.75, 1.5);
                if (Math.Abs(wv.ZoomFactor - scale) > 0.005) wv.ZoomFactor = scale;
            }
            catch { }
        }

        /// <summary>向浮窗推送任意控制消息（如 warning_changed / theme_changed / toast）。</summary>
        public void PostOverlayMessage(Dictionary<string, object> msg)
        {
            if (msg == null || !_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 4 * 1024 * 1024;
                _webView.CoreWebView2.PostWebMessageAsJson(ser.Serialize(msg));
            }
            catch
            {
            }
        }

        public void RefreshTheme()
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                string overlayTheme = _settings != null ? _settings.ResolveOverlayTheme() : "dark";
                this.BackColor = ThemeSurface.ResolveBgColor(overlayTheme);
                Dictionary<string, object> msg = new Dictionary<string, object>();
                msg["type"] = "theme_changed";
                msg["theme"] = overlayTheme;
                msg["pinned"] = _pinned;
                JavaScriptSerializer ser = new JavaScriptSerializer();
                _webView.CoreWebView2.PostWebMessageAsJson(ser.Serialize(msg));
            }
            catch
            {
            }
        }

        public void SetPinned(bool pinned)
        {
            _pinned = pinned;
            _lastHoverUtc=DateTime.UtcNow;
            _lastActivityUtc = DateTime.UtcNow;
        }

        /// <summary>后台静默预热：创建句柄与 WebView2 并加载 overlay.html，但不显示窗口。</summary>
        public Task PreWarmAsync()
        {
            _lastActivityUtc = DateTime.UtcNow;
            return EnsureWebViewAsync();
        }

        /// <summary>计算目标窗口矩形：remember 模式优先复用持久化坐标（安全夹紧到所在显示器 WorkingArea），cursor 模式跟随鼠标锚点。</summary>
        public Rectangle ResolveTargetBounds(string mode, Point? anchor)
        {
            Point refPoint = anchor.HasValue ? anchor.Value : Cursor.Position;
            Rectangle wa = Screen.FromPoint(refPoint).WorkingArea;
            int dpi = DpiHelper.GetDpiForPoint(refPoint);
            // P0-15：OverlayWidth/Height 存的是 96-DPI 逻辑像素（DIP），显示时只乘一次 dpiFactor（OverlayGeometry.DipToPx）
            int dipW = _settings != null && _settings.OverlayWidth >= 320 ? _settings.OverlayWidth : 520;
            int dipH = _settings != null && _settings.OverlayHeight >= 240 ? _settings.OverlayHeight : 680;
            if(mode=="price_check" && dipW==520)
                dipW=(int)Math.Round(996 * (_settings==null?1.0:AppSettings.ClampDouble(_settings.OverlayScale,0.75,1.5)));
            Size pxSize = OverlayGeometry.DipToPx(dipW, dipH, dpi);
            int w = pxSize.Width;
            int h = pxSize.Height;
            bool remember = _settings == null || !string.Equals(_settings.OverlayPositionMode, "cursor", StringComparison.OrdinalIgnoreCase);
            if (remember && OverlayGeometry.IsSavedPositionUsable(_settings))
            {
                Point saved = new Point(_settings.OverlayX, _settings.OverlayY);
                Rectangle sMon = Screen.FromPoint(saved).WorkingArea;
                // P2-3：记忆模式按「保存坐标所在显示器」的 DPI 还原 DIP 尺寸，跨屏不同缩放不再错位
                int savedDpi = DpiHelper.GetDpiForPoint(saved);
                Size savedPx = OverlayGeometry.DipToPx(dipW, dipH, savedDpi);
                int sw = savedPx.Width;
                int sh = savedPx.Height;
                if (sw > sMon.Width - 8) sw = Math.Max(260, sMon.Width - 8);
                if (sh > sMon.Height - 8) sh = Math.Max(160, sMon.Height - 8);
                return OverlayGeometry.ClampToWorkingArea(new Rectangle(saved.X, saved.Y, sw, sh), sMon);
            }
            Rectangle geom = OverlayGeometry.ComputeBounds(wa, _settings != null ? _settings.OverlayScale : 1.0, dpi, mode, anchor);
            if (w > wa.Width - 8) w = Math.Max(260, wa.Width - 8);
            if (h > wa.Height - 8) h = Math.Max(160, wa.Height - 8);
            if(mode=="price_check" && anchor.HasValue)
                return OverlayGeometry.PriceBounds(wa,refPoint,new Size(w,h),dpi);
            return OverlayGeometry.ClampToWorkingArea(new Rectangle(geom.X, geom.Y, w, h), wa);
        }

        private void SaveBoundsToSettings()
        {
            if (_settings == null || this.IsDisposed) return;
            try
            {
                Point center = new Point(this.Left + this.Width / 2, this.Top + this.Height / 2);
                int dpi = DpiHelper.GetDpiForPoint(center);
                _settings.OverlayX = this.Left;
                _settings.OverlayY = this.Top;
                _settings.OverlayPosSaved = true;
                // 像素 → 96-DPI 逻辑像素（DIP）后持久化，杜绝高 DPI 下每次保存翻倍放大
                Size dip = OverlayGeometry.PxToDip(this.Width, this.Height, dpi);
                if (this.Width >= 260) _settings.OverlayWidth = Math.Max(320, dip.Width);
                if (this.Height >= 160) _settings.OverlayHeight = Math.Max(240, dip.Height);
                _settings.Save();
            }
            catch
            {
            }
        }

        private void ScheduleSaveBounds()
        {
            if (_saveDebounceTimer == null) return;
            _saveDebounceTimer.Stop();
            _saveDebounceTimer.Start();
        }

        public void PushSettingsState()
        {
            PushOverlaySettingsState();
        }

        private void PushOverlaySettingsState()
        {
            if (_settings == null) return;
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "overlay_settings_state";
            msg["position_mode"] = _settings.OverlayPositionMode;
            msg["theme"] = _settings.ResolveOverlayTheme();
            msg["overlay_x"] = _settings.OverlayX;
            msg["overlay_y"] = _settings.OverlayY;
            msg["overlay_width"] = _settings.OverlayWidth;
            msg["overlay_height"] = _settings.OverlayHeight;
            msg["price_unit_style"] = _settings.PriceUnitStyle;
            PostOverlayMessage(msg);
        }

        public async Task EnsureWebViewAsync()
        {
            await _gate.WaitAsync();
            WebView2 wv = null;
            uint createdPid = 0;
            bool registeredPid = false;
            try
            {
                if (_webView != null && _webReady) return;
                if (this.IsDisposed) return;
                if (!this.IsHandleCreated)
                {
                    IntPtr forceHandle = this.Handle;
                    if (forceHandle == IntPtr.Zero) return;
                }
                if (_webView != null)
                {
                    // Previous navigation failed or timed out; clean up stale WebView2 before recreating.
                    DisposeWebViewNow();
                }
                int epoch = _disposeEpoch;

                wv = new WebView2();
                wv.Dock = DockStyle.Fill;
                wv.DefaultBackgroundColor = Color.Transparent;
                this.Controls.Add(wv);

                CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions();
                string pArgs = _settings.GetWebView2ProxyArguments();
                if (!string.IsNullOrEmpty(pArgs)) opts.AdditionalBrowserArguments = pArgs;

                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _settings.GetWebView2UserDataFolder(), opts);
                if (epoch != _disposeEpoch || this.IsDisposed)
                {
                    SafeDisposeWebView(wv);
                    wv = null;
                    return;
                }
                await wv.EnsureCoreWebView2Async(env);
                createdPid = wv.CoreWebView2 != null ? wv.CoreWebView2.BrowserProcessId : 0;
                if (epoch != _disposeEpoch || this.IsDisposed)
                {
                    SafeDisposeWebView(wv);
                    wv = null;
                    if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
                    return;
                }

                _browserPid = createdPid;
                WebViewProcessReaper.Register(_browserPid);
                registeredPid = true;
                _webView = wv;

                string webDir = Path.Combine(_settings.RepoRoot, "client", "web");
                wv.CoreWebView2.SetVirtualHostNameToFolderMapping("overlay.poe2helper.local", webDir, CoreWebView2HostResourceAccessKind.Allow);
                string iconsDir = Path.Combine(_settings.RepoRoot, "assets", "icons");
                if (Directory.Exists(iconsDir))
                {
                    wv.CoreWebView2.SetVirtualHostNameToFolderMapping("icons.poe2helper.local", iconsDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                string artDir = Path.Combine(_settings.RepoRoot, "extension", "dist", "json", "poe2");
                if (Directory.Exists(artDir))
                {
                    wv.CoreWebView2.SetVirtualHostNameToFolderMapping("art.poe2helper.local", artDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                wv.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                wv.CoreWebView2.Settings.AreDevToolsEnabled = false;
                wv.CoreWebView2.WebMessageReceived += OnWebMessage;

                if (_tradeClient != null)
                {
                    if (_tradeClient.IsCookiePurgePending)
                    {
                        await MainForm.PurgeOfficialCookiesAsync(wv.CoreWebView2);
                        _tradeClient.ClearCookiePurgePending();
                    }
                    else if (!_tradeClient.HasSessionCookie)
                    {
                        bool synced = await MainForm.SyncOfficialCookieFromCoreAsync(wv.CoreWebView2, _tradeClient);
                        if (synced && LoginStateSynced != null)
                        {
                            try { LoginStateSynced(true); } catch { }
                        }
                    }
                    if (epoch != _disposeEpoch || this.IsDisposed)
                    {
                        if (_webView == wv) _webView = null;
                        if (_browserPid == createdPid) _browserPid = 0;
                        if (createdPid != 0) WebViewProcessReaper.Unregister(createdPid);
                        registeredPid = false;
                        SafeDisposeWebView(wv);
                        wv = null;
                        if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
                        return;
                    }
                }

                TaskCompletionSource<bool> tcs = new TaskCompletionSource<bool>();
                CoreWebView2 coreRef = wv.CoreWebView2;
                WebView2 wvRef = wv;
                ApplyOverlayZoom(wvRef);
                coreRef.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
                {
                    if (epoch != _disposeEpoch || this.IsDisposed) return;
                    _webReady = args.IsSuccess;
                    _preWarmed = args.IsSuccess;
                    tcs.TrySetResult(args.IsSuccess);
                    if (_webReady && coreRef != null)
                    {
                        ApplyOverlayZoom(wvRef);
                        if (!string.IsNullOrEmpty(_pendingJsonMessage))
                        {
                            try
                            {
                                coreRef.PostWebMessageAsJson(_pendingJsonMessage);
                                _pendingJsonMessage = null;
                            }
                            catch { }
                        }
                        if (!string.IsNullOrEmpty(_pendingTradeResultJson))
                        {
                            try
                            {
                                coreRef.PostWebMessageAsJson(_pendingTradeResultJson);
                                _pendingTradeResultJson = null;
                            }
                            catch { }
                        }
                    }
                };
                coreRef.Navigate("https://overlay.poe2helper.local/overlay.html");
                await Task.WhenAny(tcs.Task, Task.Delay(5000));
                if (epoch != _disposeEpoch || this.IsDisposed)
                {
                    if (_webView == wv) _webView = null;
                    if (_browserPid == createdPid) _browserPid = 0;
                    if (createdPid != 0) WebViewProcessReaper.Unregister(createdPid);
                    registeredPid = false;
                    SafeDisposeWebView(wv);
                    wv = null;
                    if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
                    return;
                }
                wv = null;

                if (_webReady && _webView != null && _webView.CoreWebView2 != null)
                {
                    if (!string.IsNullOrEmpty(_pendingJsonMessage))
                    {
                        _webView.CoreWebView2.PostWebMessageAsJson(_pendingJsonMessage);
                        _pendingJsonMessage = null;
                    }
                    if (!string.IsNullOrEmpty(_pendingTradeResultJson))
                    {
                        _webView.CoreWebView2.PostWebMessageAsJson(_pendingTradeResultJson);
                        _pendingTradeResultJson = null;
                    }
                }
            }
            catch (Exception ex)
            {
                CrashLogger.Write("OverlayForm.EnsureWebViewAsync", ex);
                if (wv != null && _webView == wv) _webView = null;
                if (registeredPid && createdPid != 0)
                {
                    if (_browserPid == createdPid) _browserPid = 0;
                    WebViewProcessReaper.Unregister(createdPid);
                }
                if (wv != null) SafeDisposeWebView(wv);
                if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
            }
            finally
            {
                try { _gate.Release(); } catch { }
            }
        }

        private void SafeDisposeWebView(WebView2 wv)
        {
            if (wv == null) return;
            try
            {
                if (this.Controls.Contains(wv)) this.Controls.Remove(wv);
                wv.Dispose();
            }
            catch
            {
            }
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            _lastActivityUtc = DateTime.UtcNow;
            try
            {
                string raw = e.WebMessageAsJson;
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> msg = ser.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null) return;
                string act = msg.ContainsKey("action") && msg["action"] != null ? msg["action"].ToString() : "";
                if (act == "close_overlay")
                {
                    HideAndScheduleDispose();
                    return;
                }
                if (act == "interactive_state")
                {
                    _interactive = ToBool(msg.ContainsKey("active") ? msg["active"] : null);
                    _lastActivityUtc = DateTime.UtcNow;
                    if (this.Visible)
                    {
                        SetNoActivateStyle(_priceMode || !_interactive);
                    }
                    return;
                }
                if (act == "overlay_pin")
                {
                    SetPinned(ToBool(msg.ContainsKey("pinned") ? msg["pinned"] : null));
                    return;
                }
                if (act == "overlay_drag_start")
                {
                    _dragging = true;
                    _dragStartCursor = Cursor.Position;
                    _dragStartLocation = this.Location;
                    return;
                }
                if (act == "overlay_drag_move")
                {
                    if (_dragging)
                    {
                        Point cur = Cursor.Position;
                        Rectangle wa = Screen.FromPoint(cur).WorkingArea;
                        int nx = _dragStartLocation.X + (cur.X - _dragStartCursor.X);
                        int ny = _dragStartLocation.Y + (cur.Y - _dragStartCursor.Y);
                        nx = Math.Max(wa.Left - this.Width + 80, Math.Min(wa.Right - 80, nx));
                        ny = Math.Max(wa.Top, Math.Min(wa.Bottom - 40, ny));
                        this.Location = new Point(nx, ny);
                    }
                    return;
                }
                if (act == "overlay_drag_end")
                {
                    _dragging = false;
                    ScheduleSaveBounds();
                    return;
                }
                if (act == "overlay_resize_start")
                {
                    _resizing = true;
                    _resizeStartCursor = Cursor.Position;
                    _resizeStartSize = this.Size;
                    return;
                }
                if (act == "overlay_resize_move")
                {
                    if (_resizing)
                    {
                        int wantW = ToInt(msg.ContainsKey("width") ? msg["width"] : null, 0);
                        int wantH = ToInt(msg.ContainsKey("height") ? msg["height"] : null, 0);
                        Rectangle wa = Screen.FromRectangle(this.Bounds).WorkingArea;
                        Point center = new Point(this.Left + this.Width / 2, this.Top + this.Height / 2);
                        int dpi = DpiHelper.GetDpiForPoint(center);
                        double dpiFactor = dpi >= 96 && dpi <= 384 ? (dpi / 96.0) : 1.0;
                        // width/height from the page are CSS logical pixels；拖拽增量 _resizeStartSize 本身已是物理像素，绝不再乘一次 dpiFactor
                        int pxW;
                        int pxH;
                        if (wantW <= 0) pxW = _resizeStartSize.Width + (Cursor.Position.X - _resizeStartCursor.X);
                        else pxW = (int)Math.Round(wantW * dpiFactor);
                        if (wantH <= 0) pxH = _resizeStartSize.Height + (Cursor.Position.Y - _resizeStartCursor.Y);
                        else pxH = (int)Math.Round(wantH * dpiFactor);
                        int maxW = wa.Width - 8;
                        int maxH = wa.Height - 8;
                        int minW = (int)Math.Round(320 * dpiFactor);
                        int minH = (int)Math.Round(240 * dpiFactor);
                        if (pxW < minW) pxW = minW;
                        if (pxH < minH) pxH = minH;
                        if (pxW > maxW) pxW = Math.Max(260, maxW);
                        if (pxH > maxH) pxH = Math.Max(160, maxH);
                        int nx = this.Left;
                        int ny = this.Top;
                        AppSettings.ClampToWorkingArea(ref nx, ref ny, pxW, pxH, wa.Left, wa.Top, wa.Right, wa.Bottom);
                        this.Bounds = new Rectangle(nx, ny, pxW, pxH);
                    }
                    return;
                }
                if (act == "overlay_resize_end")
                {
                    _resizing = false;
                    ScheduleSaveBounds();
                    return;
                }
                if (act == "overlay_fit_height")
                {
                    // v3.4：内容自适应高度 —— 前端按真实内容高度（标题栏 + 内容 scrollHeight）请求贴合，
                    // 消除分页栏下方的多余空黑区；限制在 [240 DIP, 工作区高度-8] 内，宽度与顶部位置保持不变。
                    // 边界加固：当内容高度超过工作区上限（2K 125%/150% DPI 满属性黄装）时，窗口被钳制到工作区高度，
                    // 中间词缀/挂单滚动区（.scroll min-height:0 + overflow-y:auto）承担压缩与滚动，
                    // 底部固定分页栏由 overlay.html 的 .pager { position: sticky; bottom: 0 } 保证始终完整可见。
                    int wantH = ToInt(msg.ContainsKey("height") ? msg["height"] : null, 0);
                    if (wantH <= 0 || !this.Visible || this.IsDisposed || _resizing || _dragging) return;
                    Rectangle wa = Screen.FromRectangle(this.Bounds).WorkingArea;
                    Point center = new Point(this.Left + this.Width / 2, this.Top + this.Height / 2);
                    int dpi = DpiHelper.GetDpiForPoint(center);
                    double dpiFactor = dpi >= 96 && dpi <= 384 ? (dpi / 96.0) : 1.0;
                    int pxH = (int)Math.Round(wantH * dpiFactor * AppSettings.ClampDouble(_settings.OverlayScale,0.75,1.5));
                    int minH = (int)Math.Round(240 * dpiFactor);
                    int maxH = wa.Height - 8;
                    if (pxH < minH) pxH = minH;
                    if (pxH > maxH) pxH = Math.Max(160, maxH);
                    if (Math.Abs(pxH - this.Height) <= 2) return;
                    int nx = this.Left;
                    int ny = this.Top;
                    AppSettings.ClampToWorkingArea(ref nx, ref ny, this.Width, pxH, wa.Left, wa.Top, wa.Right, wa.Bottom);
                    this.Bounds = new Rectangle(nx, ny, this.Width, pxH);
                    return;
                }
                if (act == "overlay_toggle_position_mode")
                {
                    if (_settings != null)
                    {
                        _settings.OverlayPositionMode = string.Equals(_settings.OverlayPositionMode, "cursor", StringComparison.OrdinalIgnoreCase) ? "remember" : "cursor";
                        _settings.Save();
                        PushOverlaySettingsState();
                    }
                    return;
                }
                if (act == "overlay_reset_position")
                {
                    if (_settings != null)
                    {
                        // P0-15：复位同时复位坐标（回到 int.MinValue 哨兵）与默认尺寸 520×680 DIP
                        _settings.OverlayX = int.MinValue;
                        _settings.OverlayY = int.MinValue;
                        _settings.OverlayPosSaved = false;
                        _settings.OverlayWidth = 520;
                        _settings.OverlayHeight = 680;
                        _settings.Save();
                        Rectangle target = ResolveTargetBounds("price_check", Cursor.Position);
                        this.Bounds = target;
                        PushOverlaySettingsState();
                    }
                    return;
                }
                if (act == "overlay_set_theme")
                {
                    if (_settings != null)
                    {
                        string want = msg.ContainsKey("theme") && msg["theme"] != null ? msg["theme"].ToString() : "";
                        if (want != "dark" && want != "light")
                        {
                            want = _settings.ResolveOverlayTheme() == "dark" ? "light" : "dark";
                        }
                        _settings.OverlayTheme = want;
                        _settings.Save();
                        RefreshTheme();
                        PushOverlaySettingsState();
                    }
                    return;
                }
                if (act == "overlay_copy_text")
                {
                    string txt = msg.ContainsKey("text") && msg["text"] != null ? msg["text"].ToString() : "";
                    try { Clipboard.SetText(txt); } catch { }
                    return;
                }
                if (act == "overlay_act_reward_toggle")
                {
                    if (_settings != null)
                    {
                        string key = msg.ContainsKey("key") && msg["key"] != null ? msg["key"].ToString() : "";
                        bool done = ToBool(msg.ContainsKey("done") ? msg["done"] : null);
                        if (key.Length > 0)
                        {
                            List<string> keys = new List<string>();
                            if (!string.IsNullOrEmpty(_settings.ActRewardProgress))
                            {
                                string[] parts = _settings.ActRewardProgress.Split(new char[] { ',' }, StringSplitOptions.RemoveEmptyEntries);
                                for (int i = 0; i < parts.Length; i++)
                                {
                                    string k = parts[i].Trim();
                                    if (k.Length > 0 && k != key && !keys.Contains(k)) keys.Add(k);
                                }
                            }
                            if (done) keys.Add(key);
                            _settings.ActRewardProgress = string.Join(",", keys.ToArray());
                            _settings.Save();
                        }
                    }
                    return;
                }
                if (OverlayActionRequested != null)
                {
                    OverlayActionRequested(msg);
                }
            }
            catch
            {
            }
        }

        private static bool ToBool(object o)
        {
            if (o == null) return false;
            if (o is bool) return (bool)o;
            bool b;
            return bool.TryParse(o.ToString(), out b) && b;
        }

        private static int ToInt(object o, int def)
        {
            if (o == null) return def;
            int n;
            if (int.TryParse(o.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out n)) return n;
            try { return Convert.ToInt32(o, CultureInfo.InvariantCulture); } catch { return def; }
        }

        /// <summary>低级鼠标钩子回调（Program 转发）：<60ms 检测悬浮窗外点击并立即关闭。</summary>
        public void HandleGlobalMouseDown(int screenX, int screenY)
        {
            if (!this.Visible || _pinned || _dragging || _resizing) return;
            Point p = new Point(screenX, screenY);
            if (!this.Bounds.Contains(p))
            {
                HideAndScheduleDispose();
            }
        }

        /// <summary>低级键盘钩子回调（Program 转发）：ESC 已吞键，关闭悬浮窗，绝不触发 POE2 暂停菜单。</summary>
        public void HandleEscapePressed()
        {
            if (!this.Visible) return;
            HideAndScheduleDispose();
        }

        private void OnIdleTick(object sender, EventArgs e)
        {
            if (!this.Visible)
            {
                if (_pendingHiddenDispose)
                {
                    if (DateTime.UtcNow >= _hiddenDisposeUtc)
                    {
                        _pendingHiddenDispose = false;
                        _hiddenDisposeUtc = DateTime.MaxValue;
                        _idleTimer.Stop();
                        // 游戏运行期间常驻热备：仅隐藏绝不销毁 WebView2；退游后才释放并 TrimWorkingSet
                        if (IsGameRunningNow())
                        {
                            return;
                        }
                        DisposeWebViewNow();
                        NativeMethods.TrimWorkingSet();
                    }
                    return;
                }
                _idleTimer.Stop();
                return;
            }

            // Fallback outside-click detection (works even if the low-level hook is unavailable)
            bool down = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_LBUTTON) & 0x8000) != 0;
            if (!down && (_dragging || _resizing))
            {
                _dragging = false;
                _resizing = false;
                ScheduleSaveBounds();
            }
            if (down)
            {
                if (!Bounds.Contains(Cursor.Position)) _mouseDownOutside = true;
            }
            else if (_mouseDownOutside)
            {
                _mouseDownOutside = false;
                if (!_pinned && !Bounds.Contains(Cursor.Position) && !_dragging && !_resizing)
                {
                    HideAndScheduleDispose();
                    return;
                }
            }

            if (_pinned || _dragging || _resizing) return;
            if (_priceMode) {
                Point pos=Cursor.Position;
                if (Bounds.Contains(pos) || (Math.Abs(pos.X-_hoverOrigin.X)<24 && Math.Abs(pos.Y-_hoverOrigin.Y)<24)) {
                    _lastHoverUtc=DateTime.UtcNow;
                    return;
                }
                if ((DateTime.UtcNow-_lastHoverUtc).TotalMilliseconds>650) HideAndScheduleDispose();
                return;
            }
            int limit = Math.Max(10, _settings.OverlayIdleDisposeSec);
            if ((DateTime.UtcNow - _lastActivityUtc).TotalSeconds >= limit)
            {
                HideAndScheduleDispose();
            }
        }

        private void HideCore()
        {
            _dragging = false;
            _resizing = false;
            _interactive = false;
            SetNoActivateStyle(true);
            PostOverlayMessage(new Dictionary<string,object>{{"type","overlay_closed"}});
            this.Hide();
            _pinned = false;
            if (OverlayVisibilityChanged != null)
            {
                try { OverlayVisibilityChanged(false); } catch { }
            }
        }

        /// <summary>关闭悬浮窗（热备友好）：游戏运行时只隐藏，WebView2 常驻保留，下次 Alt+E 秒弹。</summary>
        public void HideAndScheduleDispose()
        {
            HideCore();
            _pendingHiddenDispose = true;
            _hiddenDisposeUtc = DateTime.UtcNow.AddSeconds(3);
            if (!_idleTimer.Enabled) _idleTimer.Start();
        }

        public void HideAndDisposeNow()
        {
            _pendingHiddenDispose = false;
            _hiddenDisposeUtc = DateTime.MaxValue;
            _idleTimer.Stop();
            HideCore();
            DisposeWebViewNow();
            NativeMethods.TrimWorkingSet();
        }

        /// <summary>游戏退出后调用：强制释放热备 WebView2 并修剪工作集。</summary>
        public void ReleaseForTray()
        {
            _pendingHiddenDispose = false;
            _hiddenDisposeUtc = DateTime.MaxValue;
            // P0-11：必须走 HideCore() 触发 OverlayVisibilityChanged(false)，Program 才能同步释放全局 ESC 钩子
            if (this.Visible || _pinned)
            {
                HideCore();
            }
            else
            {
                _pinned = false;
                _dragging = false;
                _resizing = false;
                _interactive = false;
            }
            _idleTimer.Stop();
            DisposeWebViewNow();
            NativeMethods.TrimWorkingSet();
        }

        public void DisposeWebViewNow()
        {
            _disposeEpoch++;
            _webReady = false;
            _preWarmed = false;
            uint reapPid = _browserPid;
            _browserPid = 0;
            if (reapPid != 0) WebViewProcessReaper.Unregister(reapPid);
            WebView2 wv = _webView;
            _webView = null;
            if (wv != null)
            {
                SafeDisposeWebView(wv);
            }
            if (reapPid != 0) WebViewProcessReaper.ScheduleReap(reapPid, 600);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _pendingHiddenDispose = false;
                _idleTimer.Stop();
                _idleTimer.Dispose();
                _saveDebounceTimer.Stop();
                _saveDebounceTimer.Dispose();
                DisposeWebViewNow();
                try { _gate.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }
}