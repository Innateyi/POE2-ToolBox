using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Poe2AllInOne
{
    internal sealed class HotkeyWindow : NativeWindow, IDisposable
    {
        // P0-11：低级钩子回调绝不直接调用 WinForms/隐藏窗口 API，统一 PostMessage 回 UI 线程异步执行
        public const int WM_APP_ESCAPE_SWALLOWED = 0x8001;
        public const int WM_APP_MOUSE_DOWN = 0x8002;
        public const int WM_APP_STASH_WHEEL = 0x8003;

        public event Action<int> HotkeyPressed;
        public event Action ShowMainRequested;
        public event Action EscapeDispatch;
        public event Action<int, int> MouseDownDispatch;
        public event Action<int> StashWheelDispatch;

        private readonly object _mouseLock = new object();
        private int _pendingMouseX;
        private int _pendingMouseY;
        private bool _hasPendingMouse;

        public HotkeyWindow()
        {
            CreateParams cp = new CreateParams();
            cp.Caption = "POE2AllInOneHotkeySink";
            CreateHandle(cp);
        }

        public void PostEscapeAsync()
        {
            if (Handle == IntPtr.Zero) return;
            try { NativeMethods.PostMessage(Handle, (uint)WM_APP_ESCAPE_SWALLOWED, IntPtr.Zero, IntPtr.Zero); } catch { }
        }

        public void PostMouseDownAsync(int x, int y)
        {
            if (Handle == IntPtr.Zero) return;
            lock (_mouseLock)
            {
                _pendingMouseX = x;
                _pendingMouseY = y;
                _hasPendingMouse = true;
            }
            try { NativeMethods.PostMessage(Handle, (uint)WM_APP_MOUSE_DOWN, IntPtr.Zero, IntPtr.Zero); } catch { }
        }

        public void PostStashWheelAsync(int delta)
        {
            if (Handle == IntPtr.Zero || delta == 0) return;
            try { NativeMethods.PostMessage(Handle, (uint)WM_APP_STASH_WHEEL, new IntPtr(delta > 0 ? 1 : -1), IntPtr.Zero); } catch { }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeMethods.WM_HOTKEY)
            {
                if (HotkeyPressed != null) HotkeyPressed(m.WParam.ToInt32());
                return;
            }
            if ((uint)m.Msg == NativeMethods.WM_SHOW_MAIN_WINDOW)
            {
                if (ShowMainRequested != null) ShowMainRequested();
                return;
            }
            if (m.Msg == WM_APP_ESCAPE_SWALLOWED)
            {
                if (EscapeDispatch != null) { try { EscapeDispatch(); } catch { } }
                return;
            }
            if (m.Msg == WM_APP_MOUSE_DOWN)
            {
                int x = 0;
                int y = 0;
                bool has = false;
                lock (_mouseLock)
                {
                    if (_hasPendingMouse) { x = _pendingMouseX; y = _pendingMouseY; has = true; _hasPendingMouse = false; }
                }
                if (has && MouseDownDispatch != null) { try { MouseDownDispatch(x, y); } catch { } }
                return;
            }
            if (m.Msg == WM_APP_STASH_WHEEL)
            {
                int dir = m.WParam.ToInt32();
                if (dir != 0 && StashWheelDispatch != null) { try { StashWheelDispatch(dir); } catch { } }
                return;
            }
            base.WndProc(ref m);
        }

        public void Dispose()
        {
            if (Handle != IntPtr.Zero)
            {
                DestroyHandle();
            }
        }
    }

    internal sealed class HotkeyManager : IDisposable
    {
        private readonly AppSettings _settings;
        private readonly HotkeyWindow _sink;
        private readonly Dictionary<int, string> _idToAction = new Dictionary<int, string>();
        private readonly Dictionary<string, string> _conflicts = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        private readonly NativeMethods.WinEventDelegate _fgDelegate;
        private readonly NativeMethods.LowLevelMouseProc _mouseDelegate;
        private readonly NativeMethods.LowLevelKeyboardProc _keyboardDelegate;
        private IntPtr _fgHook = IntPtr.Zero;
        private IntPtr _mouseHook = IntPtr.Zero;
        private IntPtr _keyboardHook = IntPtr.Zero;
        private readonly List<IntPtr> _overlayHandles = new List<IntPtr>();
        private bool _escSwallowEnabled;
        private bool _externalClickWatchEnabled;
        private bool _registered;
        private bool _poeForeground;
        private bool _priceCheckHotkeysEnabled = true;
        private static readonly SemaphoreSlim _clipInputGate = new SemaphoreSlim(1, 1);

        public bool IsPoeForegroundCached { get { return _poeForeground; } }
        private const int GlobalHotkeyId = 1;
        private bool _globalRegistered;
        private string _globalConflict = "";

        public event Action<string> ActionTriggered;
        public event Action ShowMainWindowRequested;
        public event Action<Dictionary<string, string>> ConflictsChanged;
        /// <summary>
        /// 既有 EVENT_SYSTEM_FOREGROUND 钩子每次完成前台评估后触发（单一钩子原则）。
        /// ForegroundWindowMonitor 订阅本事件驱动「仅游戏中显示」判定，不再注册第二枚 WinEvent 钩子。
        /// </summary>
        public event Action ForegroundMayHaveChanged;
        public event Action EscapeSwallowed;                 // 悬浮窗可见时按下 ESC：已吞键，调用方负责关闭悬浮窗
        public event Action<int, int> GlobalMouseDown;       // 低级鼠标钩子捕获的全局左/右/中键按下（屏幕坐标，<60ms 外部点击检测）
        /// <summary>P0-11：ESC 吞键门控（Program 注入）：仅 OverlayForm.Visible && !IsPinned && 未打开模态校准窗 && 前台为 POE2 或 OverlayForm 时返回 true。</summary>
        public Func<bool> EscGate { get; set; }

        public HotkeyManager(AppSettings settings)
        {
            _settings = settings;
            _sink = new HotkeyWindow();
            _sink.HotkeyPressed += OnHotkeyPressed;
            _sink.ShowMainRequested += delegate()
            {
                if (ShowMainWindowRequested != null) ShowMainWindowRequested();
            };
            // P0-11：钩子回调通过 PostMessage 异步投递到 UI 线程后再触发事件
            _sink.EscapeDispatch += delegate()
            {
                if (EscapeSwallowed != null) { try { EscapeSwallowed(); } catch { } }
            };
            _sink.StashWheelDispatch += delegate(int dir)
            {
                try
                {
                    if (_poeForeground && _settings.StashWheelEnabled)
                    {
                        NativeMethods.SendSingleKey(dir > 0 ? NativeMethods.VK_LEFT : NativeMethods.VK_RIGHT);
                    }
                }
                catch { }
            };
            _sink.MouseDownDispatch += delegate(int gx, int gy)
            {
                if (GlobalMouseDown != null) { try { GlobalMouseDown(gx, gy); } catch { } }
            };
            _fgDelegate = new NativeMethods.WinEventDelegate(OnForegroundChanged);
            _mouseDelegate = new NativeMethods.LowLevelMouseProc(OnLowLevelMouse);
            _keyboardDelegate = new NativeMethods.LowLevelKeyboardProc(OnLowLevelKeyboard);
        }

        /// <summary>把悬浮窗/密语窗/主窗体等属于本进程的窗口句柄纳入「游戏活动上下文」。</summary>
        public void SetOverlayHandles(IEnumerable<IntPtr> handles)
        {
            _overlayHandles.Clear();
            if (handles != null)
            {
                foreach (IntPtr h in handles)
                {
                    if (h != IntPtr.Zero) _overlayHandles.Add(h);
                }
            }
        }

        public void AddOverlayHandle(IntPtr handle)
        {
            if (handle == IntPtr.Zero) return;
            if (!_overlayHandles.Contains(handle)) _overlayHandles.Add(handle);
        }

        public void RemoveOverlayHandle(IntPtr handle)
        {
            if (handle == IntPtr.Zero) return;
            _overlayHandles.Remove(handle);
        }

        /// <summary>悬浮窗可见时开启 ESC 吞键钩子；隐藏时立即卸载，避免全局副作用。</summary>
        public void SetEscSwallowEnabled(bool enabled)
        {
            _escSwallowEnabled = enabled;
            if (enabled)
            {
                if (_keyboardHook == IntPtr.Zero)
                {
                    try
                    {
                        using (Process cur = Process.GetCurrentProcess())
                        using (ProcessModule mod = cur.MainModule)
                        {
                            _keyboardHook = NativeMethods.SetWindowsHookExKb(
                                NativeMethods.WH_KEYBOARD_LL,
                                _keyboardDelegate,
                                NativeMethods.GetModuleHandle(mod.ModuleName),
                                0);
                        }
                    }
                    catch
                    {
                        _keyboardHook = IntPtr.Zero;
                    }
                }
            }
            else if (_keyboardHook != IntPtr.Zero)
            {
                try { NativeMethods.UnhookWindowsHookEx(_keyboardHook); } catch { }
                _keyboardHook = IntPtr.Zero;
            }
        }

        public bool EscSwallowEnabled
        {
            get { return _escSwallowEnabled; }
        }

        /// <summary>外部点击检测（低级鼠标钩子，响应时间 <60ms）。</summary>
        public bool ExternalClickWatchEnabled
        {
            get { return _externalClickWatchEnabled; }
            set
            {
                if (_externalClickWatchEnabled == value) return;
                _externalClickWatchEnabled = value;
                UpdateMouseWheelHook();
            }
        }

        /// <summary>判断某窗口（或其根祖先）是否为已登记的悬浮窗句柄。</summary>
        public bool IsOverlayContextHandle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return false;
            if (_overlayHandles.Contains(hwnd)) return true;
            try
            {
                IntPtr root = NativeMethods.GetAncestor(hwnd, NativeMethods.GA_ROOT);
                if (root != IntPtr.Zero && _overlayHandles.Contains(root)) return true;
            }
            catch
            {
            }
            return false;
        }

        private bool IsOwnProcessWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return false;
            try
            {
                uint pid;
                NativeMethods.GetWindowThreadProcessId(hwnd, out pid);
                return pid == (uint)Process.GetCurrentProcess().Id;
            }
            catch
            {
                return false;
            }
        }

        public Dictionary<string, string> CurrentConflicts
        {
            get { return new Dictionary<string, string>(_conflicts, StringComparer.OrdinalIgnoreCase); }
        }

        public void Start()
        {
            if (_fgHook == IntPtr.Zero)
            {
                _fgHook = NativeMethods.SetWinEventHook(
                    NativeMethods.EVENT_SYSTEM_FOREGROUND,
                    NativeMethods.EVENT_SYSTEM_FOREGROUND,
                    IntPtr.Zero,
                    _fgDelegate,
                    0,
                    0,
                    NativeMethods.WINEVENT_OUTOFCONTEXT);
            }
            RegisterGlobalToggle();
            EvaluateForegroundNow();
            UpdateMouseWheelHook();
        }

        private void RegisterGlobalToggle()
        {
            if (_globalRegistered)
            {
                NativeMethods.UnregisterHotKey(_sink.Handle, GlobalHotkeyId);
                _globalRegistered = false;
            }
            _globalConflict = "";
            _conflicts.Remove("toggle_main");
            string spec = "";
            if (_settings.Hotkeys != null && _settings.Hotkeys.ContainsKey("toggle_main")) spec = (_settings.Hotkeys["toggle_main"] ?? "").Trim();
            if (spec.Length == 0) return;
            uint mods, vk;
            if (!TryParseHotkey(spec, out mods, out vk))
            {
                _globalConflict = "无效快捷键：" + spec;
                _conflicts["toggle_main"] = _globalConflict;
                return;
            }
            if (NativeMethods.RegisterHotKey(_sink.Handle, GlobalHotkeyId, mods | NativeMethods.MOD_NOREPEAT, vk))
            {
                _globalRegistered = true;
            }
            else
            {
                _globalConflict = "全局热键注册失败（可能被其他程序占用）：" + spec;
                _conflicts["toggle_main"] = _globalConflict;
            }
        }

        public void ReloadHotkeys()
        {
            UnregisterGameHotkeys();
            RegisterGlobalToggle();
            EvaluateForegroundNow();
            UpdateMouseWheelHook();
        }

        public Dictionary<string, string> ProbeConflicts(Dictionary<string, string> candidateHotkeys)
        {
            Dictionary<string, string> res = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            UnregisterGameHotkeys();
            if (_globalRegistered)
            {
                NativeMethods.UnregisterHotKey(_sink.Handle, GlobalHotkeyId);
                _globalRegistered = false;
            }

            // Check duplicate bindings first（按规范化后的键名比较，避免 "alt+e" 与 "Alt+E" 重复漏检）
            Dictionary<string, string> seen = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (KeyValuePair<string, string> kv in candidateHotkeys)
            {
                string spec = (kv.Value ?? "").Trim();
                if (spec.Length == 0) continue;
                string parseErr;
                uint mods, vk;
                if (!TryParseHotkey(spec, out mods, out vk, out parseErr))
                {
                    res[kv.Key] = parseErr + "（" + spec + "）";
                    continue;
                }
                string canonical = NormalizeHotkey(spec);
                if (canonical.Length == 0) canonical = spec;
                string other;
                if (seen.TryGetValue(canonical, out other))
                {
                    res[kv.Key] = "与 [" + other + "] 重复绑定了 " + canonical;
                    continue;
                }
                seen[canonical] = kv.Key;
                int testId = 9000 + seen.Count;
                if (NativeMethods.RegisterHotKey(_sink.Handle, testId, mods | NativeMethods.MOD_NOREPEAT, vk))
                {
                    NativeMethods.UnregisterHotKey(_sink.Handle, testId);
                }
                else
                {
                    res[kv.Key] = "已被系统或其他软件占用：" + canonical + "，请更换快捷键";
                }
            }

            // Persist probed conflicts so CurrentConflicts stays accurate immediately after probe
            _conflicts.Clear();
            foreach (KeyValuePair<string, string> ckv in res) _conflicts[ckv.Key] = ckv.Value;

            // Restore live registrations (global toggle_main + game-only hotkeys when PoE2 is foreground)
            RegisterGlobalToggle();
            EvaluateForegroundNow();
            if (ConflictsChanged != null) ConflictsChanged(CurrentConflicts);
            return res;
        }

        private void OnForegroundChanged(
            IntPtr hWinEventHook,
            uint eventType,
            IntPtr hwnd,
            int idObject,
            int idChild,
            uint dwEventThread,
            uint dwmsEventTime)
        {
            EvaluateForegroundNow();
        }

        public void EvaluateForegroundNow()
        {
            IntPtr hwnd;
            string proc;
            bool isPoe = NativeMethods.IsPoe2Foreground(out hwnd, out proc);
            if (!isPoe)
            {
                // 悬浮窗/密语窗（及其 WebView2 子窗口）属于「游戏活动上下文」：
                // 在悬浮窗里勾选词缀、改 Min/Max 时不再误判离开游戏而注销全部热键。
                IntPtr fg = IntPtr.Zero;
                try { fg = NativeMethods.GetForegroundWindow(); } catch { fg = IntPtr.Zero; }
                // P0-18：仅放行真正属于游戏上下文的 OverlayForm / WhisperOverlayForm（含 WebView2 子窗口）；
                // 移除对 MainForm / LoginForm 等任意本进程窗口的误放行。
                if (fg != IntPtr.Zero && IsOverlayContextHandle(fg))
                {
                    isPoe = true;
                }
            }
            _poeForeground = isPoe;
            if (isPoe)
            {
                if (!_registered) RegisterAllForGame();
            }
            else
            {
                if (_registered) UnregisterGameHotkeys();
            }
            Action fgChanged = ForegroundMayHaveChanged;
            if (fgChanged != null)
            {
                try { fgChanged(); } catch { }
            }
        }

        /// <summary>查价类热键（悬浮查价 / 市集精确搜索 / Wiki 查询）：受托盘「悬浮查价」总开关控制，密语等其它热键不受影响。</summary>
        public static bool IsPriceCheckHotkey(string action)
        {
            if (string.IsNullOrEmpty(action)) return false;
            return string.Equals(action, "price_check", StringComparison.OrdinalIgnoreCase)
                || string.Equals(action, "trade_search", StringComparison.OrdinalIgnoreCase)
                || string.Equals(action, "wiki_lookup", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// 开关查价类热键（持久化在 config.overlay_enabled，由 Program 启动时与托盘 Toggle 调用）。
        /// 关闭后游戏在前台时不再注册 price_check / trade_search / wiki_lookup；其它游戏热键保持原样。
        /// </summary>
        public void SetPriceCheckHotkeysEnabled(bool enabled)
        {
            if (_priceCheckHotkeysEnabled == enabled) return;
            _priceCheckHotkeysEnabled = enabled;
            if (!_poeForeground) return;
            UnregisterGameHotkeys();
            RegisterAllForGame();
        }

        public bool PriceCheckHotkeysEnabled
        {
            get { return _priceCheckHotkeysEnabled; }
        }

        private void RegisterAllForGame()
        {
            UnregisterGameHotkeys();
            _conflicts.Clear();
            if (!string.IsNullOrEmpty(_globalConflict)) _conflicts["toggle_main"] = _globalConflict;
            int nextId = 100;
            foreach (KeyValuePair<string, string> kv in _settings.Hotkeys)
            {
                // toggle_main is a GLOBAL hotkey (works on desktop/browser too), never tied to PoE2 foreground.
                if (string.Equals(kv.Key, "toggle_main", StringComparison.OrdinalIgnoreCase)) continue;
                // 托盘「悬浮查价」总开关关闭时，只跳过查价类热键（密语提醒等其它热键照常注册）
                if (!_priceCheckHotkeysEnabled && IsPriceCheckHotkey(kv.Key)) continue;
                string spec = (kv.Value ?? "").Trim();
                if (spec.Length == 0) continue;
                uint mods, vk;
                if (!TryParseHotkey(spec, out mods, out vk))
                {
                    _conflicts[kv.Key] = "无效快捷键：" + spec;
                    continue;
                }
                int id = nextId++;
                if (NativeMethods.RegisterHotKey(_sink.Handle, id, mods | NativeMethods.MOD_NOREPEAT, vk))
                {
                    _idToAction[id] = kv.Key;
                }
                else
                {
                    _conflicts[kv.Key] = "注册失败（可能被其他程序占用）：" + spec;
                }
            }
            _registered = true;
            if (ConflictsChanged != null) ConflictsChanged(CurrentConflicts);
        }

        private void UnregisterGameHotkeys()
        {
            foreach (int id in _idToAction.Keys)
            {
                NativeMethods.UnregisterHotKey(_sink.Handle, id);
            }
            _idToAction.Clear();
            _registered = false;
        }

        private void OnHotkeyPressed(int id)
        {
            if (id == GlobalHotkeyId)
            {
                if (_globalRegistered && ActionTriggered != null) ActionTriggered("toggle_main");
                return;
            }
            string action;
            if (_idToAction.TryGetValue(id, out action) && ActionTriggered != null)
            {
                ActionTriggered(action);
            }
        }

        private void UpdateMouseWheelHook()
        {
            try
            {
                bool needMouseHook = _settings.StashWheelEnabled || _externalClickWatchEnabled;
                if (needMouseHook && _mouseHook == IntPtr.Zero)
                {
                    using (Process cur = Process.GetCurrentProcess())
                    using (ProcessModule mod = cur.MainModule)
                    {
                        _mouseHook = NativeMethods.SetWindowsHookEx(
                            NativeMethods.WH_MOUSE_LL,
                            _mouseDelegate,
                            NativeMethods.GetModuleHandle(mod.ModuleName),
                            0);
                    }
                }
                else if (!needMouseHook && _mouseHook != IntPtr.Zero)
                {
                    NativeMethods.UnhookWindowsHookEx(_mouseHook);
                    _mouseHook = IntPtr.Zero;
                }
            }
            catch (Exception ex)
            {
                CrashLogger.Write("HotkeyManager.UpdateMouseWheelHook", ex);
            }
        }

        private IntPtr OnLowLevelKeyboard(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && _escSwallowEnabled)
            {
                int msg = wParam.ToInt32();
                if (msg == NativeMethods.WM_KEYDOWN || msg == NativeMethods.WM_SYSKEYDOWN)
                {
                    NativeMethods.KBDLLHOOKSTRUCT kb = (NativeMethods.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeMethods.KBDLLHOOKSTRUCT));
                    if (kb.vkCode == NativeMethods.VK_ESCAPE)
                    {
                        // P0-11：仅当查价悬浮窗可见、未置顶、未打开模态校准窗且前台是 POE2 / OverlayForm 时才吞 ESC
                        bool allow = true;
                        try
                        {
                            Func<bool> gate = EscGate;
                            if (gate != null) allow = gate();
                        }
                        catch { allow = false; }
                        if (!allow) return NativeMethods.CallNextHookEx(_keyboardHook, nCode, wParam, lParam);
                        // 绝不在 LL 钩子回调内同步 Hide()/SetWindowPos/Unhook：异步投递回 UI 线程
                        _sink.PostEscapeAsync();
                        return new IntPtr(1);
                    }
                }
            }
            return NativeMethods.CallNextHookEx(_keyboardHook, nCode, wParam, lParam);
        }

        private IntPtr OnLowLevelMouse(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int msg = wParam.ToInt32();
                if (msg == NativeMethods.WM_LBUTTONDOWN || msg == NativeMethods.WM_RBUTTONDOWN || msg == NativeMethods.WM_MBUTTONDOWN)
                {
                    // P1-13：仅当外部点击监视开启（查价悬浮窗可见）时才 PostMessage；密语条可见时不因全屏鼠标钩子产生无效消息
                    if (_externalClickWatchEnabled)
                    {
                        try
                        {
                            NativeMethods.MSLLHOOKSTRUCT click = (NativeMethods.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeMethods.MSLLHOOKSTRUCT));
                            _sink.PostMouseDownAsync(click.pt.X, click.pt.Y);
                        }
                        catch
                        {
                        }
                    }
                }
            }
            if (nCode >= 0 && wParam.ToInt32() == NativeMethods.WM_MOUSEWHEEL && _poeForeground && _settings.StashWheelEnabled)
            {
                bool ctrlDown = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_CONTROL) & 0x8000) != 0;
                if (ctrlDown)
                {
                    IntPtr fg = IntPtr.Zero;
                    try { fg = NativeMethods.GetForegroundWindow(); } catch { fg = IntPtr.Zero; }
                    if (fg == IntPtr.Zero || !IsOverlayContextHandle(fg))
                    {
                        NativeMethods.MSLLHOOKSTRUCT info = (NativeMethods.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeMethods.MSLLHOOKSTRUCT));
                        short delta = (short)((info.mouseData >> 16) & 0xFFFF);
                        if (delta != 0)
                        {
                            // Strictly 1 scroll detent = 1 single Left/Right arrow key (dispatched async on UI thread, never SendInput inside LL hook)
                            _sink.PostStashWheelAsync(delta);
                            return new IntPtr(1);
                        }
                    }
                }
            }
            return NativeMethods.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
        }

        // ===================== 快捷键解析 / 规范化（键位录制器与手动输入共用） =====================
        private static readonly Dictionary<string, Keys> KeyAliases = BuildKeyAliases();
        private static readonly Dictionary<Keys, string> CanonicalKeyNames = BuildCanonicalKeyNames();

        private static void AddAlias(Dictionary<string, Keys> m, Keys key, string canonical, params string[] aliases)
        {
            m[canonical] = key;
            if (aliases != null)
            {
                for (int i = 0; i < aliases.Length; i++)
                {
                    if (!string.IsNullOrEmpty(aliases[i])) m[aliases[i]] = key;
                }
            }
        }

        private static Dictionary<string, Keys> BuildKeyAliases()
        {
            Dictionary<string, Keys> m = new Dictionary<string, Keys>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < 26; i++)
            {
                Keys k = (Keys)((int)Keys.A + i);
                string n = ((char)('A' + i)).ToString();
                AddAlias(m, k, n, "Key" + n);
            }
            for (int i = 0; i <= 9; i++)
            {
                Keys k = (Keys)((int)Keys.D0 + i);
                string n = i.ToString();
                AddAlias(m, k, n, "D" + n, "Digit" + n);
            }
            for (int i = 1; i <= 24; i++)
            {
                AddAlias(m, (Keys)((int)Keys.F1 + (i - 1)), "F" + i);
            }
            AddAlias(m, Keys.Space, "Space", "Spacebar");
            AddAlias(m, Keys.Tab, "Tab");
            AddAlias(m, Keys.Return, "Enter", "Return");
            AddAlias(m, Keys.Escape, "Esc", "Escape");
            AddAlias(m, Keys.Back, "Backspace", "Back", "Bksp");
            AddAlias(m, Keys.Delete, "Delete", "Del");
            AddAlias(m, Keys.Insert, "Insert", "Ins");
            AddAlias(m, Keys.Home, "Home");
            AddAlias(m, Keys.End, "End");
            AddAlias(m, Keys.PageUp, "PgUp", "PageUp", "Prior");
            AddAlias(m, Keys.PageDown, "PgDn", "PageDown", "Next");
            AddAlias(m, Keys.Up, "Up", "UpArrow");
            AddAlias(m, Keys.Down, "Down", "DownArrow");
            AddAlias(m, Keys.Left, "Left", "LeftArrow");
            AddAlias(m, Keys.Right, "Right", "RightArrow");
            AddAlias(m, Keys.Capital, "CapsLock", "Caps");
            AddAlias(m, Keys.NumLock, "NumLock");
            AddAlias(m, Keys.Scroll, "ScrollLock", "Scroll");
            AddAlias(m, Keys.Pause, "Pause");
            AddAlias(m, Keys.PrintScreen, "PrintScreen", "PrtSc");
            AddAlias(m, Keys.Apps, "Apps", "Menu");
            AddAlias(m, Keys.Oemtilde, "`", "~", "OemTilde", "Oemtilde", "Backquote", "Tilde");
            AddAlias(m, Keys.OemMinus, "-", "_", "Minus", "OemMinus");
            AddAlias(m, Keys.Oemplus, "=", "Equals", "OemPlus", "Oemplus");
            AddAlias(m, Keys.OemOpenBrackets, "[", "{", "BracketLeft", "OemOpenBrackets");
            AddAlias(m, Keys.OemCloseBrackets, "]", "}", "BracketRight", "OemCloseBrackets");
            AddAlias(m, Keys.OemPipe, "\\", "|", "Backslash", "Pipe", "OemPipe");
            AddAlias(m, Keys.OemSemicolon, ";", ":", "Semicolon", "OemSemicolon");
            AddAlias(m, Keys.OemQuotes, "'", "\"", "Quote", "OemQuotes");
            AddAlias(m, Keys.Oemcomma, ",", "<", "Comma", "OemComma", "Oemcomma");
            AddAlias(m, Keys.OemPeriod, ".", ">", "Period", "OemPeriod", "Oemperiod");
            AddAlias(m, Keys.OemQuestion, "/", "?", "Slash", "OemQuestion");
            AddAlias(m, Keys.OemBackslash, "OemBackslash");
            for (int i = 0; i <= 9; i++)
            {
                AddAlias(m, (Keys)((int)Keys.NumPad0 + i), "Num" + i, "Numpad" + i, "NumPad" + i, "NumPad" + i);
            }
            AddAlias(m, Keys.Multiply, "Num*", "Multiply");
            AddAlias(m, Keys.Add, "Num+", "Add");
            AddAlias(m, Keys.Subtract, "Num-", "Subtract");
            AddAlias(m, Keys.Divide, "Num/", "Divide");
            AddAlias(m, Keys.Decimal, "Num.", "Decimal");
            AddAlias(m, Keys.MediaPlayPause, "MediaPlayPause");
            AddAlias(m, Keys.MediaStop, "MediaStop");
            AddAlias(m, Keys.MediaNextTrack, "MediaNext", "MediaNextTrack");
            AddAlias(m, Keys.MediaPreviousTrack, "MediaPrev", "MediaPreviousTrack");
            AddAlias(m, Keys.VolumeMute, "VolumeMute");
            AddAlias(m, Keys.VolumeDown, "VolumeDown");
            AddAlias(m, Keys.VolumeUp, "VolumeUp");
            return m;
        }

        private static Dictionary<Keys, string> BuildCanonicalKeyNames()
        {
            Dictionary<Keys, string> rev = new Dictionary<Keys, string>();
            string[] preferred = new string[] {
                "A","B","C","D","E","F","G","H","I","J","K","L","M","N","O","P","Q","R","S","T","U","V","W","X","Y","Z",
                "0","1","2","3","4","5","6","7","8","9",
                "F1","F2","F3","F4","F5","F6","F7","F8","F9","F10","F11","F12","F13","F14","F15","F16","F17","F18","F19","F20","F21","F22","F23","F24",
                "Space","Tab","Enter","Esc","Backspace","Delete","Insert","Home","End","PgUp","PgDn","Up","Down","Left","Right",
                "CapsLock","NumLock","ScrollLock","Pause","PrintScreen","Apps",
                "`","-","=","[","]","\\",";","'",",",".","/","OemBackslash",
                "Num0","Num1","Num2","Num3","Num4","Num5","Num6","Num7","Num8","Num9","Num*","Num+","Num-","Num/","Num.",
                "MediaPlayPause","MediaStop","MediaNext","MediaPrev","VolumeMute","VolumeDown","VolumeUp"
            };
            for (int i = 0; i < preferred.Length; i++)
            {
                Keys k;
                if (KeyAliases.TryGetValue(preferred[i], out k) && !rev.ContainsKey(k)) rev[k] = preferred[i];
            }
            return rev;
        }

        private static bool IsModifierOnlyKey(Keys k)
        {
            return k == Keys.ControlKey || k == Keys.LControlKey || k == Keys.RControlKey
                || k == Keys.ShiftKey || k == Keys.LShiftKey || k == Keys.RShiftKey
                || k == Keys.Menu || k == Keys.LMenu || k == Keys.RMenu
                || k == Keys.LWin || k == Keys.RWin || k == Keys.None
                || k == (Keys.Control | Keys.Alt | Keys.Shift);
        }

        private static bool TryResolveMainKey(string token, out Keys key)
        {
            key = Keys.None;
            if (string.IsNullOrEmpty(token)) return false;
            string t = token.Trim();
            if (t.Length == 0) return false;
            if (KeyAliases.TryGetValue(t, out key))
            {
                return !IsModifierOnlyKey(key);
            }
            // 兼容 Keys 枚举全名（例如 LButton 不适用、特殊键名仍可解析）
            try
            {
                Keys parsed = (Keys)Enum.Parse(typeof(Keys), t, true);
                int code = (int)(parsed & Keys.KeyCode);
                if (code != 0 && !IsModifierOnlyKey(parsed))
                {
                    key = parsed;
                    return true;
                }
            }
            catch { }
            return false;
        }

        /// <summary>规范化快捷键字符串（如 "ctrl + alt + d" → "Ctrl+Alt+D"）；无法识别时返回空串。</summary>
        public static string NormalizeHotkey(string spec)
        {
            string error;
            return NormalizeHotkey(spec, out error);
        }

        public static string NormalizeHotkey(string spec, out string error)
        {
            error = "";
            uint mods, vk;
            if (!TryParseHotkey(spec, out mods, out vk, out error)) return "";
            if (mods == 0 && vk == 0) return "";
            List<string> parts = new List<string>();
            if ((mods & NativeMethods.MOD_CONTROL) != 0) parts.Add("Ctrl");
            if ((mods & NativeMethods.MOD_ALT) != 0) parts.Add("Alt");
            if ((mods & NativeMethods.MOD_SHIFT) != 0) parts.Add("Shift");
            if ((mods & NativeMethods.MOD_WIN) != 0) parts.Add("Win");
            Keys k = (Keys)vk;
            string name;
            if (!CanonicalKeyNames.TryGetValue(k, out name))
            {
                name = k.ToString();
            }
            parts.Add(name);
            return string.Join("+", parts.ToArray());
        }

        public static bool TryParseHotkey(string spec, out uint modifiers, out uint vk)
        {
            string error;
            return TryParseHotkey(spec, out modifiers, out vk, out error);
        }

        public static bool TryParseHotkey(string spec, out uint modifiers, out uint vk, out string error)
        {
            modifiers = 0;
            vk = 0;
            error = "";
            if (string.IsNullOrWhiteSpace(spec))
            {
                error = "快捷键为空";
                return false;
            }
            // 从左向右剥离修饰键前缀（Alt+/Ctrl+/Shift+/Win+），避免把主键 "Num+" 或 "Ctrl++" 中的 '+' 误切碎
            string rem = spec.Trim();
            while (rem.Length > 0)
            {
                int plusIdx = rem.IndexOf('+');
                if (plusIdx <= 0) break;
                string head = rem.Substring(0, plusIdx).Trim();
                uint modBit = 0;
                if (string.Equals(head, "Alt", StringComparison.OrdinalIgnoreCase)) modBit = NativeMethods.MOD_ALT;
                else if (string.Equals(head, "Ctrl", StringComparison.OrdinalIgnoreCase) || string.Equals(head, "Control", StringComparison.OrdinalIgnoreCase) || string.Equals(head, "Ctl", StringComparison.OrdinalIgnoreCase)) modBit = NativeMethods.MOD_CONTROL;
                else if (string.Equals(head, "Shift", StringComparison.OrdinalIgnoreCase)) modBit = NativeMethods.MOD_SHIFT;
                else if (string.Equals(head, "Win", StringComparison.OrdinalIgnoreCase) || string.Equals(head, "Windows", StringComparison.OrdinalIgnoreCase) || string.Equals(head, "Super", StringComparison.OrdinalIgnoreCase) || string.Equals(head, "Meta", StringComparison.OrdinalIgnoreCase)) modBit = NativeMethods.MOD_WIN;
                else break;
                modifiers |= modBit;
                rem = rem.Substring(plusIdx + 1).Trim();
            }
            string mainKey = rem.Trim();
            if (string.IsNullOrEmpty(mainKey)
                || string.Equals(mainKey, "Alt", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Ctrl", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Control", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Ctl", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Shift", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Win", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Windows", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Super", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mainKey, "Meta", StringComparison.OrdinalIgnoreCase))
            {
                error = "缺少主按键（不能只用修饰键，例如请写成 Alt+E）";
                return false;
            }
            Keys key;
            if (!TryResolveMainKey(mainKey, out key))
            {
                if (mainKey.IndexOf('+') >= 0)
                {
                    error = "只能包含一个主按键：" + spec.Trim();
                    return false;
                }
                error = "无法识别的按键：" + mainKey;
                return false;
            }
            vk = (uint)((int)key & 0xFFFF);
            if (vk == 0)
            {
                error = "无法识别的按键：" + mainKey;
                return false;
            }
            return true;
        }

        /// <summary>
        /// Snapshot of the user's original clipboard BEFORE we temporarily write the probe sentinel.
        /// Non-text payloads (screenshots / copied files) are preserved and restored as-is; they are NEVER cleared.
        /// </summary>
        internal sealed class ClipboardBackup
        {
            public object DataObject;
            public string Text = "";
            public bool HadText;
            public bool HadNonText;
            public bool HadData;
            public bool CaptureFailed;
            private System.Drawing.Bitmap _ownedBitmap;

            public static ClipboardBackup Capture()
            {
                ClipboardBackup b = new ClipboardBackup();
                try
                {
                    // Materialize a detached DataObject copy so replacing clipboard ownership with our sentinel
                    // cannot invalidate live COM IDataObject handles (screenshots / Explorer file drops / RTF / HTML).
                    DataObject materialized = new DataObject();
                    bool anyMaterialized = false;

                    if (Clipboard.ContainsText(TextDataFormat.UnicodeText))
                    {
                        b.Text = Clipboard.GetText(TextDataFormat.UnicodeText);
                        b.HadText = true;
                        materialized.SetData(DataFormats.UnicodeText, true, b.Text);
                        anyMaterialized = true;
                    }
                    else if (Clipboard.ContainsText())
                    {
                        b.Text = Clipboard.GetText();
                        b.HadText = true;
                        materialized.SetData(DataFormats.Text, true, b.Text);
                        anyMaterialized = true;
                    }

                    if (Clipboard.ContainsText(TextDataFormat.Html))
                    {
                        try { materialized.SetData(DataFormats.Html, true, Clipboard.GetText(TextDataFormat.Html)); anyMaterialized = true; } catch { }
                    }
                    if (Clipboard.ContainsText(TextDataFormat.Rtf))
                    {
                        try { materialized.SetData(DataFormats.Rtf, true, Clipboard.GetText(TextDataFormat.Rtf)); anyMaterialized = true; } catch { }
                    }
                    if (Clipboard.ContainsImage())
                    {
                        try
                        {
                            using (System.Drawing.Image img = Clipboard.GetImage())
                            {
                                if (img != null)
                                {
                                    b._ownedBitmap = new System.Drawing.Bitmap(img);
                                    materialized.SetImage(b._ownedBitmap);
                                    b.HadNonText = true;
                                    anyMaterialized = true;
                                }
                            }
                        }
                        catch { }
                    }
                    if (Clipboard.ContainsFileDropList())
                    {
                        try
                        {
                            System.Collections.Specialized.StringCollection files = Clipboard.GetFileDropList();
                            if (files != null && files.Count > 0)
                            {
                                System.Collections.Specialized.StringCollection copy = new System.Collections.Specialized.StringCollection();
                                for (int i = 0; i < files.Count; i++) copy.Add(files[i]);
                                materialized.SetFileDropList(copy);
                                b.HadNonText = true;
                                anyMaterialized = true;
                            }
                        }
                        catch { }
                    }

                    if (anyMaterialized)
                    {
                        b.DataObject = materialized;
                        b.HadData = true;
                    }
                    else
                    {
                        IDataObject obj = Clipboard.GetDataObject();
                        if (obj != null)
                        {
                            string[] formats = obj.GetFormats(false);
                            if (formats != null && formats.Length > 0)
                            {
                                b.DataObject = obj;
                                b.HadData = true;
                                if (!b.HadText) b.HadNonText = true;
                            }
                        }
                    }
                }
                catch
                {
                    b.CaptureFailed = true;
                }
                return b;
            }

            public void Restore()
            {
                try
                {
                    if (HadText && DataObject != null)
                    {
                        // Restores text plus any companion formats (HTML/RTF etc.)
                        try { Clipboard.SetDataObject(DataObject, true); return; } catch { }
                        Clipboard.SetText(Text);
                        return;
                    }
                    if (HadNonText && DataObject != null)
                    {
                        // Screenshot / file list: restore full data object; if it fails, leave clipboard untouched (never Clear).
                        try { Clipboard.SetDataObject(DataObject, true); } catch { }
                        return;
                    }
                    if (HadText)
                    {
                        Clipboard.SetText(Text);
                        return;
                    }
                    if (!HadData && !CaptureFailed)
                    {
                        // Clipboard was genuinely empty before probing -> safe to clear the probe/captured text.
                        Clipboard.Clear();
                    }
                }
                catch
                {
                }
                finally
                {
                    if (_ownedBitmap != null)
                    {
                        try { _ownedBitmap.Dispose(); } catch { }
                        _ownedBitmap = null;
                    }
                }
            }
        }

        public static bool ShouldClearClipboardOnRestore(bool hadText, bool hadNonText, bool hadData)
        {
            return ShouldClearClipboardOnRestore(hadText, hadNonText, hadData, false);
        }

        public static bool ShouldClearClipboardOnRestore(bool hadText, bool hadNonText, bool hadData, bool captureFailed)
        {
            return !hadText && !hadNonText && !hadData && !captureFailed;
        }

        private static bool SafeUiInvoke(Control uiInvoker, Action action)
        {
            if (uiInvoker == null || uiInvoker.IsDisposed || action == null) return false;
            try
            {
                if (!uiInvoker.IsHandleCreated)
                {
                    // Ensure handle exists on UI thread if invoked directly; otherwise fail safely without crashing.
                    if (!uiInvoker.InvokeRequired)
                    {
                        IntPtr unused = uiInvoker.Handle;
                        if (unused == IntPtr.Zero) return false;
                    }
                    else
                    {
                        return false;
                    }
                }
                if (uiInvoker.InvokeRequired) uiInvoker.Invoke(action);
                else action();
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static async Task<string> CaptureItemClipboardAsync(Control uiInvoker)
        {
            await _clipInputGate.WaitAsync();
            try
            {
                ClipboardBackup backup = new ClipboardBackup();
                string sentinel = "__POE2_HELPER_CLIP_PROBE_" + Guid.NewGuid().ToString("N") + "__";

                if (!SafeUiInvoke(uiInvoker, delegate()
                {
                    backup = ClipboardBackup.Capture();
                    try
                    {
                        Clipboard.SetText(sentinel);
                    }
                    catch { }
                })) return "";

                // If triggered from whisper-bar button (overlay had focus), return foreground focus to PoE2 first.
                IntPtr poeHwnd;
                string poeProc;
                if (!NativeMethods.IsPoe2Foreground(out poeHwnd, out poeProc))
                {
                    if (!NativeMethods.FocusPoe2Window())
                    {
                        SafeUiInvoke(uiInvoker, delegate() { backup.Restore(); });
                        return "";
                    }
                    await Task.Delay(25);
                    if (!NativeMethods.IsPoe2Foreground(out poeHwnd, out poeProc))
                    {
                        SafeUiInvoke(uiInvoker, delegate() { backup.Restore(); });
                        return "";
                    }
                }
                NativeMethods.ReleaseAltKeyIfHeld();
                await Task.Delay(AltReleaseDelayMs);
                // Primary: Ctrl+Alt+C (advanced mod descriptions)
                NativeMethods.SendKeyChord(true, true, NativeMethods.VK_C);

                string captured = await PollClipboardChangedAsync(uiInvoker, sentinel, AdvancedClipboardTimeoutMs);
                if (string.IsNullOrEmpty(captured))
                {
                    // Single fallback: Ctrl+C
                    NativeMethods.SendKeyChord(true, false, NativeMethods.VK_C);
                    captured = await PollClipboardChangedAsync(uiInvoker, sentinel, FallbackClipboardTimeoutMs);
                }

                // Restore the user's prior clipboard payload (text OR image/files) cleanly
                SafeUiInvoke(uiInvoker, delegate()
                {
                    backup.Restore();
                });

                return captured ?? "";
            }
            finally
            {
                try { _clipInputGate.Release(); } catch { }
            }
        }

        // 秒弹性能关键时序常量（模块 1.4）
        public const int AltReleaseDelayMs = 15;
        public const int ClipboardPollIntervalMs = 10;
        public const int AdvancedClipboardTimeoutMs = 120;
        public const int FallbackClipboardTimeoutMs = 120;

        public static async Task<string> PollClipboardChangedAsync(Control uiInvoker, string sentinel, int maxMs)
        {
            int waited = 0;
            while (waited < maxMs)
            {
                await Task.Delay(ClipboardPollIntervalMs);
                waited += ClipboardPollIntervalMs;
                string cur = "";
                SafeUiInvoke(uiInvoker, delegate()
                {
                    try { if (Clipboard.ContainsText()) cur = Clipboard.GetText(); } catch { }
                });
                if (!string.IsNullOrEmpty(cur) && cur != sentinel && !cur.StartsWith("__POE2_HELPER_CLIP_PROBE_", StringComparison.Ordinal))
                {
                    return cur;
                }
            }
            return "";
        }

        /// <summary>
        /// Sends strictly ONE chat command to PoE2 (GGG 1-key = 1-server-action compliant).
        /// </summary>
        public static async Task SendSingleChatCommandAsync(Control uiInvoker, string command)
        {
            if (string.IsNullOrWhiteSpace(command)) return;
            // P0-18：强制剔除 CR/LF，杜绝聊天注入 / 单键多指令
            string clean = command.Replace("\r", "").Replace("\n", "").Trim();
            if (clean.Length == 0) return;
            await _clipInputGate.WaitAsync();
            try
            {
                ClipboardBackup backup = new ClipboardBackup();
                if (!SafeUiInvoke(uiInvoker, delegate()
                {
                    backup = ClipboardBackup.Capture();
                    try
                    {
                        Clipboard.SetText(clean);
                    }
                    catch { }
                })) return;
                // If triggered from whisper-bar button (overlay had focus), return foreground focus to PoE2 first.
                IntPtr poeHwnd;
                string poeProc;
                if (!NativeMethods.IsPoe2Foreground(out poeHwnd, out poeProc))
                {
                    if (!NativeMethods.FocusPoe2Window())
                    {
                        // P0-18：切回 POE2 失败必须立即中止，绝不向其他程序盲发回车/粘贴/指令
                        SafeUiInvoke(uiInvoker, delegate()
                        {
                            try { backup.Restore(); } catch { }
                        });
                        return;
                    }
                    await Task.Delay(45);
                    if (!NativeMethods.IsPoe2Foreground(out poeHwnd, out poeProc))
                    {
                        SafeUiInvoke(uiInvoker, delegate()
                        {
                            try { backup.Restore(); } catch { }
                        });
                        return;
                    }
                }
                NativeMethods.ReleaseAltKeyIfHeld();
                NativeMethods.SendSingleKey(NativeMethods.VK_RETURN);
                await Task.Delay(45);
                NativeMethods.SendKeyChord(true, false, NativeMethods.VK_V);
                await Task.Delay(35);
                NativeMethods.SendSingleKey(NativeMethods.VK_RETURN);
                await Task.Delay(50);
                SafeUiInvoke(uiInvoker, delegate()
                {
                    backup.Restore();
                });
            }
            finally
            {
                try { _clipInputGate.Release(); } catch { }
            }
        }

        public void Dispose()
        {
            UnregisterGameHotkeys();
            if (_globalRegistered)
            {
                try { NativeMethods.UnregisterHotKey(_sink.Handle, GlobalHotkeyId); } catch { }
                _globalRegistered = false;
            }
            if (_fgHook != IntPtr.Zero)
            {
                NativeMethods.UnhookWinEvent(_fgHook);
                _fgHook = IntPtr.Zero;
            }
            if (_mouseHook != IntPtr.Zero)
            {
                NativeMethods.UnhookWindowsHookEx(_mouseHook);
                _mouseHook = IntPtr.Zero;
            }
            if (_keyboardHook != IntPtr.Zero)
            {
                NativeMethods.UnhookWindowsHookEx(_keyboardHook);
                _keyboardHook = IntPtr.Zero;
            }
            if (_sink != null) _sink.Dispose();
        }
    }
}
