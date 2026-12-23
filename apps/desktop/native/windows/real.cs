using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

namespace Aibo {
/// <summary>The keyboard and the mouse of the person, borrowed for a moment.</summary>
static class Real {
    [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x, y, data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct Key { public ushort code, sign; public int flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct Either { [FieldOffset(0)] public Mouse mouse; [FieldOffset(0)] public Key key; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public int type; public Either what; }
    [StructLayout(LayoutKind.Sequential)] struct Last { public uint size, time; }
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Last last);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point at);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int which);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(int one, int other, bool on);
    [DllImport("kernel32.dll")] static extern int GetCurrentThreadId();

    static readonly object hands = new object();
    /// <summary>When the keyboard or the mouse was used last, and that it was us.</summary>
    static uint ours;
    static uint Touched() {
        var last = new Last { size = 8 };
        GetLastInputInfo(ref last);
        return last.time;
    }
    public static uint Rest() { return Touched() == ours ? 60000 : (uint)Environment.TickCount - Touched(); }
    static bool dragging;
    static bool Down(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }
    /// <summary>Whether a key or a button of the mouse is held down by a person. Ours never are between two calls.</summary>
    static int Held() {
        if (!dragging && (Down(1) || Down(2))) return 2;
        for (int key = 8; key < 255; key++)
            if (Down(key) && !(key >= 16 && key <= 20) && key != 91 && key != 92 && !(key >= 160 && key <= 165)) return 1;
        return 0;
    }
    /// <summary>The person began to type or press while Aibo did.</summary>
    static bool stopped;
    static void Send(params Input[] inputs) {
        lock (hands) {
            if (stopped || (Touched() != ours && Held() != 0)) { stopped = true; throw new Trouble("busy"); }
            Give(inputs);
        }
    }
    static void Give(params Input[] inputs) {
        lock (hands) {
            if (Desk.Locked()) throw new Trouble("locked");
            if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length) throw new Trouble("no_input");
            Thread.Sleep(12);
            ours = Touched();
        }
    }
    static uint seen;
    /// <summary>What the person did since the last time this was asked: 0 nothing, 1 a key, 2 a press. To move
    /// the mouse or to turn its wheel is nothing.</summary>
    public static int Person(out Point at) {
        GetCursorPos(out at);
        lock (hands) {
            uint now = Touched();
            if (now == seen) return 0;
            seen = now;
            return now == ours || Down(18) || Down(91) || Down(92) ? 0 : Held();
        }
    }
    static Input Move(int x, int y, int flags) {
        // Places are told in parts of the whole desktop, all screens together.
        int left = GetSystemMetrics(76), top = GetSystemMetrics(77), width = GetSystemMetrics(78), height = GetSystemMetrics(79);
        var mouse = new Mouse {
            x = (int)Math.Ceiling((x - left) * 65536.0 / width), y = (int)Math.Ceiling((y - top) * 65536.0 / height),
            flags = flags | 0x8000 | 0x4000 | 1
        };
        return new Input { type = 0, what = new Either { mouse = mouse } };
    }
    static Input Button(int flags, int data = 0) {
        return new Input { type = 0, what = new Either { mouse = new Mouse { flags = flags, data = data } } };
    }

    // --- In front, and back ---
    static IntPtr before, held;
    static DateTime since;
    /// <summary>What the person was in before, to be given back.</summary>
    public static bool Borrowed { get { return before != IntPtr.Zero; } }
    public static bool Over(int ms) { return (DateTime.UtcNow - since).TotalMilliseconds > ms; }
    static bool Raise(IntPtr window) {
        for (int turn = 0; turn < 3; turn++) {
            // Whoever touched the keyboard or the mouse last may put a window in front.
            Give(Button(1));
            SetForegroundWindow(window);
            for (int i = 0; i < 12; i++) {
                if (Desk.RootOf(Desk.GetForegroundWindow()) == window) return true;
                Thread.Sleep(15);
            }
            int process, theirs = Desk.GetWindowThreadProcessId(Desk.GetForegroundWindow(), out process);
            int mine = GetCurrentThreadId();
            if (theirs == 0 || !AttachThreadInput(mine, theirs, true)) continue;
            try { BringWindowToTop(window); SetForegroundWindow(window); } finally { AttachThreadInput(mine, theirs, false); }
        }
        return Desk.RootOf(Desk.GetForegroundWindow()) == window;
    }
    /// <summary>Puts the window in front while the person rests from the keyboard and the mouse.</summary>
    public static void Front(IntPtr window, int patience) {
        since = DateTime.UtcNow;
        if (Desk.Locked()) throw new Trouble("locked");
        var until = DateTime.UtcNow.AddMilliseconds(patience);
        // Where it is in front already the person is watching, and only has to let the mouse rest.
        while (Rest() < (Desk.RootOf(Desk.GetForegroundWindow()) == window ? 250 : 900)) {
            if (DateTime.UtcNow > until) throw new Trouble("busy");
            Thread.Sleep(40);
        }
        var front = Desk.GetForegroundWindow();
        stopped = false;
        ours = Touched();
        since = DateTime.UtcNow;
        if (Desk.RootOf(front) == window) return;
        if (before == IntPtr.Zero && front != IntPtr.Zero) before = Desk.RootOf(front);
        held = window;
        if (!Raise(window)) { before = IntPtr.Zero; throw new Trouble("no_front"); }
        since = DateTime.UtcNow;
    }
    public static void Back() {
        var window = before;
        before = IntPtr.Zero;
        stopped = false;
        // Whoever went somewhere else in the meantime stays there.
        if (window == IntPtr.Zero || !Desk.IsWindow(window) || Desk.IsIconic(window)) return;
        if (Desk.RootOf(Desk.GetForegroundWindow()) == held) Raise(window);
    }
    public static void Keep() { before = IntPtr.Zero; }
    public static bool Show(IntPtr window) { return Raise(window); }

    // --- Pressing and writing ---
    public static void Press(Point at, int button, int times, Point? to) {
        int down = button == 2 ? 8 : 2, up = button == 2 ? 16 : 4;
        Point place;
        GetCursorPos(out place);
        Send(Move(at.X, at.Y, 0));
        Thread.Sleep(30);
        if (to.HasValue) {
            dragging = true;
            try {
                Send(Button(down));
                for (int part = 1; part <= 12; part++) {
                    Send(Move(at.X + (to.Value.X - at.X) * part / 12, at.Y + (to.Value.Y - at.Y) * part / 12, 0));
                    Thread.Sleep(14);
                }
            } finally {
                // Whatever happens, the button does not stay down.
                SendInput(1, new[] { Button(up) }, Marshal.SizeOf(typeof(Input)));
                ours = Touched();
                dragging = false;
            }
        } else for (int i = 0; i < times; i++) Send(Button(down), Button(up));
        // The pointer goes back to where the person left it, unless it has to stay for a menu. Some
        // programs only look where it is once they come to it.
        if (button == 2) return;
        Thread.Sleep(40);
        Desk.Answers(Desk.WindowFromPoint(at), 300);
        Send(Move(place.X, place.Y, 0));
    }
    public static void Wheel(Point at, int down, int across) {
        Point place;
        GetCursorPos(out place);
        Send(Move(at.X, at.Y, 0));
        if (down != 0) Send(Button(0x800, -down));
        if (across != 0) Send(Button(0x1000, across));
        Thread.Sleep(20);
        Send(Move(place.X, place.Y, 0));
    }
    static Input KeyOf(int code, bool up, int sign = 0) {
        // The arrows and their neighbours are told apart from those on the number pad.
        bool far = (code >= 33 && code <= 46 && code != 43) || code == 91 || code == 92 || code == 93;
        var key = new Key { code = (ushort)code, sign = (ushort)sign, flags = (sign != 0 ? 4 : far ? 1 : 0) | (up ? 2 : 0) };
        return new Input { type = 1, what = new Either { key = key } };
    }
    /// <summary>A new line in the box of a message must not send what is written so far.</summary>
    public static void Write(string text, bool message = false) {
        text = text.Replace("\r\n", "\n");
        var list = new List<Input>();
        foreach (char c in text) {
            int code = c == '\n' ? 13 : c == '\t' ? 9 : 0;
            bool shift = code == 13 && message;
            if (shift) list.Add(KeyOf(16, false));
            list.Add(KeyOf(code, false, code == 0 ? c : 0));
            list.Add(KeyOf(code, true, code == 0 ? c : 0));
            if (shift) list.Add(KeyOf(16, true));
            if (list.Count < 60) continue;
            Send(list.ToArray());
            list.Clear();
            Thread.Sleep(6);
        }
        if (list.Count > 0) Send(list.ToArray());
    }
    static readonly Dictionary<string, int> names = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) {
        { "Enter", 13 }, { "Return", 13 }, { "Escape", 27 }, { "Esc", 27 }, { "Tab", 9 }, { "Backspace", 8 }, { "Delete", 46 },
        { "Del", 46 }, { "Insert", 45 }, { "Home", 36 }, { "End", 35 }, { "PageUp", 33 }, { "PageDown", 34 }, { "ArrowLeft", 37 },
        { "ArrowUp", 38 }, { "ArrowRight", 39 }, { "ArrowDown", 40 }, { "Left", 37 }, { "Up", 38 }, { "Right", 39 },
        { "Down", 40 }, { "Space", 32 }, { "Plus", 187 }, { "Minus", 189 }, { "Menu", 93 }, { "ContextMenu", 93 },
        { "+", 187 }, { "=", 187 }, { "-", 189 }, { ",", 188 }, { ".", 190 }, { "/", 191 }, { ";", 186 }, { "'", 222 },
        { "[", 219 }, { "]", 221 }, { "\\", 220 }, { "`", 192 }
    };
    static readonly Dictionary<string, int> holds = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) {
        { "Control", 17 }, { "Ctrl", 17 }, { "Shift", 16 }, { "Alt", 18 }
    };
    public static void Tap(string said, int times) {
        var parts = said.EndsWith("++") ? said.Substring(0, said.Length - 2).Split('+').Concat(new[] { "+" }).ToArray()
            : said.Length == 1 ? new[] { said } : said.Split('+');
        if (parts.Length == 1 && said.Length == 1) { for (int i = 0; i < times; i++) Write(said); return; }
        var held = new List<int>();
        int code = 0;
        for (int i = 0; i < parts.Length; i++) {
            var part = parts[i].Trim();
            if (i < parts.Length - 1) {
                // The key of Windows itself and whatever the system keeps for itself are left alone.
                if (!holds.TryGetValue(part, out code)) throw new Trouble("unknown_key");
                held.Add(code);
            } else if (part.Length == 1 && Char.IsLetterOrDigit(part[0]) && part[0] < 128) code = Char.ToUpperInvariant(part[0]);
            else if (Regex.IsMatch(part, "^F([1-9]|1[0-2])$", RegexOptions.IgnoreCase)) code = 111 + Int32.Parse(part.Substring(1));
            else if (!names.TryGetValue(part, out code)) throw new Trouble("unknown_key");
        }
        var list = new List<Input>();
        foreach (int key in held) list.Add(KeyOf(key, false));
        for (int i = 0; i < times; i++) { list.Add(KeyOf(code, false)); list.Add(KeyOf(code, true)); }
        held.Reverse();
        foreach (int key in held) list.Add(KeyOf(key, true));
        Send(list.ToArray());
    }
}
}
