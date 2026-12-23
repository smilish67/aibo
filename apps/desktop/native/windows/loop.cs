// Aibo's eyes and hands in the programs of this PC. Core never comes here by itself: the app starts
// this helper when the person has asked for something in a program, and tells it what to do, one JSON
// line at a time (native/programs.cjs).
//
// It works through what every program offers to screen readers. Most things can be pressed, written
// and chosen that way while the window stays where it is, and the person goes on with something else.
// Only what does not work like that borrows the keyboard or the mouse, for a moment in which the
// person uses neither, and gives them back.
//
// Compiled by Windows itself when it starts (start.ps1), so nothing newer than C# 5 may be used.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Facts = System.Collections.Generic.Dictionary<string, object>;

namespace Aibo {
/// <summary>One question a line comes in, one answer a line goes out. It ends with the app that started it.</summary>
public static class Loop {
    static readonly object mouth = new object();
    static TextWriter output;
    static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = Int32.MaxValue, RecursionLimit = 500 }; }
    internal static void Say(Facts facts) {
        var line = Json().Serialize(facts);
        lock (mouth) { output.WriteLine(line); output.Flush(); }
    }
    static IntPtr WindowOf(Facts asked, string name = "window") {
        object value;
        long number;
        return asked.TryGetValue(name, out value) && value != null && Int64.TryParse(Convert.ToString(value), out number) ? (IntPtr)number : IntPtr.Zero;
    }
    static int Number(Facts asked, string name, int otherwise) {
        object value;
        return asked.TryGetValue(name, out value) && value != null ? Convert.ToInt32(value) : otherwise;
    }
    static Facts Told(Program program) {
        return new Facts { { "id", program.Id }, { "name", program.Name }, { "path", program.Path }, { "above", program.Above } };
    }
    static Facts Told(IntPtr window) {
        return new Facts {
            { "window", window.ToString() }, { "title", Desk.Title(window) }, { "folded", Desk.IsIconic(window) },
            { "of", Desk.RootOf(window).ToString() },
            { "app", Told(Program.Of(Desk.Lives(window))) }
        };
    }
    static List<IntPtr> Ordinary() { return Desk.All().Where(Desk.Ordinary).ToList(); }

    /// <summary>Starts a program and waits for its window. Whoever had the keyboard keeps it.</summary>
    static Facts Open(string id) {
        var entry = Program.All().FirstOrDefault(a => a.Id == id);
        if (entry == null) throw new Trouble("no_app");
        var before = new HashSet<IntPtr>(Ordinary());
        var front = Desk.GetForegroundWindow();
        Program.Begin(id);
        var until = DateTime.UtcNow.AddSeconds(15);
        IntPtr came = IntPtr.Zero;
        while (DateTime.UtcNow < until) {
            Thread.Sleep(120);
            var fresh = Ordinary().Where(w => !before.Contains(w)).ToList();
            came = fresh.FirstOrDefault(w => Mine(entry, w));
            if (came == IntPtr.Zero && DateTime.UtcNow > until.AddSeconds(-11)) came = fresh.FirstOrDefault();
            // Some only show the window they already have.
            if (came == IntPtr.Zero && DateTime.UtcNow > until.AddSeconds(-12)) came = Ordinary().FirstOrDefault(w => Mine(entry, w));
            if (came != IntPtr.Zero) break;
        }
        if (came == IntPtr.Zero) throw new Trouble("no_window");
        Hand.Calm(came, 3000);
        if (front != IntPtr.Zero && Desk.IsWindow(front) && Desk.RootOf(Desk.GetForegroundWindow()) == came) Real.Show(Desk.RootOf(front));
        return Told(came);
    }
    static bool Mine(Program.Entry entry, IntPtr window) {
        var program = Program.Of(Desk.Lives(window));
        return (program.Installed != null && program.Installed == entry.Id)
            || (entry.Path.Length > 0 && String.Equals(program.Path, entry.Path, StringComparison.OrdinalIgnoreCase));
    }
    static object Answer(string op, Facts asked) {
        var window = WindowOf(asked);
        if (window != IntPtr.Zero && !Desk.IsWindow(window)) throw new Trouble("closed");
        switch (op) {
            case "list": return new Facts { { "windows", Desk.All().Where(w => Desk.Ordinary(w) || Desk.Dialog(w)).Select(Told).ToList() }, { "locked", Desk.Locked() } };
            case "about": return Told(window);
            case "find": return Program.Find((string)asked["name"]).Take(8).Select(a => new Facts { { "id", a.Id }, { "name", a.Name }, { "path", a.Path } }).ToList();
            case "open": return Open((string)asked["id"]);
            case "read":
                Hand.Unfold(window);
                return Hand.Eyes.Read(window, asked.ContainsKey("quick"));
            case "thing": return Hand.Eyes.Now(window, (string)asked["key"]);
            case "focused": return Hand.Eyes.Focused(window);
            case "act": {
                bool said = false;
                try { Hand.Do(window, (Facts)asked["step"]); said = true; }
                finally { if (!said) Real.Back(); }
                return new Facts { { "pending", Hand.Pending } };
            }
            case "calm": Hand.Calm(window, Number(asked, "most", 1500)); return null;
            case "picture": return Hand.Picture(window, Number(asked, "width", 1280), Number(asked, "quality", 78));
            case "hold": Watch.On(window, WindowOf(asked, "over")); return null;
            case "mind": Watch.Mind((bool)asked["on"]); return null;
            case "show": Hand.Unfold(window); Real.Keep(); Real.Show(window); return null;
            case "free": Watch.Off(); return null;
            case "forget": Hand.Eyes.Forget(window); return null;
        }
        throw new Trouble("unknown");
    }
    static void Hear(string line) {
        Desk.RealDots();
        object id = null;
        try {
            var asked = Json().Deserialize<Facts>(line);
            asked.TryGetValue("ask", out id);
            var value = Answer((string)asked["op"], asked);
            Say(new Facts { { "reply", id }, { "value", value } });
        } catch (Exception wrong) {
            var trouble = Hand.Told(wrong);
            Say(new Facts { { "reply", id }, { "error", trouble.Message }, { "detail", trouble.Detail } });
        }
    }
    public static void Run() {
        output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false), 65536);
        var listens = new Thread(() => {
            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            ThreadPool.SetMinThreads(8, 8);
            // The first look into the start menu takes a second. It is done before anyone asks.
            ThreadPool.QueueUserWorkItem(_ => { Desk.RealDots(); Program.All(); });
            Say(new Facts { { "event", "ready" } });
            for (string line; (line = input.ReadLine()) != null;) {
                var heard = line;
                if (heard.Length > 0) ThreadPool.QueueUserWorkItem(_ => Hear(heard));
            }
        });
        listens.SetApartmentState(ApartmentState.MTA);
        listens.Start();
        listens.Join();
        Real.Back();
        Environment.Exit(0);
    }
}
}
