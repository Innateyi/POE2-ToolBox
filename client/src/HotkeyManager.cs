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
        public event Action<int> HotkeyPressed;
        public event Action ShowMainRequested;

        public HotkeyWindow()
        {
            CreateParams cp = new CreateParams();
            cp.Caption = "POE2AllInOneHotkeySink";
            CreateHandle(cp);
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
        private IntPtr _fgHook = IntPtr.Zero;
        private IntPtr _mouseHook = IntPtr.Zero;
        private bool _registered;
        private bool _poeForeground;

        public event Action<string> ActionTriggered;
        public event Action ShowMainWindowRequested;
        public event Action<Dictionary<string, string>> ConflictsChanged;

        public HotkeyManager(AppSettings settings)
        {
            _settings = settings;
            _sink = new HotkeyWindow();
            _sink.HotkeyPressed += OnHotkeyPressed;
            _sink.ShowMainRequested += delegate()
            {
                if (ShowMainWindowRequested != null) ShowMainWindowRequested();
            };
            _fgDelegate = new NativeMethods.WinEventDelegate(OnForegroundChanged);
            _mouseDelegate = new NativeMethods.LowLevelMouseProc(OnLowLevelMouse);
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
            EvaluateForegroundNow();
            UpdateMouseWheelHook();
        }

        public void ReloadHotkeys()
        {
            UnregisterAll();
            EvaluateForegroundNow();
            UpdateMouseWheelHook();
        }

        public Dictionary<string, string> ProbeConflicts(Dictionary<string, string> candidateHotkeys)
        {
            Dictionary<string, string> res = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            bool wasReg = _registered;
            UnregisterAll();

            // Check duplicate bindings first
            Dictionary<string, string> seen = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (KeyValuePair<string, string> kv in candidateHotkeys)
            {
                string spec = (kv.Value ?? "").Trim();
                if (spec.Length == 0) continue;
                string other;
                if (seen.TryGetValue(spec, out other))
                {
                    res[kv.Key] = "与 [" + other + "] 重复绑定了 " + spec;
                    continue;
                }
                seen[spec] = kv.Key;
                uint mods, vk;
                if (!TryParseHotkey(spec, out mods, out vk))
                {
                    res[kv.Key] = "无法识别快捷键格式：" + spec;
                    continue;
                }
                int testId = 9000 + seen.Count;
                if (NativeMethods.RegisterHotKey(_sink.Handle, testId, mods | NativeMethods.MOD_NOREPEAT, vk))
                {
                    NativeMethods.UnregisterHotKey(_sink.Handle, testId);
                }
                else
                {
                    res[kv.Key] = "已被系统或其他软件占用：" + spec + "，请更换快捷键";
                }
            }

            if (wasReg && _poeForeground)
            {
                RegisterAllForGame();
            }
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

        private void EvaluateForegroundNow()
        {
            IntPtr hwnd;
            string proc;
            bool isPoe = NativeMethods.IsPoe2Foreground(out hwnd, out proc);
            _poeForeground = isPoe;
            if (isPoe)
            {
                if (!_registered) RegisterAllForGame();
            }
            else
            {
                if (_registered) UnregisterAll();
            }
        }

        private void RegisterAllForGame()
        {
            UnregisterAll();
            _conflicts.Clear();
            int nextId = 100;
            foreach (KeyValuePair<string, string> kv in _settings.Hotkeys)
            {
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

        private void UnregisterAll()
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
            string action;
            if (_idToAction.TryGetValue(id, out action) && ActionTriggered != null)
            {
                ActionTriggered(action);
            }
        }

        private void UpdateMouseWheelHook()
        {
            if (_settings.StashWheelEnabled && _mouseHook == IntPtr.Zero)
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
            else if (!_settings.StashWheelEnabled && _mouseHook != IntPtr.Zero)
            {
                NativeMethods.UnhookWindowsHookEx(_mouseHook);
                _mouseHook = IntPtr.Zero;
            }
        }

        private IntPtr OnLowLevelMouse(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && wParam.ToInt32() == NativeMethods.WM_MOUSEWHEEL && _poeForeground && _settings.StashWheelEnabled)
            {
                bool ctrlDown = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_CONTROL) & 0x8000) != 0;
                if (ctrlDown)
                {
                    NativeMethods.MSLLHOOKSTRUCT info = (NativeMethods.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeMethods.MSLLHOOKSTRUCT));
                    short delta = (short)((info.mouseData >> 16) & 0xFFFF);
                    // Strictly 1 scroll detent = 1 single Left/Right arrow key (GGG 1-action compliant)
                    NativeMethods.SendSingleKey(delta > 0 ? NativeMethods.VK_LEFT : NativeMethods.VK_RIGHT);
                    return new IntPtr(1);
                }
            }
            return NativeMethods.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
        }

        public static bool TryParseHotkey(string spec, out uint modifiers, out uint vk)
        {
            modifiers = 0;
            vk = 0;
            if (string.IsNullOrWhiteSpace(spec)) return false;
            string[] parts = spec.Split('+');
            string mainKey = "";
            for (int i = 0; i < parts.Length; i++)
            {
                string p = parts[i].Trim();
                if (p.Length == 0) continue;
                if (string.Equals(p, "Alt", StringComparison.OrdinalIgnoreCase)) modifiers |= NativeMethods.MOD_ALT;
                else if (string.Equals(p, "Ctrl", StringComparison.OrdinalIgnoreCase) || string.Equals(p, "Control", StringComparison.OrdinalIgnoreCase)) modifiers |= NativeMethods.MOD_CONTROL;
                else if (string.Equals(p, "Shift", StringComparison.OrdinalIgnoreCase)) modifiers |= NativeMethods.MOD_SHIFT;
                else if (string.Equals(p, "Win", StringComparison.OrdinalIgnoreCase)) modifiers |= NativeMethods.MOD_WIN;
                else mainKey = p;
            }
            if (string.IsNullOrEmpty(mainKey)) return false;
            try
            {
                Keys k = (Keys)Enum.Parse(typeof(Keys), mainKey, true);
                vk = (uint)k;
                return vk != 0;
            }
            catch
            {
                return false;
            }
        }

        /// <summary>
        /// Captures PoE2 item text via single Ctrl+Alt+C (advanced descriptions with Tiers),
        /// falling back once to Ctrl+C if empty, and restores the user's prior clipboard text.
        /// </summary>
        public static async Task<string> CaptureItemClipboardAsync(Control uiInvoker)
        {
            string savedText = "";
            bool hadText = false;
            string sentinel = "__POE2_HELPER_CLIP_PROBE_" + Guid.NewGuid().ToString("N") + "__";

            uiInvoker.Invoke(new Action(delegate()
            {
                try
                {
                    if (Clipboard.ContainsText())
                    {
                        savedText = Clipboard.GetText();
                        hadText = true;
                    }
                    Clipboard.SetText(sentinel);
                }
                catch { }
            }));

            NativeMethods.ReleaseAltKeyIfHeld();
            await Task.Delay(35);
            // Primary: Ctrl+Alt+C (advanced mod descriptions)
            NativeMethods.SendKeyChord(true, true, NativeMethods.VK_C);

            string captured = await PollClipboardChangedAsync(uiInvoker, sentinel, 220);
            if (string.IsNullOrEmpty(captured))
            {
                // Single fallback: Ctrl+C
                NativeMethods.SendKeyChord(true, false, NativeMethods.VK_C);
                captured = await PollClipboardChangedAsync(uiInvoker, sentinel, 220);
            }

            // Restore user's prior clipboard text cleanly
            uiInvoker.Invoke(new Action(delegate()
            {
                try
                {
                    if (hadText) Clipboard.SetText(savedText);
                    else Clipboard.Clear();
                }
                catch { }
            }));

            return captured ?? "";
        }

        private static async Task<string> PollClipboardChangedAsync(Control uiInvoker, string sentinel, int maxMs)
        {
            int waited = 0;
            while (waited < maxMs)
            {
                await Task.Delay(30);
                waited += 30;
                string cur = "";
                uiInvoker.Invoke(new Action(delegate()
                {
                    try { if (Clipboard.ContainsText()) cur = Clipboard.GetText(); } catch { }
                }));
                if (!string.IsNullOrEmpty(cur) && cur != sentinel)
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
            string savedText = "";
            bool hadText = false;
            uiInvoker.Invoke(new Action(delegate()
            {
                try
                {
                    if (Clipboard.ContainsText()) { savedText = Clipboard.GetText(); hadText = true; }
                    Clipboard.SetText(command.Trim());
                }
                catch { }
            }));
            NativeMethods.ReleaseAltKeyIfHeld();
            NativeMethods.SendSingleKey(NativeMethods.VK_RETURN);
            await Task.Delay(45);
            NativeMethods.SendKeyChord(true, false, NativeMethods.VK_V);
            await Task.Delay(35);
            NativeMethods.SendSingleKey(NativeMethods.VK_RETURN);
            await Task.Delay(50);
            uiInvoker.Invoke(new Action(delegate()
            {
                try
                {
                    if (hadText) Clipboard.SetText(savedText);
                    else Clipboard.Clear();
                }
                catch { }
            }));
        }

        public void Dispose()
        {
            UnregisterAll();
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
            if (_sink != null) _sink.Dispose();
        }
    }
}
