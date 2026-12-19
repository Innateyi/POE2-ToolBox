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

        public const int WH_MOUSE_LL = 14;
        public const int WM_MOUSEWHEEL = 0x020A;

        public const uint INPUT_KEYBOARD = 1;
        public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint KEYEVENTF_UNICODE = 0x0004;

        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int MA_ACTIVATE = 1;
        public const int MA_NOACTIVATE = 3;
        public const int WM_KEYDOWN = 0x0100;

        public const int VK_LBUTTON = 0x01;
        public const ushort VK_CONTROL = 0x11;
        public const ushort VK_ESCAPE = 0x1B;
        public const ushort VK_MENU = 0x12; // Alt
        public const ushort VK_RETURN = 0x0D;
        public const ushort VK_LEFT = 0x25;
        public const ushort VK_RIGHT = 0x27;
        public const ushort VK_C = 0x43;
        public const ushort VK_V = 0x56;

        public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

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

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("dwmapi.dll")]
        public static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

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

        public static void TrimWorkingSet()
        {
            try
            {
                GC.Collect();
                GC.WaitForPendingFinalizers();
                GC.Collect();
                SetProcessWorkingSetSize(Process.GetCurrentProcess().Handle, (IntPtr)(-1), (IntPtr)(-1));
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
                    return procName.StartsWith("PathOfExile", StringComparison.OrdinalIgnoreCase);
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
                        if (p.ProcessName != null && p.ProcessName.StartsWith("PathOfExile", StringComparison.OrdinalIgnoreCase) && p.MainWindowHandle != IntPtr.Zero)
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
                inputs[idx++] = MakeKey(VK_MENU, false);
            }
            inputs[idx++] = MakeKey(vk, false);
            inputs[idx++] = MakeKey(vk, true);
            if (alt)
            {
                inputs[idx++] = MakeKey(VK_MENU, true);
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
                        if (p != null && p.ProcessName != null && p.ProcessName.StartsWith("PathOfExile", StringComparison.OrdinalIgnoreCase))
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
            if ((GetAsyncKeyState(VK_MENU) & 0x8000) != 0)
            {
                INPUT[] up = new INPUT[1];
                up[0] = MakeKey(VK_MENU, true);
                SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
            }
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
            inp.U.ki.wScan = 0;
            uint flags = keyUp ? KEYEVENTF_KEYUP : 0;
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
