using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Poe2AllInOne
{
    internal sealed class MainForm : Form
    {
        private readonly AppSettings _settings;
        private readonly CliBridge _cli;
        private readonly Func<TrilingualDict> _getDict;
        private readonly Func<LocalMarketIndex> _getMarket;
        private readonly TradeApiClient _tradeClient;
        private readonly ScanLedger _ledger;
        private readonly HotkeyManager _hotkeys;
        private readonly OverlayForm _overlay;

        private WebView2 _webView;
        private bool _webReady;
        private bool _allowRealClose;
        private uint _webViewBrowserPid;
        private readonly SemaphoreSlim _webGate = new SemaphoreSlim(1, 1);
        private int _webEpoch;
        private int _hideEpoch;
        private Form _loginForm;
        private TaskCompletionSource<bool> _uiReadyTcs;
        private Panel _loadingCover;
        private Label _loadingLabel;
        private bool _systemEventsHooked;
        private Icon _formIcon;
        private bool _lastMaximized;
        private const int SidebarDipWidth = 188;
        private readonly List<Dictionary<string, object>> _priceHistory = new List<Dictionary<string, object>>();

        public event Action ProxySettingsChanged;
        public event Action CliTaskCompleted;
        public event Action MarketReloadRequested;
        public event Action RestartForUpdateRequested;
        // P1-11：Program 注入的刷图收益构造委托（show_cheat_sheet Tab 6 使用）
        public Func<Dictionary<string, object>> FarmStatsProvider;

        public uint WebViewBrowserPid
        {
            get { return _webViewBrowserPid; }
        }

        public bool IsWebViewAlive
        {
            get { return _webView != null; }
        }

        public MainForm(
            AppSettings settings,
            CliBridge cli,
            Func<TrilingualDict> getDict,
            Func<LocalMarketIndex> getMarket,
            TradeApiClient tradeClient,
            ScanLedger ledger,
            HotkeyManager hotkeys,
            OverlayForm overlay)
        {
            _settings = settings;
            _cli = cli;
            _getDict = getDict;
            _getMarket = getMarket;
            _tradeClient = tradeClient;
            _ledger = ledger;
            _hotkeys = hotkeys;
            _overlay = overlay;
            // P1-10：碑牌危险词缀规则表统一从 AppSettings.RepoRoot / DataDir 解析（沙箱运行也一致）
            try { WaystoneRuleEvaluator.ConfigureDefault(_settings.RepoRoot, _settings.DataDir); } catch { }

            this.Text = "POE2 全能助手";
            int initDpi = 96;
            try { initDpi = DpiHelper.GetDpiForPoint(Cursor.Position); } catch { initDpi = 96; }
            Size initPx = OverlayGeometry.DipToPx(1220, 790, initDpi);
            Size minPx = OverlayGeometry.DipToPx(980, 660, initDpi);
            try
            {
                Rectangle initWa = Screen.FromPoint(Cursor.Position).WorkingArea;
                if (initPx.Width > initWa.Width - 24) initPx.Width = Math.Max(720, initWa.Width - 24);
                if (initPx.Height > initWa.Height - 24) initPx.Height = Math.Max(520, initWa.Height - 24);
                if (minPx.Width > initPx.Width) minPx.Width = initPx.Width;
                if (minPx.Height > initPx.Height) minPx.Height = initPx.Height;
            }
            catch { }
            this.Size = initPx;
            this.MinimumSize = minPx;
            this.StartPosition = FormStartPosition.CenterScreen;
            this.BackColor = ThemeSurface.ResolveBgColor(_settings.ResolveEffectiveTheme());
            this.DoubleBuffered = true;
            // 外围 4px（按 DPI 缩放）宿主缩放热区：WebView2 内缩，避免子窗口吃掉边缘缩放光标
            this.Padding = new Padding(GutterPx);
            try
            {
                string icoPath = Path.Combine(_settings.RepoRoot, "client", "app_icon.ico");
                if (File.Exists(icoPath))
                {
                    // 按系统窗体图标尺寸选取对应帧（16/20/24/32 多尺寸 ICO），避免默认帧缩放发虚
                    Size want = SystemInformation.IconSize;
                    _formIcon = new Icon(icoPath, want);
                    this.Icon = _formIcon;
                }
                else
                {
                    _formIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                    if (_formIcon != null) this.Icon = _formIcon;
                }
            }
            catch { }
        }

        /// <summary>外围缩放热区宽度（设备像素）：96-DPI 下 4px，随 DPI 等比缩放，最小 3px。</summary>
        private int GutterPx
        {
            get
            {
                int dpi = 96;
                try { dpi = this.DeviceDpi; } catch { dpi = 96; }
                if (dpi < 96) dpi = 96;
                int px = (int)Math.Round(4.0 * dpi / 96.0);
                return px < 3 ? 3 : px;
            }
        }

        private void UpdateGutter()
        {
            if (this.IsDisposed) return;
            int g = this.WindowState == FormWindowState.Maximized ? 0 : GutterPx;
            Padding want = new Padding(g);
            if (this.Padding != want) this.Padding = want;
        }

        protected override void OnDpiChanged(DpiChangedEventArgs e)
        {
            base.OnDpiChanged(e);
            UpdateGutter();
            this.Invalidate();
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            UpdateGutter();
            bool maximized = this.WindowState == FormWindowState.Maximized;
            if (maximized != _lastMaximized)
            {
                _lastMaximized = maximized;
                PushWindowState();
            }
        }

        protected override void WndProc(ref Message m)
        {
            // 无边框一体化（见 docs/decisions.md D1 / D9）：去掉原生标题栏/边框，但保留 WS_THICKFRAME，
            // 以继续获得 Aero Snap、窗口阴影与最大化/还原动画；缩放热区由宿主自绘的 4px 边条 + WM_NCHITTEST 提供。
            if (m.Msg == NativeMethods.WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
            {
                m.Result = IntPtr.Zero;
                return;
            }
            if (m.Msg == NativeMethods.WM_GETMINMAXINFO)
            {
                if (TryApplyWorkingAreaMinMaxInfo(m.HWnd, m.LParam))
                {
                    m.Result = IntPtr.Zero;
                    return;
                }
            }
            if (m.Msg == NativeMethods.WM_NCHITTEST && this.WindowState == FormWindowState.Normal)
            {
                base.WndProc(ref m);
                int hit = HitTestResizeBorder(m.LParam);
                if (hit != 0) m.Result = new IntPtr(hit);
                return;
            }
            base.WndProc(ref m);
        }

        /// <summary>无边框最大化对齐显示器工作区（不遮挡任务栏）。</summary>
        private bool TryApplyWorkingAreaMinMaxInfo(IntPtr hwnd, IntPtr lParam)
        {
            try
            {
                if (hwnd == IntPtr.Zero) return false;
                NativeMethods.MINMAXINFO mmi = (NativeMethods.MINMAXINFO)Marshal.PtrToStructure(lParam, typeof(NativeMethods.MINMAXINFO));
                IntPtr hMon = NativeMethods.MonitorFromWindow(hwnd, NativeMethods.MONITOR_DEFAULTTONEAREST);
                NativeMethods.MONITORINFO mi = new NativeMethods.MONITORINFO();
                mi.cbSize = Marshal.SizeOf(typeof(NativeMethods.MONITORINFO));
                if (hMon == IntPtr.Zero || !NativeMethods.GetMonitorInfo(hMon, ref mi)) return false;
                mmi.ptMaxPosition.X = Math.Abs(mi.rcWork.Left - mi.rcMonitor.Left);
                mmi.ptMaxPosition.Y = Math.Abs(mi.rcWork.Top - mi.rcMonitor.Top);
                mmi.ptMaxSize.X = mi.rcWork.Right - mi.rcWork.Left;
                mmi.ptMaxSize.Y = mi.rcWork.Bottom - mi.rcWork.Top;
                if (mmi.ptMaxTrackSize.X < mmi.ptMaxSize.X) mmi.ptMaxTrackSize.X = mmi.ptMaxSize.X;
                if (mmi.ptMaxTrackSize.Y < mmi.ptMaxSize.Y) mmi.ptMaxTrackSize.Y = mmi.ptMaxSize.Y;
                if (this.MinimumSize.Width > 0) mmi.ptMinTrackSize.X = this.MinimumSize.Width;
                if (this.MinimumSize.Height > 0) mmi.ptMinTrackSize.Y = this.MinimumSize.Height;
                Marshal.StructureToPtr(mmi, lParam, false);
                return true;
            }
            catch
            {
                return false;
            }
        }

        /// <summary>命中测试：仅在宿主自绘的外围热区内返回 HTLEFT/HTTOP/...，其余交给 WebView2 内的 HTML。</summary>
        private int HitTestResizeBorder(IntPtr lParam)
        {
            try
            {
                long lp = lParam.ToInt64();
                int screenX = unchecked((short)(lp & 0xFFFF));
                int screenY = unchecked((short)((lp >> 16) & 0xFFFF));
                Rectangle wr = this.Bounds;
                int g = GutterPx + 1;
                bool left = screenX >= wr.Left && screenX < wr.Left + g;
                bool right = screenX >= wr.Right - g && screenX < wr.Right;
                bool top = screenY >= wr.Top && screenY < wr.Top + g;
                bool bottom = screenY >= wr.Bottom - g && screenY < wr.Bottom;
                if (top && left) return NativeMethods.HTTOPLEFT;
                if (top && right) return NativeMethods.HTTOPRIGHT;
                if (bottom && left) return NativeMethods.HTBOTTOMLEFT;
                if (bottom && right) return NativeMethods.HTBOTTOMRIGHT;
                if (left) return NativeMethods.HTLEFT;
                if (right) return NativeMethods.HTRIGHT;
                if (top) return NativeMethods.HTTOP;
                if (bottom) return NativeMethods.HTBOTTOM;
            }
            catch
            {
            }
            return 0;
        }

        /// <summary>宿主绘制外围热区：顶部左侧延续侧边栏色，其余延续主背景色，保证与 HTML 标题栏无缝。</summary>
        protected override void OnPaintBackground(PaintEventArgs e)
        {
            base.OnPaintBackground(e);
            try
            {
                if (this.WindowState == FormWindowState.Maximized) return;
                int g = GutterPx;
                string theme = _settings != null ? _settings.ResolveEffectiveTheme() : "dark";
                Color main = ThemeSurface.ResolveBgColor(theme);
                Color side = ThemeSurface.ResolveSidebarColor(theme);
                Color border = ThemeSurface.ResolveBorderColor(theme);
                int sideRight = g + LogicalToDeviceUnits(SidebarDipWidth);
                if (sideRight > this.Width) sideRight = this.Width;
                using (SolidBrush bSide = new SolidBrush(side))
                {
                    e.Graphics.FillRectangle(bSide, 0, 0, sideRight, g);
                    e.Graphics.FillRectangle(bSide, 0, 0, g, this.Height);
                }
                using (SolidBrush bMain = new SolidBrush(main))
                {
                    if (this.Width > sideRight) e.Graphics.FillRectangle(bMain, sideRight, 0, this.Width - sideRight, g);
                    if (this.Width > g) e.Graphics.FillRectangle(bMain, this.Width - g, 0, g, this.Height);
                    e.Graphics.FillRectangle(bMain, 0, this.Height - g, this.Width, g);
                }
                using (Pen p = new Pen(border))
                {
                    if (this.Width > sideRight && sideRight > 0 && g > 0) e.Graphics.DrawLine(p, sideRight - 1, 0, sideRight - 1, g - 1);
                    e.Graphics.DrawRectangle(p, 0, 0, this.Width - 1, this.Height - 1);
                }
            }
            catch
            {
            }
        }

        /// <summary>HTML 标题栏拖拽：Win32 原生拖动（含 Aero Snap）；最大化状态下先按光标比例还原再拖。</summary>
        private void BeginWindowDrag()
        {
            if (this.WindowState == FormWindowState.Maximized)
            {
                Point cursor = Cursor.Position;
                Rectangle wa = Screen.FromPoint(cursor).WorkingArea;
                Rectangle restore = this.RestoreBounds;
                if (restore.Width < 200 || restore.Height < 150)
                {
                    restore = new Rectangle(wa.Left + 40, wa.Top + 30, 1220, 790);
                }
                double ratio = wa.Width > 0 ? (double)(cursor.X - wa.Left) / wa.Width : 0.5;
                if (ratio < 0.05) ratio = 0.05;
                if (ratio > 0.95) ratio = 0.95;
                this.WindowState = FormWindowState.Normal;
                int nx = cursor.X - (int)(restore.Width * ratio);
                int ny = cursor.Y - 19;
                this.Location = new Point(nx, ny);
            }
            try
            {
                NativeMethods.ReleaseCapture();
                NativeMethods.SendMessage(this.Handle, NativeMethods.WM_NCLBUTTONDOWN, new IntPtr(NativeMethods.HTCAPTION), IntPtr.Zero);
            }
            catch
            {
            }
        }

        private void ToggleMaximize()
        {
            if (this.WindowState == FormWindowState.Maximized) this.WindowState = FormWindowState.Normal;
            else this.WindowState = FormWindowState.Maximized;
        }

        private static string ReadExtensionVersionInfo(string extDir)
        {
            try
            {
                string manifestPath = Path.Combine(extDir, "manifest.json");
                if (File.Exists(manifestPath))
                {
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    Dictionary<string, object> m = ser.DeserializeObject(File.ReadAllText(manifestPath, Encoding.UTF8)) as Dictionary<string, object>;
                    if (m != null && m.ContainsKey("version") && m["version"] != null)
                    {
                        string ver = Convert.ToString(m["version"]).Trim();
                        if (ver.Length > 0) return ver;
                    }
                }
                string versionPath = Path.Combine(extDir, "version.json");
                if (File.Exists(versionPath))
                {
                    JavaScriptSerializer ser2 = new JavaScriptSerializer();
                    Dictionary<string, object> v = ser2.DeserializeObject(File.ReadAllText(versionPath, Encoding.UTF8)) as Dictionary<string, object>;
                    if (v != null && v.ContainsKey("version") && v["version"] != null)
                    {
                        return Convert.ToString(v["version"]).Trim();
                    }
                }
            }
            catch
            {
            }
            return "";
        }

        private Dictionary<string, object> BuildWindowStateDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["maximized"] = this.WindowState == FormWindowState.Maximized;
            return d;
        }

        private void PushWindowState()
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "window_state_changed";
            msg["maximized"] = this.WindowState == FormWindowState.Maximized;
            PostToUi(msg);
        }

        public void AllowExit()
        {
            _allowRealClose = true;
        }

        public void PushGameStateChanged(bool gameRunning, string windowMode)
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "game_state_changed";
            msg["game_running"] = gameRunning;
            msg["window_mode"] = windowMode ?? "not_running";
            PostToUi(msg);
        }

        public void PushLoginStateChanged(bool loggedIn, string note)
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "login_state_changed";
            msg["official_logged_in"] = loggedIn;
            if (!string.IsNullOrEmpty(note)) msg["msg"] = note;
            PostToUi(msg);
        }

        public async Task<string> ExecuteScriptForSmokeAsync(string script)
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return "";
            try
            {
                return await _webView.CoreWebView2.ExecuteScriptAsync(script);
            }
            catch (Exception ex)
            {
                return "ERR:" + ex.Message;
            }
        }

        private Dictionary<string, object> BuildSettingsDto()
        {
            Dictionary<string, object> dto = _settings.ToClientDto();
            dto["official_logged_in"] = _tradeClient.HasSessionCookie;
            dto["proxy_warning"] = _tradeClient.GetCurrentProxyWarning();
            return dto;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyTitleBarTheme();
            HookSystemEvents();
        }

        private void HookSystemEvents()
        {
            if (_systemEventsHooked) return;
            try
            {
                SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
                _systemEventsHooked = true;
            }
            catch
            {
            }
        }

        private void UnhookSystemEvents()
        {
            if (!_systemEventsHooked) return;
            try
            {
                SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
            }
            catch
            {
            }
            _systemEventsHooked = false;
        }

        private void OnUserPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
        {
            if (this.IsDisposed || !this.IsHandleCreated) return;
            if (!string.Equals(_settings.Theme, "system", StringComparison.OrdinalIgnoreCase)) return;
            try
            {
                this.BeginInvoke(new Action(delegate()
                {
                    if (this.IsDisposed) return;
                    ApplyThemeNow();
                    Dictionary<string, object> msg = new Dictionary<string, object>();
                    msg["type"] = "theme_changed";
                    msg["theme"] = _settings.ResolveEffectiveTheme();
                    PostToUi(msg);
                    _overlay.RefreshTheme();
                }));
            }
            catch
            {
            }
        }

        public void ApplyThemeNow()
        {
            string resolved = _settings.ResolveEffectiveTheme();
            Color bg = ThemeSurface.ResolveBgColor(resolved);
            Color fg = ThemeSurface.ResolveFgColor(resolved);
            this.BackColor = bg;
            if (_loadingCover != null && !_loadingCover.IsDisposed)
            {
                _loadingCover.BackColor = bg;
            }
            if (_loadingLabel != null && !_loadingLabel.IsDisposed)
            {
                _loadingLabel.BackColor = bg;
                _loadingLabel.ForeColor = fg;
            }
            if (_webView != null && !_webView.IsDisposed)
            {
                try { _webView.DefaultBackgroundColor = bg; } catch { }
            }
            ApplyTitleBarTheme();
        }

        private void ShowLoadingCover()
        {
            if (this.IsDisposed) return;
            string resolved = _settings.ResolveEffectiveTheme();
            Color bg = ThemeSurface.ResolveBgColor(resolved);
            Color fg = ThemeSurface.ResolveFgColor(resolved);
            if (_loadingCover == null || _loadingCover.IsDisposed)
            {
                _loadingCover = new Panel();
                _loadingCover.Dock = DockStyle.Fill;
                _loadingLabel = new Label();
                _loadingLabel.Dock = DockStyle.Fill;
                _loadingLabel.TextAlign = ContentAlignment.MiddleCenter;
                _loadingLabel.Text = "正在唤醒 POE2 全能助手…";
                _loadingCover.Controls.Add(_loadingLabel);
                this.Controls.Add(_loadingCover);
            }
            _loadingCover.BackColor = bg;
            _loadingLabel.BackColor = bg;
            _loadingLabel.ForeColor = fg;
            _loadingCover.Visible = true;
            _loadingCover.BringToFront();
        }

        private void HideLoadingCover()
        {
            if (_loadingCover != null && !_loadingCover.IsDisposed)
            {
                _loadingCover.Visible = false;
            }
        }

        private void ApplyTitleBarTheme()
        {
            try
            {
                int dark = _settings.ResolveEffectiveTheme() == "dark" ? 1 : 0;
                NativeMethods.DwmSetWindowAttribute(this.Handle, NativeMethods.DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
                // Win11 8px 圆角；Win10 返回失败被忽略，降级为直角（见 docs/decisions.md D9）
                NativeMethods.TryEnableRoundedCorners(this.Handle);
            }
            catch { }
            try { this.Invalidate(); } catch { }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!_allowRealClose && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                HideToTrayAndDisposeWebView();
                return;
            }
            DisposeWebViewNow();
            base.OnFormClosing(e);
        }

        public async Task ShowAndEnsureWebViewAsync()
        {
            ApplyThemeNow();
            if (!this.Visible)
            {
                int wakeHideEpoch = _hideEpoch;
                // Ensure Win32 HWND exists so WebView2 initializes cleanly while the Form stays hidden.
                IntPtr ensureHandle = this.Handle;
                if (ensureHandle == IntPtr.Zero) { }

                Task warmTask = EnsureWebViewAndFirstPaintAsync();
                bool warmedInTime = await WebViewInitCoordinator.WaitForPreWarmAsync(warmTask, WebViewInitCoordinator.DefaultPreWarmTimeoutMs);
                if (this.IsDisposed || wakeHideEpoch != _hideEpoch) return;

                if (!warmedInTime)
                {
                    // Exceeded 1200ms budget (e.g. cold boot): show theme-matched cover instead of flashing pure white.
                    ShowLoadingCover();
                    RevealWindowNow();
                    await warmTask;
                    if (!this.IsDisposed && wakeHideEpoch == _hideEpoch)
                    {
                        HideLoadingCover();
                    }
                    return;
                }

                HideLoadingCover();
                RevealWindowNow();
                return;
            }

            RevealWindowNow();
            await EnsureWebViewAsync();
        }

        private void RevealWindowNow()
        {
            if (this.IsDisposed) return;
            ApplyTitleBarTheme();
            if (!this.Visible) this.Show();
            if (this.WindowState == FormWindowState.Minimized) this.WindowState = FormWindowState.Normal;
            this.Activate();
            NativeMethods.SetForegroundWindow(this.Handle);
        }

        private async Task EnsureWebViewAndFirstPaintAsync()
        {
            await EnsureWebViewAsync();
            TaskCompletionSource<bool> uiReady = _uiReadyTcs;
            if (uiReady != null && !uiReady.Task.IsCompleted)
            {
                await Task.WhenAny(uiReady.Task, Task.Delay(450));
            }
        }

        public void HideToTrayAndDisposeWebView()
        {
            _hideEpoch++;
            HideLoadingCover();
            this.Hide();
            DisposeWebViewNow();
            NativeMethods.TrimWorkingSet();
        }

        public async Task HotRebuildWebViewAsync()
        {
            bool wasVisible = this.Visible;
            uint oldPid = _webViewBrowserPid;
            DisposeWebViewNow();
            // 若旧 WebView2 浏览器进程已无其它存活宿主共享，先等待其完全退出再重建环境（否则更改代理参数会触发 0x8007139F）
            if (oldPid != 0 && !WebViewProcessReaper.IsActive(oldPid))
            {
                await Task.Run(delegate()
                {
                    try
                    {
                        using (Process p = Process.GetProcessById((int)oldPid))
                        {
                            if (!p.HasExited)
                            {
                                p.WaitForExit(800);
                            }
                        }
                    }
                    catch { }
                });
            }
            if (wasVisible)
            {
                await EnsureWebViewAsync();
            }
        }

        public void DisposeWebViewNow()
        {
            _webEpoch++;
            _webReady = false;
            TaskCompletionSource<bool> prevUiReady = _uiReadyTcs;
            _uiReadyTcs = null;
            if (prevUiReady != null) prevUiReady.TrySetResult(false);
            uint reapPid = _webViewBrowserPid;
            _webViewBrowserPid = 0;
            if (reapPid != 0) WebViewProcessReaper.Unregister(reapPid);
            if (_webView != null)
            {
                try
                {
                    // Only send Browser.close when no other live WebView2 (OverlayForm/LoginForm) shares this browser PID.
                    if (WebViewInitCoordinator.ShouldCloseSharedBrowserProcess(reapPid, WebViewProcessReaper.IsActive(reapPid)))
                    {
                        try
                        {
                            if (_webView.CoreWebView2 != null)
                            {
                                var closeTask = _webView.CoreWebView2.CallDevToolsProtocolMethodAsync("Browser.close", "{}");
                                if (closeTask != null) { closeTask.ContinueWith(delegate(Task t) { var ignored = t.Exception; }); }
                            }
                        }
                        catch { }
                    }
                    this.Controls.Remove(_webView);
                    _webView.Dispose();
                }
                catch (Exception ex) { CrashLogger.Write("DisposeWebViewNow", ex); }
                _webView = null;
            }
            if (reapPid != 0) WebViewProcessReaper.ScheduleReap(reapPid, 600);
        }

        private static void SafeDisposeWebView(WebView2 wv)
        {
            if (wv == null) return;
            try
            {
                if (wv.Parent != null) wv.Parent.Controls.Remove(wv);
                wv.Dispose();
            }
            catch { }
        }

        public async Task EnsureWebViewAsync()
        {
            await _webGate.WaitAsync();
            WebView2 wv = null;
            uint createdPid = 0;
            bool registeredPid = false;
            try
            {
                if (_webView != null && _webReady) return;
                if (this.IsDisposed) return;
                if (string.IsNullOrEmpty(WebView2Runtime.AvailableVersion))
                {
                    WebView2Runtime.PromptInstallOnce(this);
                    return;
                }
                if (_webView != null)
                {
                    DisposeWebViewNow();
                }
                int epoch = _webEpoch;
                string resolvedTheme = ThemeSurface.NormalizeTheme(_settings.ResolveEffectiveTheme());
                Color bgColor = ThemeSurface.ResolveBgColor(resolvedTheme);

                wv = new WebView2();
                wv.Dock = DockStyle.Fill;
                wv.DefaultBackgroundColor = bgColor;
                this.Controls.Add(wv);
                if (_loadingCover != null && _loadingCover.Visible)
                {
                    _loadingCover.BringToFront();
                }

                CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions();
                string pArgs = _settings.GetWebView2ProxyArguments();
                if (!string.IsNullOrEmpty(pArgs)) opts.AdditionalBrowserArguments = pArgs;

                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _settings.GetWebView2UserDataFolder(), opts);
                if (epoch != _webEpoch || this.IsDisposed)
                {
                    SafeDisposeWebView(wv);
                    wv = null;
                    return;
                }
                await wv.EnsureCoreWebView2Async(env);
                createdPid = wv.CoreWebView2 != null ? wv.CoreWebView2.BrowserProcessId : 0;
                if (epoch != _webEpoch || this.IsDisposed)
                {
                    SafeDisposeWebView(wv);
                    wv = null;
                    if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
                    return;
                }
                _webViewBrowserPid = createdPid;
                WebViewProcessReaper.Register(_webViewBrowserPid);
                registeredPid = true;

                // Bind _webView immediately once CoreWebView2 is ready (before Navigate) so early init messages never race.
                _webView = wv;

                string webDir = Path.Combine(_settings.RepoRoot, "client", "web");
                string sfxDir = Path.Combine(_settings.RepoRoot, "assets", "filter", "AA音效");
                string iconsDir = Path.Combine(_settings.RepoRoot, "assets", "icons");
                wv.CoreWebView2.SetVirtualHostNameToFolderMapping("app.poe2helper.local", webDir, CoreWebView2HostResourceAccessKind.Allow);
                if (Directory.Exists(sfxDir))
                {
                    wv.CoreWebView2.SetVirtualHostNameToFolderMapping("sfx.poe2helper.local", sfxDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                if (Directory.Exists(iconsDir))
                {
                    wv.CoreWebView2.SetVirtualHostNameToFolderMapping("icons.poe2helper.local", iconsDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                string artDir = Path.Combine(_settings.RepoRoot, "extension", "dist", "json", "poe2");
                if (Directory.Exists(artDir))
                {
                    wv.CoreWebView2.SetVirtualHostNameToFolderMapping("art.poe2helper.local", artDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                wv.CoreWebView2.Settings.AreDevToolsEnabled = false;
                wv.CoreWebView2.WebMessageReceived += OnWebMessageReceived;

                bool cookieSynced = false;
                if (_tradeClient.IsCookiePurgePending)
                {
                    await PurgeOfficialCookiesAsync(wv.CoreWebView2);
                    _tradeClient.ClearCookiePurgePending();
                }
                else
                {
                    cookieSynced = await SyncOfficialCookieFromCoreAsync(wv.CoreWebView2, _tradeClient);
                }
                if (epoch != _webEpoch || this.IsDisposed)
                {
                    if (_webView == wv) _webView = null;
                    if (_webViewBrowserPid == createdPid) _webViewBrowserPid = 0;
                    if (createdPid != 0) WebViewProcessReaper.Unregister(createdPid);
                    registeredPid = false;
                    SafeDisposeWebView(wv);
                    wv = null;
                    if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
                    return;
                }

                TaskCompletionSource<bool> uiReady = new TaskCompletionSource<bool>();
                _uiReadyTcs = uiReady;
                TaskCompletionSource<bool> navTcs = new TaskCompletionSource<bool>();
                wv.CoreWebView2.DOMContentLoaded += delegate(object s, CoreWebView2DOMContentLoadedEventArgs args)
                {
                    if (epoch != _webEpoch || this.IsDisposed) return;
                    _webReady = true;
                };
                wv.CoreWebView2.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
                {
                    if (epoch != _webEpoch || this.IsDisposed) return;
                    _webReady = args.IsSuccess;
                    navTcs.TrySetResult(args.IsSuccess);
                };
                wv.CoreWebView2.Navigate(ThemeSurface.BuildThemedAppUrl("https://app.poe2helper.local/index.html", resolvedTheme));
                await Task.WhenAny(navTcs.Task, Task.Delay(8000));
                if (epoch != _webEpoch || this.IsDisposed)
                {
                    if (_webView == wv) _webView = null;
                    if (_webViewBrowserPid == createdPid) _webViewBrowserPid = 0;
                    if (createdPid != 0) WebViewProcessReaper.Unregister(createdPid);
                    registeredPid = false;
                    SafeDisposeWebView(wv);
                    wv = null;
                    if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
                    return;
                }
                wv = null;
                if (cookieSynced && _webReady)
                {
                    PushLoginStateChanged(_tradeClient.HasSessionCookie, null);
                }
            }
            catch (Exception ex)
            {
                CrashLogger.Write("MainForm.EnsureWebViewAsync", ex);
                if (wv != null && _webView == wv) _webView = null;
                if (registeredPid && createdPid != 0)
                {
                    if (_webViewBrowserPid == createdPid) _webViewBrowserPid = 0;
                    WebViewProcessReaper.Unregister(createdPid);
                }
                if (wv != null) SafeDisposeWebView(wv);
                if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
            }
            finally
            {
                try { _webGate.Release(); } catch { }
            }
        }

        internal static async Task<bool> SyncOfficialCookieFromCoreAsync(CoreWebView2 core, TradeApiClient tradeClient)
        {
            if (core == null || tradeClient == null || tradeClient.IsCookiePurgePending) return false;
            try
            {
                List<KeyValuePair<string, string>> pairs = new List<KeyValuePair<string, string>>();
                string[] urls = new string[] { "https://www.pathofexile.com", "https://pathofexile.com" };
                for (int u = 0; u < urls.Length; u++)
                {
                    List<CoreWebView2Cookie> cookies = await core.CookieManager.GetCookiesAsync(urls[u]);
                    if (cookies == null) continue;
                    for (int i = 0; i < cookies.Count; i++)
                    {
                        pairs.Add(new KeyValuePair<string, string>(cookies[i].Name ?? "", cookies[i].Value ?? ""));
                    }
                }
                bool stateChanged;
                SessionCookieSync.SyncFromCookiePairs(tradeClient, pairs, out stateChanged);
                return stateChanged;
            }
            catch
            {
                return false;
            }
        }

        internal static async Task PurgeOfficialCookiesAsync(CoreWebView2 core)
        {
            if (core == null) return;
            try
            {
                string[] urls = new string[] { "https://www.pathofexile.com", "https://pathofexile.com" };
                for (int u = 0; u < urls.Length; u++)
                {
                    List<CoreWebView2Cookie> cookies = await core.CookieManager.GetCookiesAsync(urls[u]);
                    if (cookies == null) continue;
                    for (int i = 0; i < cookies.Count; i++)
                    {
                        try { core.CookieManager.DeleteCookie(cookies[i]); } catch { }
                    }
                }
            }
            catch { }
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            UnhookSystemEvents();
            DisposeWebViewNow();
            if (_formIcon != null)
            {
                try { this.Icon = null; } catch { }
                try { _formIcon.Dispose(); } catch { }
                _formIcon = null;
            }
            try { _webGate.Dispose(); } catch { }
            base.OnFormClosed(e);
        }

        public void PostToUi(Dictionary<string, object> payload)
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            PostToCoreWebView(_webView.CoreWebView2, payload);
        }

        private void PostToCoreWebView(CoreWebView2 core, Dictionary<string, object> payload)
        {
            if (!WebViewInitCoordinator.CanDeliverDirectReply(core != null, this.IsDisposed)) return;
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 32 * 1024 * 1024;
                string json = ser.Serialize(payload);
                if (this.InvokeRequired)
                {
                    this.BeginInvoke(new Action(delegate()
                    {
                        if (!this.IsDisposed)
                        {
                            try { core.PostWebMessageAsJson(json); } catch { }
                        }
                    }));
                }
                else
                {
                    core.PostWebMessageAsJson(json);
                }
            }
            catch { }
        }

        public void RecordPriceHistory(ParsedItem item, Dictionary<string, object> tradeResult)
        {
            Dictionary<string, object> entry = new Dictionary<string, object>();
            entry["time"] = DateTime.Now.ToString("HH:mm:ss");
            entry["item"] = item.ToDto();
            entry["trade"] = tradeResult;
            _priceHistory.Insert(0, entry);
            if (_priceHistory.Count > 50) _priceHistory.RemoveAt(_priceHistory.Count - 1);

            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "price_history_update";
            msg["history"] = _priceHistory;
            PostToUi(msg);
        }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            CoreWebView2 replyTarget = sender as CoreWebView2;
            string reqId = "";
            try
            {
                if (replyTarget != null && _webView != null && _webView.CoreWebView2 == replyTarget)
                {
                    _webReady = true;
                }
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> req = ser.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (req == null) return;
                string cmd = req.ContainsKey("cmd") && req["cmd"] != null ? req["cmd"].ToString() : "";
                reqId = req.ContainsKey("req_id") && req["req_id"] != null ? req["req_id"].ToString() : "";
                await HandleCommandAsync(cmd, reqId, req, replyTarget);
            }
            catch (Exception ex)
            {
                CrashLogger.Write("MainForm.OnWebMessageReceived", ex);
                if (!string.IsNullOrEmpty(reqId))
                {
                    SendReply(reqId, false, MakeError("桥接处理异常：" + ex.Message), replyTarget);
                }
                Dictionary<string, object> err = new Dictionary<string, object>();
                err["type"] = "toast";
                err["level"] = "error";
                err["msg"] = "桥接处理异常：" + ex.Message;
                PostToCoreWebView(replyTarget ?? (_webView != null ? _webView.CoreWebView2 : null), err);
            }
        }

        private async Task HandleCommandAsync(string cmd, string reqId, Dictionary<string, object> req, CoreWebView2 replyTarget)
        {
            if (cmd == "ui_ready")
            {
                TaskCompletionSource<bool> t = _uiReadyTcs;
                if (t != null) t.TrySetResult(true);
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                PushWindowState();
                return;
            }

            // ---- 无边框一体化标题栏：窗口控制（HTML 标题栏 → 宿主 Win32） ----
            if (cmd == "window_drag")
            {
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                BeginWindowDrag();
                return;
            }
            if (cmd == "window_toggle_maximize")
            {
                ToggleMaximize();
                SendReply(reqId, true, BuildWindowStateDto(), replyTarget);
                return;
            }
            if (cmd == "window_minimize")
            {
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                this.WindowState = FormWindowState.Minimized;
                return;
            }
            if (cmd == "window_close")
            {
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                HideToTrayAndDisposeWebView();
                return;
            }
            if (cmd == "window_get_state")
            {
                SendReply(reqId, true, BuildWindowStateDto(), replyTarget);
                return;
            }

            if (cmd == "init")
            {
                Dictionary<string, object> data = new Dictionary<string, object>();
                data["settings"] = BuildSettingsDto();
                data["ocr"] = OcrHelper.ProbeStatusDto();
                data["browsers"] = AppSettings.DetectInstalledBrowsers();
                string extDistDir = Path.Combine(_settings.RepoRoot, "extension", "dist");
                data["extension_dir"] = extDistDir;
                data["extension_exists"] = File.Exists(Path.Combine(extDistDir, "manifest.json"));
                data["extension_version"] = ReadExtensionVersionInfo(extDistDir);
                data["hotkey_conflicts"] = _hotkeys.CurrentConflicts;
                data["window_mode"] = NativeMethods.DetectPoe2WindowMode();
                data["window_maximized"] = this.WindowState == FormWindowState.Maximized;
                data["game_running"] = NativeMethods.IsPoe2Running();
                data["official_logged_in"] = _tradeClient.HasSessionCookie;
                data["data_dir"] = _settings.DataDir;
                data["dpi_awareness"] = DpiHelper.Mode;
                data["install_dir_writable"] = HostUpdateHelper.IsDirectoryWritable(_settings.RepoRoot);
                data["pending_host_manifest"] = HostUpdateHelper.GetPendingManifestPath(_settings.CacheRoot);
                data["price_history"] = _priceHistory;
                LocalMarketIndex initMkt = _getMarket != null ? _getMarket() : null;
                data["ledger"] = _ledger.ToSummaryDto(initMkt != null && initMkt.DivineExalted > 0 ? initMkt.DivineExalted : 250.0);
                SendReply(reqId, true, data, replyTarget);
                return;
            }

            if (cmd == "get_runtime_state")
            {
                Dictionary<string, object> data = new Dictionary<string, object>();
                data["game_running"] = NativeMethods.IsPoe2Running();
                data["official_logged_in"] = _tradeClient.HasSessionCookie;
                data["data_dir"] = _settings.DataDir;
                data["proxy_warning"] = _tradeClient.GetCurrentProxyWarning();
                SendReply(reqId, true, data, replyTarget);
                return;
            }

            if (cmd == "search_market")
            {
                bool forceReload = req.ContainsKey("reload") && req["reload"] is bool && (bool)req["reload"];
                if (forceReload && MarketReloadRequested != null) MarketReloadRequested();
                string q = req.ContainsKey("query") && req["query"] != null ? req["query"].ToString() : "";
                double maxEx = 0;
                if (req.ContainsKey("max_exalted") && req["max_exalted"] != null)
                {
                    object mxObj = req["max_exalted"];
                    if (mxObj is double || mxObj is float || mxObj is decimal || mxObj is int || mxObj is long)
                    {
                        try { maxEx = Convert.ToDouble(mxObj, CultureInfo.InvariantCulture); } catch { maxEx = 0; }
                    }
                    else
                    {
                        double.TryParse(mxObj.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out maxEx);
                    }
                }
                int limit = 200;
                if (req.ContainsKey("limit") && req["limit"] != null)
                {
                    int.TryParse(req["limit"].ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out limit);
                }
                if (limit <= 0) limit = 200;
                if (limit > 2000) limit = 2000;
                LocalMarketIndex mkt = _getMarket != null ? _getMarket() : null;
                Dictionary<string, object> data = new Dictionary<string, object>();
                data["league"] = mkt != null ? (mkt.League ?? "") : "";
                data["fetched_at"] = mkt != null ? (mkt.FetchedAt ?? "") : "";
                data["divine_exalted"] = mkt != null ? mkt.DivineExalted : 250.0;
                data["chaos_exalted"] = mkt != null ? mkt.ChaosExalted : 14.0;
                data["has_live_cache"] = mkt != null && mkt.HasLiveCache;
                data["items"] = mkt != null ? mkt.SearchMarketEntries(q, maxEx, limit) : new List<Dictionary<string, object>>();
                SendReply(reqId, true, data, replyTarget);
                return;
            }

            if (cmd == "run_cli")
            {
                List<string> cliArgs = new List<string>();
                System.Collections.ArrayList arr = req.ContainsKey("args") ? req["args"] as System.Collections.ArrayList : null;
                if (arr != null)
                {
                    for (int i = 0; i < arr.Count; i++)
                    {
                        if (arr[i] != null) cliArgs.Add(arr[i].ToString());
                    }
                }
                CliRunResult r = await _cli.RunAsync(cliArgs, delegate(string ndjsonLine)
                {
                    Dictionary<string, object> ev = new Dictionary<string, object>();
                    ev["type"] = "cli_event";
                    ev["req_id"] = reqId;
                    ev["raw"] = ndjsonLine;
                    PostToCoreWebView(replyTarget ?? (_webView != null ? _webView.CoreWebView2 : null), ev);
                }, true);

                Dictionary<string, object> reply = new Dictionary<string, object>();
                reply["exit_code"] = r.ExitCode;
                reply["last_event"] = r.LastEventJson ?? "";
                reply["stderr"] = r.StderrText ?? "";

                // Python CLI may have written config.json / prices.csv: reload from disk & hot-refresh market index.
                bool mutating = false;
                for (int i = 0; i < cliArgs.Count; i++)
                {
                    string a = cliArgs[i] ?? "";
                    if (a == "--apply-patch" || a == "--daily-sync" || a == "--price-only" || a == "--set-config" || a == "--export-dict" || a == "--sync-filters" || a == "--clean-price" || a == "--uninstall-filters" || a == "--restore" || a == "--rollback-update" || a == "--update")
                    {
                        mutating = true;
                        break;
                    }
                }
                if (r.ExitCode == 0 && mutating)
                {
                    _settings.ReloadFromDisk();
                    if (CliTaskCompleted != null) CliTaskCompleted();
                    Dictionary<string, object> refreshed = new Dictionary<string, object>();
                    refreshed["settings"] = BuildSettingsDto();
                    reply["settings"] = refreshed["settings"];
                }
                SendReply(reqId, r.ExitCode == 0, reply, replyTarget);
                return;
            }

            if (cmd == "save_settings")
            {
                Dictionary<string, object> patch = req.ContainsKey("patch") ? req["patch"] as Dictionary<string, object> : null;
                bool proxyChanged = false;
                bool hotkeysChanged = false;
                bool themeChanged = false;
                Dictionary<string, string> hotkeyErrors = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                if (patch != null)
                {
                    string oldMode = _settings.ProxyMode;
                    string oldCustom = _settings.CustomProxy;
                    string oldTheme = _settings.Theme;
                    ApplySettingsPatch(patch, out hotkeysChanged, out hotkeyErrors);
                    _settings.Save();
                    if (oldMode != _settings.ProxyMode || oldCustom != _settings.CustomProxy) proxyChanged = true;
                    if (!string.Equals(oldTheme, _settings.Theme, StringComparison.OrdinalIgnoreCase)) themeChanged = true;
                }
                ApplyThemeNow();
                try { _overlay.RefreshTheme(); _overlay.PushSettingsState(); } catch { }
                if (themeChanged)
                {
                    _overlay.RefreshTheme();
                    Dictionary<string, object> themeMsg = new Dictionary<string, object>();
                    themeMsg["type"] = "theme_changed";
                    themeMsg["theme"] = _settings.ResolveEffectiveTheme();
                    PostToUi(themeMsg);
                }
                Dictionary<string, string> conflicts = _hotkeys.CurrentConflicts;
                if (hotkeysChanged)
                {
                    conflicts = _hotkeys.ProbeConflicts(_settings.Hotkeys);
                    _hotkeys.ReloadHotkeys();
                }
                Dictionary<string, object> outData = new Dictionary<string, object>();
                outData["settings"] = BuildSettingsDto();
                outData["hotkey_conflicts"] = conflicts;
                outData["hotkey_errors"] = hotkeyErrors;
                outData["proxy_rebuilt"] = proxyChanged;
                outData["official_logged_in"] = _tradeClient.HasSessionCookie;
                SendReply(reqId, true, outData, replyTarget);
                if (proxyChanged)
                {
                    _tradeClient.RebuildHttpClient();
                    if (ProxySettingsChanged != null) ProxySettingsChanged();
                    await HotRebuildWebViewAsync();
                    Dictionary<string, object> changed = new Dictionary<string, object>();
                    changed["type"] = "proxy_changed";
                    changed["settings"] = BuildSettingsDto();
                    changed["proxy_warning"] = _tradeClient.GetCurrentProxyWarning();
                    PostToUi(changed);
                }
                return;
            }

            if (cmd == "apply_hotkey_preset")
            {
                string preset = req.ContainsKey("preset") && req["preset"] != null ? req["preset"].ToString() : "poe_overlay";
                _settings.HotkeyPreset = preset;
                _settings.Hotkeys = AppSettings.BuildDefaultHotkeys(preset);
                _settings.Save();
                Dictionary<string, string> conflicts = _hotkeys.ProbeConflicts(_settings.Hotkeys);
                _hotkeys.ReloadHotkeys();
                Dictionary<string, object> outData = new Dictionary<string, object>();
                outData["settings"] = BuildSettingsDto();
                outData["hotkey_conflicts"] = conflicts;
                SendReply(reqId, true, outData, replyTarget);
                return;
            }

            if (cmd == "list_sfx")
            {
                SendReply(reqId, true, BuildSfxManifestDto(), replyTarget);
                return;
            }

            if (cmd == "replace_sfx_file")
            {
                string fname = req.ContainsKey("filename") && req["filename"] != null ? req["filename"].ToString() : "";
                string b64 = req.ContainsKey("base64_mp3") && req["base64_mp3"] != null ? req["base64_mp3"].ToString() : "";
                if (string.IsNullOrEmpty(fname) || fname.Contains("..") || fname.Contains("/") || fname.Contains("\\") || !fname.EndsWith(".mp3", StringComparison.OrdinalIgnoreCase))
                {
                    SendReply(reqId, false, MakeError("非法音频文件名"), replyTarget);
                    return;
                }
                if (string.IsNullOrEmpty(b64))
                {
                    SendReply(reqId, false, MakeError("音频内容为空"), replyTarget);
                    return;
                }
                byte[] mp3Bytes = Convert.FromBase64String(b64);
                string targetFilterDir = ResolveActiveFilterDir();
                string sfxDir = Path.Combine(targetFilterDir, "AA音效");
                Directory.CreateDirectory(sfxDir);
                string dst = Path.Combine(sfxDir, fname);
                File.WriteAllBytes(dst, mp3Bytes);
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["filename"] = fname;
                r["target_path"] = dst;
                r["size"] = mp3Bytes.Length;
                SendReply(reqId, true, r, replyTarget);
                return;
            }

            if (cmd == "parse_and_price")
            {
                string clip = req.ContainsKey("clipboard_text") && req["clipboard_text"] != null ? req["clipboard_text"].ToString() : "";
                List<Dictionary<string, object>> overrides = null;
                System.Collections.ArrayList ovArr = req.ContainsKey("mod_overrides") ? req["mod_overrides"] as System.Collections.ArrayList : null;
                if (ovArr != null)
                {
                    overrides = new List<Dictionary<string, object>>();
                    for (int i = 0; i < ovArr.Count; i++)
                    {
                        Dictionary<string, object> m = ovArr[i] as Dictionary<string, object>;
                        if (m != null) overrides.Add(m);
                    }
                }
                TrilingualDict dict = _getDict != null ? _getDict() : null;
                ParsedItem item = ItemParser.Parse(clip, dict);
                if (!item.Valid)
                {
                    SendReply(reqId, false, MakeError("剪贴板文本不是有效的 POE2 物品描述"), replyTarget);
                    return;
                }
                LocalMarketIndex market = _getMarket != null ? _getMarket() : null;
                string league = !string.IsNullOrEmpty(_settings.LastKnownLeague) ? _settings.LastKnownLeague : (market != null ? market.League : "Conquerors of Wraeclast");
                // P1-10：Alt+Q / parse_and_price 统一走新查价引擎（TradeSearchOptions + 伪词缀 + 类目/装备筛选 + 0 命中阶梯放宽）
                TradeSearchOptions pOpts = TradeOptsParser.FromMessage(req);
                Dictionary<string, object> tradeRes = await _tradeClient.SearchAndFetchAdvancedAsync(league, item, overrides, market, pOpts, dict, true);
                RecordPriceHistory(item, tradeRes);
                Dictionary<string, object> outData = new Dictionary<string, object>();
                outData["item"] = item.ToDto();
                outData["trade"] = tradeRes;
                SendReply(reqId, true, outData, replyTarget);
                return;
            }

            if (cmd == "ledger_add")
            {
                string clip = req.ContainsKey("clipboard_text") && req["clipboard_text"] != null ? req["clipboard_text"].ToString() : "";
                ParsedItem item = ItemParser.Parse(clip, _getDict != null ? _getDict() : null);
                if (!item.Valid)
                {
                    SendReply(reqId, false, MakeError("无效物品文本"), replyTarget);
                    return;
                }
                LocalMarketIndex mkt = _getMarket != null ? _getMarket() : null;
                string lp = ""; string ls = "";
                if (mkt != null) mkt.TryLookupLocalPrice(item, out lp, out ls);
                double dEx = mkt != null && mkt.DivineExalted > 0 ? mkt.DivineExalted : 250.0;
                double cEx = mkt != null && mkt.ChaosExalted > 0 ? mkt.ChaosExalted : 14.0;
                _ledger.AddItem(item, lp, dEx, cEx);
                SendReply(reqId, true, _ledger.ToSummaryDto(dEx), replyTarget);
                return;
            }

            if (cmd == "ledger_clear")
            {
                _ledger.Clear();
                LocalMarketIndex mktClr = _getMarket != null ? _getMarket() : null;
                double dExClr = mktClr != null && mktClr.DivineExalted > 0 ? mktClr.DivineExalted : 250.0;
                SendReply(reqId, true, _ledger.ToSummaryDto(dExClr), replyTarget);
                return;
            }

            if (cmd == "ledger_export_csv")
            {
                string csv = _ledger.ExportCsv();
                string outFile = Path.Combine(_settings.CacheRoot, "ledger_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".csv");
                Directory.CreateDirectory(_settings.CacheRoot);
                File.WriteAllText(outFile, csv, new UTF8Encoding(true));
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["path"] = outFile;
                d["csv"] = csv;
                SendReply(reqId, true, d, replyTarget);
                return;
            }

            if (cmd == "open_browser_extensions")
            {
                string exe = req.ContainsKey("exe_path") && req["exe_path"] != null ? req["exe_path"].ToString() : "";
                string url = req.ContainsKey("url") && req["url"] != null ? req["url"].ToString() : "chrome://extensions/";
                string extDir = Path.Combine(_settings.RepoRoot, "extension", "dist");
                try { Clipboard.SetText(extDir); } catch { }
                try
                {
                    // v3.2.2：前端回传的 exe_path/url 做白名单校验，避免被伪造消息拉起任意程序/协议
                    if (!IsAllowedBrowserExe(exe)) exe = "";
                    if (!IsAllowedBrowserUrl(url)) url = "chrome://extensions/";
                    if (!string.IsNullOrEmpty(exe))
                    {
                        Process.Start(exe, url);
                    }
                    else
                    {
                        Process.Start(url);
                    }
                    Dictionary<string, object> d = new Dictionary<string, object>();
                    d["copied_path"] = extDir;
                    SendReply(reqId, true, d, replyTarget);
                }
                catch (Exception ex)
                {
                    SendReply(reqId, false, MakeError("无法打开浏览器：" + ex.Message), replyTarget);
                }
                return;
            }

            if (cmd == "open_official_login")
            {
                OpenOfficialLoginWindow();
                Dictionary<string, object> loginData = new Dictionary<string, object>();
                loginData["official_logged_in"] = _tradeClient.HasSessionCookie;
                SendReply(reqId, true, loginData, replyTarget);
                return;
            }

            if (cmd == "get_login_state")
            {
                Dictionary<string, object> loginData = new Dictionary<string, object>();
                loginData["official_logged_in"] = _tradeClient.HasSessionCookie;
                SendReply(reqId, true, loginData, replyTarget);
                return;
            }

            if (cmd == "logout_official")
            {
                _tradeClient.ClearSessionCookie();
                _tradeClient.MarkCookiePurgePending();
                CoreWebView2 core = replyTarget ?? (_webView != null ? _webView.CoreWebView2 : null);
                if (core != null)
                {
                    await PurgeOfficialCookiesAsync(core);
                    _tradeClient.ClearCookiePurgePending();
                }
                Dictionary<string, object> loginData = new Dictionary<string, object>();
                loginData["official_logged_in"] = _tradeClient.HasSessionCookie;
                SendReply(reqId, true, loginData, replyTarget);
                Dictionary<string, object> ev = new Dictionary<string, object>();
                ev["type"] = "login_state_changed";
                ev["official_logged_in"] = _tradeClient.HasSessionCookie;
                PostToCoreWebView(core, ev);
                return;
            }

            if (cmd == "open_data_dir")
            {
                try
                {
                    Directory.CreateDirectory(_settings.DataDir);
                    Process.Start("explorer.exe", "\"" + _settings.DataDir + "\"");
                    SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                }
                catch (Exception ex)
                {
                    SendReply(reqId, false, MakeError("无法打开数据目录：" + ex.Message), replyTarget);
                }
                return;
            }

            if (cmd == "open_extension_dir")
            {
                try
                {
                    string extDir = Path.Combine(_settings.RepoRoot, "extension", "dist");
                    if (!Directory.Exists(extDir)) Directory.CreateDirectory(extDir);
                    Process.Start("explorer.exe", "\"" + extDir + "\"");
                    Dictionary<string, object> extDirData = new Dictionary<string, object>();
                    extDirData["path"] = extDir;
                    SendReply(reqId, true, extDirData, replyTarget);
                }
                catch (Exception ex)
                {
                    SendReply(reqId, false, MakeError("无法打开扩展目录：" + ex.Message), replyTarget);
                }
                return;
            }

            if (cmd == "open_url")
            {
                string url = req.ContainsKey("url") && req["url"] != null ? req["url"].ToString() : "";
                // v3.2.2：绝对 URI + http/https 双重校验（拒绝 "https://" 前缀拼接的畸形地址）
                Uri openUri;
                if (Uri.TryCreate(url, UriKind.Absolute, out openUri)
                    && (openUri.Scheme == Uri.UriSchemeHttps || openUri.Scheme == Uri.UriSchemeHttp))
                {
                    try { Process.Start(openUri.AbsoluteUri); } catch { }
                }
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                return;
            }

            if (cmd == "copy_text")
            {
                string txt = req.ContainsKey("text") && req["text"] != null ? req["text"].ToString() : "";
                try { Clipboard.SetText(txt); } catch { }
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                return;
            }

            if (cmd == "export_diagnostics")
            {
                string zipPath = await ExportDiagnosticsZipAsync();
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["path"] = zipPath;
                SendReply(reqId, true, d, replyTarget);
                return;
            }

            if (cmd == "show_cheat_sheet")
            {
                // P1-9：与 Alt+C 共用统一 6-tab 构造器（含 Tab4 涂油/符文/工艺）
                TrilingualDict dict = _getDict != null ? _getDict() : null;
                LocalMarketIndex mktCheat = _getMarket != null ? _getMarket() : null;
                // P1-11：通过委托注入 Program.BuildFarmStats()，补齐 Tab 6 刷图收益（此前传 null 导致入口丢数据）
                Dictionary<string, object> farmStatsCheat = FarmStatsProvider != null ? FarmStatsProvider() : null;
                Dictionary<string, object> payload = CheatSheetPayloads.Build(dict, mktCheat, farmStatsCheat, _settings.ActRewardProgress ?? "");
                await _overlay.ShowOverlayPayloadAsync("cheat_sheet", payload, null);
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                return;
            }

            if (cmd == "preview_whisper_sound")
            {
                try { SfxPlayer.PlayWhisper(_settings.RepoRoot, _settings.WhisperSoundMuted ? 0 : _settings.WhisperSoundVolume); } catch { }
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                return;
            }
            if (cmd == "reset_overlay_position")
            {
                // P0-15：坐标哨兵 int.MinValue，位置复位同时复位尺寸 520×680 DIP
                _settings.OverlayX = int.MinValue;
                _settings.OverlayY = int.MinValue;
                _settings.OverlayPosSaved = false;
                _settings.OverlayWidth = 520;
                _settings.OverlayHeight = 680;
                _settings.WhisperBarX = int.MinValue;
                _settings.WhisperBarY = int.MinValue;
                _settings.Save();
                try { _overlay.PushSettingsState(); } catch { }
                SendReply(reqId, true, BuildSettingsDto(), replyTarget);
                return;
            }

            if (cmd == "get_waystone_rules")
            {
                // P1-10：统一从 _settings.DataDir 解析规则表与用户覆盖（沙箱运行绝不读/写真实用户目录）
                string basePath = Path.Combine(Path.Combine(_settings.DataDir, "assets"), Path.Combine("rules", "waystone_mod_rules.json"));
                if (!File.Exists(basePath)) basePath = Path.Combine(_settings.RepoRoot, "assets", "rules", "waystone_mod_rules.json");
                string userPath = Path.Combine(_settings.DataDir, "waystone_mod_rules.json");
                bool hasUser = false;
                string text = "";
                try
                {
                    if (File.Exists(userPath)) { hasUser = true; text = File.ReadAllText(userPath, Encoding.UTF8); }
                    else if (File.Exists(basePath)) text = File.ReadAllText(basePath, Encoding.UTF8);
                }
                catch (Exception ex) { text = "// 读取失败：" + ex.Message; }
                Dictionary<string, object> rd = new Dictionary<string, object>();
                rd["text"] = text;
                rd["has_user_override"] = hasUser;
                rd["user_path"] = userPath;
                SendReply(reqId, true, rd, replyTarget);
                return;
            }
            if (cmd == "save_waystone_rules")
            {
                string text = req.ContainsKey("text") && req["text"] != null ? req["text"].ToString() : "";
                try
                {
                    JavaScriptSerializer vser = new JavaScriptSerializer();
                    vser.MaxJsonLength = 4 * 1024 * 1024;
                    Dictionary<string, object> parsed = vser.Deserialize<Dictionary<string, object>>(text);
                    if (parsed == null || !parsed.ContainsKey("rules")) throw new Exception("缺少 rules 数组");
                    string userPath = Path.Combine(_settings.DataDir, "waystone_mod_rules.json");
                    Directory.CreateDirectory(Path.GetDirectoryName(userPath));
                    File.WriteAllText(userPath, text, new UTF8Encoding(false));
                    WaystoneRuleEvaluator.ResetDefault();
                    Dictionary<string, object> okd = new Dictionary<string, object>();
                    okd["saved"] = true;
                    okd["path"] = userPath;
                    SendReply(reqId, true, okd, replyTarget);
                }
                catch (Exception ex)
                {
                    SendReply(reqId, false, MakeError("规则 JSON 无效：" + ex.Message), replyTarget);
                }
                return;
            }
            if (cmd == "reset_waystone_rules")
            {
                try
                {
                    string userPath = Path.Combine(_settings.DataDir, "waystone_mod_rules.json");
                    if (File.Exists(userPath)) File.Delete(userPath);
                    WaystoneRuleEvaluator.ResetDefault();
                }
                catch (Exception) { }
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                return;
            }

            if (cmd == "reload_ui")
            {
                SendReply(reqId, true, new Dictionary<string, object>(), replyTarget);
                await HotRebuildWebViewAsync();
                return;
            }

            if (cmd == "apply_pending_host_update")
            {
                string reqManifest = req.ContainsKey("manifest_path") && req["manifest_path"] != null ? req["manifest_path"].ToString().Trim() : "";
                if (string.IsNullOrEmpty(reqManifest))
                {
                    reqManifest = HostUpdateHelper.GetPendingManifestPath(_settings.CacheRoot);
                }
                string vErr;
                if (!HostUpdateHelper.ValidatePendingManifest(reqManifest, _settings.RepoRoot, out vErr))
                {
                    SendReply(reqId, false, MakeError(vErr), replyTarget);
                    return;
                }
                string pyExe = Path.Combine(_settings.RepoRoot, "runtime", "python", "poe_python.exe");
                string cliPy = Path.Combine(_settings.RepoRoot, "core", "cli.py");
                if (!File.Exists(pyExe) || !File.Exists(cliPy))
                {
                    SendReply(reqId, false, MakeError("内置更新器缺失，请重新安装"), replyTarget);
                    return;
                }
                bool needElevate = !HostUpdateHelper.IsDirectoryWritable(_settings.RepoRoot);
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = pyExe;
                    psi.Arguments = HostUpdateHelper.BuildStagedSwapArguments(cliPy, reqManifest, Process.GetCurrentProcess().Id, true);
                    psi.WorkingDirectory = _settings.RepoRoot;
                    if (needElevate)
                    {
                        psi.UseShellExecute = true;
                        psi.Verb = "runas";
                        psi.WindowStyle = ProcessWindowStyle.Hidden;
                    }
                    else
                    {
                        psi.UseShellExecute = false;
                        psi.CreateNoWindow = true;
                    }
                    Process.Start(psi);
                }
                catch (Exception ex)
                {
                    SendReply(reqId, false, MakeError("启动更新替换失败：" + ex.Message), replyTarget);
                    return;
                }

                Dictionary<string, object> okData = new Dictionary<string, object>();
                okData["restarting"] = true;
                okData["elevated"] = needElevate;
                SendReply(reqId, true, okData, replyTarget);

                await Task.Delay(180);
                if (RestartForUpdateRequested != null)
                {
                    RestartForUpdateRequested();
                }
                else
                {
                    AllowExit();
                    this.Close();
                }
                return;
            }

            SendReply(reqId, false, MakeError("未知命令：" + cmd), replyTarget);
        }

        private void ApplySettingsPatch(Dictionary<string, object> p, out bool hotkeysChanged)
        {
            Dictionary<string, string> ignored;
            ApplySettingsPatch(p, out hotkeysChanged, out ignored);
        }

        private void ApplySettingsPatch(Dictionary<string, object> p, out bool hotkeysChanged, out Dictionary<string, string> hotkeyErrors)
        {
            hotkeysChanged = false;
            hotkeyErrors = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (p.ContainsKey("font_variant") && p["font_variant"] != null) _settings.FontVariant = p["font_variant"].ToString();
            if (p.ContainsKey("price_patch_currency")) _settings.PricePatchCurrency = Convert.ToBoolean(p["price_patch_currency"]);
            if (p.ContainsKey("price_patch_uniques")) _settings.PricePatchUniques = Convert.ToBoolean(p["price_patch_uniques"]);
            if (p.ContainsKey("price_patch_tablets")) _settings.PricePatchTablets = Convert.ToBoolean(p["price_patch_tablets"]);
            if (p.ContainsKey("price_patch_island_rumours")) _settings.PricePatchIslandRumours = Convert.ToBoolean(p["price_patch_island_rumours"]);
            if (p.ContainsKey("unique_min_listing_count")) _settings.UniqueMinListingCount = Convert.ToInt32(p["unique_min_listing_count"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("unique_low_confidence_mode") && p["unique_low_confidence_mode"] != null) _settings.UniqueLowConfidenceMode = p["unique_low_confidence_mode"].ToString();
            if (p.ContainsKey("filter_auto_sync")) _settings.FilterAutoSync = Convert.ToBoolean(p["filter_auto_sync"]);
            if (p.ContainsKey("filter_palette") && p["filter_palette"] != null)
            {
                string pal = p["filter_palette"].ToString().Trim().ToLowerInvariant();
                // P1-10：neversink 设为默认配色（vivid / velvet 保留为可选项）
                if (pal == "neversink" || pal == "vivid" || pal == "velvet") _settings.FilterPalette = pal;
            }
            if (p.ContainsKey("extension_sites") && p["extension_sites"] != null) _settings.ExtensionSites = p["extension_sites"].ToString().Trim();
            if (p.ContainsKey("proxy_mode") && p["proxy_mode"] != null) _settings.ProxyMode = p["proxy_mode"].ToString();
            if (p.ContainsKey("custom_proxy") && p["custom_proxy"] != null) _settings.CustomProxy = p["custom_proxy"].ToString().Trim();
            if (p.ContainsKey("theme") && p["theme"] != null) _settings.Theme = p["theme"].ToString();
            if (p.ContainsKey("overlay_opacity")) _settings.OverlayOpacity = Convert.ToDouble(p["overlay_opacity"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("overlay_scale")) _settings.OverlayScale = Convert.ToDouble(p["overlay_scale"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("overlay_idle_dispose_sec")) _settings.OverlayIdleDisposeSec = Convert.ToInt32(p["overlay_idle_dispose_sec"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("overlay_theme") && p["overlay_theme"] != null)
            {
                string ot = p["overlay_theme"].ToString() == "light" ? "light" : "dark";
                _settings.OverlayTheme = ot;
            }
            if (p.ContainsKey("overlay_position_mode") && p["overlay_position_mode"] != null)
            {
                string pm = p["overlay_position_mode"].ToString().ToLowerInvariant();
                _settings.OverlayPositionMode = pm == "cursor" ? "cursor" : "remember";
            }
            if (p.ContainsKey("whisper_sound_volume")) _settings.WhisperSoundVolume = Math.Max(0, Math.Min(100, Convert.ToInt32(p["whisper_sound_volume"], CultureInfo.InvariantCulture)));
            if (p.ContainsKey("whisper_sound_muted")) _settings.WhisperSoundMuted = Convert.ToBoolean(p["whisper_sound_muted"]);
            if (p.ContainsKey("price_unit_style") && p["price_unit_style"] != null)
            {
                string pus = p["price_unit_style"].ToString().ToLowerInvariant();
                _settings.PriceUnitStyle = pus == "cn" ? "cn" : "abbr";
            }
            if (p.ContainsKey("stash_grid_left")) _settings.StashGridLeft = Convert.ToDouble(p["stash_grid_left"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("stash_grid_top")) _settings.StashGridTop = Convert.ToDouble(p["stash_grid_top"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("stash_grid_right")) _settings.StashGridRight = Convert.ToDouble(p["stash_grid_right"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("stash_grid_bottom")) _settings.StashGridBottom = Convert.ToDouble(p["stash_grid_bottom"], CultureInfo.InvariantCulture);
            if (p.ContainsKey("dnd_command") && p["dnd_command"] != null) _settings.DndCommand = p["dnd_command"].ToString().Trim();
            if (p.ContainsKey("remaining_command") && p["remaining_command"] != null) _settings.RemainingCommand = p["remaining_command"].ToString().Trim();
            if (p.ContainsKey("kick_command") && p["kick_command"] != null) _settings.KickCommand = p["kick_command"].ToString().Trim();
            if (p.ContainsKey("clipboard_sample_capture")) _settings.ClipboardSampleCapture = Convert.ToBoolean(p["clipboard_sample_capture"]);
            if (p.ContainsKey("stash_wheel_enabled")) { _settings.StashWheelEnabled = Convert.ToBoolean(p["stash_wheel_enabled"]); hotkeysChanged = true; }
            if (p.ContainsKey("thank_you_message") && p["thank_you_message"] != null) _settings.ThankYouMessage = p["thank_you_message"].ToString();
            if (p.ContainsKey("first_run_completed")) _settings.FirstRunCompleted = Convert.ToBoolean(p["first_run_completed"]);
            if (p.ContainsKey("auto_start"))
            {
                _settings.AutoStart = Convert.ToBoolean(p["auto_start"]);
                _settings.SetAutoStartRegistry(_settings.AutoStart, Application.ExecutablePath);
            }
            if (p.ContainsKey("hotkeys") && p["hotkeys"] is Dictionary<string, object>)
            {
                Dictionary<string, object> hm = (Dictionary<string, object>)p["hotkeys"];
                foreach (KeyValuePair<string, object> kv in hm)
                {
                    string raw = kv.Value != null ? kv.Value.ToString().Trim() : "";
                    if (raw.Length == 0)
                    {
                        // 留空 = 主动解绑该动作（不再静默回填默认键）
                        if (_settings.Hotkeys.ContainsKey(kv.Key) && _settings.Hotkeys[kv.Key] != "") hotkeysChanged = true;
                        _settings.Hotkeys[kv.Key] = "";
                        continue;
                    }
                    string err;
                    string norm = HotkeyManager.NormalizeHotkey(raw, out err);
                    if (norm.Length == 0)
                    {
                        // 非法键位不覆盖旧值，避免用户输入失败后旧快捷键被清空
                        hotkeyErrors[kv.Key] = (string.IsNullOrEmpty(err) ? "无法识别的快捷键格式" : err) + "：" + raw;
                        continue;
                    }
                    string oldVal = _settings.Hotkeys.ContainsKey(kv.Key) ? _settings.Hotkeys[kv.Key] : "";
                    if (!string.Equals(oldVal, norm, StringComparison.OrdinalIgnoreCase)) hotkeysChanged = true;
                    _settings.Hotkeys[kv.Key] = norm;
                }
            }
        }

        private string ResolveActiveFilterDir()
        {
            if (_settings.IsSandbox) return Path.Combine(_settings.CacheRoot, "filters");
            if (!string.IsNullOrEmpty(_settings.FilterDir)) return _settings.FilterDir;
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "My Games", "Path of Exile 2");
        }

        private Dictionary<string, object> BuildSfxManifestDto()
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            List<Dictionary<string, object>> items = new List<Dictionary<string, object>>();
            string mPath = Path.Combine(_settings.RepoRoot, "assets", "filter", "sound_manifest.json");
            string targetSfxDir = Path.Combine(ResolveActiveFilterDir(), "AA音效");
            if (File.Exists(mPath))
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(mPath, Encoding.UTF8));
                Dictionary<string, object> entries = root != null && root.ContainsKey("entries") ? root["entries"] as Dictionary<string, object> : null;
                HashSet<string> retired = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                System.Collections.ArrayList retArr = root != null && root.ContainsKey("retired_official_sha256s") ? root["retired_official_sha256s"] as System.Collections.ArrayList : null;
                if (retArr != null)
                {
                    for (int i = 0; i < retArr.Count; i++) if (retArr[i] != null) retired.Add(retArr[i].ToString());
                }
                if (entries != null)
                {
                    foreach (KeyValuePair<string, object> kv in entries)
                    {
                        Dictionary<string, object> m = kv.Value as Dictionary<string, object>;
                        if (m == null) continue;
                        string offSha = m.ContainsKey("sha256") && m["sha256"] != null ? m["sha256"].ToString() : "";
                        bool isCustom = false;
                        string dstFile = Path.Combine(targetSfxDir, kv.Key);
                        if (File.Exists(dstFile) && !string.IsNullOrEmpty(offSha))
                        {
                            string curSha = Sha256File(dstFile);
                            if (!string.Equals(curSha, offSha, StringComparison.OrdinalIgnoreCase) && !retired.Contains(curSha))
                            {
                                isCustom = true;
                            }
                        }
                        Dictionary<string, object> row = new Dictionary<string, object>();
                        row["filename"] = kv.Key;
                        row["source_pack"] = m.ContainsKey("source_pack") ? m["source_pack"] : "";
                        row["calibrated_vol"] = m.ContainsKey("calibrated_vol") ? m["calibrated_vol"] : 100;
                        row["duration_sec"] = m.ContainsKey("duration_sec") ? m["duration_sec"] : 0;
                        row["is_custom"] = isCustom;
                        row["preview_url"] = "https://sfx.poe2helper.local/" + Uri.EscapeDataString(kv.Key);
                        items.Add(row);
                    }
                }
            }
            res["count"] = items.Count;
            res["items"] = items;
            return res;
        }

        private void OpenOfficialLoginWindow()
        {
            if (_loginForm != null && !_loginForm.IsDisposed)
            {
                try
                {
                    if (_loginForm.WindowState == FormWindowState.Minimized) _loginForm.WindowState = FormWindowState.Normal;
                    _loginForm.Activate();
                    NativeMethods.SetForegroundWindow(_loginForm.Handle);
                }
                catch { }
                return;
            }
            Form loginForm = new Form();
            _loginForm = loginForm;
            loginForm.Text = "官方市集网页登录（由 WebView2 系统加密保存，重启自动续期；绝不写入 config.json / 日志 / 诊断包）";
            loginForm.Size = new Size(1060, 760);
            loginForm.StartPosition = FormStartPosition.CenterParent;
            WebView2 wv = new WebView2();
            wv.Dock = DockStyle.Fill;
            wv.DefaultBackgroundColor = ThemeSurface.ResolveBgColor(_settings.ResolveEffectiveTheme());
            loginForm.Controls.Add(wv);
            System.Windows.Forms.Timer cookieTimer = new System.Windows.Forms.Timer();
            cookieTimer.Interval = 2000;
            string lastCapturedSession = null;

            LoginCaptureCoordinator coordinator = new LoginCaptureCoordinator(
                delegate() { return !wv.IsDisposed && wv.CoreWebView2 != null; },
                async delegate()
                {
                    if (wv.IsDisposed || wv.CoreWebView2 == null) return false;
                    List<CoreWebView2Cookie> cookies = await wv.CoreWebView2.CookieManager.GetCookiesAsync("https://www.pathofexile.com");
                    if (cookies == null) return false;
                    for (int i = 0; i < cookies.Count; i++)
                    {
                        if (string.Equals(cookies[i].Name, "POESESSID", StringComparison.Ordinal) && !string.IsNullOrEmpty(cookies[i].Value))
                        {
                            string tok = cookies[i].Value;
                            _tradeClient.ClearCookiePurgePending();
                            _tradeClient.SetSessionCookie("POESESSID", tok); // memory only
                            if (!string.Equals(lastCapturedSession, tok, StringComparison.Ordinal))
                            {
                                lastCapturedSession = tok;
                                Dictionary<string, object> ev = new Dictionary<string, object>();
                                ev["type"] = "login_state_changed";
                                ev["official_logged_in"] = true;
                                ev["msg"] = "官网登录态已同步到查价通道（重启自动续期，绝不写入配置与日志）";
                                PostToUi(ev);
                            }
                            return true;
                        }
                    }
                    return false;
                });

            uint loginBrowserPid = 0;
            loginForm.Shown += async delegate(object s, EventArgs ev)
            {
                try
                {
                    CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions();
                    string pArgs = _settings.GetWebView2ProxyArguments();
                    if (!string.IsNullOrEmpty(pArgs)) opts.AdditionalBrowserArguments = pArgs;
                    CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _settings.GetWebView2UserDataFolder(), opts);
                    if (loginForm.IsDisposed || coordinator.IsClosing) return;
                    await wv.EnsureCoreWebView2Async(env);
                    if (loginForm.IsDisposed || coordinator.IsClosing)
                    {
                        uint pid = wv.CoreWebView2 != null ? wv.CoreWebView2.BrowserProcessId : 0;
                        try { wv.Dispose(); } catch { }
                        if (pid != 0) WebViewProcessReaper.ScheduleReap(pid, 600);
                        return;
                    }
                    loginBrowserPid = wv.CoreWebView2 != null ? wv.CoreWebView2.BrowserProcessId : 0;
                    if (loginBrowserPid != 0) WebViewProcessReaper.Register(loginBrowserPid);
                    wv.CoreWebView2.NavigationCompleted += async delegate(object ns, CoreWebView2NavigationCompletedEventArgs ne) { await coordinator.TriggerCaptureAsync(); };
                    wv.CoreWebView2.Navigate("https://www.pathofexile.com/trade2/search/poe2");
                    if (!loginForm.IsDisposed && !coordinator.IsClosing)
                    {
                        cookieTimer.Start();
                    }
                }
                catch (Exception ex)
                {
                    CrashLogger.Write("OpenOfficialLoginWindow", ex);
                }
            };
            cookieTimer.Tick += async delegate(object s, EventArgs ev) { await coordinator.TriggerCaptureAsync(); };
            loginForm.FormClosing += async delegate(object s, FormClosingEventArgs ev)
            {
                cookieTimer.Stop();
                bool isUserClose = ev.CloseReason == CloseReason.UserClosing || ev.CloseReason == CloseReason.None;
                if (coordinator.ShouldDeferClose(isUserClose))
                {
                    // Defer user-initiated close until in-flight (plus one fresh fallback if stale) GetCookiesAsync finishes so wv.Dispose() never cancels capture!
                    ev.Cancel = true;
                    try
                    {
                        await coordinator.CaptureBeforeCloseAsync(1500);
                    }
                    catch { }
                    if (!loginForm.IsDisposed)
                    {
                        loginForm.Close();
                    }
                }
            };
            loginForm.FormClosed += delegate(object s, FormClosedEventArgs ev)
            {
                if (ReferenceEquals(_loginForm, loginForm)) _loginForm = null;
                cookieTimer.Stop();
                cookieTimer.Dispose();
                if (loginBrowserPid != 0) WebViewProcessReaper.Unregister(loginBrowserPid);
                try { wv.Dispose(); } catch { }
                if (loginBrowserPid != 0) WebViewProcessReaper.ScheduleReap(loginBrowserPid, 600);
            };
            loginForm.Show(this);
        }

        private async Task<string> ExportDiagnosticsZipAsync()
        {
            string outDir = Path.Combine(_settings.CacheRoot, "diagnostics");
            Directory.CreateDirectory(outDir);
            string zipPath = Path.Combine(outDir, "poe2_helper_diag_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".zip");
            CliRunResult sc = await _cli.RunAsync(new List<string> { "--self-check" }, null, true);

            using (FileStream fs = new FileStream(zipPath, FileMode.Create))
            using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Create))
            {
                WriteZipText(zip, "self_check_ndjson.txt", CrashLogger.Sanitize(string.Join("\n", sc.NdjsonLines.ToArray())));
                // Desensitized config (strip custom proxy auth from custom_proxy, webview2_proxy_args & proxy_warning)
                Dictionary<string, object> safeCfg = BuildSettingsDto();
                string cp = _settings.CustomProxy ?? "";
                if (cp.Contains("@"))
                {
                    safeCfg["custom_proxy"] = "[REDACTED_AUTH_PROXY]";
                    safeCfg["webview2_proxy_args"] = CrashLogger.Sanitize(safeCfg.ContainsKey("webview2_proxy_args") && safeCfg["webview2_proxy_args"] != null ? safeCfg["webview2_proxy_args"].ToString() : "");
                    safeCfg["proxy_warning"] = CrashLogger.Sanitize(safeCfg.ContainsKey("proxy_warning") && safeCfg["proxy_warning"] != null ? safeCfg["proxy_warning"].ToString() : "");
                }
                JavaScriptSerializer ser = new JavaScriptSerializer();
                WriteZipText(zip, "config_redacted.json", CrashLogger.Sanitize(ser.Serialize(safeCfg)));
                WriteZipText(zip, "ocr_status.json", ser.Serialize(OcrHelper.ProbeStatusDto()));
                WriteZipText(zip, "runtime_info.txt",
                    "OS=" + Environment.OSVersion + "\n" +
                    "WorkingSetMB=" + (Process.GetCurrentProcess().WorkingSet64 / (1024.0 * 1024.0)).ToString("F2") + "\n" +
                    "DPI=" + DpiHelper.Mode + "\n" +
                    "DataDir=" + _settings.DataDir + "\n" +
                    "WindowMode=" + NativeMethods.DetectPoe2WindowMode());
                // Include the last 10 rolling desensitized crash logs (if any)
                string[] crashLogs = CrashLogger.ListCrashLogs();
                for (int i = 0; i < crashLogs.Length && i < 10; i++)
                {
                    try
                    {
                        WriteZipText(zip, "logs/" + Path.GetFileName(crashLogs[i]), File.ReadAllText(crashLogs[i], Encoding.UTF8));
                    }
                    catch { }
                }
            }
            return zipPath;
        }

        private static void WriteZipText(ZipArchive zip, string name, string text)
        {
            ZipArchiveEntry e = zip.CreateEntry(name);
            using (StreamWriter sw = new StreamWriter(e.Open(), new UTF8Encoding(false)))
            {
                sw.Write(text ?? "");
            }
        }

        private static string Sha256File(string path)
        {
            using (System.Security.Cryptography.SHA256 sha = System.Security.Cryptography.SHA256.Create())
            using (FileStream fs = File.OpenRead(path))
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private void SendReply(string reqId, bool ok, object data)
        {
            SendReply(reqId, ok, data, null);
        }

        private void SendReply(string reqId, bool ok, object data, CoreWebView2 replyTarget)
        {
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "reply";
            msg["req_id"] = reqId;
            msg["ok"] = ok;
            msg["data"] = data;
            CoreWebView2 target = replyTarget ?? (_webView != null ? _webView.CoreWebView2 : null);
            PostToCoreWebView(target, msg);
        }

        private static Dictionary<string, object> MakeError(string msg)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["error"] = msg;
            return d;
        }

        /// <summary>v3.2.2：open_browser_extensions 的 exe_path 仅允许 Program Files / Program Files (x86) / LocalAppData 下的三大 Chromium 浏览器。</summary>
        private static bool IsAllowedBrowserExe(string exe)
        {
            try
            {
                if (string.IsNullOrEmpty(exe)) return false;
                string full = Path.GetFullPath(exe);
                if (!File.Exists(full)) return false;
                string name = Path.GetFileName(full).ToLowerInvariant();
                if (name != "msedge.exe" && name != "chrome.exe" && name != "brave.exe") return false;
                string[] roots = new string[]
                {
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
                };
                for (int i = 0; i < roots.Length; i++)
                {
                    string root = roots[i];
                    if (string.IsNullOrEmpty(root)) continue;
                    string norm = Path.GetFullPath(root).TrimEnd('\\') + "\\";
                    if (full.StartsWith(norm, StringComparison.OrdinalIgnoreCase)) return true;
                }
                return false;
            }
            catch { return false; }
        }

        /// <summary>v3.2.2：浏览器扩展页地址白名单（chrome/edge/brave 内置页或 https）。</summary>
        private static bool IsAllowedBrowserUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return false;
            string u = url.Trim();
            return u.StartsWith("chrome://", StringComparison.OrdinalIgnoreCase)
                || u.StartsWith("edge://", StringComparison.OrdinalIgnoreCase)
                || u.StartsWith("brave://", StringComparison.OrdinalIgnoreCase)
                || u.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
        }
    }
}
