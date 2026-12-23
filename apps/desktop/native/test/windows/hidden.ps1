# hidden.ps1 <log> <command line>: runs it on a desktop of its own that nobody sees
param([string]$Out, [string]$Line, [int]$Seconds = 100)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Hidden {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info { public int cb; public string a, desktop, title; public int x, y, w, h, cw, ch, fill, flags; public short show, c2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct Made { public IntPtr process, thread; public int pid, tid; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr a, IntPtr b, int flags, uint access, IntPtr c);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, string line, IntPtr a, IntPtr b, bool inherit, int flags, IntPtr env, string dir, ref Info info, out Made made);
  [DllImport("kernel32.dll")] static extern int WaitForSingleObject(IntPtr h, int ms); [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out int code);
  public static string Run(string line, int ms) {
    var name = "aibo-test"; var d = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero); if (d == IntPtr.Zero) return "no desktop " + Marshal.GetLastWin32Error();
    var info = new Info { desktop = name }; info.cb = Marshal.SizeOf(info); Made made;
    if (!CreateProcess(null, line, IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref info, out made)) return "no process " + Marshal.GetLastWin32Error();
    if (WaitForSingleObject(made.process, ms) != 0) return "still runs " + made.pid; int code; GetExitCodeProcess(made.process, out code); return "exit " + code;
  }
}
'@
[Hidden]::Run("cmd.exe /d /c `"$Line > `"$Out`" 2>&1`"", $Seconds * 1000)
