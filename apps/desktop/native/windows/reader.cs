using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using Facts = System.Collections.Generic.Dictionary<string, object>;

namespace Aibo {
/// <summary>What one window says, and the things in it by a name that stays the same.</summary>
class Reader {
    public readonly IAutomation Eyes;
    readonly ICache cache;
    static readonly int[] properties = {
        30000, 30001, 30003, 30005, 30008, 30010, 30011, 30012, 30013, 30019, 30020, 30022, 30024, 30025, 30028, 30031,
        30033, 30034, 30036, 30040, 30041, 30043, 30045, 30046, 30047, 30058, 30070, 30079, 30086, 30094, 30096, 30100, 30102
    };
    /// <summary>The things of the last reading of each window.</summary>
    readonly Dictionary<IntPtr, Dictionary<string, IElement>> things = new Dictionary<IntPtr, Dictionary<string, IElement>>();

    public Reader() {
        Eyes = (IAutomation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("e22ad333-b25f-460c-83d0-0581107395c9")));
        // To press something must not bring its window to the front.
        Eyes.SetAutoFocus(0);
        Eyes.SetConnectionTimeout(2000);
        Eyes.SetTransactionTimeout(15000);
        cache = Eyes.CreateCache();
        foreach (int property in properties) cache.AddProperty(property);
        cache.SetScope(7);
        cache.SetFilter(Eyes.ControlView());
    }
    static T Value<T>(IElement e, int property, T otherwise) {
        object value;
        try { value = e.Read(property); } catch (COMException) { return otherwise; }
        return value is T ? (T)value : otherwise;
    }
    static string Words(IElement e, int property, int most) {
        var text = Value(e, property, "");
        return text.Length > most ? text.Substring(0, most) : text;
    }
    static string KeyOf(IElement e) {
        // The programs of old days only have a name of their own in what was read, not when asked again.
        var id = Value<int[]>(e, 30000, null);
        try { if (id == null || id.Length == 0) id = e.RuntimeId(); } catch (COMException) { }
        return id == null ? "" : String.Join(".", id);
    }
    [ThreadStatic] static int left;
    Facts Node(IElement e, Dictionary<string, IElement> into, int depth, string within = "") {
        if (depth < 99 && --left < 0) return null;
        int type = Value(e, 30003, 0);
        string framework = Value(e, 30024, "");
        var key = KeyOf(e);
        // Some have no name of their own. Then it is what it is called, and where.
        if (key.Length == 0) {
            var place = within + "/" + type + ":" + Words(e, 30005, 60);
            for (int n = 0; into.ContainsKey(key = n == 0 ? place : place + "#" + n); n++) { }
        }
        into[key] = e;
        var node = new Facts { { "key", key }, { "type", type } };
        Action<string, string> say = (name, text) => { if (text.Length > 0) node[name] = text; };
        Action<string, bool> flag = (name, on) => { if (on) node[name] = true; };
        say("name", Words(e, 30005, 4000));
        say("id", Words(e, 30011, 80));
        say("kind", Words(e, 30012, 80));
        say("help", Words(e, 30013, 200));
        say("web", framework == "Chrome" || framework == "Gecko" ? Words(e, 30102, 300) + " " : "");
        flag("off", !Value(e, 30010, true));
        flag("focus", Value(e, 30008, false));
        flag("away", Value(e, 30022, false));
        flag("needed", Value(e, 30025, false));
        bool password = Value(e, 30019, false);
        flag("password", password);
        flag("press", Value(e, 30031, false));
        flag("pick", Value(e, 30036, false));
        flag("picked", Value(e, 30079, false) && Value(e, 30036, false));
        if (Value(e, 30041, false)) node["on"] = Value(e, 30086, 2);
        if (Value(e, 30028, false)) node["open"] = Value(e, 30070, 3);
        else if (type == 50024) {
            int state = Value(e, 30096, 0);
            if ((state & 0x600) != 0) node["open"] = (state & 0x200) != 0 ? 1 : 0;
        }
        if (Value(e, 30033, false)) node["number"] = Value(e, 30047, 0.0);
        flag("scrolls", Value(e, 30034, false) && Value(e, 30058, false));
        say("does", Words(e, 30100, 60));
        var box = Value<double[]>(e, 30001, null);
        if (box != null && box.Length == 4 && !Double.IsInfinity(box[0]))
            node["box"] = new[] { (int)box[0], (int)box[1], (int)box[2], (int)box[3] };
        var own = (IntPtr)Value(e, 30020, 0);
        if (own != IntPtr.Zero && Dates.Is(Desk.Kind(own))) {
            node["date"] = true;
            node["value"] = Dates.TextOf(own);
            return node;
        }
        bool writes = Value(e, 30043, false);
        if (writes && !password) {
            node["value"] = Words(e, 30045, 20000);
            flag("fixed", Value(e, 30046, false));
        }
        // A program that writes its own text gives it out only when asked for it.
        if (!password && Value(e, 30040, false) && framework != "Chrome" && framework != "Gecko"
            && (type == 50030 || (type == 50004 && !writes))) {
            var text = As<IText>(e, 10014);
            try { if (text != null) node["value"] = text.Document().GetText(20000) ?? ""; } catch (COMException) { }
            if (!writes) node["fixed"] = true;
            node["text"] = true;
        }
        if (type == 50003) {
            var choices = Hand.Choices((IntPtr)Value(e, 30020, 0));
            if (choices != null) node["choices"] = choices;
        }
        if (depth > 70) return node;
        IElements inside = null;
        try { inside = e.CachedChildren(); } catch (COMException) { }
        if (inside == null) return node;
        var list = new List<Facts>();
        for (int i = 0, n = inside.Length(); i < n; i++) {
            var child = Node(inside.At(i), into, depth + 1, key);
            if (child != null) list.Add(child);
        }
        if (list.Count > 0) node["inside"] = list;
        return node;
    }
    public static T As<T>(IElement e, int pattern) where T : class {
        try { return e.Pattern(pattern) as T; } catch (COMException) { return null; }
    }
    // --- The lists Windows has always had. They tell about their lines one after the other, a hundred in
    // three seconds. So of a long one only what one sees is read, and the rest once one scrolls there ---
    delegate bool Visit(IntPtr window, IntPtr cookie);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr window, Visit visit, IntPtr cookie);
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr window, IntPtr child);
    [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr window, int what, ref Guid id, [MarshalAs(UnmanagedType.IUnknown)] out object found);
    const int enough = 40;
    static int CountOf(IntPtr window, string kind) {
        return kind.Contains("LISTVIEW") ? Hand.Ask(window, 0x1004) : kind.Contains("TREEVIEW") ? Hand.Ask(window, 0x1105)
            : kind.Contains("LISTBOX") ? Hand.Ask(window, 0x18B) : 0;
    }
    static List<IntPtr> Long(IntPtr root) {
        var list = new List<IntPtr>();
        EnumChildWindows(root, delegate(IntPtr window, IntPtr cookie) {
            if (CountOf(window, Desk.Kind(window).ToUpperInvariant()) > enough && Desk.Shown(window)) list.Add(window);
            return true;
        }, IntPtr.Zero);
        return list;
    }
    /// <summary>The lines of it one sees, by their numbers or, in a tree, by what it calls them.</summary>
    static List<int> Seen(IntPtr window, string kind, int count) {
        var seen = new List<int>();
        if (kind.Contains("TREEVIEW")) {
            int most = Hand.Ask(window, 0x1110);
            for (int item = Hand.Ask(window, 0x110A, 5); item != 0 && item != -1 && seen.Count < most; ) {
                seen.Add(Hand.Ask(window, 0x112B, item) - 1);
                item = Hand.Ask(window, 0x110A, 6, item);
            }
            return seen;
        }
        bool box = kind.Contains("LISTBOX");
        int top = Hand.Ask(window, box ? 0x18E : 0x1027);
        int page = box ? Desk.Whole(window).Height / Math.Max(1, Hand.Ask(window, 0x1A1)) : Hand.Ask(window, 0x1028);
        for (int i = Math.Max(0, top); i < count && i <= top + page && seen.Count < 80; i++) seen.Add(i);
        return seen;
    }
    Facts Lines(IntPtr window, IElement e, Dictionary<string, IElement> into, string within) {
        var node = Node(e, into, 99, within);
        var key = (string)node["key"];
        var kind = Desk.Kind(window).ToUpperInvariant();
        int count = CountOf(window, kind);
        var seen = Seen(window, kind, count);
        var inside = new List<Facts>();
        var head = kind.Contains("LISTVIEW") ? (IntPtr)Hand.Ask(window, 0x101F) : IntPtr.Zero;
        if (head != IntPtr.Zero && Desk.Shown(head)) inside.Add(Node(Eyes.ElementFromHandleBuildCache(head, cache), into, 1, key));
        var grid = kind.Contains("LISTVIEW") ? As<IGrid>(e, 10006) : null;
        object old = null;
        var id = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71");
        if (grid == null) AccessibleObjectFromWindow(window, -4, ref id, out old);
        foreach (int i in seen) {
            try {
                var line = grid != null ? Eyes.Walker().Parent(grid.Item(i, 0)).Updated(cache)
                    : Eyes.ElementFromOldBuildCache(old, i + 1, cache);
                var facts = Node(line, into, 1, key + "/" + i);
                if (facts != null) inside.Add(facts);
            } catch (Exception wrong) { if (!(wrong is COMException || wrong is NullReferenceException || wrong is ArgumentException)) throw; }
        }
        node["inside"] = inside;
        node["scrolls"] = true;
        if (!kind.Contains("TREEVIEW") && seen.Count > 0) node["part"] = new[] { seen[0] + 1, seen[seen.Count - 1] + 1, count };
        return node;
    }
    /// <summary>Goes down to the long lists by hand, and reads whatever has none in it at once.</summary>
    Facts Walk(IElement e, Dictionary<string, IElement> into, int depth, string within, List<IntPtr> longs) {
        var window = (IntPtr)Value(e, 30020, 0);
        if (longs.Contains(window)) return Lines(window, e, into, within);
        if (depth > 30 || window == IntPtr.Zero || !longs.Any(l => IsChild(window, l))) return Node(e.Updated(cache), into, depth, within);
        var node = Node(e, into, 99, within);
        var inside = new List<Facts>();
        var all = e.FindAllBuildCache(2, Eyes.ControlView(), Alone());
        for (int i = 0, n = all.Length(); i < n; i++) {
            var child = Walk(all.At(i), into, depth + 1, (string)node["key"], longs);
            if (child != null) inside.Add(child);
        }
        node["inside"] = inside;
        return node;
    }
    /// <summary>What a program is busy with keeps its other windows from answering. Then they are asked in
    /// another way after a moment, which is `quick` where it is known already.</summary>
    public Facts Read(IntPtr root, bool quick) {
        Eyes.SetConnectionTimeout(quick ? 200u : 2000u);
        var found = new Dictionary<string, IElement>();
        var windows = new List<Facts>();
        left = 7000;
        foreach (var window in Desk.Group(root)) {
            // Behind a question of the program nothing can be done until it is answered.
            if (!Desk.IsWindowEnabled(window) && windows.Count > 0) {
                windows.Add(new Facts { { "title", Desk.Title(window) }, { "waits", true } });
                continue;
            }
            try {
                var longs = Long(window);
                var node = longs.Count == 0 ? Node(Eyes.ElementFromHandleBuildCache(window, cache), found, 0)
                    : Walk(Eyes.ElementFromHandleBuildCache(window, Alone()), found, 0, "", longs);
                windows.Add(new Facts { { "title", Desk.Title(window) }, { "top", window == root }, { "scale", Desk.Scale(window) }, { "node", node } });
            } catch (COMException) { if (window == root) throw; }
        }
        lock (things) things[root] = found;
        return new Facts { { "windows", windows }, { "cut", left < 0 } };
    }
    public IElement Thing(IntPtr root, string key) {
        lock (things) {
            Dictionary<string, IElement> known;
            IElement e;
            if (!things.TryGetValue(root, out known) || !known.TryGetValue(key, out e)) throw new Trouble("gone");
            return e;
        }
    }
    public void Forget(IntPtr root) {
        lock (things) things.Remove(root);
        GC.Collect();
    }
    ICache only;
    /// <summary>For one thing without what lies in it.</summary>
    ICache Alone() {
        if (only != null) return only;
        var one = Eyes.CreateCache();
        foreach (int property in properties) one.AddProperty(property);
        one.SetScope(1);
        return only = one;
    }
    /// <summary>One thing as it is at this moment, and the window it stands in.</summary>
    public Facts Now(IntPtr root, string key) {
        var node = Node(Thing(root, key).Updated(Alone()), new Dictionary<string, IElement>(), 99);
        return node;
    }
    /// <summary>What lies inside something, as it is now.</summary>
    public List<IElement> Within(IElement e) {
        var list = new List<IElement>();
        var all = e.FindAllBuildCache(4, Eyes.ControlView(), Alone());
        for (int i = 0, n = all.Length(); i < n; i++) list.Add(all.At(i));
        return list;
    }
    public static string NameOf(IElement e) { return Value(e, 30005, "").Trim(); }
    /// <summary>Whether the keyboard writes into it, or into something inside it.</summary>
    public bool InFocus(IElement e) {
        try {
            var now = Eyes.GetFocusedElement();
            if (now == null) return false;
            var key = KeyOf(e);
            for (int i = 0; key.Length > 0 && i < 6 && now != null; i++) {
                if (KeyOf(now) == key) return true;
                now = Eyes.Walker().Parent(now);
            }
        } catch (COMException) { }
        return false;
    }
    /// <summary>What a key would go to, as long as the window is the one in front.</summary>
    public Facts Focused(IntPtr root) {
        if (Desk.RootOf(Desk.GetForegroundWindow()) != root) return null;
        try {
            var now = Eyes.GetFocusedElement();
            return now == null ? null : Node(now.Updated(Alone()), new Dictionary<string, IElement>(), 99);
        } catch (COMException) { return null; }
    }
    /// <summary>What stands in menus and lists that are open just now.</summary>
    public List<IElement> Loose(IntPtr root) {
        var list = new List<IElement>();
        foreach (var window in Desk.Group(root)) {
            if (window == root || Desk.Title(window).Length > 0) continue;
            try { list.AddRange(Within(Eyes.ElementFromHandle(window))); } catch (COMException) { }
        }
        return list;
    }
    /// <summary>A long list only makes the lines one sees. It finds the others by their name.</summary>
    public IElement Stored(IElement e, string name) {
        var store = As<IStore>(e, 10019);
        if (store == null) return null;
        try {
            var found = store.Find(null, 30005, name);
            var asleep = found == null ? null : As<IAsleep>(found, 10020);
            if (asleep != null) asleep.Wake();
            return found;
        } catch (COMException) { return null; }
    }
}
}
