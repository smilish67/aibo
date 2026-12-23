using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;

namespace Aibo {
/// <summary>Something that has a name in Core, so that Aibo can say what is the matter.</summary>
class Trouble : Exception {
    public readonly string Detail;
    public Trouble(string code, string detail = null) : base(code) { Detail = detail; }
}

[StructLayout(LayoutKind.Sequential)]
struct Box {
    public int Left, Top, Right, Bottom;
    public int Width { get { return Right - Left; } }
    public int Height { get { return Bottom - Top; } }
}

// --- Windows of the desktop -------------------------------------------------------------------------
static class Desk {
    delegate bool Visit(IntPtr window, IntPtr cookie);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr cookie);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, int which);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, int which);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point at);
    [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int most);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string title);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Box box);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, int how);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr w, IntPtr l, int how, int ms, out IntPtr result);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int which, out int value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int which, out Box value, int size);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(int flags, bool inherit, int access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr of, int which, StringBuilder text, int size, out int needed);

    public static bool Topmost(IntPtr window) { return (GetWindowLong(window, -20) & 8) != 0; }
    /// <summary>Every place is told in the dots of the screen, whatever its scale.</summary>
    public static void RealDots() {
        try { SetThreadDpiAwarenessContext((IntPtr)(-4)); } catch (EntryPointNotFoundException) { }
    }
    [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr window);
    /// <summary>How much larger everything is drawn on its screen.</summary>
    public static double Scale(IntPtr window) {
        try { return Math.Max(96, GetDpiForWindow(window)) / 96.0; } catch (EntryPointNotFoundException) { return 1; }
    }
    public static int ProcessOf(IntPtr window) {
        int id;
        GetWindowThreadProcessId(window, out id);
        return id;
    }
    public static string Title(IntPtr window) {
        var text = new StringBuilder(512);
        GetWindowText(window, text, text.Capacity);
        return text.ToString();
    }
    public static string Kind(IntPtr window) {
        var text = new StringBuilder(256);
        GetClassName(window, text, text.Capacity);
        return text.ToString();
    }
    public static bool Shown(IntPtr window) {
        int cloaked;
        return IsWindowVisible(window)
            && !(DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0);
    }
    /// <summary>Where it is, without the invisible edge Windows puts around it.</summary>
    public static Box Frame(IntPtr window) {
        Box box;
        if (DwmGetWindowAttribute(window, 9, out box, 16) != 0 || box.Width <= 0) GetWindowRect(window, out box);
        return box;
    }
    public static Box Whole(IntPtr window) {
        Box box;
        GetWindowRect(window, out box);
        return box;
    }
    /// <summary>All of them, the front one first.</summary>
    public static List<IntPtr> All() {
        var list = new List<IntPtr>();
        EnumWindows(delegate(IntPtr window, IntPtr cookie) { list.Add(window); return true; }, IntPtr.Zero);
        return list;
    }
    static readonly HashSet<string> Shell = new HashSet<string> {
        "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "XamlExplorerHostIslandWindow",
        "TopLevelWindowForOverflowXamlIsland", "Windows.UI.Core.CoreWindow"
    };
    /// <summary>One that a person would call a window: it stands in the task bar.</summary>
    public static bool Ordinary(IntPtr window) {
        if (!Shown(window) || Shell.Contains(Kind(window)) || Title(window).Length == 0) return false;
        int more = GetWindowLong(window, -20);
        if ((more & 0x40000) != 0) return true;
        return (more & 0x80) == 0 && (more & 0x08000000) == 0 && GetWindow(window, 4) == IntPtr.Zero;
    }
    /// <summary>One with a title bar that belongs to another window: a question, a search, settings.</summary>
    public static bool Dialog(IntPtr window) {
        return Shown(window) && !IsIconic(window) && GetWindow(window, 4) != IntPtr.Zero && Title(window).Length > 0
            && (GetWindowLong(window, -16) & 0xC00000) == 0xC00000 && (GetWindowLong(window, -20) & 0x08000000) == 0;
    }
    /// <summary>A program from the store lives in a frame that belongs to another process.</summary>
    public static int Lives(IntPtr window) {
        if (Kind(window) == "ApplicationFrameWindow") {
            var inner = FindWindowEx(window, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null);
            if (inner != IntPtr.Zero) return ProcessOf(inner);
        }
        return ProcessOf(window);
    }
    /// <summary>What Windows itself lays over every program: hints, shadows, the language one writes in.</summary>
    static readonly HashSet<string> Extra = new HashSet<string> {
        "tooltips_class32", "SysShadow", "IME", "MSCTFIME UI", "CiceroUIWndFrame", "UAC_InputIndicatorOverlayWnd"
    };
    static bool Belongs(IntPtr window, IntPtr root) {
        for (int i = 0; i < 8 && window != IntPtr.Zero; i++) {
            if (window == root) return true;
            window = GetWindow(window, 4);
        }
        return false;
    }
    /// <summary>A window with its dialogs, menus and open lists, the front one first.</summary>
    public static List<IntPtr> Group(IntPtr root) {
        int process = Lives(root);
        var list = new List<IntPtr>();
        foreach (var window in All()) {
            if (window == root) { list.Add(window); continue; }
            if (!Shown(window) || IsIconic(window)) continue;
            var box = Whole(window);
            if (box.Width < 9 || box.Height < 9 || Extra.Contains(Kind(window))) continue;
            bool loose = ProcessOf(window) == process && GetWindow(window, 4) == IntPtr.Zero
                && (GetWindowLong(window, -16) & unchecked((int)0x80C00000)) == unchecked((int)0x80000000)
                && (GetWindowLong(window, -20) & 0x20) == 0 && !Shell.Contains(Kind(window)) && !Ordinary(window);
            if (loose || Belongs(window, root)) list.Add(window);
        }
        return list;
    }
    /// <summary>The window of a person that a place or a control belongs to.</summary>
    public static IntPtr RootOf(IntPtr window) {
        var top = GetAncestor(window, 2);
        for (int i = 0; i < 8; i++) {
            var owner = GetWindow(top, 4);
            if (owner == IntPtr.Zero || !IsWindowVisible(owner)) break;
            top = owner;
        }
        return top;
    }
    /// <summary>Whether it has worked off what it was told.</summary>
    public static bool Answers(IntPtr window, int ms) {
        IntPtr result;
        return SendMessageTimeout(window, 0, IntPtr.Zero, IntPtr.Zero, 2, ms, out result) != IntPtr.Zero;
    }
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(int thread);
    [DllImport("kernel32.dll")] static extern int GetCurrentThreadId();
    static string NameOf(IntPtr desktop) {
        int needed;
        var name = new StringBuilder(128);
        return GetUserObjectInformation(desktop, 2, name, 256, out needed) ? name.ToString() : "";
    }
    /// <summary>The keyboard and the mouse belong to another desktop: that of the locked PC, or the one on
    /// which Windows asks whether a program may change the system. What is sent now would land there.</summary>
    public static bool Locked() {
        var desktop = OpenInputDesktop(0, false, 1);
        if (desktop == IntPtr.Zero) return true;
        try { return NameOf(desktop) != NameOf(GetThreadDesktop(GetCurrentThreadId())); }
        finally { CloseDesktop(desktop); }
    }
}
}
