using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Poe2AllInOne
{
    /// <summary>
    /// Transparent non-activating WebView2 overlay (M2.0 spike validated):
    /// - DwmExtendFrameIntoClientArea(-1,-1,-1,-1) + WS_EX_NOACTIVATE + WS_EX_TOPMOST
    /// - Explicitly clears WS_EX_LAYERED on host window; uses WebView2.DefaultBackgroundColor = Transparent
    /// - Auto-disposes WebView2 after configured idle seconds so standby memory stays tiny.
    /// </summary>
    internal sealed class OverlayForm : Form
    {
        private readonly AppSettings _settings;
        private WebView2 _webView;
        private bool _webReady;
        private readonly Timer _idleTimer;
        private DateTime _lastActivityUtc = DateTime.UtcNow;
        private string _pendingJsonMessage;

        public event Action<Dictionary<string, object>> OverlayActionRequested;

        public OverlayForm(AppSettings settings)
        {
            _settings = settings;
            this.FormBorderStyle = FormBorderStyle.None;
            this.StartPosition = FormStartPosition.Manual;
            this.TopMost = true;
            this.ShowInTaskbar = false;
            this.BackColor = Color.Black;
            this.Size = new Size(480, 620);

            _idleTimer = new Timer();
            _idleTimer.Interval = 5000;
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

        public async Task ShowOverlayPayloadAsync(string mode, Dictionary<string, object> payload, Point? anchor)
        {
            _lastActivityUtc = DateTime.UtcNow;
            Rectangle wa = Screen.FromPoint(Cursor.Position).WorkingArea;
            int w = (int)(480 * Math.Max(0.75, Math.Min(1.5, _settings.OverlayScale)));
            int h = mode == "whisper_bar" ? 180 : (int)(620 * Math.Max(0.75, Math.Min(1.5, _settings.OverlayScale)));
            this.Size = new Size(w, h);

            if (mode == "whisper_bar")
            {
                this.Location = new Point(wa.Left + 18, wa.Top + 18);
            }
            else if (anchor.HasValue)
            {
                int x = Math.Min(wa.Right - w - 12, Math.Max(wa.Left + 12, anchor.Value.X + 16));
                int y = Math.Min(wa.Bottom - h - 12, Math.Max(wa.Top + 12, anchor.Value.Y - 40));
                this.Location = new Point(x, y);
            }
            else
            {
                this.Location = new Point(wa.Right - w - 24, wa.Top + 60);
            }

            Dictionary<string, object> env = new Dictionary<string, object>();
            env["type"] = "overlay_render";
            env["mode"] = mode;
            env["theme"] = _settings.ResolveEffectiveTheme();
            env["opacity"] = _settings.OverlayOpacity;
            env["payload"] = payload;
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 16 * 1024 * 1024;
            string json = ser.Serialize(env);

            if (!this.Visible) this.Show();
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

        private async Task EnsureWebViewAsync()
        {
            if (_webView != null && _webReady) return;
            DisposeWebViewNow();

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.Transparent;
            this.Controls.Add(_webView);

            CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions();
            string pArgs = _settings.GetWebView2ProxyArguments();
            if (!string.IsNullOrEmpty(pArgs)) opts.AdditionalBrowserArguments = pArgs;

            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _settings.GetWebView2UserDataFolder(), opts);
            await _webView.EnsureCoreWebView2Async(env);

            string webDir = Path.Combine(_settings.RepoRoot, "client", "web");
            _webView.CoreWebView2.SetVirtualHostNameToFolderMapping("overlay.poe2helper.local", webDir, CoreWebView2HostResourceAccessKind.Allow);
            _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
            _webView.CoreWebView2.WebMessageReceived += OnWebMessage;

            TaskCompletionSource<bool> tcs = new TaskCompletionSource<bool>();
            _webView.CoreWebView2.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
            {
                _webReady = args.IsSuccess;
                tcs.TrySetResult(args.IsSuccess);
            };
            _webView.CoreWebView2.Navigate("https://overlay.poe2helper.local/overlay.html");
            await Task.WhenAny(tcs.Task, Task.Delay(5000));

            if (_webReady && !string.IsNullOrEmpty(_pendingJsonMessage))
            {
                _webView.CoreWebView2.PostWebMessageAsJson(_pendingJsonMessage);
                _pendingJsonMessage = null;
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
                if (OverlayActionRequested != null)
                {
                    OverlayActionRequested(msg);
                }
            }
            catch
            {
            }
        }

        private void OnIdleTick(object sender, EventArgs e)
        {
            int limit = Math.Max(10, _settings.OverlayIdleDisposeSec);
            if ((DateTime.UtcNow - _lastActivityUtc).TotalSeconds >= limit)
            {
                HideAndDisposeNow();
            }
        }

        public void HideAndScheduleDispose()
        {
            this.Hide();
            _lastActivityUtc = DateTime.UtcNow.AddSeconds(-Math.Max(5, _settings.OverlayIdleDisposeSec - 3));
        }

        public void HideAndDisposeNow()
        {
            _idleTimer.Stop();
            this.Hide();
            DisposeWebViewNow();
            NativeMethods.TrimWorkingSet();
        }

        public void DisposeWebViewNow()
        {
            _webReady = false;
            if (_webView != null)
            {
                try
                {
                    this.Controls.Remove(_webView);
                    _webView.Dispose();
                }
                catch { }
                _webView = null;
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _idleTimer.Dispose();
                DisposeWebViewNow();
            }
            base.Dispose(disposing);
        }
    }
}
