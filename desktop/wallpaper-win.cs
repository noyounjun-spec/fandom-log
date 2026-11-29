// 덕질로그 Windows 살아있는 바탕화면 도우미
// - 덕질로그 창을 바탕화면 그림 자리(WorkerW)에 넣어서, 아이콘 뒤에서 '진짜 바탕화면'이 되게 함
// - 바탕화면을 클릭하면 그 클릭을 덕질로그 창으로 전달 (Wallpaper Engine·Lively와 같은 방식)
// - 바탕화면 아이콘 숨기기/보이기
// PowerShell(Add-Type)로 실행 중에 컴파일돼요. Windows PowerShell 5.1(C# 5)에서 되도록 예전 문법만 사용.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class FandomWall
{
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] public struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    public delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc f, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

    // 노트북 화면 배율(125%·150% 등)과 상관없이 실제 픽셀 좌표로 계산하도록 (-4 = 모니터별 DPI 인식 v2)
    static void PixelPerfect() { try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { } }
    static string ClassOf(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }

    // ── 바탕화면 그림 자리(WorkerW) 찾기 ──
    static IntPtr found;
    public static IntPtr FindWorkerW()
    {
        IntPtr progman = FindWindow("Progman", null);
        IntPtr res;
        // 바탕화면 그림 뒤에 WorkerW 층을 만들어 달라고 요청 (배경 앱들이 쓰는 방법)
        SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(0x1), 0, 1000, out res);
        SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, 0, 1000, out res);
        found = IntPtr.Zero;
        EnumWindows(delegate (IntPtr top, IntPtr l)
        {
            IntPtr view = FindWindowEx(top, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (view != IntPtr.Zero) found = FindWindowEx(IntPtr.Zero, top, "WorkerW", null);
            return true;
        }, IntPtr.Zero);
        // Windows 11 24H2부터는 WorkerW가 Progman 안에 있어요
        if (found == IntPtr.Zero) found = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
        return found;
    }

    // ── 아이콘 층(바탕화면 아이콘 목록) ──
    static IntPtr defView;
    static IntPtr FindIconList()
    {
        defView = FindWindowEx(FindWindow("Progman", null), IntPtr.Zero, "SHELLDLL_DefView", null);
        if (defView == IntPtr.Zero)
        {
            EnumWindows(delegate (IntPtr top, IntPtr l)
            {
                IntPtr v = FindWindowEx(top, IntPtr.Zero, "SHELLDLL_DefView", null);
                if (v != IntPtr.Zero) defView = v;
                return true;
            }, IntPtr.Zero);
        }
        return defView == IntPtr.Zero ? IntPtr.Zero : FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
    }
    public static bool ShowIcons(bool show)
    {
        IntPtr list = FindIconList();
        if (list == IntPtr.Zero) return false;
        ShowWindow(list, show ? 5 : 0);
        return true;
    }

    // ── 덕질로그 창을 바탕화면 자리에 넣기 / 빼기 ──
    static IntPtr target;
    public static string Attach(long hwnd, int x, int y, int w, int h)
    {
        PixelPerfect();
        IntPtr worker = FindWorkerW();
        if (worker == IntPtr.Zero) return "ERR no WorkerW";
        target = new IntPtr(hwnd);
        if (!IsWindow(target)) return "ERR bad window " + hwnd;
        IntPtr prev = SetParent(target, worker);
        int err = Marshal.GetLastWin32Error();
        SetWindowPos(target, IntPtr.Zero, x, y, w, h, 0x0040 | 0x0004 | 0x0010); // 보이기 · 순서 유지 · 활성화 안 함
        // GetParent는 이런 창에서 진짜 부모를 안 알려 줘서, GetAncestor(1 = 진짜 부모)로 확인
        IntPtr real = GetAncestor(target, 1);
        Emit("LOG attach worker=" + worker.ToString("X") + " in=" + ClassOf(GetAncestor(worker, 1)) + " setparent=" + prev.ToString("X") + " err=" + err + " parent-now=" + real.ToString("X") + " rect=" + x + "," + y + "," + w + "x" + h);
        return real == worker ? "OK" : "ERR SetParent failed (err " + err + ")";
    }
    // ── 새 방식: 덕질로그 창을 '모든 창의 맨 아래'로 (바탕화면 위, 다른 프로그램 아래) ──
    // 창이 진짜 클릭을 그대로 받아서 가장 확실해요
    public static string SendToBottom(long hwnd)
    {
        PixelPerfect();
        IntPtr h = new IntPtr(hwnd);
        if (!IsWindow(h)) return "ERR bad window";
        // HWND_BOTTOM(1), 위치·크기 그대로(1|2), 활성화 안 함(0x10)
        bool ok = SetWindowPos(h, new IntPtr(1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
        return ok ? "OK" : "ERR SetWindowPos " + Marshal.GetLastWin32Error();
    }
    public static void Detach()
    {
        if (target != IntPtr.Zero) SetParent(target, IntPtr.Zero);
        target = IntPtr.Zero;
    }

    // ── 바탕화면 클릭을 덕질로그 창으로 전달 ──
    static HookProc proc; // 지워지지 않게 붙잡아 둠
    static IntPtr hook;
    static uint hookThread;
    static bool leftDown;
    static bool IsDesktop(IntPtr h)
    {
        string c = ClassOf(h);
        // 아이콘 층·바탕화면을 누른 것만 전달 (덕질로그 창에 직접 들어간 클릭은 그대로 둠)
        return c == "SysListView32" || c == "SHELLDLL_DefView" || c == "WorkerW" || c == "Progman";
    }
    // 바탕화면에서 일어난 마우스 움직임을 앱에 알려 줌 (앱이 공식 입력 기능으로 덕질로그 창에 전달)
    // 한 줄씩: "EV M x y" 움직임 · "EV D x y" 누름 · "EV U x y" 뗌 · "EV W x y 휠값"  (x, y는 덕질로그 창 안의 실제 픽셀)
    static readonly object outLock = new object();
    static uint lastMove;
    static int clicks;
    static void Emit(string line) { lock (outLock) { Console.Out.WriteLine(line); Console.Out.Flush(); } }
    static IntPtr OnMouse(int code, IntPtr w, IntPtr l)
    {
        if (code >= 0 && target != IntPtr.Zero)
        {
            MSLLHOOKSTRUCT s = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(l, typeof(MSLLHOOKSTRUCT));
            int msg = w.ToInt32();
            if (msg == 0x0201 && clicks < 40) { clicks++; IntPtr under = WindowFromPoint(s.pt); Emit("LOG click at " + s.pt.X + "," + s.pt.Y + " on " + ClassOf(under) + " desktop=" + IsDesktop(under)); }
            if (IsDesktop(WindowFromPoint(s.pt)) || (leftDown && msg == 0x0202))
            {
                POINT p = s.pt;
                ScreenToClient(target, ref p);
                string xy = p.X + " " + p.Y;
                if (msg == 0x0200) { if (s.time - lastMove >= 30 || leftDown) { lastMove = s.time; Emit("EV M " + xy); } }
                else if (msg == 0x0201) { leftDown = true; Emit("EV D " + xy); }
                else if (msg == 0x0202) { leftDown = false; Emit("EV U " + xy); }
                else if (msg == 0x020A) Emit("EV W " + xy + " " + ((short)(s.mouseData >> 16)));
            }
        }
        return CallNextHookEx(hook, code, w, l);
    }
    public static void StartForwarding()
    {
        if (hook != IntPtr.Zero) return;
        Thread t = new Thread(delegate ()
        {
            PixelPerfect();
            proc = new HookProc(OnMouse);
            hookThread = GetCurrentThreadId();
            hook = SetWindowsHookEx(14, proc, GetModuleHandle(null), 0); // 14 = 마우스(전체)
            Emit(hook != IntPtr.Zero ? "LOG hook OK" : "LOG hook FAIL error=" + Marshal.GetLastWin32Error());
            MSG m;
            while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
            UnhookWindowsHookEx(hook);
            hook = IntPtr.Zero;
        });
        t.IsBackground = true;
        t.Start();
    }
    public static void StopForwarding()
    {
        if (hookThread != 0) PostThreadMessage(hookThread, 0x0012, IntPtr.Zero, IntPtr.Zero); // WM_QUIT
        hookThread = 0;
    }
    public static int ScreenW() { return GetSystemMetrics(0); }
    public static int ScreenH() { return GetSystemMetrics(1); }
}
