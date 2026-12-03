// HugoDesk.exe: the portable HugoDesk for Windows. Built by build-portable.ps1 with the C# compiler that comes with
// Windows (.NET Framework 4.x, C# 5), so it needs nothing installed besides what Windows 10/11 already has.
//
// Folder layout (everything next to this exe, so the folder can live on a USB stick or in OneDrive):
//   HugoDesk.exe, HugoDesk.exe.config
//   app\        HugoDesk itself (server.js, public\, addons\, node_modules\ …)
//   runtime\    node.exe
//   webview2\   the WebView2 SDK files for the window (x64\, x86\, arm64\ WebView2Loader.dll)
//   data\       settings, backups, trash, the window's browser data and a log (made on the first start)
//
// What it does: starts the HugoDesk server with the bundled Node.js on free ports, shows HugoDesk in its own window
// (WebView2, the Edge engine that is part of Windows), and stops the server (and its Hugo preview) when the window
// closes. Links to other websites open in the default browser.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class HugoDesk
{
    static string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    static string AppDir { get { return Path.Combine(Root, "app"); } }
    static string DataDir { get { return Path.Combine(Root, "data"); } }
    static Process server;
    static StreamWriter log;

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try { SetCurrentProcessExplicitAppUserModelID("HugoDesk.Portable"); } catch { }
        Directory.CreateDirectory(DataDir);

        string node = Path.Combine(Root, "runtime", "node.exe");
        if (!File.Exists(node) || !File.Exists(Path.Combine(AppDir, "server.js")))
        {
            MessageBox.Show("HugoDesk is incomplete: runtime\\node.exe or app\\server.js is missing next to HugoDesk.exe.\n\nUnpack the whole HugoDesk folder (not only the exe) and start it again.",
                "HugoDesk", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        // One HugoDesk per folder: a second start only opens another window on the running one
        bool first;
        using (var mutex = new Mutex(true, "HugoDesk-" + Root.ToLowerInvariant().GetHashCode().ToString("x"), out first))
        {
            string portFile = Path.Combine(DataDir, "running.port");
            if (!first)
            {
                int running;
                if (File.Exists(portFile) && int.TryParse(File.ReadAllText(portFile).Trim(), out running))
                    return ShowWindow("http://localhost:" + running + "/", null) ? 0 : 1;
                MessageBox.Show("HugoDesk is already starting. Try again in a moment.", "HugoDesk");
                return 0;
            }

            int port = FreePort(PortFrom("CMS_PORT", 4321)), hugoPort = FreePort(PortFrom("HUGO_PORT", 1313));
            try
            {
                log = new StreamWriter(Path.Combine(DataDir, "hugodesk-server.log"), false, new UTF8Encoding(false));
                log.AutoFlush = true;
                log.WriteLine("HugoDesk portable, started " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " on port " + port);
            }
            catch { log = null; } // the folder may be read-only; HugoDesk still works without a log

            var psi = new ProcessStartInfo(node, "server.js")
            {
                WorkingDirectory = AppDir, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
            };
            psi.EnvironmentVariables["CMS_PORT"] = port.ToString();
            psi.EnvironmentVariables["HUGO_PORT"] = hugoPort.ToString();
            psi.EnvironmentVariables["HUGODESK_DATA"] = DataDir;
            // Args: HugoDesk.exe "C:\path\to\site" opens that website this time
            if (args.Length > 0 && Directory.Exists(args[0])) psi.EnvironmentVariables["HUGO_SITE"] = Path.GetFullPath(args[0]);
            // The bundled Node.js comes first on the PATH (tools like npm in the app folder use it)
            psi.EnvironmentVariables["PATH"] = Path.Combine(Root, "runtime") + ";" + Environment.GetEnvironmentVariable("PATH");
            server = Process.Start(psi);
            server.OutputDataReceived += (s, e) => Log(e.Data);
            server.ErrorDataReceived += (s, e) => Log(e.Data);
            server.BeginOutputReadLine();
            server.BeginErrorReadLine();
            try { File.WriteAllText(portFile, port.ToString()); } catch { }

            bool ok;
            try { ok = ShowWindow("http://localhost:" + port + "/", server); }
            finally
            {
                StopServer();
                try { File.Delete(portFile); } catch { }
                if (log != null) log.Dispose();
            }
            return ok ? 0 : 1;
        }
    }

    static void Log(string line)
    {
        if (line == null || log == null) return;
        lock (log) { try { log.WriteLine(line); } catch { } }
    }

    static int PortFrom(string env, int fallback)
    {
        int p;
        return int.TryParse(Environment.GetEnvironmentVariable(env), out p) ? p : fallback;
    }

    /** The first port from `from` on that nobody uses (the same test the server does). */
    static int FreePort(int from)
    {
        for (int p = from; p < from + 50; p++)
        {
            try { var l = new TcpListener(IPAddress.Loopback, p); l.Start(); l.Stop(); return p; } catch { }
        }
        throw new Exception("No free port found from " + from);
    }

    /** Stop the server and everything it started (the Hugo preview): the whole process tree. */
    static void StopServer()
    {
        if (server == null) return;
        try
        {
            if (!server.HasExited)
            {
                var k = Process.Start(new ProcessStartInfo("taskkill", "/PID " + server.Id + " /T /F") { CreateNoWindow = true, UseShellExecute = false });
                k.WaitForExit(5000);
            }
        }
        catch { }
    }

    /** HugoDesk's window. Returns when it is closed. server: the process to watch (null for a second window). */
    static bool ShowWindow(string url, Process serverProcess)
    {
        // The WebView2 Runtime is part of Windows 11 and up-to-date Windows 10
        string cpu = (Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE") ?? "").ToUpperInvariant();
        string arch = cpu == "ARM64" ? "arm64" : Environment.Is64BitProcess ? "x64" : "x86";
        string loader = Path.Combine(Root, "webview2", arch);
        string runtime = null;
        try { CoreWebView2Environment.SetLoaderDllFolderPath(loader); runtime = CoreWebView2Environment.GetAvailableBrowserVersionString(); } catch { }
        if (string.IsNullOrEmpty(runtime)) return BrowserFallback(url, serverProcess);

        var form = new Form { Text = "HugoDesk | Your local CMS", BackColor = Color.White, StartPosition = FormStartPosition.Manual };
        try { form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        RestoreBounds(form);

        var starting = new Label { Text = "Starting HugoDesk…", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font("Segoe UI", 12f), ForeColor = Color.FromArgb(100, 116, 139) };
        var view = new WebView2 { Dock = DockStyle.Fill, Visible = false };
        view.CreationProperties = new CoreWebView2CreationProperties { UserDataFolder = Path.Combine(DataDir, "webview2") };
        form.Controls.Add(view);
        form.Controls.Add(starting);
        var home = new Uri(url);

        view.CoreWebView2InitializationCompleted += (s, e) =>
        {
            if (!e.IsSuccess) { MessageBox.Show("The HugoDesk window could not start: " + e.InitializationException.Message, "HugoDesk"); form.Close(); return; }
            var core = view.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.DocumentTitleChanged += (s2, e2) => { form.Text = core.DocumentTitle; };
            // target="_blank" links and window.open(): the default browser, never a second WebView2 window
            core.NewWindowRequested += (s2, e2) => { e2.Handled = true; OpenOutside(e2.Uri); };
            // A plain link to another website: open it outside, keep HugoDesk here
            core.NavigationStarting += (s2, e2) =>
            {
                Uri u;
                if (!Uri.TryCreate(e2.Uri, UriKind.Absolute, out u)) return;
                if (u.Scheme == "about" || u.Scheme == "data" || u.Scheme == "blob") return;
                if ((u.Scheme == "http" || u.Scheme == "https") && u.Port == home.Port && (u.Host == "localhost" || u.Host == "127.0.0.1")) return;
                e2.Cancel = true;
                OpenOutside(e2.Uri);
            };
            starting.Visible = false;
            view.Visible = true;
        };

        // Wait for the server in the background, then show HugoDesk (or why it didn't start)
        form.Shown += (s, e) => new Thread(() =>
        {
            bool ready = WaitForServer(url, serverProcess);
            try
            {
                form.BeginInvoke((Action)(() =>
                {
                    if (ready) { view.Source = home; return; }
                    starting.Text = "HugoDesk did not start.\n\nSee data\\hugodesk-server.log in the HugoDesk folder for the reason.";
                    starting.ForeColor = Color.FromArgb(185, 28, 28);
                }));
            }
            catch { } // the window was closed meanwhile
        }) { IsBackground = true }.Start();

        // The server stopped by itself (an error): say so instead of a blank page
        if (serverProcess != null)
        {
            serverProcess.EnableRaisingEvents = true;
            serverProcess.Exited += (s, e) =>
            {
                try { form.BeginInvoke((Action)(() => { if (!form.IsDisposed) { view.Visible = false; starting.Visible = true; starting.ForeColor = Color.FromArgb(185, 28, 28);
                    starting.Text = "HugoDesk stopped unexpectedly.\n\nSee data\\hugodesk-server.log in the HugoDesk folder for the reason."; } })); } catch { }
            };
        }
        form.FormClosing += (s, e) => SaveBounds(form);
        Application.Run(form);
        return true;
    }

    static bool WaitForServer(string url, Process serverProcess)
    {
        var probe = url.Replace("localhost", "127.0.0.1"); // "localhost" may try IPv6 first, where the server doesn't listen
        for (int i = 0; i < 240; i++)
        {
            if (serverProcess != null && serverProcess.HasExited) return false;
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(probe);
                req.Timeout = 1500;
                using (var res = (HttpWebResponse)req.GetResponse()) if ((int)res.StatusCode == 200) return true;
            }
            catch { }
            Thread.Sleep(250);
        }
        return false;
    }

    static void OpenOutside(string address)
    {
        Uri u;
        if (!Uri.TryCreate(address, UriKind.Absolute, out u)) return;
        if (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto") return;
        try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch { }
    }

    /** No WebView2 Runtime: HugoDesk opens in the default browser; a small window keeps it running until closed. */
    static bool BrowserFallback(string url, Process serverProcess)
    {
        var form = new Form { Text = "HugoDesk", Width = 460, Height = 200, StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false };
        try { form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        var text = new Label { Text = "HugoDesk opens in your browser (the WebView2 Runtime for its own window is not installed).\n\nClose this window to stop HugoDesk.",
            Left = 16, Top = 16, Width = 420, Height = 80 };
        var again = new Button { Text = "Open HugoDesk", Left = 16, Top = 104, Width = 140 };
        again.Click += (s, e) => OpenOutside(url);
        form.Controls.Add(text);
        form.Controls.Add(again);
        form.Shown += (s, e) => new Thread(() => { if (WaitForServer(url, serverProcess)) OpenOutside(url); }) { IsBackground = true }.Start();
        Application.Run(form);
        return true;
    }

    // ---- the window's size and place, as last time (when that spot is still on a screen)
    static string BoundsFile { get { return Path.Combine(DataDir, "window.txt"); } }
    static void RestoreBounds(Form form)
    {
        var work = Screen.PrimaryScreen.WorkingArea;
        int w = Math.Min(1440 * form.DeviceDpi / 96, work.Width * 95 / 100), h = Math.Min(920 * form.DeviceDpi / 96, work.Height * 95 / 100);
        form.Bounds = new Rectangle(work.X + (work.Width - w) / 2, work.Y + (work.Height - h) / 2, w, h);
        form.MinimumSize = new Size(640, 480);
        try
        {
            var p = File.ReadAllText(BoundsFile).Split(',');
            var r = new Rectangle(int.Parse(p[0]), int.Parse(p[1]), int.Parse(p[2]), int.Parse(p[3]));
            foreach (var s in Screen.AllScreens)
                if (s.WorkingArea.IntersectsWith(r)) { form.Bounds = r; if (p.Length > 4 && p[4] == "max") form.WindowState = FormWindowState.Maximized; break; }
        }
        catch { }
    }
    static void SaveBounds(Form form)
    {
        var b = form.WindowState == FormWindowState.Normal ? form.Bounds : form.RestoreBounds;
        try { File.WriteAllText(BoundsFile, b.X + "," + b.Y + "," + b.Width + "," + b.Height + (form.WindowState == FormWindowState.Maximized ? ",max" : "")); } catch { }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SetCurrentProcessExplicitAppUserModelID(string id);
}
