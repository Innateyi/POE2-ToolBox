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
    /// 独立交易密语队列悬浮窗（独立 WebView2/窗体 + 独立坐标 WhisperBarX/WhisperBarY）：
    /// 绝不顶掉查价悬浮窗；多条密语队列标签条、等待计时、仓库页与 (X,Y) 坐标定位、1-key-1-action 合规按钮。
    /// </summary>
    internal sealed class WhisperOverlayForm : Form
    {
        private readonly AppSettings _settings;
        private readonly SemaphoreSlim _gate = new SemaphoreSlim(1, 1);
        private WebView2 _webView;
        private uint _browserPid;
        private bool _webReady;
        private int _disposeEpoch;
        private bool _dragging;
        private bool _resizing;
        private Point _dragStartCursor;
        private Point _dragStartLocation;
        private Point _resizeStartCursor;
        private Size _resizeStartSize;
        private readonly System.Windows.Forms.Timer _idleTimer;
        private readonly System.Windows.Forms.Timer _saveDebounceTimer;
        private bool _pendingHiddenDispose;
        private DateTime _hiddenDisposeUtc = DateTime.MaxValue;
        private string _pendingJsonMessage;
        private bool _preWarmed;
        private int _lastWidth = 430;
        private int _lastHeight = 320;

        public bool IsWebViewAlive { get { return _webView != null; } }
        public bool WebViewReady { get { return _webReady; } }
        public uint WebViewBrowserPid { get { return _browserPid; } }

        public event Action<Dictionary<string, object>> WhisperActionRequested;
        public event Action<bool> WhisperVisibilityChanged;

        public WhisperOverlayForm(AppSettings settings)
        {
            _settings = settings;
            this.FormBorderStyle = FormBorderStyle.None;
            this.StartPosition = FormStartPosition.Manual;
            this.TopMost = true;
            this.ShowInTaskbar = false;
            this.BackColor = ThemeSurface.DarkBgColor; // P2-5：统一防闪屏暗色 #090c12（与 ThemeSurface 对齐）
            this.Size = new Size(430, 320);
            this.KeyPreview = true;

            _idleTimer = new System.Windows.Forms.Timer();
            _idleTimer.Interval = 120;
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
                return cp;
            }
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
                m.Result = new IntPtr(NativeMethods.MA_NOACTIVATE);
                return;
            }
            if (m.Msg == NativeMethods.WM_KEYDOWN && m.WParam.ToInt32() == NativeMethods.VK_ESCAPE)
            {
                // P0-11：ESC 仅关闭查价窗 OverlayForm，绝不误关正在进行的交易密语队列（密语条只通过关闭/折叠按钮隐藏）
                return;
            }
            base.WndProc(ref m);
        }

        private Rectangle ResolveWhisperBounds()
        {
            Rectangle primary = Screen.PrimaryScreen.WorkingArea;
            int dipW = _settings.WhisperBarWidth >= 280 ? _settings.WhisperBarWidth : 430;
            int dipH = _settings.WhisperBarHeight >= 180 ? _settings.WhisperBarHeight : 320;
            // P2-3：哨兵统一为 int.MinValue，精确 -1 是合法副屏负坐标；尺寸按 96-DPI 逻辑 DIP 持久化，显示时按所在屏 DPI 换算
            if (_settings.WhisperBarX != int.MinValue && _settings.WhisperBarY != int.MinValue && _settings.WhisperBarX > -32000 && _settings.WhisperBarY > -32000)
            {
                Point saved = new Point(_settings.WhisperBarX, _settings.WhisperBarY);
                Rectangle mon = Screen.FromPoint(saved).WorkingArea;
                int savedDpi = DpiHelper.GetDpiForPoint(saved);
                Size spx = OverlayGeometry.DipToPx(dipW, dipH, savedDpi);
                int sw = spx.Width;
                int sh = spx.Height;
                if (sw > mon.Width - 8) sw = Math.Max(280, mon.Width - 8);
                if (sh > mon.Height - 8) sh = Math.Max(160, mon.Height - 8);
                int x = saved.X;
                int y = saved.Y;
                AppSettings.ClampToWorkingArea(ref x, ref y, sw, sh, mon.Left, mon.Top, mon.Right, mon.Bottom);
                return new Rectangle(x, y, sw, sh);
            }
            int primaryDpi = DpiHelper.GetDpiForPoint(new Point(primary.Left + 24, primary.Top + 24));
            Size ppx = OverlayGeometry.DipToPx(dipW, dipH, primaryDpi);
            int w = ppx.Width;
            int h = ppx.Height;
            if (w > primary.Width - 8) w = Math.Max(280, primary.Width - 8);
            if (h > primary.Height - 8) h = Math.Max(160, primary.Height - 8);
            int dx = Math.Max(primary.Left + 12, Math.Min(primary.Right - w - 12, primary.Left + 18));
            int dy = Math.Max(primary.Top + 12, Math.Min(primary.Bottom - h - 12, primary.Top + 18));
            return new Rectangle(dx, dy, w, h);
        }

        private void SaveBoundsToSettings()
        {
            if (_settings == null || this.IsDisposed) return;
            try
            {
                Point center = new Point(this.Left + this.Width / 2, this.Top + this.Height / 2);
                int dpi = DpiHelper.GetDpiForPoint(center);
                Size dip = OverlayGeometry.PxToDip(this.Width, this.Height, dpi);
                _settings.WhisperBarX = this.Left;
                _settings.WhisperBarY = this.Top;
                if (this.Width >= 240) _settings.WhisperBarWidth = Math.Max(280, dip.Width);
                if (this.Height >= 140) _settings.WhisperBarHeight = Math.Max(180, dip.Height);
                _settings.Save();
            }
            catch { }
        }

        private void ScheduleSaveBounds()
        {
            if (_saveDebounceTimer == null) return;
            _saveDebounceTimer.Stop();
            _saveDebounceTimer.Start();
        }

        public async Task ShowQueueAsync(List<Dictionary<string, object>> queue, Dictionary<string, object> state)
        {
            _pendingHiddenDispose = false;
            _hiddenDisposeUtc = DateTime.MaxValue;
            if (!this.Visible)
            {
                Rectangle r = ResolveWhisperBounds();
                this.Bounds = r;
                _lastWidth = r.Width;
                _lastHeight = r.Height;
                SetNoActivateStyle(true);
                this.Show();
                if (WhisperVisibilityChanged != null)
                {
                    try { WhisperVisibilityChanged(true); } catch { }
                }
            }
            _idleTimer.Start();

            Dictionary<string, object> msg = BuildQueueMessage(queue, state);
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 8 * 1024 * 1024;
            string json = ser.Serialize(msg);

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

        public void PushQueue(List<Dictionary<string, object>> queue, Dictionary<string, object> state)
        {
            Dictionary<string, object> msg = BuildQueueMessage(queue, state);
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 8 * 1024 * 1024;
            string json = ser.Serialize(msg);
            if (_webReady && _webView != null && _webView.CoreWebView2 != null)
            {
                try { _webView.CoreWebView2.PostWebMessageAsJson(json); } catch { }
            }
            else
            {
                _pendingJsonMessage = json;
            }
        }

        private static Dictionary<string, object> BuildQueueMessage(List<Dictionary<string, object>> queue, Dictionary<string, object> state)
        {
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "whisper_queue";
            msg["items"] = queue != null ? queue : new List<Dictionary<string, object>>();
            msg["state"] = state != null ? state : new Dictionary<string, object>();
            return msg;
        }

        public void PushToast(string message)
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                Dictionary<string, object> msg = new Dictionary<string, object>();
                msg["type"] = "toast";
                msg["message"] = message ?? "";
                JavaScriptSerializer ser = new JavaScriptSerializer();
                _webView.CoreWebView2.PostWebMessageAsJson(ser.Serialize(msg));
            }
            catch { }
        }

        public Task PreWarmAsync()
        {
            return EnsureWebViewAsync();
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
                if (_webView != null) DisposeWebViewNow();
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
                    SafeDispose(wv); wv = null;
                    return;
                }
                await wv.EnsureCoreWebView2Async(env);
                createdPid = wv.CoreWebView2 != null ? wv.CoreWebView2.BrowserProcessId : 0;
                if (epoch != _disposeEpoch || this.IsDisposed)
                {
                    SafeDispose(wv); wv = null;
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

                TaskCompletionSource<bool> tcs = new TaskCompletionSource<bool>();
                CoreWebView2 coreRef = wv.CoreWebView2;
                coreRef.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
                {
                    if (epoch != _disposeEpoch || this.IsDisposed) return;
                    _webReady = args.IsSuccess;
                    _preWarmed = args.IsSuccess;
                    tcs.TrySetResult(args.IsSuccess);
                    if (_webReady && !string.IsNullOrEmpty(_pendingJsonMessage) && coreRef != null)
                    {
                        try
                        {
                            coreRef.PostWebMessageAsJson(_pendingJsonMessage);
                            _pendingJsonMessage = null;
                        }
                        catch { }
                    }
                };
                coreRef.Navigate("https://overlay.poe2helper.local/whisper.html");
                await Task.WhenAny(tcs.Task, Task.Delay(5000));
                if (epoch != _disposeEpoch || this.IsDisposed)
                {
                    if (_webView == wv) _webView = null;
                    if (_browserPid == createdPid) _browserPid = 0;
                    if (createdPid != 0) WebViewProcessReaper.Unregister(createdPid);
                    registeredPid = false;
                    SafeDispose(wv); wv = null;
                    if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
                    return;
                }
                wv = null;
                if (_webReady && !string.IsNullOrEmpty(_pendingJsonMessage) && _webView != null && _webView.CoreWebView2 != null)
                {
                    try
                    {
                        _webView.CoreWebView2.PostWebMessageAsJson(_pendingJsonMessage);
                        _pendingJsonMessage = null;
                    }
                    catch { }
                }
            }
            catch (Exception ex)
            {
                CrashLogger.Write("WhisperOverlayForm.EnsureWebViewAsync", ex);
                if (wv != null && _webView == wv) _webView = null;
                if (registeredPid && createdPid != 0)
                {
                    if (_browserPid == createdPid) _browserPid = 0;
                    WebViewProcessReaper.Unregister(createdPid);
                }
                if (wv != null) SafeDispose(wv);
                if (createdPid != 0) WebViewProcessReaper.ScheduleReap(createdPid, 600);
            }
            finally
            {
                try { _gate.Release(); } catch { }
            }
        }

        private void SafeDispose(WebView2 wv)
        {
            if (wv == null) return;
            try
            {
                if (this.Controls.Contains(wv)) this.Controls.Remove(wv);
                wv.Dispose();
            }
            catch { }
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 4 * 1024 * 1024;
                Dictionary<string, object> msg = ser.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (msg == null) return;
                string act = msg.ContainsKey("action") && msg["action"] != null ? msg["action"].ToString() : "";
                if (act == "whisper_close")
                {
                    HideAndScheduleDispose();
                    return;
                }
                if (act == "whisper_drag_start")
                {
                    _dragging = true;
                    _dragStartCursor = Cursor.Position;
                    _dragStartLocation = this.Location;
                    return;
                }
                if (act == "whisper_drag_move")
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
                if (act == "whisper_drag_end")
                {
                    _dragging = false;
                    ScheduleSaveBounds();
                    return;
                }
                if (act == "whisper_resize_start")
                {
                    _resizing = true;
                    _resizeStartCursor = Cursor.Position;
                    _resizeStartSize = this.Size;
                    return;
                }
                if (act == "whisper_resize_move")
                {
                    if (_resizing)
                    {
                        int nxw = _resizeStartSize.Width + (Cursor.Position.X - _resizeStartCursor.X);
                        int nxh = _resizeStartSize.Height + (Cursor.Position.Y - _resizeStartCursor.Y);
                        Rectangle wa = Screen.FromRectangle(this.Bounds).WorkingArea;
                        Point center = new Point(this.Left + this.Width / 2, this.Top + this.Height / 2);
                        int dpi = DpiHelper.GetDpiForPoint(center);
                        Size minPx = OverlayGeometry.DipToPx(280, 180, dpi);
                        if (nxw < minPx.Width) nxw = minPx.Width;
                        if (nxh < minPx.Height) nxh = minPx.Height;
                        if (nxw > wa.Width) nxw = wa.Width;
                        if (nxh > wa.Height) nxh = wa.Height;
                        this.Size = new Size(nxw, nxh);
                    }
                    return;
                }
                if (act == "whisper_resize_end")
                {
                    _resizing = false;
                    ScheduleSaveBounds();
                    return;
                }
                if (WhisperActionRequested != null)
                {
                    WhisperActionRequested(msg);
                }
            }
            catch { }
        }

        public void HandleGlobalMouseDown(int screenX, int screenY)
        {
            // P0-11：严禁在点击外部（POE2 窗口）时自动隐藏密语条！
            // 密语条只通过关闭按钮、收起/折叠按钮或清空队列隐藏。
        }

        public void HandleEscapePressed()
        {
            // P0-11：ESC 绝不关闭密语条（避免交易密语队列被误关）
        }

        private void OnIdleTick(object sender, EventArgs e)
        {
            if (!this.Visible)
            {
                if (_pendingHiddenDispose && DateTime.UtcNow >= _hiddenDisposeUtc)
                {
                    _pendingHiddenDispose = false;
                    _hiddenDisposeUtc = DateTime.MaxValue;
                    _idleTimer.Stop();
                    if (NativeMethods.IsPoe2Running()) return;
                    DisposeWebViewNow();
                    NativeMethods.TrimWorkingSet();
                }
                return;
            }
            bool down = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_LBUTTON) & 0x8000) != 0;
            if (!down && (_dragging || _resizing))
            {
                _dragging = false;
                _resizing = false;
                ScheduleSaveBounds();
            }
        }

        private void HideCore()
        {
            _dragging = false;
            _resizing = false;
            SetNoActivateStyle(true);
            this.Hide();
            if (WhisperVisibilityChanged != null)
            {
                try { WhisperVisibilityChanged(false); } catch { }
            }
        }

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

        public void ReleaseForTray()
        {
            _pendingHiddenDispose = false;
            _hiddenDisposeUtc = DateTime.MaxValue;
            // P0-11：走 HideCore() 触发 WhisperVisibilityChanged(false)
            if (this.Visible) HideCore();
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
            if (wv != null) SafeDispose(wv);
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