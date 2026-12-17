using System.Drawing;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;

static class Launcher
{
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    static string PrepareApp()
    {
        using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
        using (var hash = SHA256.Create())
        {
            var version = BitConverter.ToString(hash.ComputeHash(payload)).Replace("-", "").Substring(0, 24);
            var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Melynora");
            var app = Path.Combine(root, version);
            if (Directory.Exists(app)) return app;

            var staging = Path.Combine(root, Guid.NewGuid().ToString());
            Directory.CreateDirectory(staging);
            try
            {
                payload.Position = 0;
                using (var zip = new ZipArchive(payload))
                    zip.ExtractToDirectory(staging);
                // Publish only a complete extraction, even on simultaneous launches.
                try { Directory.Move(staging, app); }
                catch (IOException) { if (!Directory.Exists(app)) throw; }
            }
            finally
            {
                if (Directory.Exists(staging)) Directory.Delete(staging, true);
            }
            return app;
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool test = Array.IndexOf(args, "--smoke-test") >= 0;
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        try
        {
            var app = PrepareApp();
            AppDomain.CurrentDomain.AssemblyResolve += (sender, e) => {
                string name = new AssemblyName(e.Name).Name;
                if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
                return Assembly.LoadFrom(Path.Combine(app, name + ".dll"));
            };
            return Run(app, test);
        }
        catch (Exception error)
        {
            if (test) Console.Error.WriteLine(error);
            else MessageBox.Show(error.Message, "Melynora could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static int Run(string app, bool test)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(app);
        var start = new ProcessStartInfo(Path.Combine(app, "node.exe"), "server.js --desktop");
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.RedirectStandardInput = true;
        start.RedirectStandardOutput = true;
        start.WorkingDirectory = app;
        if (String.IsNullOrEmpty(start.EnvironmentVariables["FFMPEG_PATH"]))
            start.EnvironmentVariables["FFMPEG_PATH"] = Path.Combine(app, "ffmpeg.exe");

        using (var server = Process.Start(start))
        using (var window = new Form())
        using (var view = new WebView2())
        {
            window.Text = "Melynora";
            window.StartPosition = FormStartPosition.CenterScreen;
            var area = Screen.PrimaryScreen.WorkingArea;
            window.Size = new Size(Math.Min(1320, area.Width), Math.Min(900, area.Height));
            window.MinimumSize = new Size(480, 400);
            window.BackColor = Color.FromArgb(14, 14, 22);
            if (test) { window.Opacity = 0; window.ShowInTaskbar = false; }
            view.DefaultBackgroundColor = window.BackColor;
            view.Dock = DockStyle.Fill;
            window.Controls.Add(view);
            Exception failure = null;
            window.Shown += async (sender, e) => {
                try
                {
                    var line = await server.StandardOutput.ReadLineAsync();
                    int port;
                    if (!int.TryParse(line, out port)) throw new Exception("The local Melynora server could not start.");
                    var url = new Uri("http://127.0.0.1:" + port + "/");
                    var profile = Path.Combine(Directory.GetParent(app).FullName, "WebView2");
                    var environment = await CoreWebView2Environment.CreateAsync(null, profile);
                    if (window.IsDisposed) return;
                    await view.EnsureCoreWebView2Async(environment);
                    view.CoreWebView2.NavigationStarting += (s, nav) => {
                        if (new Uri(nav.Uri).GetLeftPart(UriPartial.Authority) != url.GetLeftPart(UriPartial.Authority))
                            nav.Cancel = true;
                    };
                    view.CoreWebView2.NewWindowRequested += (s, request) => request.Handled = true;
                    view.Source = url;
                    if (test)
                    {
                        for (int i = 0; i < 100; i++)
                        {
                            await System.Threading.Tasks.Task.Delay(100);
                            if (await view.ExecuteScriptAsync("!!document.querySelector('#start-label') && !!navigator.mediaDevices && !!window.AudioWorkletNode") == "true")
                            {
                                window.Close();
                                return;
                            }
                        }
                        throw new Exception("Practice screen or audio APIs unavailable.");
                    }
                }
                catch (Exception error)
                {
                    failure = error;
                    window.Close();
                }
            };
            Application.Run(window);
            server.StandardInput.Close();
            if (!server.WaitForExit(3000)) server.Kill();
            if (failure != null) throw failure;
            return 0;
        }
    }
}
