# windows.ps1                        the windows of this desktop, the front one first: number, class,
#                                    place, what kind it is
# windows.ps1 <window> move x,y,w,h  first puts one of them somewhere
# windows.ps1 <window> fold|unfold
param([long]$Window, [string]$Do, [string]$Box)
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Seen {
  struct Box { public int l, t, r, b; }
  delegate bool Visit(IntPtr window, IntPtr cookie);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr cookie);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Box box);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, int how);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
  public static void Put(long window, string what, string box) {
    SetThreadDpiAwarenessContext((IntPtr)(-4));
    // 7: folded, 4: as it was. Neither brings it to the front.
    if (what == "fold") ShowWindow((IntPtr)window, 7);
    else if (what == "unfold") ShowWindow((IntPtr)window, 4);
    else { var n = Array.ConvertAll(box.Split(','), int.Parse); SetWindowPos((IntPtr)window, IntPtr.Zero, n[0], n[1], n[2], n[3], 0x14); }
  }
  public static void All() {
    SetThreadDpiAwarenessContext((IntPtr)(-4));
    EnumWindows(delegate(IntPtr w, IntPtr c) {
      if (!IsWindowVisible(w)) return true;
      Box b; GetWindowRect(w, out b); var k = new StringBuilder(99); GetClassName(w, k, 99); var t = new StringBuilder(99); GetWindowText(w, t, 99);
      Console.WriteLine(w + "\t" + k + "\t" + b.l + "," + b.t + "," + (b.r - b.l) + "," + (b.b - b.t) + "\t" + GetWindowLong(w, -20).ToString("x") + "\t" + t);
      return true;
    }, IntPtr.Zero);
  }
}
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
if ($Do) { [Seen]::Put($Window, $Do, $Box); Start-Sleep -Milliseconds 400 }
[Seen]::All()
