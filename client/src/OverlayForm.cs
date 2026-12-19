using System;
using System.Collections.Generic;
using System.Drawing;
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
    /// Transparent non-activating WebView2 overlay:
    /// - ShowWithoutActivation + WS_EX_NOACTIVATE (no WS_EX_LAYERED) so first popup never steals PoE2 focus.
    /// - WM_MOUSEACTIVATE activates only when the pointer is over an interactive control (reported by the page).
    /// - Supports title-bar dragging, pin-to-lock (disables auto-hide), ESC / outside-click dismissal, idle dispose.
    /// - SemaphoreSlim(1,1) + epoch guard serialize init/dispose so rapid hotkey spam never races or throws.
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
        private bool _mouseDownOutside;
        private bool _dragging;
        private Point _dragStartCursor;
        private Point _dragStartLocation;
        private readonly System.Windows.Forms.Timer _idleTimer;
        private DateTime _lastActivityUtc = DateTime.UtcNow;
        private bool _pendingHiddenDispose;
        private DateTime _hiddenDisposeUtc = DateTime.MaxValue;
        private string _pendingJsonMessage;

        public bool IsPinned { get { return _pinned; } }
        public bool IsInteractive { get { return _interactive; } }
        public bool IsWebViewAlive { get { return _webView != null; } }
        public uint WebViewBrowserPid { get { return _browserPid; } }

        public event Action<Dictionary<string, object>> OverlayActionRequested;
        public event Action<bool> LoginStateSynced;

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
            this.BackColor = Color.Black;
            this.Size = new Size(480, 620);
            this.KeyPreview = true;

            _idleTimer = new System.Windows.Forms.Timer();
            _idleTimer.Interval = 400;
            _idleTimer.Tick += OnIdleTick;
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
                HideAndDisposeNow();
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

            if (!preserveLocation || !this.Visible)
            {
                Point refPoint = anchor.HasValue ? anchor.Value : Cursor.Position;
                Rectangle wa = Screen.FromPoint(refPoint).WorkingArea;
                int dpi = DpiHelper.GetDpiForPoint(refPoint);
                Rectangle targetBounds = OverlayGeometry.ComputeBounds(wa, _settings.OverlayScale, dpi, mode, anchor);
                this.Bounds = targetBounds;
            }

            Dictionary<string, object> env = new Dictionary<string, object>();
            env["type"] = "overlay_render";
            env["mode"] = mode;
            env["theme"] = _settings.ResolveEffectiveTheme();
            env["opacity"] = _settings.OverlayOpacity;
            env["pinned"] = _pinned;
            env["payload"] = payload;
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 16 * 1024 * 1024;
            string json = ser.Serialize(env);

            if (!this.Visible)
            {
                _interactive = false;
                SetNoActivateStyle(true);
                this.Show();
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
                _webView.CoreWebView2.PostWebMessageAsJson(json);
            }
            else
            {
                _pendingJsonMessage = json;
            }
        }

        public void RefreshTheme()
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                Dictionary<string, object> msg = new Dictionary<string, object>();
                msg["type"] = "theme_changed";
                msg["theme"] = _settings.ResolveEffectiveTheme();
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
            _lastActivityUtc = DateTime.UtcNow;
        }

        private async Task EnsureWebViewAsync()
        {
            await _gate.WaitAsync();
            WebView2 wv = null;
            uint createdPid = 0;
            bool registeredPid = false;
            try
            {
                if (_webView != null && _webReady) return;
                if (this.IsDisposed) return;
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
                wv.CoreWebView2.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
                {
                    if (epoch != _disposeEpoch || this.IsDisposed) return;
                    _webReady = args.IsSuccess;
                    tcs.TrySetResult(args.IsSuccess);
                    if (_webReady && !string.IsNullOrEmpty(_pendingJsonMessage) && wv.CoreWebView2 != null)
                    {
                        try
                        {
                            wv.CoreWebView2.PostWebMessageAsJson(_pendingJsonMessage);
                            _pendingJsonMessage = null;
                        }
                        catch { }
                    }
                };
                wv.CoreWebView2.Navigate("https://overlay.poe2helper.local/overlay.html");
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

                if (_webReady && !string.IsNullOrEmpty(_pendingJsonMessage) && _webView != null && _webView.CoreWebView2 != null)
                {
                    _webView.CoreWebView2.PostWebMessageAsJson(_pendingJsonMessage);
                    _pendingJsonMessage = null;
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
                        SetNoActivateStyle(!_interactive);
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
                        DisposeWebViewNow();
                        NativeMethods.TrimWorkingSet();
                    }
                    return;
                }
                _idleTimer.Stop();
                return;
            }

            // Outside click detection (works even though the overlay never activates itself)
            bool down = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_LBUTTON) & 0x8000) != 0;
            if (!down && _dragging)
            {
                _dragging = false;
            }
            if (down)
            {
                if (!Bounds.Contains(Cursor.Position)) _mouseDownOutside = true;
            }
            else if (_mouseDownOutside)
            {
                _mouseDownOutside = false;
                if (!_pinned && !Bounds.Contains(Cursor.Position) && !_dragging)
                {
                    HideAndScheduleDispose();
                    return;
                }
            }

            if (_pinned || _dragging) return;
            int limit = Math.Max(10, _settings.OverlayIdleDisposeSec);
            if ((DateTime.UtcNow - _lastActivityUtc).TotalSeconds >= limit)
            {
                HideAndDisposeNow();
            }
        }

        public void HideAndScheduleDispose()
        {
            _dragging = false;
            _interactive = false;
            SetNoActivateStyle(true);
            this.Hide();
            _pinned = false;
            _pendingHiddenDispose = true;
            _hiddenDisposeUtc = DateTime.UtcNow.AddSeconds(3);
            if (!_idleTimer.Enabled) _idleTimer.Start();
        }

        public void HideAndDisposeNow()
        {
            _dragging = false;
            _interactive = false;
            SetNoActivateStyle(true);
            _pendingHiddenDispose = false;
            _hiddenDisposeUtc = DateTime.MaxValue;
            _idleTimer.Stop();
            this.Hide();
            _pinned = false;
            DisposeWebViewNow();
            NativeMethods.TrimWorkingSet();
        }

        public void DisposeWebViewNow()
        {
            _disposeEpoch++;
            _webReady = false;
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
                DisposeWebViewNow();
                try { _gate.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }
}