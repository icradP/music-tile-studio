# Windows PowerShell 5.1. Build only from explicitly allowed distribution files.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidateNotNullOrEmpty()][string]$OutputDir,
    [string]$SdkPackage,
    [string]$StudioDir,
    [string]$UvLicenseDir
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if (!$StudioDir) { $StudioDir = Join-Path $root '..\sheetsage-studio' }
$studio = (Resolve-Path -LiteralPath $StudioDir).Path
$out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir).TrimEnd('\','/')
$archivePath = $out + '.zip'
if (!$out -or (Test-Path -LiteralPath $out) -or (Test-Path -LiteralPath $archivePath)) {
    throw '请指定新的输出目录。为保护已有文件，目录和同名 ZIP 必须均不存在。'
}

$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$uv = (Get-Command uv.exe -CommandType Application | Select-Object -First 1).Source
$nodeDir = Split-Path -Parent $node
$uvDir = Split-Path -Parent $uv
$nodeVersion = (& $node --version).Trim()
$uvVersion = ((& $uv --version).Trim() -split '\s+')[1]
if ($nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 20) { throw '打包要求 Node.js 20 及以上版本。' }
if (!$UvLicenseDir) {
    $candidates = @(
        (Join-Path $uvDir 'licenses'),
        $uvDir,
        (Join-Path (Split-Path -Parent $uvDir) "Lib\site-packages\uv-$uvVersion.dist-info\licenses")
    )
    foreach ($candidate in $candidates) {
        if ((Test-Path -LiteralPath (Join-Path $candidate 'LICENSE-MIT')) -and
            (Test-Path -LiteralPath (Join-Path $candidate 'LICENSE-APACHE'))) {
            $UvLicenseDir = $candidate
            break
        }
    }
}
if (!$UvLicenseDir) { throw "找不到 uv $uvVersion 的授权文件。请通过 -UvLicenseDir 指定包含 LICENSE-MIT 和 LICENSE-APACHE 的目录。" }

# Validate every required input before creating the distribution. Never copy a
# directory wholesale: developer machines can contain personal recordings and models.
$files = @{}
function Register-PackageFile([string]$source,[string]$destination) {
    $item = Get-Item -LiteralPath $source -ErrorAction Stop
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "只能打包常规文件 $source"
    }
    $relative = $destination.Replace('\','/')
    if ($relative -match '(^|/)(\.|\.\.|\..+|data/jobs|__pycache__|venv|models|materials|outputs)(/|$)' -or
        [IO.Path]::IsPathRooted($relative) -or $relative.Contains(':')) {
        throw "禁止的打包路径 $relative"
    }
    $files[$relative] = $item.FullName
}
function Register-SourceFiles([string]$folder,[string]$destination,[string]$pattern) {
    foreach ($item in Get-ChildItem -LiteralPath $folder -File) {
        if ($item.Name -cmatch $pattern) { Register-PackageFile $item.FullName "$destination/$($item.Name)" }
    }
}

Register-PackageFile $node 'runtime/node.exe'
Register-PackageFile $uv 'runtime/uv.exe'
Register-PackageFile (Join-Path $nodeDir 'LICENSE') 'runtime/node-LICENSE.txt'
foreach ($license in 'LICENSE-MIT','LICENSE-APACHE') {
    Register-PackageFile (Join-Path $UvLicenseDir $license) "runtime/uv-$license.txt"
}
foreach ($relative in @(
    'server.js','package.json','index.html','editor.webmanifest',
    'scripts/net-song-service.mjs','scripts/score-catalogs.mjs',
    'scripts/data/nottingham-index.json','scripts/data/pop909-index.json','scripts/data/score-catalogs.json',
    'node_modules/highs/build/highs.mjs','node_modules/highs/build/highs.wasm','node_modules/highs/LICENSE',
    'desktop/setup/install.py','desktop/setup/run_transcribe.py','desktop/setup/snapshots.json'
)) {
    Register-PackageFile (Join-Path $root $relative) "editor/$relative"
}
Register-SourceFiles (Join-Path $root 'src') 'editor/src' '^[\w-]+\.(js|css|svg)$'
Register-SourceFiles $PSScriptRoot 'editor/desktop' '^[\w-]+\.(html|mjs)$'

$assets = & git -C $root -c core.quotepath=false ls-files -- assets
if ($LASTEXITCODE -ne 0) { throw '无法检查 Git 管理的资源文件。请从编辑器仓库运行打包脚本。' }
foreach ($file in $assets) {
    if ($file -cmatch '^assets/[\w-]+\.(png|jpg|wav|mp4|svg)$') {
        Register-PackageFile (Join-Path $root $file) "editor/$file"
    }
}
foreach ($size in '64','192','512') {
    Register-PackageFile (Join-Path $root "assets/editor-$size.png") "editor/assets/editor-$size.png"
}
foreach ($pitch in 'C4','D4','E4','F4','G4','A4','B4','C5') {
    Register-PackageFile (Join-Path $root "assets/tile-$pitch.wav") "editor/assets/tile-$pitch.wav"
}
Register-SourceFiles (Join-Path $studio 'app') 'studio/app' '^[\w-]+\.py$'
Register-SourceFiles (Join-Path $studio 'static') 'studio/static' '^[\w-]+\.(html|css|js|svg|png|ico)$'
foreach ($relative in 'requirements.txt','media/requirements.txt','scripts/yue2_cover_bridge.py') {
    Register-PackageFile (Join-Path $studio $relative) "studio/$relative"
}
foreach ($required in 'editor/src/app.js','editor/src/style.css','editor/desktop/manager.mjs',
        'editor/desktop/search.html','editor/desktop/models.html','editor/desktop/audio-button.html',
        'editor/desktop/search-button.html','studio/app/main.py','studio/static/index.html') {
    if (!$files.ContainsKey($required)) { throw "缺少必需组件 $required" }
}

New-Item -ItemType Directory -Path $out -ErrorAction Stop | Out-Null
$iconPath = Join-Path ([IO.Path]::GetTempPath()) ('MusicTile-' + [guid]::NewGuid().ToString('N') + '.ico')
try {
    # ICONDIR with a single 64 x 64 RGBA PNG, preserving the editor artwork exactly.
    $png = [IO.File]::ReadAllBytes($files['editor/assets/editor-64.png'])
    $header = [byte[]](0,0,1,0,1,0,64,64,0,0,1,0,32,0)
    [IO.File]::WriteAllBytes($iconPath, ($header + [BitConverter]::GetBytes([int]$png.Length) + [BitConverter]::GetBytes([int]22) + $png))
    $options = @{OutputDir=$out; Icon=$iconPath}
    if ($SdkPackage) { $options.SdkPackage = (Resolve-Path -LiteralPath $SdkPackage).Path }
    & (Join-Path $PSScriptRoot 'build-launcher.ps1') @options | Out-Null
} finally {
    if (Test-Path -LiteralPath $iconPath -PathType Leaf) { Remove-Item -LiteralPath $iconPath -Force }
}
foreach ($relative in $files.Keys) {
    $path = Join-Path $out $relative
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) | Out-Null
    [IO.File]::Copy($files[$relative], $path, $false)
}

$guide = @"
星布谷地音乐地砖编排编辑器 · Windows x64 桌面版

一、打开软件
完整解压 ZIP 到一个独立目录，双击 MusicTileStudio.exe。请保留同目录的 DLL、runtime、editor 和 studio。
需要 .NET Framework 4.7.2 或更高版本以及 Microsoft Edge WebView2 Evergreen 运行时。如果提示缺失，请从微软官方网站安装。
https://developer.microsoft.com/microsoft-edge/webview2/

二、直接编排
导入 MIDI、MusicXML 或已有乐谱，编辑双轨并预览跑砖路线。这些基础功能不要求安装 AI 模型。
在线曲谱、素材搜索和下载需要网络。请仅导入、下载和分享有权使用的内容。

三、按需使用 AI
打开「模型管理」，选择要安装的运行环境。权重默认全部不选，按需勾选下载，也可用「选择目录」复用已有权重，最后点击「应用选择」。
只需扒谱时选择 SheetSage2 和 MERT。需要器乐编曲和回扒时再选 YuE2 主模型和 VAE。
在「音频扒谱」选择八音盒、八音手铃、电子 8-bit 等风格。器乐编曲回扒后保留原谱，可分别下载 FLAC 和 .score.json。
点击「导入原谱试听」或在网页版导入 .score.json，想跑砖时再选择「移调并另存八音谱」。
第一次安装会联网下载相应依赖。完整权重约 10.55 GB，另有运行环境和缓存，建议预留 35 至 40 GB。
本地 AI 加速需要兼容 CUDA 的 NVIDIA 显卡和相应驱动。生成耗时与显存需求随时长变化，建议先尝试短片段。
只从可信来源获取模型和运行环境。使用原曲和模型前请查看各自的许可条款。

四、数据与端口
编辑器使用本机 4183 端口。内置抄谱屋服务使用 4186 端口，也可以连接已在运行的本机 4176 抄谱屋。
软件数据目录为 %LOCALAPPDATA%\MusicTileStudio。重要工程请另行导出备份。
关闭软件前请先完成安装、下载和生成任务。若遇端口冲突，请检查是否已有程序占用相应端口。

五、随附组件
Node.js $nodeVersion 和 uv $uvVersion 的许可见 runtime 目录，HiGHS 许可见 editor\node_modules\highs\LICENSE。
WebView2 SDK 的许可与声明见同目录的 WebView2-LICENSE.txt 和 WebView2-NOTICE.txt。
本包未附带模型权重、个人素材库、私有配置或虚拟环境。
"@
[IO.File]::WriteAllText((Join-Path $out '使用说明.txt'), $guide.Replace("`r`n","`n").Replace("`n","`r`n"), [Text.UTF8Encoding]::new($true))

# Explicit archive entries also prevent files added during the build from being included.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($archivePath, [IO.Compression.ZipArchiveMode]::Create)
try {
    $entries = @('MusicTileStudio.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll',
        'WebView2Loader.dll','WebView2-LICENSE.txt','WebView2-NOTICE.txt','使用说明.txt') + @($files.Keys | Sort-Object)
    foreach ($entry in $entries) {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $out $entry), $entry,
            [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $archive.Dispose() }
[PSCustomObject]@{Directory=$out; Archive=$archivePath; Count=$entries.Count; SHA256=(Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash}
