using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Facts = System.Collections.Generic.Dictionary<string, object>;

namespace Aibo {
/// <summary>What she does to a thing in a window.</summary>
static class Hand {
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr on, int how);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr window, Point at, int which);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref Point at);
    [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr window);

    static Reader reader;
    public static Reader Eyes { get { return reader ?? (reader = new Reader()); } }

    /// <summary>What went wrong, in one word.</summary>
    public static Trouble Told(Exception wrong) {
        var known = wrong as Trouble;
        if (known != null) return known;
        if (wrong is TargetInvocationException && wrong.InnerException != null) return Told(wrong.InnerException);
        switch (Marshal.GetHRForException(wrong)) {
            case unchecked((int)0x80040201): case unchecked((int)0x800706BA): case unchecked((int)0x80010108): return new Trouble("gone");
            case unchecked((int)0x80040200): return new Trouble("off");
            case unchecked((int)0x80131505): case unchecked((int)0x800705B4): return new Trouble("stuck");
            case unchecked((int)0x80070005): return new Trouble("above");
        }
        return new Trouble("failed", wrong.GetType().Name + ": " + wrong.Message);
    }
    /// <summary>A press has not come back. From then on this program tells this helper nothing more, only a new one.</summary>
    public static bool Pending;
    /// <summary>A program that answers with a question only goes on once that is answered. Nobody waits for it here.</summary>
    static bool Soon(int ms, Action act) {
        Exception wrong = null;
        var thread = new Thread(() => {
            Desk.RealDots();
            try { act(); } catch (Exception e) { wrong = e; }
        });
        thread.IsBackground = true;
        thread.Start();
        if (!thread.Join(ms)) { Pending = true; return false; }
        if (wrong != null) throw Told(wrong);
        return true;
    }
    static T Now<T>(IElement e, int property, T otherwise) {
        object value;
        try { value = e.Now(property); } catch (COMException) { return otherwise; }
        return value is T ? (T)value : otherwise;
    }
    static bool Has(IElement e, int property) { return Now(e, property, false); }

    // --- The controls Windows has always had. They are told by messages, which nobody has to wait for,
    // and tell their program about it themselves ---
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr w, string text, int how, int ms, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr w, StringBuilder text, int how, int ms, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr w, IntPtr l, int how, int ms, out IntPtr result);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
    public static int Ask(IntPtr window, int message, int w = 0, long l = 0) {
        IntPtr result;
        return SendMessageTimeout(window, message, (IntPtr)w, (IntPtr)l, 2, 1500, out result) == IntPtr.Zero ? -1 : (int)(long)result;
    }
    static readonly Regex buttons = new Regex(@"^(Button|T(Button|BitBtn|CheckBox|RadioButton)|WindowsForms\d+\.BUTTON\..*)$", RegexOptions.IgnoreCase);
    static readonly Regex edits = new Regex(@"^(Edit|T(Edit|Memo|RichEdit)|RichEdit.*|WindowsForms\d+\.(EDIT|RichEdit.*)\..*)$", RegexOptions.IgnoreCase);
    static readonly Regex combos = new Regex(@"^(ComboBox|TComboBox|WindowsForms\d+\.COMBOBOX\..*)$", RegexOptions.IgnoreCase);
    static IntPtr Old(IElement e, Regex kind) {
        var window = (IntPtr)Now(e, 30020, 0);
        return window != IntPtr.Zero && kind.IsMatch(Desk.Kind(window)) ? window : IntPtr.Zero;
    }
    static string TextOf(IntPtr window, int length, int message, int w) {
        if (length <= 0 || length > 400000) return "";
        var text = new StringBuilder(length + 2);
        IntPtr result;
        SendMessageTimeout(window, message, (IntPtr)w, text, 2, 1500, out result);
        return text.ToString();
    }
    /// <summary>What a list that folds out has to choose from, without folding it out.</summary>
    public static List<string> Choices(IntPtr window) {
        if (!combos.IsMatch(Desk.Kind(window))) return null;
        int style = GetWindowLong(window, -16), count = Ask(window, 0x146);
        // One that draws its lines itself may have no words for them.
        if ((style & 0x30) != 0 && (style & 0x200) == 0) return null;
        var list = new List<string>();
        for (int i = 0; i < count && i < 300; i++) list.Add(TextOf(window, Ask(window, 0x149, i), 0x148, i));
        return list;
    }
    static bool Pick(IntPtr combo, string wanted) {
        var all = Choices(combo);
        if (all == null || all.Count == 0) return false;
        int at = Nearest(all, wanted);
        if (at < 0) throw new Trouble("no_option");
        if (Ask(combo, 0x14E, at) < 0) return false;
        // Whoever changes it from outside has to say so.
        var parent = Desk.GetAncestor(combo, 1);
        foreach (int what in new[] { 9, 1, 5 }) Ask(parent, 0x111, (what << 16) | (GetDlgCtrlID(combo) & 0xFFFF), (long)combo);
        return true;
    }
    static readonly Regex lists = new Regex(@"^(ListBox|TListBox|SysTabControl32|WindowsForms\d+\.(LISTBOX|SysTabControl32)\..*)$", RegexOptions.IgnoreCase);
    /// <summary>A line of an old list or one of its tabs, pressed where it lies, without the mouse.</summary>
    static bool Line(IElement e, int times) {
        int type = Now(e, 30003, 0);
        if ((type != 50007 && type != 50019) || Now(e, 30020, 0) != 0) return false;
        IElement list = null;
        try { list = Eyes.Eyes.Walker().Parent(e); } catch (COMException) { }
        var window = list == null ? IntPtr.Zero : Old(list, lists);
        if (window == IntPtr.Zero) return false;
        var box = Meet(BoxOf(e), Desk.Whole(window));
        if (box.Width <= 0 || box.Height <= 0) return false;
        var at = new Point((box.Left + box.Right) / 2, (box.Top + box.Bottom) / 2);
        ScreenToClient(window, ref at);
        var place = (IntPtr)((at.Y << 16) | (at.X & 0xFFFF));
        for (int i = 0; i < times; i++) {
            PostMessage(window, i == 0 ? 0x201 : 0x203, (IntPtr)1, place);
            PostMessage(window, 0x202, IntPtr.Zero, place);
        }
        Desk.Answers(window, 1500);
        return Now(e, 30079, false);
    }
    static bool Put(IntPtr edit, string text, bool add, bool secret) {
        bool lines = (GetWindowLong(edit, -16) & 4) != 0;
        text = Regex.Replace(text, @"\r\n?|\n", lines ? "\r\n" : " ");
        int all = 0x7FFFFFFF;
        if (Ask(edit, 0xB1, add ? all : 0, add ? all : -1) < 0) return false;
        var before = add ? TextOf(edit, Ask(edit, 0xE), 0xD, Ask(edit, 0xE) + 1) : "";
        IntPtr result;
        // With this one it can be undone in the program.
        if (SendMessageTimeout(edit, 0xC2, (IntPtr)1, text, 2, 2500, out result) == IntPtr.Zero) return false;
        // What a password field holds, Windows tells nobody.
        return secret || Plain(TextOf(edit, Ask(edit, 0xE), 0xD, Ask(edit, 0xE) + 1)) == Plain(before + text);
    }

    /// <summary>What a press changes in something that can be on, picked or open.</summary>
    static string StateOf(IElement e) {
        return Now(e, 30086, 9) + "/" + Now(e, 30079, false) + "/" + Now(e, 30070, 9);
    }
    static bool Turned(IElement e, string before) {
        for (int i = 0; i < 12; i++) {
            Thread.Sleep(40);
            try { if (StateOf(e) != before) return true; } catch (COMException) { return true; }
        }
        return false;
    }

    /// <summary>One way to press something that needs neither the window in front nor the mouse.</summary>
    static bool Quietly(IElement e, int times) {
        int type = Now(e, 30003, 0);
        // In a list one press picks and two open. Elsewhere one press does it.
        bool row = type == 50007 || type == 50019 || type == 50024 || type == 50029 || type == 50013;
        var ways = times > 1 ? "i" : type == 50003 ? "x" : row ? "sitx" : "itxs";
        // Whether it did something can be seen on whatever has a state.
        if (Line(e, times)) return true;
        bool shows = Has(e, 30041) || Has(e, 30036) || (Has(e, 30028) && Now(e, 30070, 3) != 3 && !Has(e, 30031));
        var before = StateOf(e);
        if (times == 1 && Now(e, 30079, false) && row && type != 50024) return true;
        var old = times == 1 ? Old(e, buttons) : IntPtr.Zero;
        if (old != IntPtr.Zero && PostMessage(old, 0xF5, IntPtr.Zero, IntPtr.Zero) && (!shows || Turned(e, before))) return true;
        var drop = times == 1 && type == 50003 ? Old(e, combos) : IntPtr.Zero;
        if (drop != IntPtr.Zero) {
            int open = Ask(drop, 0x157, 0, 0);
            Ask(drop, 0x14F, open == 0 ? 1 : 0, 0);
            if (Ask(drop, 0x157, 0, 0) != open) return true;
        }
        foreach (char way in ways) {
            if (way == 'i' && Has(e, 30031)) {
                var invoke = Reader.As<IInvoke>(e, 10000);
                if (invoke != null) { Soon(1500, invoke.Invoke); return true; }
            }
            if (way == 's' && Has(e, 30036)) {
                var select = Reader.As<ISelect>(e, 10010);
                if (select != null && (!Soon(1500, select.Select) || Turned(e, before))) return true;
            }
            if (way == 't' && Has(e, 30041)) {
                var toggle = Reader.As<IToggle>(e, 10015);
                if (toggle != null && (!Soon(1500, toggle.Toggle) || Turned(e, before))) return true;
            }
            if (way == 'x' && Has(e, 30028)) {
                var expand = Reader.As<IExpand>(e, 10005);
                int state = expand == null ? 3 : expand.State();
                if (state == 1 && (!Soon(1500, expand.Collapse) || Turned(e, before))) return true;
                if (state != 1 && state != 3) { Unroll(e, expand); if (Turned(e, before)) return true; }
            }
        }
        if (times == 1 && Has(e, 30090) && Now(e, 30100, "").Length > 0) {
            var legacy = Reader.As<ILegacy>(e, 10018);
            if (legacy != null && (!Soon(1500, legacy.DoDefaultAction) || !shows || Turned(e, before))) return true;
        }
        return false;
    }
    /// <summary>One made with web technology only opens where it believes the keyboard to be. It is told
    /// so, and the person keeps the window they are in.</summary>
    static void Unroll(IElement e, IExpand expand) {
        Soon(1500, expand.Expand);
        for (int i = 0; i < 4 && expand.State() == 0; i++) Thread.Sleep(50);
        var legacy = expand.State() == 0 && Now(e, 30024, "") == "Chrome" ? Reader.As<ILegacy>(e, 10018) : null;
        if (legacy == null) return;
        Soon(1000, () => legacy.Select(1));
        Soon(1500, expand.Expand);
    }
    static Box BoxOf(IElement e) {
        var box = Now<double[]>(e, 30001, null);
        if (box == null || box.Length != 4 || Double.IsInfinity(box[0]) || box[2] <= 0 || box[3] <= 0) return new Box();
        return new Box { Left = (int)box[0], Top = (int)box[1], Right = (int)(box[0] + box[2]), Bottom = (int)(box[1] + box[3]) };
    }
    static Box Meet(Box a, Box b) {
        return new Box {
            Left = Math.Max(a.Left, b.Left), Top = Math.Max(a.Top, b.Top),
            Right = Math.Min(a.Right, b.Right), Bottom = Math.Min(a.Bottom, b.Bottom)
        };
    }
    static void Reveal(IElement e) {
        if (!Has(e, 30022) || !Has(e, 30035)) return;
        var scroll = Reader.As<IScrollItem>(e, 10017);
        try { if (scroll != null) Soon(1000, scroll.ScrollIntoView); } catch (Trouble) { }
        Thread.Sleep(120);
    }
    static Point PlaceOf(IntPtr root, IElement e) {
        Reveal(e);
        Point at;
        try { if (e.ClickablePoint(out at) != 0) return at; } catch (COMException) { }
        var box = BoxOf(e);
        foreach (var window in Desk.Group(root)) {
            var seen = Meet(box, Desk.Frame(window));
            if (seen.Width > 0 && seen.Height > 0)
                return new Point((seen.Left + seen.Right) / 2, (seen.Top + seen.Bottom) / 2);
        }
        throw new Trouble("hidden");
    }
    static void Clear(IntPtr root, Point at) {
        var over = Desk.GetAncestor(Desk.WindowFromPoint(at), 2);
        if (!Desk.Group(root).Contains(over)) throw new Trouble("covered", Desk.Title(over));
    }
    static void Press(IntPtr root, Func<Point> place, int button, int times, Func<Point> onto = null) {
        Real.Front(root, 12000);
        var at = place();
        Clear(root, at);
        Point? to = null;
        if (onto != null) to = onto();
        Real.Press(at, button, times, to);
    }
    /// <summary>The place a person means on the picture they saw, in thousandths.</summary>
    static Func<Point> Spot(IntPtr root, Facts step) {
        var at = (Facts)step["at"];
        var box = Around(Desk.Group(root));
        double x = Convert.ToDouble(at["x"]), y = Convert.ToDouble(at["y"]);
        return () => new Point(box.Left + (int)(box.Width * x / 1000), box.Top + (int)(box.Height * y / 1000));
    }
    static string Plain(string text) { return Regex.Replace(text ?? "", @"\s+", " ").Trim(); }
    static string ValueOf(IElement e) { return Now(e, 30045, ""); }

    /// <summary>Asks for the menu of a thing without the mouse, and says whether one came.</summary>
    static bool Offers(IntPtr root, IElement e) {
        Reveal(e);
        var before = Desk.Group(root).Count;
        var box = BoxOf(e);
        if (box.Width == 0) return false;
        var at = new Point((box.Left + box.Right) / 2, (box.Top + box.Bottom) / 2);
        IntPtr window = IntPtr.Zero;
        try { for (var up = e; up != null && window == IntPtr.Zero; up = Eyes.Eyes.Walker().Parent(up)) window = (IntPtr)Now(up, 30020, 0); }
        catch (COMException) { }
        if (window == IntPtr.Zero) return false;
        // The menu is about whatever is picked.
        if (Has(e, 30036) && !Now(e, 30079, false)) Quietly(e, 1);
        PostMessage(window, 0x7B, window, (IntPtr)((at.Y << 16) | (at.X & 0xFFFF)));
        for (int i = 0; i < 12; i++) {
            Thread.Sleep(50);
            if (Desk.Group(root).Count > before) return true;
        }
        return false;
    }
    static void Focus(IntPtr root, IElement e) {
        Real.Front(root, 12000);
        try { e.SetFocus(); } catch (COMException) { }
        for (int i = 0; i < 8; i++) {
            if (Has(e, 30008) || Eyes.InFocus(e)) return;
            Thread.Sleep(40);
        }
        var at = PlaceOf(root, e);
        Clear(root, at);
        Real.Press(at, 1, 1, null);
        Thread.Sleep(80);
    }
    /// <summary>A password only goes in when the person writes it, with their own fingers on the phone.</summary>
    static void Type(IntPtr root, IElement e, string text, bool add, bool message, bool own) {
        bool secret = Has(e, 30019);
        if (secret && !own) throw new Trouble("secret");
        var window = (IntPtr)Now(e, 30020, 0);
        if (window != IntPtr.Zero && Dates.Is(Desk.Kind(window))) {
            if (!Dates.Write(window, text)) throw new Trouble("no_date");
            return;
        }
        var field = Old(e, edits);
        if (field != IntPtr.Zero && !Has(e, 30046) && Put(field, text, add, secret)) return;
        if (Has(e, 30043) && !Has(e, 30046)) {
            var value = Reader.As<IValue>(e, 10002);
            var framework = Now(e, 30024, "");
            var all = (add ? ValueOf(e) : "") + text;
            if (framework == "Win32" || framework == "WinForm") all = all.Replace("\r\n", "\n").Replace("\n", "\r\n");
            bool sent = false;
            try { sent = value != null && Soon(2500, () => value.SetValue(all)); } catch (Trouble) { }
            if (sent && secret) return;
            for (int i = 0; sent && i < 10; i++) {
                if (Plain(ValueOf(e)) == Plain(all)) return;
                Thread.Sleep(40);
            }
        }
        // A program that writes its own text only takes it from the keyboard.
        int type = Now(e, 30003, 0);
        if (type != 50004 && type != 50030 && type != 50003 && type != 50016 && !Has(e, 30043) && !Has(e, 30040)
            && !Has(e, 30009)) throw new Trouble("not_a_field");
        Focus(root, e);
        Real.Tap(add ? "Control+End" : "Control+A", 1);
        if (text.Length > 0) Real.Write(text, message);
        else Real.Tap("Delete", 1);
    }

    // --- Choosing ---
    static bool Item(IElement e) {
        int type = Now(e, 30003, 0);
        return type == 50007 || type == 50011 || type == 50024 || type == 50029 || type == 50019 || type == 50013;
    }
    /// <summary>The one that is called so, or begins so, or has it in its name.</summary>
    static int Nearest(List<string> names, string wanted) {
        foreach (var fits in new Predicate<string>[] {
            n => String.Equals(Plain(n), wanted, StringComparison.OrdinalIgnoreCase),
            n => Plain(n).StartsWith(wanted, StringComparison.OrdinalIgnoreCase),
            n => Plain(n).IndexOf(wanted, StringComparison.OrdinalIgnoreCase) >= 0
        }) {
            int at = names.FindIndex(fits);
            if (at >= 0) return at;
        }
        return -1;
    }
    static IElement Best(IEnumerable<IElement> items, string wanted) {
        var all = items.ToList();
        int at = Nearest(all.Select(Reader.NameOf).ToList(), wanted);
        return at < 0 ? null : all[at];
    }
    static void Choose(IntPtr root, IElement e, string said) {
        var wanted = Plain(said);
        var combo = Old(e, combos);
        if (combo != IntPtr.Zero && Pick(combo, wanted)) return;
        var expand = Has(e, 30028) ? Reader.As<IExpand>(e, 10005) : null;
        bool opened = false;
        IElement item = null;
        try {
            item = Best(Eyes.Within(e).Where(Item), wanted);
            if (item == null && expand != null && expand.State() != 3) {
                Unroll(e, expand);
                opened = true;
                for (int i = 0; i < 12 && item == null; i++) {
                    Thread.Sleep(70);
                    item = Best(Eyes.Within(e).Where(Item), wanted) ?? Best(Eyes.Loose(root).Where(Item), wanted);
                }
            }
            if (item == null) item = Eyes.Stored(e, said.Trim());
            if (item == null) throw new Trouble("no_option");
            Reveal(item);
            if (!Quietly(item, 1)) {
                var one = item;
                Press(root, () => PlaceOf(root, one), 1, 1);
            }
            Thread.Sleep(80);
        } finally {
            if (opened) try { if (expand.State() == 1) Soon(800, expand.Collapse); } catch (Exception) { }
        }
        // Some only take the choice from the keyboard.
        if (Has(e, 30043) && Now(e, 30003, 0) == 50003) {
            var name = Plain(Reader.NameOf(item));
            for (int i = 0; i < 8; i++) {
                if (Plain(ValueOf(e)) == name || name.Length == 0) return;
                Thread.Sleep(50);
            }
            Focus(root, e);
            Real.Write(name);
            Real.Tap("Enter", 1);
        }
    }

    // --- Scrolling ---
    static IntPtr Deepest(IntPtr window, Point at) {
        for (int i = 0; i < 24; i++) {
            var inside = at;
            ScreenToClient(window, ref inside);
            var next = ChildWindowFromPointEx(window, inside, 5);
            if (next == IntPtr.Zero || next == window) break;
            window = next;
        }
        return window;
    }
    static readonly Regex reports = new Regex(@"^(SysListView32|WindowsForms\d+\.SysListView32\..*)$", RegexOptions.IgnoreCase);
    static void Scroll(IntPtr root, IElement area, Point at, string to, int times) {
        // Ask a report view to reveal the actual row. A percentage change may still be
        // pending when the next read asks the control which rows are on screen.
        if (area != null && (to == "top" || to == "bottom")) {
            var list = Old(area, reports);
            if (list != IntPtr.Zero && (GetWindowLong(list, -16) & 3) == 1) {
                int count = Ask(list, 0x1004); // LVM_GETITEMCOUNT
                if (count == 0) return;
                int row = to == "top" ? 0 : count - 1;
                if (count < 0 || Ask(list, 0x1013, row) <= 0) throw new Trouble("stuck"); // LVM_ENSUREVISIBLE
                int first = Ask(list, 0x1027), page = Ask(list, 0x1028);
                if (first < 0 || row < first || row >= first + Math.Max(1, page)) throw new Trouble("stuck");
                return;
            }
        }
        var scroll = area != null && Has(area, 30034) ? Reader.As<IScroll>(area, 10004) : null;
        if (scroll != null && Has(area, 30058)) {
            if (to == "top" || to == "bottom") Soon(1500, () => scroll.SetPercent(-1, to == "top" ? 0 : 100));
            else for (int i = 0; i < times; i++) Soon(1500, () => scroll.Scroll(2, to == "up" ? 0 : 3));
            return;
        }
        int turns = to == "top" || to == "bottom" ? 60 : 5 * times;
        int amount = to == "up" || to == "top" ? 120 : -120;
        var window = Deepest(Desk.Group(root).FirstOrDefault(w => Holds(Desk.Frame(w), at)), at);
        for (int i = 0; i < turns; i++)
            PostMessage(window == IntPtr.Zero ? root : window, 0x20A, (IntPtr)(amount << 16), (IntPtr)((at.Y << 16) | (at.X & 0xFFFF)));
    }
    static bool Holds(Box box, Point at) { return at.X >= box.Left && at.X < box.Right && at.Y >= box.Top && at.Y < box.Bottom; }

    // --- One step ---
    static string Text(Facts step, string name, string otherwise = "") {
        object value;
        return step.TryGetValue(name, out value) && value != null ? Convert.ToString(value) : otherwise;
    }
    static bool On(Facts step, string name) {
        object value;
        return step.TryGetValue(name, out value) && value is bool && (bool)value;
    }
    static int Number(Facts step, string name, int otherwise) {
        object value;
        return step.TryGetValue(name, out value) && value != null ? Convert.ToInt32(value) : otherwise;
    }
    /// <summary>What it lies in may have been folded away or be somewhere else by now.</summary>
    static IElement Find(IntPtr root, Facts step, string name = "key") {
        var key = Text(step, name);
        if (key.Length == 0) return null;
        var e = Eyes.Thing(root, key);
        try { e.Now(30003); } catch (COMException wrong) { throw Told(wrong); }
        if (name == "key" && step.ContainsKey("expect")) {
            var says = Plain(Now(e, 30005, ""));
            if (says != Plain(Text(step, "expect"))) throw new Trouble("changed", says);
        }
        return e;
    }
    public static void Do(IntPtr root, Facts step) {
        if (!Desk.IsWindow(root)) throw new Trouble("closed");
        if (IsHungAppWindow(root)) throw new Trouble("stuck");
        Unfold(root);
        var e = Find(root, step);
        int times = Math.Max(1, Number(step, "times", 1));
        var what = Text(step, "do");
        if (e != null && what != "scroll" && what != "key" && !Now(e, 30010, true)) throw new Trouble("off");
        switch (what) {
            case "click":
            case "double":
                times = what == "double" ? 2 : 1;
                if (e == null) { Press(root, Spot(root, step), 1, times); break; }
                Reveal(e);
                if (!Quietly(e, times)) Press(root, () => PlaceOf(root, e), 1, times);
                break;
            case "right":
                if (e == null) { Press(root, Spot(root, step), 2, 1); break; }
                if (!Offers(root, e)) Press(root, () => PlaceOf(root, e), 2, 1);
                break;
            case "type":
                Type(root, e, Text(step, "text"), On(step, "add"), On(step, "message"), On(step, "own"));
                if (On(step, "enter")) { Focus(root, e); Real.Tap("Enter", 1); }
                break;
            case "choose": Choose(root, e, Text(step, "text")); break;
            case "key":
                if (e != null) Focus(root, e);
                else Real.Front(root, 12000);
                Real.Tap(Text(step, "press"), times);
                break;
            case "scroll": {
                var box = Desk.Frame(root);
                var at = new Point((box.Left + box.Right) / 2, (box.Top + box.Bottom) / 2);
                if (step.ContainsKey("at")) at = Spot(root, step)();
                else if (e != null) { var own = BoxOf(e); if (own.Width > 0) at = new Point((own.Left + own.Right) / 2, (own.Top + own.Bottom) / 2); }
                Scroll(root, Find(root, step, "area"), at, Text(step, "to", "down"), times);
                break;
            }
            case "drag": {
                var other = Find(root, step, "onto");
                Press(root, () => PlaceOf(root, e), 1, 1, () => PlaceOf(root, other));
                break;
            }
            case "write": Real.Front(root, 3000); Real.Write(Text(step, "text")); break;
            case "close":
                PostMessage(Desk.Group(root).FirstOrDefault(w => Desk.IsWindowEnabled(w) && Desk.Title(w).Length > 0), 0x10, IntPtr.Zero, IntPtr.Zero);
                break;
            default: throw new Trouble("unknown_step");
        }
    }
    /// <summary>One that lies in the task bar has nothing to see or to press. It opens behind the others.</summary>
    public static void Unfold(IntPtr root) {
        if (!Desk.IsIconic(root)) return;
        var front = Desk.GetForegroundWindow();
        Desk.ShowWindow(root, 4);
        for (int i = 0; i < 20 && Desk.IsIconic(root); i++) Thread.Sleep(25);
        if (front != IntPtr.Zero && front != root) Desk.SetWindowPos(root, front, 0, 0, 0, 0, 0x13);
        Thread.Sleep(150);
    }

    // --- Looking ---
    public static Box Around(List<IntPtr> windows) {
        var all = Desk.Frame(windows[windows.Count - 1]);
        foreach (var window in windows) {
            var box = Desk.Frame(window);
            all.Left = Math.Min(all.Left, box.Left);
            all.Top = Math.Min(all.Top, box.Top);
            all.Right = Math.Max(all.Right, box.Right);
            all.Bottom = Math.Max(all.Bottom, box.Bottom);
        }
        return all;
    }
    static Bitmap Draw(List<IntPtr> windows, Box all, int width) {
        double part = Math.Min(1, width / (double)Math.Max(1, all.Width));
        var sheet = new Bitmap(Math.Max(1, (int)(all.Width * part)), Math.Max(1, (int)(all.Height * part)), PixelFormat.Format24bppRgb);
        using (var pen = Graphics.FromImage(sheet)) {
            pen.InterpolationMode = part < 0.6 ? InterpolationMode.HighQualityBilinear : InterpolationMode.HighQualityBicubic;
            pen.PixelOffsetMode = PixelOffsetMode.HighQuality;
            pen.Clear(Color.FromArgb(23, 23, 29));
            for (int i = windows.Count - 1; i >= 0; i--) {
                Box whole = Desk.Whole(windows[i]), frame = Desk.Frame(windows[i]);
                if (whole.Width <= 0 || whole.Height <= 0) continue;
                using (var one = new Bitmap(whole.Width, whole.Height, PixelFormat.Format32bppRgb)) {
                    using (var on = Graphics.FromImage(one)) {
                        var dots = on.GetHdc();
                        try { PrintWindow(windows[i], dots, 2); } finally { on.ReleaseHdc(dots); }
                    }
                    var to = new RectangleF((float)((frame.Left - all.Left) * part), (float)((frame.Top - all.Top) * part), (float)(frame.Width * part), (float)(frame.Height * part));
                    pen.DrawImage(one, to, new RectangleF(frame.Left - whole.Left, frame.Top - whole.Top, frame.Width, frame.Height), GraphicsUnit.Pixel);
                }
            }
        }
        return sheet;
    }
    static ImageCodecInfo jpeg;
    public static Facts Picture(IntPtr root, int width, int quality) {
        if (!Desk.IsWindow(root)) throw new Trouble("closed");
        if (Desk.IsIconic(root)) throw new Trouble("folded");
        var windows = Desk.Group(root);
        var all = Around(windows);
        using (var sheet = Draw(windows, all, width))
        using (var bytes = new MemoryStream()) {
            jpeg = jpeg ?? ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
            using (var how = new EncoderParameters(1)) {
                how.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                sheet.Save(bytes, jpeg, how);
            }
            return new Facts { { "data", Convert.ToBase64String(bytes.ToArray()) }, { "box", new[] { all.Left, all.Top, all.Width, all.Height } } };
        }
    }
    static byte[] Small(IntPtr root) {
        if (!Desk.IsWindow(root) || Desk.IsIconic(root)) return new byte[0];
        var windows = Desk.Group(root);
        const int side = 40;
        using (var sheet = Draw(windows, Around(windows), 480))
        using (var tiny = new Bitmap(side, side, PixelFormat.Format24bppRgb)) {
            using (var pen = Graphics.FromImage(tiny)) {
                pen.InterpolationMode = InterpolationMode.HighQualityBilinear;
                pen.DrawImage(sheet, 0, 0, side, side);
            }
            var dots = new byte[side * side + 1];
            for (int i = 0; i < side * side; i++) {
                var c = tiny.GetPixel(i % side, i / side);
                dots[i] = (byte)((c.R + c.G + c.B) / 3);
            }
            dots[side * side] = (byte)windows.Count;
            return dots;
        }
    }
    static bool Alike(byte[] a, byte[] b) {
        if (a.Length != b.Length || a.Length == 0 || a[a.Length - 1] != b[b.Length - 1]) return a.Length == 0 && b.Length == 0;
        for (int i = 0; i < a.Length; i++) if (Math.Abs(a[i] - b[i]) > 9) return false;
        return true;
    }
    /// <summary>Until nothing moves in it any more. What always moves is not waited for.</summary>
    public static void Calm(IntPtr root, int most) {
        var watch = Stopwatch.StartNew();
        Thread.Sleep(90);
        var before = Small(root);
        int still = 0;
        while (watch.ElapsedMilliseconds < most && still < 2) {
            Thread.Sleep(70);
            var now = Small(root);
            still = Alike(before, now) && (now.Length == 0 || Desk.Answers(root, 250)) ? still + 1 : 0;
            before = now;
        }
    }
}
}
