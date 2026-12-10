// HugoDesk.exe: starts HugoDesk, exactly like start-hugodesk.cmd does.
// It runs start-hugodesk.ps1 (next to this exe) with Windows PowerShell in this console window and passes the options on:
//   HugoDesk.exe -Site "C:\path\to\my-hugo-site" -Remember
// All the work stays in start-hugodesk.ps1; this exe only gives HugoDesk a double-clickable file with its logo.
// Build it with launcher\build-launcher.ps1.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;

static class HugoDeskLauncher
{
    static int Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string script = Path.Combine(dir, "start-hugodesk.ps1");
        if (!File.Exists(script))
        {
            Console.Error.WriteLine("start-hugodesk.ps1 was not found next to HugoDesk.exe (" + dir + ").");
            Console.Error.WriteLine("Keep HugoDesk.exe in the HugoDesk folder.");
            Console.Write("Press Enter to close");
            Console.ReadLine();
            return 1;
        }

        var cmd = new StringBuilder("-NoProfile -ExecutionPolicy Bypass -File ").Append(Quote(script));
        foreach (string a in args) cmd.Append(' ').Append(Quote(a));

        string ps = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
        var psi = new ProcessStartInfo(File.Exists(ps) ? ps : "powershell.exe", cmd.ToString())
        {
            UseShellExecute = false,              // same console window: the server's messages and questions show here
            WorkingDirectory = Environment.CurrentDirectory,  // -Site "..\my-site" stays relative to where you started
        };

        // Ctrl+C reaches PowerShell too: it stops the server and closes the window itself, so this exe just waits for it
        Console.CancelKeyPress += (s, e) => { e.Cancel = true; };
        try
        {
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("Could not start Windows PowerShell: " + e.Message);
            Console.Write("Press Enter to close");
            Console.ReadLine();
            return 1;
        }
    }

    // One command-line argument, quoted the way Windows programs read them back (backslashes before quotes doubled)
    static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
        var sb = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in a)
        {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { sb.Append('\\', slashes * 2 + 1); }
            else { sb.Append('\\', slashes); }
            slashes = 0;
            sb.Append(c);
        }
        sb.Append('\\', slashes * 2).Append('"');
        return sb.ToString();
    }
}
