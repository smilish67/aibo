// Fields for a day or a time as Windows has them. They take no text as a whole, only keys, part by part.
// The keys are given to the field itself, so the person keeps their own keyboard and their window.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

namespace Aibo {
static class Dates {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr a, IntPtr b, int how, int wait, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr a, StringBuilder b, int how, int wait, out IntPtr result);
    const int End = 0x23, Home = 0x24, Left = 0x25, Up = 0x26, Right = 0x27;

    public static bool Is(string kind) { return kind.IndexOf("SysDateTimePick32", StringComparison.OrdinalIgnoreCase) >= 0; }
    static void Send(IntPtr field, int message, int what) {
        IntPtr result;
        SendMessageTimeout(field, message, (IntPtr)what, (IntPtr)(message == 7 || message == 8 ? 0 : 1), 2, 1500, out result);
    }
    static void Tap(IntPtr field, int key) { Send(field, 0x100, key); Send(field, 0x101, key); }
    public static string TextOf(IntPtr field) {
        var text = new StringBuilder(200);
        IntPtr result;
        SendMessageTimeout(field, 0xD, (IntPtr)200, text, 2, 1500, out result);
        return text.ToString();
    }
    static List<int> Numbers(IntPtr field) {
        return Regex.Matches(TextOf(field), @"\d+").Cast<Match>().Select(m => Int32.Parse(m.Value)).ToList();
    }
    /// <summary>What a part stands for shows in how high it can go.</summary>
    static char Meaning(int most) {
        return most >= 1000 ? 'y' : most == 12 ? 'M' : most >= 28 && most <= 31 ? 'd' : most == 23 || most == 11 ? 'H' : most == 59 ? 'm' : '?';
    }
    class Part { public int Step, Number; }
    /// <summary>Where the keys go, and what they can change there.</summary>
    class Field {
        readonly IntPtr window;
        int step;
        public readonly Dictionary<char, Part> Parts = new Dictionary<char, Part>();
        public Field(IntPtr window) { this.window = window; }
        public void Find() {
            for (int i = 0; i < 8; i++, step++, Tap(window, Right)) {
                Tap(window, Home);
                var least = Numbers(window);
                Tap(window, End);
                var most = Numbers(window);
                // At the very last day there is nothing later that the other parts could show.
                Tap(window, Home);
                int at = 0;
                while (at < most.Count && at < least.Count && least[at] == most[at]) at++;
                // The year takes everything after it along, so its own number is the largest one.
                if (most.Count != least.Count || at >= most.Count) continue;
                for (int n = at; n < most.Count; n++) if (most[n] >= 1000 && least[n] != most[n]) at = n;
                char means = Meaning(most[at]);
                if (means == 'H') {
                    // Before or after noon goes just as high, but in one step.
                    Tap(window, Up);
                    var next = Numbers(window);
                    if (at >= next.Count || next[at] != 1) continue;
                }
                if (means == 'm' && Parts.ContainsKey('m') && Parts['m'].Number != at) means = 's';
                if (means != '?' && !Parts.ContainsKey(means)) Parts[means] = new Part { Step = step, Number = at };
            }
            // It may have begun in the middle, but the minutes stand before the seconds.
            if (Parts.ContainsKey('s') && Parts['s'].Number < Parts['m'].Number) {
                var part = Parts['s'];
                Parts['s'] = Parts['m'];
                Parts['m'] = part;
            }
        }
        public void Set(char part, int value) {
            Part at;
            if (!Parts.TryGetValue(part, out at)) return;
            for (; step > at.Step; step--) Tap(window, Left);
            for (; step < at.Step; step++) Tap(window, Right);
            if (part == 'y') {
                foreach (char digit in value.ToString("0000")) Send(window, 0x102, digit);
                Tap(window, Right); step++;
                return;
            }
            Tap(window, Home);
            for (int i = part == 'M' || part == 'd' ? 1 : 0; i < value; i++) Tap(window, Up);
        }
    }
    static readonly Regex late = new Regex("PM|오후|午後|下午", RegexOptions.IgnoreCase), early = new Regex("AM|오전|午前|上午", RegexOptions.IgnoreCase);
    /// <summary>What it says, part by part, with the hours of a whole day.</summary>
    static Dictionary<char, int> Read(IntPtr window, Dictionary<char, Part> parts, List<int> numbers, string text) {
        var read = new Dictionary<char, int>();
        foreach (var part in parts) if (part.Value.Number < numbers.Count) read[part.Key] = numbers[part.Value.Number];
        // Some write the year with two digits.
        if (read.ContainsKey('y') && read['y'] < 100) read['y'] += read['y'] < 50 ? 2000 : 1900;
        if (read.ContainsKey('H') && (late.IsMatch(text) || early.IsMatch(text))) read['H'] = read['H'] % 12 + (late.IsMatch(text) ? 12 : 0);
        return read;
    }
    static void Fill(Field field, Dictionary<char, int> values) {
        // How many days there are depends on the month, so the day waits.
        if (values.ContainsKey('d')) field.Set('d', 1);
        foreach (char part in "yMdHms") if (values.ContainsKey(part)) field.Set(part, values[part]);
    }
    /// <summary>Writes a day, a time or both: 2026-12-24, 18:30, 2026-12-24 18:30. False when the field
    /// does not take it. Then it says what it said before.</summary>
    public static bool Write(IntPtr window, string text) {
        var said = Regex.Match(text.Trim(), @"^(?:(\d{4})-(\d{1,2})-(\d{1,2}))?[T ]*(?:(\d{1,2}):(\d{2})(?::(\d{2}))?)?$");
        if (!said.Success || text.Trim().Length == 0) return false;
        var wanted = new Dictionary<char, int>();
        for (int i = 0; i < 6; i++) if (said.Groups[i + 1].Success) wanted["yMdHms"[i]] = Int32.Parse(said.Groups[i + 1].Value);
        if (wanted.ContainsKey('y') && (wanted['y'] < 1753 || wanted['M'] < 1 || wanted['M'] > 12 || wanted['d'] < 1
            || wanted['d'] > DateTime.DaysInMonth(wanted['y'], wanted['M']))) return false;
        if (wanted.ContainsKey('H') && (wanted['H'] > 23 || wanted['m'] > 59)) return false;
        Send(window, 7, 0);
        try {
            var before = TextOf(window);
            var numbers = Numbers(window);
            var field = new Field(window);
            field.Find();
            if (field.Parts.Count == 0) {
                // One that may be left empty is switched on first, with the tick at its beginning.
                Tick(window);
                field = new Field(window);
                field.Find();
            }
            var old = Read(window, field.Parts, numbers, before);
            var all = new Dictionary<char, int>(old);
            foreach (var part in wanted) if (field.Parts.ContainsKey(part.Key)) all[part.Key] = part.Value;
            bool fits = wanted.Keys.All(k => k == 's' || field.Parts.ContainsKey(k));
            if (fits) {
                Fill(field, all);
                var now = Read(window, field.Parts, Numbers(window), TextOf(window));
                if (all.All(part => now.ContainsKey(part.Key) && now[part.Key] == part.Value)) return true;
            }
            Fill(field, old);
            return false;
        } finally { Send(window, 8, 0); }
    }
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, int[] box);
    static void Tick(IntPtr window) {
        var box = new int[4];
        GetClientRect(window, box);
        IntPtr result, at = (IntPtr)((box[3] / 2 << 16) | (box[3] / 2));
        SendMessageTimeout(window, 0x201, (IntPtr)1, at, 2, 1500, out result);
        SendMessageTimeout(window, 0x202, IntPtr.Zero, at, 2, 1500, out result);
    }
}
}
