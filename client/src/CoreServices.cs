using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace Poe2AllInOne
{
    /// <summary>
    /// Ensures WebView2 browser processes really exit shortly after their last controller is disposed,
    /// while never killing a browser process that is still shared by another live WebView2 controller.
    /// </summary>
    internal static class WebViewProcessReaper
    {
        private static readonly object _lock = new object();
        private static readonly System.Collections.Generic.Dictionary<uint, int> _active = new System.Collections.Generic.Dictionary<uint, int>();

        public static void Register(uint pid)
        {
            if (pid == 0) return;
            lock (_lock)
            {
                int n;
                _active.TryGetValue(pid, out n);
                _active[pid] = n + 1;
            }
        }

        public static void Unregister(uint pid)
        {
            if (pid == 0) return;
            lock (_lock)
            {
                int n;
                if (_active.TryGetValue(pid, out n))
                {
                    if (n <= 1) _active.Remove(pid);
                    else _active[pid] = n - 1;
                }
            }
        }

        public static bool IsActive(uint pid)
        {
            lock (_lock)
            {
                return _active.ContainsKey(pid);
            }
        }

        public static void ScheduleReap(uint pid, int graceMs)
        {
            if (pid == 0) return;
            Task.Run(async delegate
            {
                try
                {
                    await Task.Delay(graceMs);
                }
                catch { return; }
                ForceKillIfOrphaned(pid);
            });
        }

        public static void ForceKillIfOrphaned(uint pid)
        {
            if (pid == 0 || IsActive(pid)) return;
            try
            {
                using (Process p = Process.GetProcessById((int)pid))
                {
                    if (p.HasExited) return;
                    if (!string.Equals(p.ProcessName, "msedgewebview2", StringComparison.OrdinalIgnoreCase)) return;
                    try
                    {
                        ProcessStartInfo psi = new ProcessStartInfo("taskkill", "/PID " + pid + " /T /F");
                        psi.UseShellExecute = false;
                        psi.CreateNoWindow = true;
                        psi.RedirectStandardOutput = true;
                        psi.RedirectStandardError = true;
                        using (Process tk = Process.Start(psi))
                        {
                            if (tk != null) tk.WaitForExit(2000);
                        }
                    }
                    catch { }
                    try
                    {
                        if (!p.HasExited) p.Kill();
                    }
                    catch { }
                }
            }
            catch { }
        }
    }

    /// <summary>
    /// Per-Monitor V2 DPI awareness bootstrap. Must run before any window is created.
    /// </summary>
    internal static class DpiHelper
    {
        public const int DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4;
        public const int DPI_AWARENESS_PER_MONITOR_AWARE = 2;

        [DllImport("user32.dll")]
        private static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern IntPtr GetThreadDpiAwarenessContext();

        [DllImport("user32.dll")]
        private static extern int GetAwarenessFromDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromPoint(NativeMethods.POINT pt, uint dwFlags);

        [DllImport("shcore.dll")]
        private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

        private const uint MONITOR_DEFAULTTONEAREST = 2;
        private const int MDT_EFFECTIVE_DPI = 0;

        public static int GetDpiForPoint(System.Drawing.Point pt)
        {
            try
            {
                NativeMethods.POINT npt = new NativeMethods.POINT();
                npt.X = pt.X;
                npt.Y = pt.Y;
                IntPtr hMon = MonitorFromPoint(npt, MONITOR_DEFAULTTONEAREST);
                if (hMon != IntPtr.Zero)
                {
                    uint dx, dy;
                    if (GetDpiForMonitor(hMon, MDT_EFFECTIVE_DPI, out dx, out dy) == 0 && dx >= 96 && dx <= 384)
                    {
                        return (int)dx;
                    }
                }
            }
            catch
            {
            }
            return 96;
        }

        private static bool _enabled;
        private static string _mode = "uninitialized";

        public static string Mode
        {
            get { return _mode; }
        }

        public static void EnablePerMonitorV2()
        {
            if (_enabled) return;
            _enabled = true;
            try
            {
                // Windows 10 1703+ : DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 (-4)
                if (SetProcessDpiAwarenessContext(new IntPtr(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) != IntPtr.Zero)
                {
                    _mode = "per_monitor_v2";
                    return;
                }
            }
            catch
            {
            }
            try
            {
                if (SetProcessDPIAware())
                {
                    _mode = "system_aware_fallback";
                    return;
                }
            }
            catch
            {
            }
            _mode = "fallback_noop";
        }

        public static string QueryCurrentAwareness()
        {
            try
            {
                IntPtr ctx = GetThreadDpiAwarenessContext();
                int awareness = GetAwarenessFromDpiAwarenessContext(ctx);
                if (awareness == DPI_AWARENESS_PER_MONITOR_AWARE) return "per_monitor";
                if (awareness == 1) return "system_aware";
                if (awareness == 0) return "unaware";
                return "awareness_" + awareness;
            }
            catch
            {
                return "unknown";
            }
        }
    }

    /// <summary>
    /// Proxy normalization helpers. .NET Framework 4.8 WebProxy does NOT understand socks5:// URIs,
    /// so SOCKS schemes are never passed into new WebProxy(); a clear actionable warning is emitted instead.
    /// </summary>
    internal static class ProxyUtil
    {
        public static bool IsSocksProxy(string proxyUri)
        {
            if (string.IsNullOrEmpty(proxyUri)) return false;
            string s = proxyUri.Trim().ToLowerInvariant();
            return s.StartsWith("socks5://") || s.StartsWith("socks5h://") || s.StartsWith("socks://") || s.StartsWith("socks4://") || s.StartsWith("socks4a://");
        }

        public static bool IsHttpProxyUri(string proxyUri)
        {
            if (string.IsNullOrEmpty(proxyUri)) return false;
            string s = proxyUri.Trim().ToLowerInvariant();
            return s.StartsWith("http://") || s.StartsWith("https://");
        }

        /// <summary>
        /// Returns the HTTP proxy URI that is safe for .NET WebProxy, or empty when none applies.
        /// Also outputs a human-readable warning when a SOCKS5 proxy cannot be used by .NET Framework.
        /// </summary>
        public static string ResolveDotNetHttpProxy(string mode, string customProxy, out string warning)
        {
            warning = "";
            string m = (mode ?? "system").Trim().ToLowerInvariant();
            if (m == "direct") return "";
            if (m == "custom" && !string.IsNullOrEmpty(customProxy))
            {
                string cp = customProxy.Trim();
                if (IsSocksProxy(cp))
                {
                    warning = "检测到 SOCKS5 代理（" + cp + "）：.NET Framework 直连查价通道不支持 SOCKS5，已跳过该代理以避免崩溃。请在本机代理软件中开启 HTTP 端口（如 http://127.0.0.1:7890）后填入设置，或改用 HTTP 代理；内置登录页（WebView2）仍可直接使用该 SOCKS5 代理。";
                    return "";
                }
                if (IsHttpProxyUri(cp))
                {
                    if (!cp.EndsWith("/", StringComparison.Ordinal)) cp += "/";
                    return cp;
                }
                warning = "自定义代理格式无法识别（" + cp + "），请使用 http://127.0.0.1:端口 形式；已回退系统代理。";
                return "";
            }
            return "";
        }

        /// <summary>
        /// Builds a .NET Framework WebProxy from an http(s):// URI and explicitly transfers any
        /// embedded user:pass credentials to WebProxy.Credentials (.NET 4.8 WebProxy(Uri) ignores UserInfo).
        /// </summary>
        public static WebProxy CreateWebProxy(string proxyUri)
        {
            Uri u = new Uri(proxyUri);
            UriBuilder clean = new UriBuilder(u.Scheme, u.Host, u.Port);
            WebProxy wp = new WebProxy(clean.Uri);
            if (!string.IsNullOrEmpty(u.UserInfo))
            {
                int colon = u.UserInfo.IndexOf(':');
                string user = colon >= 0 ? Uri.UnescapeDataString(u.UserInfo.Substring(0, colon)) : Uri.UnescapeDataString(u.UserInfo);
                string pass = colon >= 0 ? Uri.UnescapeDataString(u.UserInfo.Substring(colon + 1)) : "";
                wp.Credentials = new NetworkCredential(user, pass);
            }
            return wp;
        }
    }

    /// <summary>
    /// Coordinates periodic and on-close POESESSID cookie captures for the official WebView2 login form:
    /// - Coalesces concurrent triggers onto the single in-flight Task&lt;bool&gt; (no overlapping GetCookiesAsync calls).
    /// - On user-initiated FormClosing, awaits any in-flight capture; if an older in-flight capture returned false
    ///   (e.g., started before redirect committed the cookie), runs ONE fresh final capture within remaining budget.
    /// - Never cancels owner/app-exit shutdown (only user-initiated close defers).
    /// </summary>
    internal sealed class LoginCaptureCoordinator
    {
        private readonly Func<bool> _canCapture;
        private readonly Func<Task<bool>> _captureOnce;
        private Task<bool> _activeCapture;
        private int _captureSeq;
        private bool _closing;

        public LoginCaptureCoordinator(Func<bool> canCapture, Func<Task<bool>> captureOnce)
        {
            _canCapture = canCapture;
            _captureOnce = captureOnce;
        }

        public bool IsClosing { get { return _closing; } }
        public bool HasInFlight { get { return _activeCapture != null && !_activeCapture.IsCompleted; } }

        public Task<bool> TriggerCaptureAsync()
        {
            if (_activeCapture != null && !_activeCapture.IsCompleted) return _activeCapture;
            if (_closing) return Task.FromResult(false);
            if (_canCapture != null && !_canCapture()) return Task.FromResult(false);
            return StartCaptureInternal();
        }

        public bool ShouldDeferClose(bool isUserClosing)
        {
            if (_closing) return false;
            _closing = true;
            if (!isUserClosing) return false;
            return HasInFlight || (_canCapture != null && _canCapture());
        }

        public async Task<bool> CaptureBeforeCloseAsync(int timeoutMs)
        {
            _closing = true;
            int budget = timeoutMs > 0 ? timeoutMs : 1500;
            Stopwatch sw = Stopwatch.StartNew();

            bool attachedToInFlight = _activeCapture != null && !_activeCapture.IsCompleted;
            Task<bool> first = attachedToInFlight
                ? _activeCapture
                : ((_canCapture == null || _canCapture()) ? StartCaptureInternal() : Task.FromResult(false));

            Task winner = await Task.WhenAny(first, Task.Delay(budget));
            if (winner != first)
            {
                return false;
            }

            bool got = false;
            try { got = await first; } catch { got = false; }
            if (got) return true;

            if (attachedToInFlight && (_canCapture == null || _canCapture()))
            {
                int remaining = budget - (int)sw.ElapsedMilliseconds;
                if (remaining >= 50)
                {
                    Task<bool> second = StartCaptureInternal();
                    Task winner2 = await Task.WhenAny(second, Task.Delay(remaining));
                    if (winner2 == second)
                    {
                        try { got = await second; } catch { got = false; }
                    }
                }
            }
            return got;
        }

        private Task<bool> StartCaptureInternal()
        {
            int seq = ++_captureSeq;
            Task<bool> t = RunTrackedAsync(seq);
            if (!t.IsCompleted) _activeCapture = t;
            return t;
        }

        private async Task<bool> RunTrackedAsync(int seq)
        {
            try
            {
                if (_canCapture != null && !_canCapture()) return false;
                return await _captureOnce();
            }
            catch
            {
                return false;
            }
            finally
            {
                if (_captureSeq == seq)
                {
                    _activeCapture = null;
                }
            }
        }
    }

    /// <summary>
    /// Desensitized rolling crash log writer: keeps at most 10 files (crash.log + crash.1.log .. crash.9.log).
    /// </summary>
    internal static class CrashLogger
    {
        public const int MaxFiles = 10;
        private static readonly object _sync = new object();
        private static string _logDir;

        public static string LogDir
        {
            get { return _logDir ?? ""; }
        }

        public static void Initialize(string dataDir)
        {
            try
            {
                _logDir = Path.Combine(dataDir, "logs");
                Directory.CreateDirectory(_logDir);
            }
            catch
            {
                _logDir = null;
            }
        }

        public static string Sanitize(string text)
        {
            if (string.IsNullOrEmpty(text)) return "";
            string s = Regex.Replace(text, @"(?i)(POESESSID\s*[=:]\s*)[^;\s,&""]+", "$1[REDACTED]");
            s = Regex.Replace(s, @"(?i)(://[^:/@\s]+:)[^@\s/]+@", "$1[REDACTED]@");
            s = Regex.Replace(s, @"(?i)(password\s*[=:]\s*)[^\s,;]+", "$1[REDACTED]");
            return s;
        }

        public static void Write(string source, Exception ex)
        {
            try
            {
                if (string.IsNullOrEmpty(_logDir)) return;
                StringBuilder sb = new StringBuilder();
                sb.AppendLine("==== " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " [" + (source ?? "unknown") + "] ====");
                sb.AppendLine(Sanitize(ex != null ? ex.ToString() : "(null exception)"));
                sb.AppendLine();
                lock (_sync)
                {
                    Directory.CreateDirectory(_logDir);
                    string main = Path.Combine(_logDir, "crash.log");
                    if (File.Exists(main))
                    {
                        string oldest = Path.Combine(_logDir, "crash." + (MaxFiles - 1) + ".log");
                        if (File.Exists(oldest)) File.Delete(oldest);
                        for (int i = MaxFiles - 2; i >= 1; i--)
                        {
                            string src = Path.Combine(_logDir, "crash." + i + ".log");
                            string dst = Path.Combine(_logDir, "crash." + (i + 1) + ".log");
                            if (File.Exists(src)) File.Move(src, dst);
                        }
                        File.Move(main, Path.Combine(_logDir, "crash.1.log"));
                    }
                    File.AppendAllText(main, sb.ToString(), new UTF8Encoding(false));
                }
            }
            catch
            {
            }
        }

        public static string[] ListCrashLogs()
        {
            try
            {
                if (string.IsNullOrEmpty(_logDir) || !Directory.Exists(_logDir)) return new string[0];
                string[] files = Directory.GetFiles(_logDir, "crash*.log");
                Array.Sort(files, StringComparer.OrdinalIgnoreCase);
                return files;
            }
            catch
            {
                return new string[0];
            }
        }
    }

    internal static class OverlayGeometry
    {
        public static System.Drawing.Rectangle PriceBounds(System.Drawing.Rectangle work,
            System.Drawing.Point mouse, System.Drawing.Size size, int dpi)
        {
            int gap=DipToPx(16,16,dpi).Width;
            int left=mouse.X-work.Left-gap, right=work.Right-mouse.X-gap;
            bool useRight=right>=size.Width || (left<size.Width && right>=left);
            int width=Math.Min(size.Width,Math.Max(left,right));
            if(width<DipToPx(800,0,dpi).Width) width=size.Width;
            int x=useRight?mouse.X+gap:mouse.X-gap-width;
            return ClampToWorkingArea(new System.Drawing.Rectangle(x,mouse.Y-gap,width,size.Height),work);
        }

        /// <summary>
        /// Computes DPI-aware overlay bounds clamped strictly inside the target monitor WorkingArea
        /// (supports negative multi-monitor coordinates and 100%-200% PerMonitorV2 DPI scaling).
        /// </summary>
        public static System.Drawing.Rectangle ComputeBounds(
            System.Drawing.Rectangle workingArea,
            double overlayScale,
            int deviceDpi,
            string mode,
            System.Drawing.Point? anchor)
        {
            double clampedScale = Math.Max(0.75, Math.Min(1.5, overlayScale > 0 ? overlayScale : 1.0));
            double dpiFactor = deviceDpi >= 96 && deviceDpi <= 384 ? (deviceDpi / 96.0) : 1.0;
            int rawW = (int)Math.Round(480 * clampedScale * dpiFactor);
            int rawH = mode == "whisper_bar"
                ? (int)Math.Round(180 * dpiFactor)
                : (int)Math.Round(620 * clampedScale * dpiFactor);

            int maxW = Math.Max(260, workingArea.Width - 24);
            int maxH = Math.Max(140, workingArea.Height - 24);
            int w = Math.Min(rawW, maxW);
            int h = Math.Min(rawH, maxH);

            int margin = 12;
            int minX = workingArea.Left + margin;
            int maxX = Math.Max(minX, workingArea.Right - w - margin);
            int minY = workingArea.Top + margin;
            int maxY = Math.Max(minY, workingArea.Bottom - h - margin);

            int x, y;
            if (mode == "whisper_bar")
            {
                x = Math.Min(maxX, workingArea.Left + 18);
                y = Math.Min(maxY, workingArea.Top + 18);
            }
            else if (anchor.HasValue)
            {
                x = Math.Min(maxX, Math.Max(minX, anchor.Value.X + 16));
                y = Math.Min(maxY, Math.Max(minY, anchor.Value.Y - 40));
            }
            else
            {
                x = Math.Max(minX, Math.Min(maxX, workingArea.Right - w - 24));
                y = Math.Max(minY, Math.Min(maxY, workingArea.Top + 60));
            }
            return new System.Drawing.Rectangle(x, y, w, h);
        }

        /// <summary>DPI 缩放系数（96 = 100%，144 = 150%，越界回退 1.0）。</summary>
        public static double DpiFactor(int deviceDpi)
        {
            return deviceDpi >= 96 && deviceDpi <= 384 ? (deviceDpi / 96.0) : 1.0;
        }

        /// <summary>96-DPI 逻辑像素（DIP）→ 物理像素：仅乘一次 DpiFactor。</summary>
        public static System.Drawing.Size DipToPx(int dipW, int dipH, int deviceDpi)
        {
            double f = DpiFactor(deviceDpi);
            return new System.Drawing.Size((int)Math.Round(dipW * f), (int)Math.Round(dipH * f));
        }

        /// <summary>物理像素 → 96-DPI 逻辑像素（DIP），与 DipToPx 往返稳定（杜绝高 DPI 下保存后逐次翻倍放大）。</summary>
        public static System.Drawing.Size PxToDip(int pxW, int pxH, int deviceDpi)
        {
            double f = DpiFactor(deviceDpi);
            return new System.Drawing.Size((int)Math.Round(pxW / f), (int)Math.Round(pxH / f));
        }

        /// <summary>P0-15：持久化坐标是否可用（OverlayPosSaved=true 且非 int.MinValue 哨兵；副屏负坐标合法）。</summary>
        public static bool IsSavedPositionUsable(AppSettings settings)
        {
            return settings != null && settings.OverlayPosSaved
                && settings.OverlayX != int.MinValue && settings.OverlayY != int.MinValue;
        }

        /// <summary>把期望矩形安全夹紧到指定工作区（支持副屏负坐标，如 [-1920, 0, 1920, 1080]）。</summary>
        public static System.Drawing.Rectangle ClampToWorkingArea(System.Drawing.Rectangle desired, System.Drawing.Rectangle workingArea)
        {
            int w = desired.Width;
            int h = desired.Height;
            if (w > workingArea.Width) w = Math.Max(1, workingArea.Width);
            if (h > workingArea.Height) h = Math.Max(1, workingArea.Height);
            int x = desired.X;
            int y = desired.Y;
            AppSettings.ClampToWorkingArea(ref x, ref y, w, h, workingArea.Left, workingArea.Top, workingArea.Right, workingArea.Bottom);
            return new System.Drawing.Rectangle(x, y, w, h);
        }
    }

    /// <summary>
    /// Exact theme surface colors synchronized with client/web/styles.css (--bg0)
    /// and URL theme bootstrap query parameter (?theme=dark|light) to prevent white flash.
    /// </summary>
    internal static class ThemeSurface
    {
        // 暗黑奇幻色板（见 docs/decisions.md D2）：与 web 端（index.html 同步引导 / styles.css --bg0 / app.js）统一
        public static readonly System.Drawing.Color DarkBgColor = System.Drawing.Color.FromArgb(18, 19, 22);        // #121316 深炭灰底
        public static readonly System.Drawing.Color LightBgColor = System.Drawing.Color.FromArgb(244, 239, 230);   // #F4EFE6 暖米浅色底
        public static readonly System.Drawing.Color DarkFgColor = System.Drawing.Color.FromArgb(232, 234, 237);     // #E8EAED
        public static readonly System.Drawing.Color LightFgColor = System.Drawing.Color.FromArgb(31, 35, 40);       // #1F2328
        public static readonly System.Drawing.Color DarkSidebarColor = System.Drawing.Color.FromArgb(26, 28, 33);   // #1A1C21 卡片/侧边栏
        public static readonly System.Drawing.Color LightSidebarColor = System.Drawing.Color.FromArgb(251, 248, 242);// #FBF8F2
        public static readonly System.Drawing.Color DarkBorderColor = System.Drawing.Color.FromArgb(46, 50, 58);    // #2E323A 低对比描边
        public static readonly System.Drawing.Color LightBorderColor = System.Drawing.Color.FromArgb(226, 216, 198);// #E2D8C6
        public static readonly System.Drawing.Color DarkAccentColor = System.Drawing.Color.FromArgb(234, 179, 8);   // #EAB308 琥珀金
        public static readonly System.Drawing.Color LightAccentColor = System.Drawing.Color.FromArgb(161, 98, 7);   // #A16207
        public static readonly System.Drawing.Color DarkMutedColor = System.Drawing.Color.FromArgb(154, 163, 175);  // #9AA3AF
        public static readonly System.Drawing.Color LightMutedColor = System.Drawing.Color.FromArgb(95, 102, 114);  // #5F6672

        public static string NormalizeTheme(string resolvedTheme)
        {
            return string.Equals(resolvedTheme, "light", StringComparison.OrdinalIgnoreCase) ? "light" : "dark";
        }

        public static System.Drawing.Color ResolveBgColor(string resolvedTheme)
        {
            return NormalizeTheme(resolvedTheme) == "light" ? LightBgColor : DarkBgColor;
        }

        public static System.Drawing.Color ResolveFgColor(string resolvedTheme)
        {
            return NormalizeTheme(resolvedTheme) == "light" ? LightFgColor : DarkFgColor;
        }

        public static System.Drawing.Color ResolveSidebarColor(string resolvedTheme)
        {
            return NormalizeTheme(resolvedTheme) == "light" ? LightSidebarColor : DarkSidebarColor;
        }

        public static System.Drawing.Color ResolveBorderColor(string resolvedTheme)
        {
            return NormalizeTheme(resolvedTheme) == "light" ? LightBorderColor : DarkBorderColor;
        }

        public static System.Drawing.Color ResolveAccentColor(string resolvedTheme)
        {
            return NormalizeTheme(resolvedTheme) == "light" ? LightAccentColor : DarkAccentColor;
        }

        public static System.Drawing.Color ResolveMutedColor(string resolvedTheme)
        {
            return NormalizeTheme(resolvedTheme) == "light" ? LightMutedColor : DarkMutedColor;
        }

        public static string BuildThemedAppUrl(string baseUrl, string resolvedTheme)
        {
            string url = string.IsNullOrEmpty(baseUrl) ? "https://app.poe2helper.local/index.html" : baseUrl;
            string t = NormalizeTheme(resolvedTheme);
            char sep = url.IndexOf('?') >= 0 ? '&' : '?';
            return url + sep + "theme=" + t;
        }
    }

    /// <summary>
    /// Silent memory-only synchronization of POESESSID from WebView2 CookieManager into TradeApiClient.
    /// Never persists POESESSID to config.json, logs, or diagnostics; honors pending logout cookie purge.
    /// </summary>
    internal static class SessionCookieSync
    {
        public static string ExtractPoeSessionId(System.Collections.Generic.IEnumerable<System.Collections.Generic.KeyValuePair<string, string>> cookies)
        {
            if (cookies == null) return "";
            foreach (System.Collections.Generic.KeyValuePair<string, string> kv in cookies)
            {
                if (string.Equals(kv.Key, "POESESSID", StringComparison.Ordinal) &&
                    !string.IsNullOrEmpty(kv.Value) &&
                    !string.Equals(kv.Value.Trim(), "deleted", StringComparison.OrdinalIgnoreCase))
                {
                    return kv.Value;
                }
            }
            return "";
        }

        public static bool SyncFromCookiePairs(
            TradeApiClient client,
            System.Collections.Generic.IEnumerable<System.Collections.Generic.KeyValuePair<string, string>> cookies,
            out bool stateChanged)
        {
            stateChanged = false;
            if (client == null || client.IsCookiePurgePending) return false;
            string tok = ExtractPoeSessionId(cookies);
            if (string.IsNullOrEmpty(tok)) return client.HasSessionCookie;
            bool wasLoggedIn = client.HasSessionCookie;
            client.SetSessionCookie("POESESSID", tok);
            bool nowLoggedIn = client.HasSessionCookie;
            stateChanged = !wasLoggedIn && nowLoggedIn;
            return nowLoggedIn;
        }
    }

    /// <summary>
    /// Coordinates WebView2 message readiness and bounded hidden pre-warm waiting:
    /// - Direct replies to an active CoreWebView2 request target are NEVER dropped even before NavigationCompleted.
    /// - Hidden pre-warm awaits completion up to budgetMs so waking from tray renders immediately without white flash,
    ///   while falling back cleanly to a theme-matched cover if cold startup exceeds budgetMs.
    /// </summary>
    internal static class WebViewInitCoordinator
    {
        public const int DefaultPreWarmTimeoutMs = 1200;

        public static bool CanDeliverDirectReply(bool hasReplyTarget, bool isDisposed)
        {
            return hasReplyTarget && !isDisposed;
        }

        public static bool ShouldCloseSharedBrowserProcess(uint browserPid, bool isStillActive)
        {
            return browserPid != 0 && !isStillActive;
        }

        public static async Task<bool> WaitForPreWarmAsync(Task warmTask, int budgetMs)
        {
            if (warmTask == null) return true;
            if (warmTask.IsCompleted) return true;
            int timeout = budgetMs > 0 ? budgetMs : DefaultPreWarmTimeoutMs;
            Task winner = await Task.WhenAny(warmTask, Task.Delay(timeout));
            return winner == warmTask;
        }
    }

    /// <summary>
    /// Validates and launches two-phase staged desktop host updates (POE2全能助手.exe &amp; WebView2 DLLs).
    /// Strictly enforces whitelist, path containment, and SHA256 integrity before exiting for swap + relaunch.
    /// </summary>
    internal static class HostUpdateHelper
    {
        private static readonly System.Collections.Generic.HashSet<string> AllowedHostBinaries =
            new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "poe2全能助手.exe",
                "microsoft.web.webview2.core.dll",
                "microsoft.web.webview2.winforms.dll",
                "webview2loader.dll"
            };

        public static string GetPendingManifestPath(string cacheRoot)
        {
            if (string.IsNullOrEmpty(cacheRoot)) return "";
            string p = Path.Combine(cacheRoot, "pending_host_update", "pending_host_update.json");
            return File.Exists(p) ? Path.GetFullPath(p) : "";
        }

        public static bool IsDirectoryWritable(string dir)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return false;
            string probe = Path.Combine(dir, ".poe2_wprobe_" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                File.WriteAllText(probe, "1", Encoding.ASCII);
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                try { if (File.Exists(probe)) File.Delete(probe); } catch { }
            }
        }

        public static string ComputeSha256(string filePath)
        {
            using (System.Security.Cryptography.SHA256 sha = System.Security.Cryptography.SHA256.Create())
            using (FileStream fs = File.OpenRead(filePath))
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        public static bool ValidatePendingManifest(string manifestPath, string expectedRepoRoot, out string error)
        {
            error = "";
            if (string.IsNullOrEmpty(manifestPath) || !File.Exists(manifestPath))
            {
                error = "未找到待替换更新清单";
                return false;
            }
            if (string.IsNullOrEmpty(expectedRepoRoot))
            {
                error = "安装目录无效";
                return false;
            }
            try
            {
                string normRoot = Path.GetFullPath(expectedRepoRoot).TrimEnd('\\', '/');
                string raw = File.ReadAllText(manifestPath, Encoding.UTF8);
                System.Web.Script.Serialization.JavaScriptSerializer ser = new System.Web.Script.Serialization.JavaScriptSerializer();
                System.Collections.Generic.Dictionary<string, object> doc = ser.Deserialize<System.Collections.Generic.Dictionary<string, object>>(raw);
                if (doc == null) { error = "更新清单解析失败"; return false; }

                string rootStr = doc.ContainsKey("toolbox_root") && doc["toolbox_root"] != null ? doc["toolbox_root"].ToString() : "";
                if (string.IsNullOrEmpty(rootStr)) { error = "清单缺少目标目录"; return false; }
                string docRoot = Path.GetFullPath(rootStr).TrimEnd('\\', '/');
                if (!string.Equals(docRoot, normRoot, StringComparison.OrdinalIgnoreCase))
                {
                    error = "更新清单目标目录不匹配";
                    return false;
                }

                System.Collections.ArrayList files = doc.ContainsKey("files") ? doc["files"] as System.Collections.ArrayList : null;
                if (files == null || files.Count == 0) { error = "待替换文件列表为空"; return false; }

                for (int i = 0; i < files.Count; i++)
                {
                    System.Collections.Generic.Dictionary<string, object> f = files[i] as System.Collections.Generic.Dictionary<string, object>;
                    if (f == null) { error = "清单文件条目无效"; return false; }
                    string rel = f.ContainsKey("rel") && f["rel"] != null ? f["rel"].ToString().Trim() : "";
                    string staged = f.ContainsKey("staged") && f["staged"] != null ? f["staged"].ToString().Trim() : "";
                    string sha = f.ContainsKey("sha256") && f["sha256"] != null ? f["sha256"].ToString().Trim() : "";
                    if (string.IsNullOrEmpty(rel) || rel.Contains("..") || rel.Contains("/") || rel.Contains("\\") || !AllowedHostBinaries.Contains(rel))
                    {
                        error = "检测到非法替换目标：" + rel;
                        return false;
                    }
                    string target = Path.GetFullPath(Path.Combine(normRoot, rel));
                    if (!string.Equals(Path.GetDirectoryName(target).TrimEnd('\\', '/'), normRoot, StringComparison.OrdinalIgnoreCase))
                    {
                        error = "目标路径越界：" + rel;
                        return false;
                    }
                    if (string.IsNullOrEmpty(staged) || !File.Exists(staged))
                    {
                        error = "暂存更新文件缺失：" + rel;
                        return false;
                    }
                    if (string.IsNullOrEmpty(sha) || !string.Equals(ComputeSha256(staged), sha, StringComparison.OrdinalIgnoreCase))
                    {
                        error = "暂存文件校验失败：" + rel;
                        return false;
                    }
                }
                return true;
            }
            catch (Exception ex)
            {
                error = "更新清单异常：" + ex.Message;
                return false;
            }
        }

        public static string BuildStagedSwapArguments(string cliPyPath, string manifestPath, int parentPid, bool relaunch)
        {
            string args = "-B \"" + cliPyPath + "\" --apply-staged-host-update \"" + manifestPath + "\" --wait-pid " + parentPid;
            if (relaunch) args += " --relaunch";
            return args;
        }
    }
}