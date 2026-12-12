// Windows PowerShell 5.1 hosts a fixed, short-lived UI Automation client.
// No user-controlled code, command line argument, supplied path or foreground input.
export const WINDOWS_PROGRAM = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Reflection;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Security.Cryptography;

public sealed class AiboTarget {
    public string app, title, handle, born;
    public int process;
}

public sealed class AiboItem {
    public string id, text, runtime;
    public bool writable;
    internal object pattern;
}

public sealed class AiboCapture {
    public string title, text, stamp;
    public List<AiboItem> items = new List<AiboItem>();
    public bool uncertain;
}

public static class AiboDesktop {
    private delegate bool EnumProc(IntPtr window, IntPtr arg);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr arg);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint code);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint code);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr root, IntPtr prev, string kind, string title);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, uint property, out int v, int n);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint rights, bool inherit, int id);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr h, uint rights, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int property, out int v, int n, out int actual);

    static bool OrdinaryProcess(int id) {
        var handle = OpenProcess(0x1000, false, id);
        if (handle == IntPtr.Zero) return false;
        try {
            IntPtr token;
            if (!OpenProcessToken(handle, 8, out token)) return false;
            try {
                int high, size;
                return GetTokenInformation(token, 20, out high, 4, out size) && high == 0 && size == 4;
            } finally { CloseHandle(token); }
        } finally { CloseHandle(handle); }
    }

    static string WindowClass(IntPtr handle) {
        var text = new StringBuilder(128);
        GetClassName(handle, text, text.Capacity);
        return text.ToString();
    }

    static bool PackagePath(string exe, string name, string suffix) {
        var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "WindowsApps", name);
        return Regex.IsMatch(exe, "^" + Regex.Escape(path) +
          @"_[\d.]+_(?:x64|x86|arm64)__8wekyb3d8bbwe\\" + suffix + "$", RegexOptions.IgnoreCase);
    }

    static string Identify(Process process) {
        if (process.SessionId != Process.GetCurrentProcess().SessionId || !OrdinaryProcess(process.Id)) return null;
        string exe = process.MainModule.FileName;
        string os = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (String.Equals(exe, Path.Combine(Environment.SystemDirectory, "notepad.exe"), StringComparison.OrdinalIgnoreCase)
            || String.Equals(exe, Path.Combine(os, "notepad.exe"), StringComparison.OrdinalIgnoreCase)
            || PackagePath(exe, "Microsoft.WindowsNotepad", @"(?:Notepad\\)?Notepad\.exe")) return "notepad";
        if (PackagePath(exe, "Microsoft.WindowsCalculator", @"CalculatorApp\.exe")) return "calculator";
        return null;
    }

    public static AiboTarget Describe(IntPtr window, int processId) {
        int pid, cloaked;
        GetWindowThreadProcessId(window, out pid);
        if (pid != processId || !IsWindowEnabled(window) || !IsWindowVisible(window)) return null;
        var top = GetAncestor(window, 2);
        if (top == IntPtr.Zero || IsIconic(top) || !IsWindowEnabled(top) || !IsWindowVisible(top) ||
            GetWindow(top, 4) != IntPtr.Zero || DwmGetWindowAttribute(top, 14, out cloaked, 4) != 0 || cloaked != 0) return null;
        using (var process = Process.GetProcessById(pid)) {
            var app = Identify(process);
            if (app == null) return null;
            var cls = WindowClass(window);
            if (app == "notepad" && (top != window || cls != "Notepad")) return null;
            if (app == "calculator" && cls != "Windows.UI.Core.CoreWindow" && cls != "WinUIDesktopWin32WindowClass") return null;
            var title = new StringBuilder(185);
            if (GetWindowText(window, title, title.Capacity) == 0 && app == "calculator") title.Append("Calculator");
            if (title.Length == 0 || title.Length > 180) return null;
            return new AiboTarget { app=app, title=title.ToString(), process=pid,
                handle=window.ToInt64().ToString(), born=process.StartTime.ToUniversalTime().Ticks.ToString() };
        }
    }

    public static AiboTarget[] List() {
        var allowed = new HashSet<int>();
        foreach (string name in new string[] { "Notepad", "CalculatorApp" }) {
            foreach (var process in Process.GetProcessesByName(name)) {
                using (process) {
                    try { if (Identify(process) != null) allowed.Add(process.Id); } catch {}
                }
            }
        }
        var choices = new List<AiboTarget>();
        if (allowed.Count == 0) return choices.ToArray();
        EnumWindows(delegate(IntPtr window, IntPtr ignored) {
            int pid;
            GetWindowThreadProcessId(window, out pid);
            if (!allowed.Contains(pid) && WindowClass(window) == "ApplicationFrameWindow") {
                window = FindWindowEx(window, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null);
                if (window != IntPtr.Zero) GetWindowThreadProcessId(window, out pid);
            }
            if (allowed.Contains(pid)) {
                try {
                    var entry = Describe(window, pid);
                    if (entry != null) choices.Add(entry);
                } catch {}
            }
            // One extra result signals truncation. Never label a partial list as unique.
            return choices.Count < 25;
        }, IntPtr.Zero);
        return choices.ToArray();
    }
}

// Managed UIAutomationClient has no AutoSetFocus setting. Import the system
// type library in memory to use the native client without COM registration.
public sealed class AiboUia : ITypeLibImporterNotifySink {
    [DllImport("oleaut32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
    static extern void LoadTypeLibEx(string dll, int mode, out System.Runtime.InteropServices.ComTypes.ITypeLib info);
    public Assembly ResolveRef(object reference) { throw new NotSupportedException(); }
    public void ReportEvent(ImporterEventKind kind, int n, string note) {}
    readonly Assembly library;
    readonly object automation;
    readonly AiboTarget target;
    readonly IntPtr handle;
    readonly object scope;

    Type Interface(string name) { return library.GetType("Native." + name, true); }
    object Call(object instance, string type, string method, params object[] args) {
        return Interface(type).GetMethod(method).Invoke(instance, args);
    }
    object Element(object item, string method, params object[] args) {
        return Call(item, "IUIAutomationElement", method, args);
    }
    object Pattern(object item, int kind) {
        try { return Element(item, "GetCurrentPattern", kind); } catch { return null; }
    }
    static void Check(bool ok) { if (!ok) throw new InvalidOperationException(); }

    public AiboUia(int pid, string hwnd, string born, string title, string app) {
        handle = new IntPtr(Int64.Parse(hwnd));
        target = AiboDesktop.Describe(handle, pid);
        Check(target != null && target.born == born && target.title == title && target.app == app);
        System.Runtime.InteropServices.ComTypes.ITypeLib info;
        LoadTypeLibEx(Path.Combine(Environment.SystemDirectory, "UIAutomationCore.dll"), 2, out info);
        library = new TypeLibConverter().ConvertTypeLibToAssembly(info, "AiboNative.dll",
            TypeLibImporterFlags.None, this, null, null, "Native", null);
        automation = Activator.CreateInstance(Interface("CUIAutomation8Class"));
        Call(automation, "IUIAutomation2", "set_AutoSetFocus", 0);
        Call(automation, "IUIAutomation2", "set_ConnectionTimeout", 1600U);
        Call(automation, "IUIAutomation2", "set_TransactionTimeout", 2200U);
        scope = Enum.Parse(Interface("TreeScope"), "TreeScope_Descendants");
    }

    bool Allowed(object item) {
        return item != null && (int)Element(item, "get_CurrentProcessId") == target.process &&
            (int)Element(item, "get_CurrentIsPassword") == 0 &&
            (int)Element(item, "get_CurrentIsEnabled") != 0 &&
            (int)Element(item, "get_CurrentIsOffscreen") == 0;
    }
    string Identity(object item) {
        var id = (int[])Element(item, "GetRuntimeId");
        Check(id.Length > 0);
        return String.Join(".", id);
    }
    IEnumerable<object> Elements(object root, int controlType) {
        object condition = Call(automation, "IUIAutomation", "CreatePropertyCondition", 30003, controlType);
        object items = Element(root, "FindAll", scope, condition);
        int count = (int)Call(items, "IUIAutomationElementArray", "get_Length");
        Check(count <= 140);
        for (int i = 0; i < count; ++i) {
            var item = Call(items, "IUIAutomationElementArray", "GetElement", i);
            if (Allowed(item)) yield return item;
        }
    }
    static string Hash(string text) {
        using (var algorithm = SHA256.Create())
            return Convert.ToBase64String(algorithm.ComputeHash(Encoding.UTF8.GetBytes(text)));
    }

    void Editor(object root, AiboCapture result) {
        foreach (int type in new int[] { 50030, 50004 }) {
            foreach (var item in Elements(root, type)) {
                string cls = (string)Element(item, "get_CurrentClassName");
                string key = (string)Element(item, "get_CurrentAutomationId");
                if (!Regex.IsMatch(cls, @"^(?:RichEditD2DPT|RichEditD2D|RichEdit50W)$", RegexOptions.IgnoreCase) &&
                    !(cls == "Edit" && key == "15")) continue;
                Check(result.items.Count == 0);
                var value = Pattern(item, 10002);
                string text;
                bool writable = false;
                if (value != null) {
                    text = (string)Call(value, "IUIAutomationValuePattern", "get_CurrentValue");
                    writable = (int)Call(value, "IUIAutomationValuePattern", "get_CurrentIsReadOnly") == 0;
                } else {
                    var range = Call(Pattern(item, 10014), "IUIAutomationTextPattern", "get_DocumentRange");
                    text = (string)Call(range, "IUIAutomationTextRange", "GetText", 3001);
                }
                Check(text != null && text.Length <= 3000);
                result.text = text.Replace("\r\n", "\n").Replace("\r", "\n");
                result.items.Add(new AiboItem { id="document", text="Notepad", runtime=Identity(item), writable=writable, pattern=value });
            }
        }
        Check(result.items.Count == 1);
    }

    void Calculator(object root, AiboCapture result) {
        string display = "", expression = "";
        foreach (var item in Elements(root, 50020)) {
            string id = (string)Element(item, "get_CurrentAutomationId");
            if (id == "CalculatorResults") display = (string)Element(item, "get_CurrentName");
            if (id == "CalculatorExpression") expression = (string)Element(item, "get_CurrentName");
        }
        Check(!String.IsNullOrWhiteSpace(display));
        result.text = String.IsNullOrWhiteSpace(expression) ? display : expression + "\n" + display;
        foreach (var button in Elements(root, 50000)) {
            string id = (string)Element(button, "get_CurrentAutomationId");
            if (!Regex.IsMatch(id, @"^(?:num[0-9]|decimalSeparator|plus|minus|multiply|divide|equal|clear|clearEntry|backSpace|negate|percent)Button$")) continue;
            var invoke = Pattern(button, 10000);
            if (invoke == null) continue;
            result.items.Add(new AiboItem { id=id, text=(string)Element(button, "get_CurrentName"), runtime=Identity(button), writable=true, pattern=invoke });
        }
    }

    public AiboCapture Read() {
        var live = AiboDesktop.Describe(handle, target.process);
        Check(live != null && live.born == target.born && live.app == target.app && live.title.TrimStart('*') == target.title.TrimStart('*'));
        var root = Call(automation, "IUIAutomation", "ElementFromHandle", handle);
        Check(Allowed(root));
        var capture = new AiboCapture { title=live.title };
        if (live.app == "notepad") Editor(root, capture); else Calculator(root, capture);
        var digest = new StringBuilder(Identity(root)).Append('\0').Append(live.title).Append('\0').Append(capture.text);
        foreach (var item in capture.items)
            digest.Append('\0').Append(item.id).Append('\0').Append(item.text).Append('\0').Append(item.runtime).Append(item.writable);
        capture.stamp = Hash(digest.ToString());
        return capture;
    }

    public AiboCapture Apply(string stamp, string id, string value) {
        var current = Read();
        Check(current.stamp == stamp && (int)Call(automation, "IUIAutomation2", "get_AutoSetFocus") == 0);
        var item = current.items.Find(delegate(AiboItem i) { return i.id == id && i.writable; });
        Check(item != null && item.pattern != null);
        var active = AiboDesktop.GetForegroundWindow();
        try {
            if (target.app == "notepad" && id == "document") {
                Call(item.pattern, "IUIAutomationValuePattern", "SetValue", value.Replace("\n", "\r\n"));
            } else if (target.app == "calculator") {
                Call(item.pattern, "IUIAutomationInvokePattern", "Invoke");
            } else throw new InvalidOperationException();
            System.Threading.Thread.Sleep(210);
            var after = Read();
            after.uncertain = active != AiboDesktop.GetForegroundWindow();
            return after;
        } catch {
            // UIA may have delivered the action even when its provider timed out.
            return new AiboCapture { uncertain=true };
        }
    }
}
'@
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($request.op -eq 'list') {
    $out = @{windows=@([AiboDesktop]::List())}
} else {
    $target = $request.target
    $client = [AiboUia]::new($target.process,$target.handle,$target.born,$target.title,$target.app)
    if ($request.op -eq 'read') {
        $out = $client.Read()
    } elseif ($request.op -eq 'apply') {
        $out = $client.Apply($request.stamp,$request.key,$request.value)
    } else { throw 'Invalid request' }
}
[Console]::Out.Write((ConvertTo-Json -InputObject $out -Compress -Depth 5))
} catch { [Console]::Out.Write('{"error":"unavailable"}') }`
