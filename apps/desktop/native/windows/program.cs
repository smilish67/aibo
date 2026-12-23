using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

namespace Aibo {
class Program {
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long began, out long ended, out long system, out long own);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder path, ref int size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr process, ref int size, StringBuilder id);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int which, out int value, int size, out int needed);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern bool ShellExecuteEx(ref Start start);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern string SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid folder, int flags, IntPtr token);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Start {
        public int size, mask;
        public IntPtr window;
        public string verb, file, with, folder;
        public int show;
        public IntPtr app, list;
        public string kind;
        public IntPtr key;
        public int hot;
        public IntPtr icon, process;
    }

    public string Id, Name, Path = "", Installed;
    public bool Above;
    static readonly Dictionary<string, Program> known = new Dictionary<string, Program>();

    /// <summary>Windows gives the number of a program that has ended to another one. So it is told by when it began.</summary>
    static long Began(int id) {
        long began = 0, ended, system, own;
        var process = OpenProcess(0x1000, false, id);
        if (process == IntPtr.Zero) return 0;
        GetProcessTimes(process, out began, out ended, out system, out own);
        CloseHandle(process);
        return began;
    }
    public static Program Of(int id) {
        var key = id + "/" + Began(id);
        lock (known) {
            Program found;
            if (known.TryGetValue(key, out found)) return found;
            if (known.Count > 400) known.Clear();
            return known[key] = new Program(id);
        }
    }
    Program(int id) {
        var process = OpenProcess(0x1000, false, id);
        if (process == IntPtr.Zero) { Above = true; Id = Name = "?"; return; }
        try {
            int size = 1024;
            var path = new StringBuilder(size);
            if (QueryFullProcessImageName(process, 0, path, ref size)) Path = path.ToString();
            size = 256;
            var package = new StringBuilder(size);
            if (GetApplicationUserModelId(process, ref size, package) == 0) Installed = package.ToString();
            IntPtr token;
            if (!OpenProcessToken(process, 8, out token)) Above = true;
            else {
                int elevated, needed;
                Above = !GetTokenInformation(token, 20, out elevated, 4, out needed) || elevated != 0;
                CloseHandle(token);
            }
        } finally { CloseHandle(process); }
        string company = "", described = "";
        try {
            var about = FileVersionInfo.GetVersionInfo(Path);
            company = (about.CompanyName ?? "").Trim();
            described = (about.FileDescription ?? "").Trim();
        } catch (Exception) { }
        var file = System.IO.Path.GetFileName(Path);
        // An update may put it into another folder. It is still the same program.
        Id = Installed != null ? Installed.Split('!')[0] : file.ToLowerInvariant() + "|" + company;
        var entry = All().FirstOrDefault(a => a.Id == Installed || (a.Path.Length > 0 && Same(a.Path, Path)));
        Name = entry != null ? entry.Name
            : described.Length > 0 && !Same(described, file) ? described
            : System.IO.Path.GetFileNameWithoutExtension(file);
    }
    static bool Same(string a, string b) { return String.Equals(a, b, StringComparison.OrdinalIgnoreCase); }

    /// <summary>What stands in the start menu.</summary>
    public class Entry { public string Name, Id, Path = ""; }
    static List<Entry> entries;
    static DateTime read;
    public static List<Entry> All() {
        lock (known) {
            if (entries != null && DateTime.UtcNow - read < TimeSpan.FromMinutes(10)) return entries;
            var list = new List<Entry>();
            try {
                var shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
                var items = Get(Call(shell, "NameSpace", "shell:AppsFolder"), "Items");
                foreach (object item in (IEnumerable)items) {
                    var entry = new Entry { Name = (string)Get(item, "Name"), Id = (string)Get(item, "Path") };
                    entry.Path = PathOf(entry.Id);
                    list.Add(entry);
                }
            } catch (Exception) { }
            read = DateTime.UtcNow;
            return entries = list;
        }
    }
    static object Call(object on, string name, params object[] with) {
        return on.GetType().InvokeMember(name, BindingFlags.InvokeMethod, null, on, with);
    }
    static object Get(object on, string name) {
        return on.GetType().InvokeMember(name, BindingFlags.GetProperty | BindingFlags.InvokeMethod, null, on, null);
    }
    /// <summary>Names of programs often begin with the number of a folder.</summary>
    static string PathOf(string id) {
        Guid folder;
        int end = id.IndexOf('}');
        if (id.Length > 2 && id[1] == ':') return id;
        if (id[0] != '{' || end < 0 || !Guid.TryParse(id.Substring(0, end + 1), out folder)) return "";
        try { return SHGetKnownFolderPath(folder, 0, IntPtr.Zero) + id.Substring(end + 1); }
        catch (Exception) { return ""; }
    }
    static string Plain(string text) { return Regex.Replace(text, @"[\s\-_.]", "").ToLowerInvariant(); }
    /// <summary>The nearest names, the best one first.</summary>
    public static List<Entry> Find(string name) {
        var wanted = Plain(name);
        if (wanted.Length == 0) return new List<Entry>();
        return All()
            .Select(a => {
                var plain = Plain(a.Name);
                var file = Plain(System.IO.Path.GetFileNameWithoutExtension(a.Path.Length > 0 ? a.Path : ""));
                int how = plain == wanted ? 0 : file == wanted ? 1 : plain.StartsWith(wanted) ? 2
                    : plain.Contains(wanted) ? 3 : wanted.Contains(plain) && plain.Length > 2 ? 4
                    : Plain(a.Id).Contains(wanted) && wanted.Length > 3 ? 5 : 9;
                return new { a, how };
            })
            .Where(x => x.how < 9).OrderBy(x => x.how).ThenBy(x => x.a.Name.Length).Select(x => x.a).ToList();
    }
    /// <summary>Starts it without taking the keyboard from whatever the person is in.</summary>
    public static void Begin(string id) {
        var start = new Start { file = "shell:AppsFolder\\" + id, show = 4, mask = 0x400 | 0x100 };
        start.size = Marshal.SizeOf(start);
        if (!ShellExecuteEx(ref start)) throw new Trouble("no_start");
    }
}
}
