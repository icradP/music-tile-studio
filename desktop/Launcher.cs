using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32.SafeHandles;

[assembly: AssemblyTitle("星布谷地音乐地砖编排编辑器")]
[assembly: AssemblyProduct("MusicTileStudio")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]

internal sealed class Launcher : Form
{
    const string Title = "星布谷地音乐地砖编排编辑器";
    const string Origin = "http://127.0.0.1:4183/";
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MusicTileStudio");
    readonly string token = Guid.NewGuid().ToString("N");
    readonly HttpClient client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false })
        { BaseAddress = new Uri(Origin), Timeout = TimeSpan.FromSeconds(2) };
    readonly Label status = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Text = "正在启动地砖编辑器…" };
    Process node;
    Job job;
    CoreWebView2Environment webEnvironment;
    bool ready, exiting, closed, choosingFolder;

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);

    [STAThread]
    static void Main()
    {
        bool first;
        using (var mutex = new Mutex(true, @"Local\MusicTileStudio.Desktop.4183", out first))
        {
            if (!first)
            {
                var window = FindWindow(null, Title);
                if (window != IntPtr.Zero)
                {
                    if (IsIconic(window)) ShowWindow(window, 9);
                    SetForegroundWindow(window);
                }
                return;
            }
            try
            {
                Directory.SetCurrentDirectory(Root);
                Directory.CreateDirectory(Data);
                SetProcessDPIAware();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var main = new Launcher()) Application.Run(main);
            }
            catch (Exception e) { MessageBox.Show(e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error); }
            finally { mutex.ReleaseMutex(); }
        }
    }

    Launcher()
    {
        Text = Title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(245, 240, 226);
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1380, 920);
        WindowState = FormWindowState.Maximized;
        Controls.Add(status);
        Shown += Start;
        FormClosing += ConfirmExit;
    }

    void StartNode()
    {
        // A foreign listener is never reused or terminated.
        var probe = new TcpListener(IPAddress.Loopback, 4183);
        try { probe.ExclusiveAddressUse = true; probe.Start(); }
        catch (SocketException) { throw new InvalidOperationException("本机端口 4183 已被占用，请关闭占用该端口的程序后重试。"); }
        finally { probe.Stop(); }
        var runtime = Path.Combine(Root, @"runtime\node.exe");
        if (!File.Exists(runtime) || !File.Exists(Path.Combine(Root, @"editor\server.js")))
            throw new FileNotFoundException("缺少内置运行环境或编辑器文件，请完整解压软件包。");
        var start = new ProcessStartInfo(runtime, @".\editor\server.js") {
            WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
        };
        var env = start.EnvironmentVariables;
        env["TILE_DESKTOP"] = "1";
        env["PORT"] = "4183";
        env["TILE_DATA_DIR"] = Data;
        env["TILE_PACKAGE_DIR"] = Root;
        env["TILE_LAUNCH_TOKEN"] = token;
        env.Remove("NODE_OPTIONS");
        job = new Job();
        node = Process.Start(start);
        try { job.Add(node); }
        catch
        {
            if (!node.HasExited) node.Kill();
            throw;
        }
    }

    async Task<string> CheckHealth()
    {
        try
        {
            string json = await client.GetStringAsync("healthz");
            if (!Regex.IsMatch(json, "\"edition\"\\s*:\\s*\"desktop\"")) return null;
            var pid = Regex.Match(json, "\"pid\"\\s*:\\s*(\\d+)");
            if (!pid.Success || pid.Groups[1].Value != node.Id.ToString() || node.HasExited) return null;
            return json;
        }
        catch (HttpRequestException) { return null; }
        catch (TaskCanceledException) { return null; }
    }

    async void Start(object sender, EventArgs args)
    {
        try
        {
            StartNode();
            var clock = Stopwatch.StartNew();
            while (!exiting && clock.Elapsed.TotalSeconds < 30)
            {
                if (node.HasExited) throw new InvalidOperationException("编辑器服务启动失败，请确认软件包完整并且本机端口 4183 空闲。");
                if (await CheckHealth() != null) { ready = true; break; }
                await Task.Delay(150);
            }
            if (exiting) return;
            if (!ready) throw new TimeoutException("等待本机编辑器服务超时，请重试。");
            status.Text = "正在加载编辑窗口…";
            webEnvironment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Data, "WebView2"));
            if (exiting) return;
            await OpenEditor(this, Origin);
            if (!exiting) status.Hide();
        }
        catch (Exception e)
        {
            if (exiting) return;
            string message = e is WebView2RuntimeNotFoundException
                ? "未检测到 Microsoft Edge WebView2 运行时。请安装微软官方 WebView2 Evergreen Runtime 后重试。"
                : e.Message;
            MessageBox.Show(this, message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    static bool Local(string value, int port)
    {
        Uri url;
        return Uri.TryCreate(value, UriKind.Absolute, out url) && url.Scheme == "http"
            && url.Host == "127.0.0.1" && url.UserInfo.Length == 0 && url.Port == port;
    }

    static bool EditorPage(string source)
    {
        if (!Local(source, 4183)) return false;
        string path = new Uri(source).AbsolutePath;
        return path == "/" || path == "/index.html";
    }

    void FolderRequested(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var web = (CoreWebView2)sender;
        if (exiting || choosingFolder || !EditorPage(e.Source) || !EditorPage(web.Source)) return;
        string request;
        try { request = e.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        catch (COMException) { return; }
        string label;
        switch (request)
        {
            case "pick:sheet": label = "SheetSage2 权重"; break;
            case "pick:mert": label = "MERT2 权重"; break;
            case "pick:mot": label = "YuE2 主模型权重"; break;
            case "pick:vae": label = "YuE2 VAE 权重"; break;
            case "pick:workspace": label = "模型工作区"; break;
            default: return;
        }
        choosingFolder = true;
        // A modal dialog must not run inside a WebView2 callback. Queue it on
        // the UI thread so WebView2 has returned to its message pump first.
        BeginInvoke(new Action(() => {
            try
            {
                if (exiting || !EditorPage(web.Source)) return;
                string path = "";
                try { path = PickFolder(Handle, "选择" + label + "文件夹"); }
                catch (COMException) { MessageBox.Show(this, "无法打开文件夹选择器，请手动填写目录。", Title); }
                if (!exiting && EditorPage(web.Source))
                    web.PostWebMessageAsString("picked:" + request.Substring(5) + ":" + path);
            }
            finally { choosingFolder = false; }
        }));
    }

    // Windows common file dialog in folder mode, with its typed address bar.
    // It takes no path from the page. A cancelled choice always returns "".
    static string PickFolder(IntPtr owner, string title)
    {
        const uint PickFolders = 0x20, ForceFileSystem = 0x40, PathMustExist = 0x800;
        const uint NoChangeDir = 8, DontAddToRecent = 0x02000000, FileSystemPath = 0x80058000;
        var dialog = (IFileDialog)new OpenDialog();
        IShellItem item = null;
        try
        {
            uint options;
            dialog.GetOptions(out options);
            dialog.SetOptions(options | PickFolders | ForceFileSystem | PathMustExist | NoChangeDir | DontAddToRecent);
            dialog.SetTitle(title);
            if (dialog.Show(owner) != 0) return "";
            dialog.GetResult(out item);
            string path;
            item.GetDisplayName(FileSystemPath, out path);
            return !String.IsNullOrEmpty(path) && Directory.Exists(path) ? path : "";
        }
        finally
        {
            if (item != null) Marshal.ReleaseComObject(item);
            Marshal.ReleaseComObject(dialog);
        }
    }

    // Unused declarations preserve the order of the native COM methods.
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    class OpenDialog { }
    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileDialog
    {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex();
        void Advise(); void Unadvise();
        void SetOptions(uint value);
        void GetOptions(out uint value);
        void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection();
        void SetFileName(); void GetFileName();
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel(); void SetFileNameLabel();
        void GetResult(out IShellItem item);
    }
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem
    {
        void BindToHandler(); void GetParent();
        void GetDisplayName(uint format, [MarshalAs(UnmanagedType.LPWStr)] out string path);
    }

    async Task OpenEditor(Form window, string address)
    {
        var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        window.Controls.Add(view);
        view.BringToFront();
        await view.EnsureCoreWebView2Async(webEnvironment);
        if (exiting || window.IsDisposed) return;
        var web = view.CoreWebView2;
        web.Settings.AreHostObjectsAllowed = false;
        web.Settings.IsWebMessageEnabled = window == this;
        if (window == this) web.WebMessageReceived += FolderRequested;
        web.Settings.IsPasswordAutosaveEnabled = false;
        web.Settings.IsGeneralAutofillEnabled = false;
        web.LaunchingExternalUriScheme += (s, e) => e.Cancel = true;
        web.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
        web.NavigationStarting += (s, e) => { if (!Local(e.Uri, 4183)) e.Cancel = true; };
        web.FrameNavigationStarting += (s, e) => { if (!Local(e.Uri, 4183) && e.Uri != "about:blank") e.Cancel = true; };
        // Leave built-in download UI enabled. Exports use local blobs and data:audio/midi.
        web.DownloadStarting += (s, e) => {
            string uri = e.DownloadOperation.Uri;
            if (!Local(uri, 4183) && !uri.StartsWith("blob:" + Origin, StringComparison.Ordinal)
                && !uri.StartsWith("data:audio/midi;", StringComparison.OrdinalIgnoreCase)) e.Cancel = true;
        };
        web.NewWindowRequested += async (s, e) => {
            e.Handled = true;
            if (exiting || !e.IsUserInitiated) return;
            string destination = e.Uri;
            try
            {
                if (Local(destination, 4176) || Local(destination, 4186))
                    Process.Start(new ProcessStartInfo(destination) { UseShellExecute = true });
                else if (Local(destination, 4183))
                {
                    // Editor links need the same IndexedDB and score library.
                    var child = new Form { Text = Title + " · 试听", Icon = Icon, Size = new Size(1200, 820),
                        StartPosition = FormStartPosition.CenterParent, BackColor = BackColor };
                    child.Show(this);
                    try { await OpenEditor(child, destination); }
                    catch { child.Close(); throw; }
                }
            }
            catch (Exception error) { if (!exiting) MessageBox.Show(this, error.Message, Title); }
        };
        web.Navigate(address);
    }

    async void ConfirmExit(object sender, FormClosingEventArgs e)
    {
        if (closed) return;
        e.Cancel = true;
        if (exiting) return;
        exiting = true;
        // Avoid a nested Close when the user closes the window during startup.
        await Task.Yield();
        if (ready && !node.HasExited)
        {
            string state = await CheckHealth();
            if ((state == null || !Regex.IsMatch(state, "\"busy\"\\s*:\\s*false"))
                && e.CloseReason != CloseReason.WindowsShutDown)
            {
                var action = MessageBox.Show(this, "本机仍有任务运行或暂时无法确认任务状态。退出可能中断下载和编配，确定退出吗？",
                    Title, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
                if (action != DialogResult.Yes) { exiting = false; return; }
            }
            if (state != null)
            {
                try
                {
                    using (var shutdown = new HttpRequestMessage(HttpMethod.Post, "api/desktop/shutdown"))
                    {
                        shutdown.Headers.Add("X-Tile-Token", token);
                        using (await client.SendAsync(shutdown)) { }
                    }
                    await Task.Run(() => node.WaitForExit(2500));
                }
                catch (HttpRequestException) { }
                catch (TaskCanceledException) { }
            }
        }
        closed = true;
        Close();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (job != null) job.Dispose();
            if (node != null) node.Dispose();
            client.Dispose();
        }
        base.Dispose(disposing);
    }

    // Job membership follows child processes. Do not enumerate or kill by name or port.
    sealed class Job : SafeHandleZeroOrMinusOneIsInvalid
    {
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int type, IntPtr buffer, int length);
        [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        protected override bool ReleaseHandle() { return CloseHandle(handle); }
        public Job() : base(true)
        {
            SetHandle(CreateJobObject(IntPtr.Zero, null));
            // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on x64. BasicLimitInformation.LimitFlags
            // follows two LARGE_INTEGER members, and the remaining fields are zero.
            var info = new byte[144];
            const int KillOnJobClose = 0x2000;
            BitConverter.GetBytes(KillOnJobClose).CopyTo(info, 16);
            var buffer = Marshal.AllocHGlobal(info.Length);
            try {
                Marshal.Copy(info, 0, buffer, info.Length);
                if (IsInvalid || !SetInformationJobObject(handle, 9, buffer, info.Length))
                    throw new InvalidOperationException("无法建立编辑器进程组。");
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        public void Add(Process process)
        {
            if (!AssignProcessToJobObject(handle, process.Handle))
                throw new InvalidOperationException("无法管理编辑器的本机服务。");
        }
    }
}
