using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace Poe2AllInOne
{
    internal static class NativeMethods
    {
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_TOPMOST = 0x00000008;
        public const int WS_EX_LAYERED = 0x00080000;
        public const int GWL_EXSTYLE = -20;

        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_FRAMECHANGED = 0x0020;

        public const int WM_HOTKEY = 0x0312;
        public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        public const uint WINEVENT_OUTOFCONTEXT = 0x0000;

        public const uint MOD_ALT = 0x0001;
        public const uint MOD_CONTROL = 0x0002;
        public const uint MOD_SHIFT = 0x0004;
        public const uint MOD_WIN = 0x0008;
        public const uint MOD_NOREPEAT = 0x4000;

        public const int WH_KEYBOARD_LL = 13;
        public const int WH_MOUSE_LL = 14;
        public const int WM_MOUSEWHEEL = 0x020A;
        public const int WM_LBUTTONDOWN = 0x0201;
        public const int WM_RBUTTONDOWN = 0x0204;
        public const int WM_MBUTTONDOWN = 0x0207;
        public const int WM_SYSKEYDOWN = 0x0104;
        public const uint GA_ROOT = 2;

        public const uint INPUT_KEYBOARD = 1;
        public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint KEYEVENTF_UNICODE = 0x0004;
        public const uint KEYEVENTF_SCANCODE = 0x0008;

        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int MA_ACTIVATE = 1;
        public const int MA_NOACTIVATE = 3;
        public const int WM_KEYDOWN = 0x0100;

        public const int VK_LBUTTON = 0x01;
        public const ushort VK_SHIFT = 0x10;
        public const ushort VK_CONTROL = 0x11;
        public const ushort VK_ESCAPE = 0x1B;
        public const ushort VK_MENU = 0x12; // Alt (generic)
        public const ushort VK_LSHIFT = 0xA0;
        public const ushort VK_RSHIFT = 0xA1;
        public const ushort VK_LCONTROL = 0xA2;
        public const ushort VK_RCONTROL = 0xA3;
        public const ushort VK_LMENU = 0xA4; // Left Alt
        public const ushort VK_RMENU = 0xA5; // Right Alt
        public const ushort VK_RETURN = 0x0D;
        public const ushort VK_LEFT = 0x25;
        public const ushort VK_RIGHT = 0x27;
        public const ushort VK_C = 0x43;
        public const ushort VK_V = 0x56;

        public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWCP_ROUND = 2;

        // 无边框一体化窗口（MainForm）所需的非客户区消息与命中测试码
        public const int WM_NCCALCSIZE = 0x0083;
        public const int WM_NCHITTEST = 0x0084;
        public const int WM_GETMINMAXINFO = 0x0024;
        public const int WM_NCLBUTTONDOWN = 0x00A1;
        public const int HTCAPTION = 2;
        public const int HTCLIENT = 1;
        public const int HTLEFT = 10;
        public const int HTRIGHT = 11;
        public const int HTTOP = 12;
        public const int HTTOPLEFT = 13;
        public const int HTTOPRIGHT = 14;
        public const int HTBOTTOM = 15;
        public const int HTBOTTOMLEFT = 16;
        public const int HTBOTTOMRIGHT = 17;
        public const uint MONITOR_DEFAULTTONEAREST = 0x00000002;

        public static readonly IntPtr HWND_BROADCAST = new IntPtr(0xFFFF);
        public static readonly uint WM_SHOW_MAIN_WINDOW = RegisterWindowMessage("POE2_ALLINONE_SHOW_MAIN_WINDOW_V2");

        public delegate void WinEventDelegate(
            IntPtr hWinEventHook,
            uint eventType,
            IntPtr hwnd,
            int idObject,
            int idChild,
            uint dwEventThread,
            uint dwmsEventTime);

        public delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);
        public delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MARGINS
        {
            public int Left;
            public int Right;
            public int Top;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MINMAXINFO
        {
            public POINT ptReserved;
            public POINT ptMaxSize;
            public POINT ptMaxPosition;
            public POINT ptMinTrackSize;
            public POINT ptMaxTrackSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public INPUTUNION U;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct INPUTUNION
        {
            [FieldOffset(0)]
            public MOUSEINPUT mi;
            [FieldOffset(0)]
            public KEYBDINPUT ki;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        // Job Object structs (64-bit layout)
        public const int JobObjectExtendedLimitInformation = 9;
        public const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern uint RegisterWindowMessage(string lpString);

        [DllImport("user32.dll")]
        public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(
            uint eventMin,
            uint eventMax,
            IntPtr hmodWinEventProc,
            WinEventDelegate lpfnWinEventProc,
            uint idProcess,
            uint idThread,
            uint dwFlags);

        [DllImport("user32.dll")]
        public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        [DllImport("user32.dll")]
        public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll")]
        public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        public static extern uint MapVirtualKey(uint uCode, uint uMapType);

        /// <summary>取虚拟键对应的硬件扫描码（MapVirtualKey MAPVK_VK_TO_VSC=0）；失败返回 0。</summary>
        public static ushort GetHardwareScanCode(ushort vk)
        {
            try
            {
                uint sc = MapVirtualKey(vk, 0);
                if (sc == 0) sc = MapVirtualKey(vk, 4); // fallback: MAPVK_VK_TO_VSC_EX
                return (ushort)(sc & 0xFF);
            }
            catch
            {
                return 0;
            }
        }

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
        public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        /// <summary>
        /// Toggles WS_EX_NOACTIVATE on a top-level HWND and flushes Win32's cached window styles via
        /// SetWindowPos(..., SWP_NOACTIVATE | SWP_FRAMECHANGED) without ever stealing foreground focus.
        /// </summary>
        public static bool ApplyNoActivateStyle(IntPtr hwnd, bool noActivate)
        {
            if (hwnd == IntPtr.Zero) return false;
            try
            {
                long ex = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
                long next = noActivate ? (ex | WS_EX_NOACTIVATE) : (ex & ~WS_EX_NOACTIVATE);
                if (next != ex)
                {
                    SetWindowLongPtr(hwnd, GWL_EXSTYLE, new IntPtr(next));
                    SetWindowPos(
                        hwnd,
                        IntPtr.Zero,
                        0, 0, 0, 0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", EntryPoint = "SetWindowsHookEx", SetLastError = true)]
        public static extern IntPtr SetWindowsHookExKb(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("dwmapi.dll")]
        public static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        /// <summary>
        /// 尝试为顶层窗口启用 Win11 8px 圆角（DWMWA_WINDOW_CORNER_PREFERENCE）。
        /// Win10 不支持该属性，返回的 HRESULT 被忽略，优雅降级为直角。
        /// </summary>
        public static void TryEnableRoundedCorners(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            try
            {
                int pref = DWMWCP_ROUND;
                DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
            }
            catch
            {
            }
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool SetInformationJobObject(
            IntPtr hJob,
            int infoType,
            IntPtr lpJobObjectInfo,
            uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll")]
        public static extern bool SetProcessWorkingSetSize(IntPtr hProcess, IntPtr dwMinimumWorkingSetSize, IntPtr dwMaximumWorkingSetSize);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr GetModuleHandle(string lpModuleName);

        private static volatile string[] _gameProcessPrefixes = new string[] { "PathOfExile" };

        public static void SetGameProcessPrefixes(string[] prefixes)
        {
            if (prefixes != null && prefixes.Length > 0) _gameProcessPrefixes = prefixes;
            else _gameProcessPrefixes = new string[] { "PathOfExile" };
        }

        public static bool MatchesGameProcessName(string procName)
        {
            if (string.IsNullOrEmpty(procName)) return false;
            string[] prefixes = _gameProcessPrefixes;
            for (int i = 0; i < prefixes.Length; i++)
            {
                string p = prefixes[i];
                if (!string.IsNullOrEmpty(p) && procName.StartsWith(p, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        public static void TrimWorkingSet()
        {
            try
            {
                GC.Collect();
                GC.WaitForPendingFinalizers();
                GC.Collect();
                using (Process cur = Process.GetCurrentProcess())
                {
                    SetProcessWorkingSetSize(cur.Handle, (IntPtr)(-1), (IntPtr)(-1));
                }
            }
            catch
            {
            }
        }

        public static bool IsPoe2Foreground(out IntPtr poeHwnd, out string procName)
        {
            poeHwnd = GetForegroundWindow();
            procName = "";
            if (poeHwnd == IntPtr.Zero) return false;
            try
            {
                uint pid;
                GetWindowThreadProcessId(poeHwnd, out pid);
                if (pid == 0) return false;
                using (Process p = Process.GetProcessById((int)pid))
                {
                    procName = p.ProcessName ?? "";
                    return MatchesGameProcessName(procName);
                }
            }
            catch
            {
                return false;
            }
        }

        public static string DetectPoe2WindowMode()
        {
            string mode = "not_running";
            try
            {
                Process[] procs = Process.GetProcesses();
                try
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        Process p = procs[i];
                        if (p == null) continue;
                        if (p.ProcessName != null && MatchesGameProcessName(p.ProcessName) && p.MainWindowHandle != IntPtr.Zero)
                        {
                            RECT wr;
                            RECT cr;
                            GetWindowRect(p.MainWindowHandle, out wr);
                            GetClientRect(p.MainWindowHandle, out cr);
                            long style = GetWindowLongPtr(p.MainWindowHandle, -16).ToInt64();
                            bool hasCaption = (style & 0x00C00000L) == 0x00C00000L;
                            bool isTopMost = (GetWindowLongPtr(p.MainWindowHandle, GWL_EXSTYLE).ToInt64() & WS_EX_TOPMOST) != 0;
                            if (!hasCaption && isTopMost) mode = "exclusive_fullscreen";
                            else if (!hasCaption) mode = "borderless_windowed";
                            else mode = "windowed";
                            break;
                        }
                    }
                }
                finally
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        try { if (procs[i] != null) procs[i].Dispose(); } catch { }
                    }
                }
            }
            catch
            {
            }
            return mode;
        }

        public static bool FocusPoe2Window()
        {
            IntPtr found = IntPtr.Zero;
            try
            {
                Process[] procs = Process.GetProcesses();
                try
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        Process p = procs[i];
                        if (p != null && p.ProcessName != null && p.ProcessName.StartsWith("PathOfExile", StringComparison.OrdinalIgnoreCase) && p.MainWindowHandle != IntPtr.Zero)
                        {
                            found = p.MainWindowHandle;
                            break;
                        }
                    }
                }
                finally
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        try { if (procs[i] != null) procs[i].Dispose(); } catch { }
                    }
                }
            }
            catch
            {
            }
            if (found != IntPtr.Zero)
            {
                try { return SetForegroundWindow(found); } catch { }
            }
            return false;
        }

        public static void SendKeyChord(bool ctrl, bool alt, ushort vk)
        {
            int count = 2 + (ctrl ? 2 : 0) + (alt ? 2 : 0);
            INPUT[] inputs = new INPUT[count];
            int idx = 0;
            if (ctrl)
            {
                inputs[idx++] = MakeKey(VK_CONTROL, false);
            }
            if (alt)
            {
                // 使用左 Alt 虚拟键，与 ReleaseAltKeyIfHeld 配套
                inputs[idx++] = MakeKey(VK_LMENU, false);
            }
            inputs[idx++] = MakeKey(vk, false);
            inputs[idx++] = MakeKey(vk, true);
            if (alt)
            {
                inputs[idx++] = MakeKey(VK_LMENU, true);
            }
            if (ctrl)
            {
                inputs[idx++] = MakeKey(VK_CONTROL, true);
            }
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        public static bool IsExtendedKey(ushort vk)
        {
            // Arrow keys, Insert/Delete/Home/End/PageUp/PageDown and Right Ctrl/Alt are extended keys.
            return vk == VK_LEFT || vk == VK_RIGHT || vk == 0x26 || vk == 0x28 || vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 || vk == 0x2D || vk == 0x2E;
        }

        public static void SendSingleKey(ushort vk)
        {
            bool ext = IsExtendedKey(vk);
            INPUT[] inputs = new INPUT[2];
            inputs[0] = MakeKey(vk, false, ext);
            inputs[1] = MakeKey(vk, true, ext);
            SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        public static bool IsPoe2Running()
        {
            bool running = false;
            try
            {
                Process[] procs = Process.GetProcesses();
                try
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        Process p = procs[i];
                        if (p != null && p.ProcessName != null && MatchesGameProcessName(p.ProcessName))
                        {
                            running = true;
                            break;
                        }
                    }
                }
                finally
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        try { if (procs[i] != null) procs[i].Dispose(); } catch { }
                    }
                }
            }
            catch
            {
            }
            return running;
        }

        public static void ReleaseAltKeyIfHeld()
        {
            // P0-18：释放触发热键时可能残留按下的 Alt / Shift / Ctrl（左右键分别检查，防止 Alt+Shift+E 等组合键污染后续 Ctrl+Alt+C / 聊天指令）
            INPUT[] ups = new INPUT[9];
            int cnt = 0;
            ushort[][] groups = new ushort[][] {
                new ushort[] { VK_LMENU, VK_RMENU, VK_MENU },
                new ushort[] { VK_LSHIFT, VK_RSHIFT, VK_SHIFT },
                new ushort[] { VK_LCONTROL, VK_RCONTROL, VK_CONTROL }
            };
            for (int g = 0; g < groups.Length; g++)
            {
                ushort leftVk = groups[g][0];
                ushort rightVk = groups[g][1];
                ushort genVk = groups[g][2];
                bool leftDown = (GetAsyncKeyState(leftVk) & 0x8000) != 0;
                bool rightDown = (GetAsyncKeyState(rightVk) & 0x8000) != 0;
                if (leftDown) ups[cnt++] = MakeKey(leftVk, true, false);
                if (rightDown) ups[cnt++] = MakeKey(rightVk, true, rightVk == VK_RMENU || rightVk == VK_RCONTROL);
                if (!leftDown && !rightDown && (GetAsyncKeyState(genVk) & 0x8000) != 0)
                {
                    ups[cnt++] = MakeKey(genVk, true, false);
                }
            }
            if (cnt > 0)
            {
                SendInput((uint)cnt, ups, Marshal.SizeOf(typeof(INPUT)));
            }
        }

        // ===== 仓库高亮分层穿透绘制（UpdateLayeredWindow 32bpp ARGB 纯 GDI+ 输出） =====
        public const int WS_EX_TRANSPARENT = 0x00000020;
        public const int ULW_ALPHA = 0x00000002;
        public const byte AC_SRC_OVER = 0x00;
        public const byte AC_SRC_ALPHA = 0x01;

        [StructLayout(LayoutKind.Sequential)]
        public struct SIZE
        {
            public int cx;
            public int cy;
        }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        public struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct BITMAPINFOHEADER
        {
            public uint biSize;
            public int biWidth;
            public int biHeight;
            public ushort biPlanes;
            public ushort biBitCount;
            public uint biCompression;
            public uint biSizeImage;
            public int biXPelsPerMeter;
            public int biYPelsPerMeter;
            public uint biClrUsed;
            public uint biClrImportant;
        }

        [DllImport("user32.dll")]
        public static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll")]
        public static extern IntPtr CreateCompatibleDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        public static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        public static extern IntPtr SelectObject(IntPtr hdc, IntPtr hgdiobj);

        [DllImport("gdi32.dll")]
        public static extern bool DeleteObject(IntPtr hObject);

        [DllImport("gdi32.dll")]
        public static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFOHEADER pbmi, uint iUsage, out IntPtr ppvBits, IntPtr hSection, uint dwOffset);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);

        [DllImport("user32.dll")]
        public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("winmm.dll", CharSet = CharSet.Unicode)]
        public static extern uint mciSendString(string lpstrCommand, StringBuilder lpstrReturnString, uint uReturnLength, IntPtr hwndCallback);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        /// <summary>返回第一个 PathOfExile* 主窗口句柄（找不到返回 IntPtr.Zero）。</summary>
        public static IntPtr FindPoe2MainWindow()
        {
            IntPtr found = IntPtr.Zero;
            try
            {
                Process[] procs = Process.GetProcesses();
                try
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        Process p = procs[i];
                        if (p != null && p.ProcessName != null && p.ProcessName.StartsWith("PathOfExile", StringComparison.OrdinalIgnoreCase) && p.MainWindowHandle != IntPtr.Zero)
                        {
                            found = p.MainWindowHandle;
                            break;
                        }
                    }
                }
                finally
                {
                    for (int i = 0; i < procs.Length; i++)
                    {
                        try { if (procs[i] != null) procs[i].Dispose(); } catch { }
                    }
                }
            }
            catch { }
            return found;
        }

        /// <summary>计算 POE2 游戏客户区在屏幕上的矩形（找不到游戏窗口时返回 false）。</summary>
        public static bool TryGetPoe2ClientScreenRect(out RECT screenRect)
        {
            screenRect = new RECT();
            IntPtr hwnd = FindPoe2MainWindow();
            return TryGetClientScreenRectForWindow(hwnd, out screenRect);
        }

        /// <summary>P0-16：给定已缓存的 HWND 直接计算 POE2 客户区屏幕矩形（不枚举进程，供 60ms 脉冲定时器使用）。</summary>
        public static bool TryGetClientScreenRectForWindow(IntPtr hwnd, out RECT screenRect)
        {
            screenRect = new RECT();
            if (hwnd == IntPtr.Zero) return false;
            RECT cr;
            if (!GetClientRect(hwnd, out cr)) return false;
            POINT tl = new POINT();
            tl.X = 0;
            tl.Y = 0;
            POINT br = new POINT();
            br.X = cr.Right;
            br.Y = cr.Bottom;
            if (!ClientToScreen(hwnd, ref tl)) return false;
            if (!ClientToScreen(hwnd, ref br)) return false;
            screenRect.Left = tl.X;
            screenRect.Top = tl.Y;
            screenRect.Right = br.X;
            screenRect.Bottom = br.Y;
            return screenRect.Right > screenRect.Left && screenRect.Bottom > screenRect.Top;
        }

        private static INPUT MakeKey(ushort vk, bool keyUp)
        {
            return MakeKey(vk, keyUp, false);
        }

        private static INPUT MakeKey(ushort vk, bool keyUp, bool extended)
        {
            INPUT inp = new INPUT();
            inp.type = INPUT_KEYBOARD;
            inp.U.ki.wVk = vk;
            ushort scan = GetHardwareScanCode(vk);
            inp.U.ki.wScan = scan;
            uint flags = keyUp ? KEYEVENTF_KEYUP : 0;
            // P0-18：保留 wVk 并填充 wScan，但绝不再带 KEYEVENTF_SCANCODE——
            // 带 SCANCODE 时 SendInput 会忽略 wVk，非美式布局 / IME / 中文输入法下按键会被当成错误字符。
            if (extended) flags |= KEYEVENTF_EXTENDEDKEY;
            inp.U.ki.dwFlags = flags;
            return inp;
        }
    }

    internal sealed class ChildProcessJob : IDisposable
    {
        private IntPtr _handle;

        public ChildProcessJob()
        {
            _handle = NativeMethods.CreateJobObject(IntPtr.Zero, null);
            if (_handle == IntPtr.Zero) return;

            NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = NativeMethods.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            int len = Marshal.SizeOf(typeof(NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(len);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                NativeMethods.SetInformationJobObject(_handle, NativeMethods.JobObjectExtendedLimitInformation, ptr, (uint)len);
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
        }

        public void AddProcess(Process proc)
        {
            if (_handle == IntPtr.Zero || proc == null) return;
            try
            {
                NativeMethods.AssignProcessToJobObject(_handle, proc.Handle);
            }
            catch
            {
            }
        }

        public void Dispose()
        {
            if (_handle != IntPtr.Zero)
            {
                NativeMethods.CloseHandle(_handle);
                _handle = IntPtr.Zero;
            }
        }
    }
}
