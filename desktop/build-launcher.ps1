# Windows PowerShell 5.1. No developer tools or global NuGet installation required.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$OutputDir,
    [Parameter(Mandatory=$true)][string]$Icon,
    [string]$SdkPackage
)
$ErrorActionPreference = 'Stop'
$version = '1.0.2903.40'
$expected = 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
$source = Join-Path $PSScriptRoot 'Launcher.cs'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$framework = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full'
if ($framework.Release -lt 461808 -or !(Test-Path -LiteralPath $compiler)) {
    throw 'The x64 .NET Framework 4.7.2 or newer is required.'
}
$Icon = (Resolve-Path -LiteralPath $Icon).Path
$out = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir)).FullName
$temp = [IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ('TileSdk-' + [guid]::NewGuid().ToString('N')))).FullName
try {
    if (!$SdkPackage) {
        $SdkPackage = Join-Path $temp 'WebView2.nupkg'
        $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $uri -UseBasicParsing -OutFile $SdkPackage -TimeoutSec 120
    }
    $SdkPackage = (Resolve-Path -LiteralPath $SdkPackage).Path
    if ((Get-FileHash -LiteralPath $SdkPackage -Algorithm SHA256).Hash -ne $expected) {
        throw 'WebView2 package failed SHA-256 verification.'
    }
    $core = 'Microsoft.Web.WebView2.Core.dll'
    $forms = 'Microsoft.Web.WebView2.WinForms.dll'
    $files = @{
        "lib/net462/$core" = $core
        "lib/net462/$forms" = $forms
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'WebView2-LICENSE.txt'
        'NOTICE.txt' = 'WebView2-NOTICE.txt'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($SdkPackage)
    try {
        foreach ($name in $files.Keys) {
            $entry = $zip.GetEntry($name)
            if (!$entry) { throw "Missing WebView2 file: $name" }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $temp $files[$name]))
        }
    } finally { $zip.Dispose() }

    $exe = Join-Path $temp 'MusicTileStudio.exe'
    $refs = @('mscorlib','System','System.Core','System.Drawing','System.Windows.Forms','System.Net.Http')
    $sdk = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Reference Assemblies\Microsoft\Framework\.NETFramework\v4.7.2'
    $options = @('/nologo','/platform:x64','/target:winexe','/optimize+','/codepage:65001','/langversion:5',"/win32icon:$Icon","/out:$exe")
    if (Test-Path -LiteralPath (Join-Path $sdk 'mscorlib.dll')) {
        $options += @('/noconfig','/nostdlib+')
        foreach ($name in $refs) { $options += '/reference:' + (Join-Path $sdk ($name+'.dll')) }
    } else {
        $options += @('/reference:System.Net.Http.dll','/reference:System.Drawing.dll','/reference:System.Windows.Forms.dll')
    }
    & $compiler @options "/reference:$(Join-Path $temp $core)" "/reference:$(Join-Path $temp $forms)" $source
    if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed.' }
    foreach ($file in $files.Values) { Copy-Item -LiteralPath (Join-Path $temp $file) -Destination $out -Force }
    Copy-Item -LiteralPath $exe -Destination $out -Force
    Write-Output (Join-Path $out 'MusicTileStudio.exe')
} finally {
    # Only remove our own direct temporary children, never recurse through output paths.
    foreach ($file in @('WebView2.nupkg','WebView2Loader.dll','WebView2-LICENSE.txt','WebView2-NOTICE.txt',
            'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','MusicTileStudio.exe')) {
        $path = Join-Path $temp $file
        if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force }
    }
    [IO.Directory]::Delete($temp,$false)
}
