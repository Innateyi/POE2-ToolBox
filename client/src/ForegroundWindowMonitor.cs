using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;

namespace Poe2AllInOne
{
    /// <summary>
    /// 前台窗口监控器（独立、可复用）：判断当前前台是否属于「游戏上下文」。
    /// 游戏上下文 = POE2 进程窗口，或白名单内的悬浮窗自身（含 WebView2 子窗口，按 GA_ROOT 归一）。
    ///
    /// 设计约束（见 docs/decisions.md D7 / D8 / D10）：
    /// - 不自行注册 WinEvent 钩子：复用 HotkeyManager 既有的 EVENT_SYSTEM_FOREGROUND 钩子，
    ///   由其在 EvaluateForegroundNow() 末尾调用 NotifyForegroundMayHaveChanged() 驱动（单钩子原则，退出时由 HotkeyManager.UnhookWinEvent）。
    /// - 400ms 轻量兜底定时器：仅当前台句柄变化或前台窗口被最小化 (IsIconic) 时重算，避免轮询进程表。
    /// - 进程名按 PID 缓存（上限 128，溢出清空）；高权限进程引发的拒绝访问异常被捕获并视为「非游戏」。
    /// - GetForegroundWindow() 为空（Alt+Tab 过渡期）一律视为离开游戏。
    /// </summary>
    internal sealed class ForegroundWindowMonitor : IDisposable
    {
        public const int FallbackIntervalMs = 400;
        public const int MaxProcessNameCacheEntries = 128;
        public static readonly string[] DefaultGameProcessPrefixes = new string[] { "PathOfExile" };

        private readonly SynchronizationContext _ui;
        private readonly System.Windows.Forms.Timer _fallbackTimer;
        private readonly List<IntPtr> _whitelist = new List<IntPtr>();
        private readonly Dictionary<uint, string> _processNameCache = new Dictionary<uint, string>();
        private string[] _gameProcessPrefixes = DefaultGameProcessPrefixes;
        private IntPtr _lastForeground = IntPtr.Zero;
        private bool _active;
        private bool _started;
        private bool _disposed;
        private int _pendingPost;

        /// <summary>仅当「是否处于游戏上下文」发生变化时触发；true=游戏/浮窗自身在前台，false=已切走或最小化。</summary>
        public event Action<bool> ActiveChanged;

        public ForegroundWindowMonitor()
        {
            _ui = SynchronizationContext.Current;
            _fallbackTimer = new System.Windows.Forms.Timer();
            _fallbackTimer.Interval = FallbackIntervalMs;
            _fallbackTimer.Tick += OnFallbackTick;
        }

        public bool IsActive
        {
            get { return _active; }
        }

        public bool IsStarted
        {
            get { return _started; }
        }

        public string[] GameProcessPrefixes
        {
            get { return (string[])_gameProcessPrefixes.Clone(); }
        }

        /// <summary>设置游戏进程名前缀白名单（默认 PathOfExile；空/全空则回退默认值）。</summary>
        public void SetGameProcessPrefixes(string[] prefixes)
        {
            string[] parsed = NormalizePrefixes(prefixes);
            _gameProcessPrefixes = parsed.Length > 0 ? parsed : DefaultGameProcessPrefixes;
            _processNameCache.Clear();
        }

        /// <summary>解析 config 中的逗号/分号分隔进程名列表（如 "PathOfExile,PathOfExile2"）；空则返回默认值。</summary>
        public static string[] ParsePrefixes(string csv)
        {
            if (string.IsNullOrEmpty(csv)) return DefaultGameProcessPrefixes;
            string[] parts = csv.Split(new char[] { ',', ';', '，', '；', '|' }, StringSplitOptions.RemoveEmptyEntries);
            string[] normalized = NormalizePrefixes(parts);
            return normalized.Length > 0 ? normalized : DefaultGameProcessPrefixes;
        }

        private static string[] NormalizePrefixes(string[] prefixes)
        {
            if (prefixes == null) return new string[0];
            List<string> list = new List<string>();
            for (int i = 0; i < prefixes.Length; i++)
            {
                string p = prefixes[i] == null ? "" : prefixes[i].Trim();
                if (p.Length == 0) continue;
                bool dup = false;
                for (int j = 0; j < list.Count; j++)
                {
                    if (string.Equals(list[j], p, StringComparison.OrdinalIgnoreCase)) { dup = true; break; }
                }
                if (!dup) list.Add(p);
            }
            return list.ToArray();
        }

        /// <summary>进程名是否匹配任一游戏前缀（OrdinalIgnoreCase）。纯函数，便于单测。</summary>
        public static bool MatchesGameProcessName(string processName, string[] prefixes)
        {
            if (string.IsNullOrEmpty(processName) || prefixes == null) return false;
            for (int i = 0; i < prefixes.Length; i++)
            {
                string p = prefixes[i];
                if (string.IsNullOrEmpty(p)) continue;
                if (processName.StartsWith(p, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        /// <summary>把悬浮窗自身 HWND 加入白名单（点击窗内按钮/输入框时前台变为浮窗或其 WebView2 子窗口，不应误隐藏）。</summary>
        public void RegisterWhitelistHandle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            if (!_whitelist.Contains(hwnd)) _whitelist.Add(hwnd);
        }

        public void UnregisterWhitelistHandle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            _whitelist.Remove(hwnd);
        }

        /// <summary>判断 HWND 是否命中白名单（自身或 GA_ROOT 祖先为已登记浮窗）。</summary>
        public bool IsWhitelistedHandle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return false;
            if (_whitelist.Contains(hwnd)) return true;
            try
            {
                IntPtr root = NativeMethods.GetAncestor(hwnd, NativeMethods.GA_ROOT);
                if (root != IntPtr.Zero && _whitelist.Contains(root)) return true;
            }
            catch
            {
            }
            return false;
        }

        public void Start()
        {
            if (_disposed) return;
            _started = true;
            try { _fallbackTimer.Start(); } catch { }
            EvaluateNow();
        }

        public void Stop()
        {
            _started = false;
            try { _fallbackTimer.Stop(); } catch { }
        }

        /// <summary>
        /// 由 HotkeyManager 的 EVENT_SYSTEM_FOREGROUND 钩子回调转发。可在任意线程调用：
        /// UI 线程直接判定；其它线程合并后 Post 回 UI 线程（不阻塞钩子回调）。
        /// </summary>
        public void NotifyForegroundMayHaveChanged()
        {
            if (_disposed) return;
            if (_ui == null || ReferenceEquals(SynchronizationContext.Current, _ui))
            {
                EvaluateNow();
                return;
            }
            if (Interlocked.Exchange(ref _pendingPost, 1) != 0) return;
            try
            {
                _ui.Post(delegate(object state)
                {
                    Interlocked.Exchange(ref _pendingPost, 0);
                    EvaluateNow();
                }, null);
            }
            catch
            {
                Interlocked.Exchange(ref _pendingPost, 0);
            }
        }

        /// <summary>立即重算前台状态；仅在结果变化时触发 ActiveChanged。</summary>
        public void EvaluateNow()
        {
            if (_disposed) return;
            IntPtr fg = IntPtr.Zero;
            try { fg = NativeMethods.GetForegroundWindow(); } catch { fg = IntPtr.Zero; }
            _lastForeground = fg;
            bool active = IsGameContextWindow(fg);
            if (active == _active) return;
            _active = active;
            Action<bool> handler = ActiveChanged;
            if (handler != null)
            {
                try { handler(active); } catch { }
            }
        }

        /// <summary>判定给定前台 HWND 是否属于游戏上下文（白名单浮窗 → 游戏进程；空句柄/最小化/拒绝访问 → false）。</summary>
        public bool IsGameContextWindow(IntPtr fg)
        {
            if (fg == IntPtr.Zero) return false;
            if (IsWhitelistedHandle(fg)) return true;
            bool iconic = false;
            try { iconic = NativeMethods.IsIconic(fg); } catch { iconic = false; }
            if (iconic) return false;
            uint pid = 0;
            try { NativeMethods.GetWindowThreadProcessId(fg, out pid); } catch { pid = 0; }
            if (pid == 0) return false;
            return MatchesGameProcessName(GetProcessNameCached(pid), _gameProcessPrefixes);
        }

        private void OnFallbackTick(object sender, EventArgs e)
        {
            if (_disposed) return;
            IntPtr fg = IntPtr.Zero;
            try { fg = NativeMethods.GetForegroundWindow(); } catch { fg = IntPtr.Zero; }
            if (fg == _lastForeground)
            {
                if (fg == IntPtr.Zero) return;
                bool iconic = false;
                try { iconic = NativeMethods.IsIconic(fg); } catch { iconic = false; }
                if (!iconic) return;
            }
            EvaluateNow();
        }

        private string GetProcessNameCached(uint pid)
        {
            string name;
            if (_processNameCache.TryGetValue(pid, out name)) return name;
            name = QueryProcessName(pid);
            if (_processNameCache.Count >= MaxProcessNameCacheEntries) _processNameCache.Clear();
            _processNameCache[pid] = name;
            return name;
        }

        /// <summary>查询 PID 对应进程名；进程已退出 / 高权限拒绝访问（Win32Exception）均返回空串，视为非游戏。</summary>
        private static string QueryProcessName(uint pid)
        {
            try
            {
                using (Process p = Process.GetProcessById((int)pid))
                {
                    return p.ProcessName ?? "";
                }
            }
            catch (ArgumentException)
            {
                return "";
            }
            catch (InvalidOperationException)
            {
                return "";
            }
            catch (Win32Exception)
            {
                // 高权限进程（拒绝访问）：绝不能因异常中断监控，按非游戏处理
                return "";
            }
            catch
            {
                return "";
            }
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _started = false;
            try
            {
                _fallbackTimer.Stop();
                _fallbackTimer.Tick -= OnFallbackTick;
                _fallbackTimer.Dispose();
            }
            catch
            {
            }
            _whitelist.Clear();
            _processNameCache.Clear();
            ActiveChanged = null;
        }
    }
}
