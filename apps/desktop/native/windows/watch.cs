using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Threading;
using Facts = System.Collections.Generic.Dictionary<string, object>;

namespace Aibo {
/// <summary>Follows the window Aibo is in: where it is, for the picture of her hand on top of it, and
/// whether the person goes on in it themself. Gives the keyboard back once she no longer needs it.</summary>
static class Watch {
    static IntPtr root, over;
    static bool minds, fronted;
    static Thread runs;
    static Box was;
    static IntPtr under;
    static bool shown;

    public static void On(IntPtr window, IntPtr overlay) {
        if (window != root) { was = new Box(); shown = false; under = IntPtr.Zero; }
        over = overlay;
        minds = true;
        root = window;
        if (runs != null) return;
        runs = new Thread(Run) { IsBackground = true };
        runs.Start();
    }
    public static void Mind(bool on) { minds = on; }
    public static void Off() { root = IntPtr.Zero; Real.Back(); }

    static void Say(string what, IntPtr window, Facts more = null) {
        var facts = more ?? new Facts();
        facts["event"] = what;
        facts["window"] = window.ToString();
        Loop.Say(facts);
    }
    static void Run() {
        Desk.RealDots();
        while (true) {
            Thread.Sleep(40);
            var window = root;
            try {
                if (Real.Borrowed && Real.Over(700) && (window == IntPtr.Zero || Real.Over(6000) || !Menu(window))) Real.Back();
                if (window == IntPtr.Zero) continue;
                if (!Desk.IsWindow(window)) {
                    if (root == window) root = IntPtr.Zero;
                    Say("closed", window);
                    continue;
                }
                Person(window);
                Follow(window);
            } catch (Exception wrong) { Say("trouble", window, new Facts { { "detail", wrong.Message } }); Thread.Sleep(400); }
        }
    }
    static bool Menu(IntPtr window) {
        return Desk.Group(window).Any(w => w != window && Desk.Title(w).Length == 0);
    }
    static void Person(IntPtr window) {
        Point at;
        int did = Real.Person(out at);
        bool front = Desk.RootOf(Desk.GetForegroundWindow()) == window;
        // To bring it to the front or to move it is no wish to go on in it.
        bool inside = did == 1 || (did == 2 && at.Y > Desk.Frame(window).Top + 44
            && Desk.Group(window).Contains(Desk.GetAncestor(Desk.WindowFromPoint(at), 2)));
        if (did != 0 && Real.Borrowed) Real.Back();
        else if (inside && front && fronted && minds) { minds = false; Say("taken", window); }
        fronted = front;
    }
    static void Follow(IntPtr window) {
        bool folded = Desk.IsIconic(window) || !Desk.Shown(window);
        var group = folded ? null : Desk.Group(window);
        var box = folded ? new Box() : Hand.Around(group);
        if (over != IntPtr.Zero && Desk.IsWindow(over)) {
            if (folded) { if (shown) Desk.ShowWindow(over, 0); }
            else {
                // Right above what it belongs to, and below whatever the person has put over that.
                var above = Desk.GetWindow(group[0], 3);
                bool same = above == over;
                if (!same || !shown || !box.Equals(was)) {
                    if (!same && !Desk.Topmost(group[0]) && Desk.Topmost(over)) Desk.SetWindowPos(over, (IntPtr)(-2), 0, 0, 0, 0, 0x13);
                    Desk.SetWindowPos(over, same ? IntPtr.Zero : above, box.Left, box.Top, box.Width, box.Height, 0x50 | (same ? 4 : 0));
                }
            }
        }
        bool front = !folded && fronted;
        if (box.Equals(was) && shown == !folded && under == (IntPtr)(front ? 1 : 0)) return;
        was = box;
        shown = !folded;
        under = (IntPtr)(front ? 1 : 0);
        Say("place", window, new Facts { { "box", new[] { box.Left, box.Top, box.Width, box.Height } }, { "shown", shown }, { "front", front } });
    }
}
}
