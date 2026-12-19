<#
.SYNOPSIS
    Offline-capable C# 5.0 (.NET Framework 4.8 csc.exe) build script for 《POE2 全能助手》.
.DESCRIPTION
    - Pins Microsoft.Web.WebView2 1.0.4402.50 with SHA256 verification into client\lib\.
    - When client\lib\ already holds the 3 WebView2 DLLs, builds 100% offline with zero network calls.
    - Compiles client\src\*.cs with /warnaserror+ (strict C# 5.0) + WinRT WinMetadata + WebView2.
    - Emits POE2全能助手.exe and the 3 WebView2 DLLs at the repository root.
#>
[CmdletBinding()]
param(
    [switch]$OfflineOnly,
    [switch]$Clean
)

$ErrorActionPreference = 'Stop'

$ClientDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot  = Split-Path -Parent $ClientDir
$SrcDir    = Join-Path $ClientDir 'src'
$LibDir    = Join-Path $ClientDir 'lib'
$OutExe    = Join-Path $RepoRoot 'POE2全能助手.exe'

$WebView2Version = '1.0.4402.50'
$WebView2Sha256  = 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
$WebView2Url     = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WebView2Version/microsoft.web.webview2.$WebView2Version.nupkg"

$RequiredDlls = @(
    'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll',
    'WebView2Loader.dll'
)

if ($Clean) {
    if (Test-Path -LiteralPath $OutExe) { Remove-Item -LiteralPath $OutExe -Force }
}

# 1. Ensure WebView2 SDK binaries exist in client\lib\ (offline-first)
$MissingDlls = @()
foreach ($dll in $RequiredDlls) {
    $p = Join-Path $LibDir $dll
    if (-not (Test-Path -LiteralPath $p)) { $MissingDlls += $dll }
}

if ($MissingDlls.Count -gt 0) {
    if ($OfflineOnly) {
        Write-Error ("Offline build requested, but client\lib\ is missing: {0}. " +
            "Download {1} (SHA256={2}) and extract lib\net462\*.dll + runtimes\win-x64\native\WebView2Loader.dll into client\lib\.") `
            -f ($MissingDlls -join ', '), $WebView2Url, $WebView2Sha256
        exit 1
    }
    Write-Host "[WebView2] Downloading pinned Microsoft.Web.WebView2 $WebView2Version from nuget.org..."
    if (-not (Test-Path -LiteralPath $LibDir)) { New-Item -ItemType Directory -Path $LibDir -Force | Out-Null }
    $TmpPkg = Join-Path ([System.IO.Path]::GetTempPath()) "microsoft.web.webview2.$WebView2Version.nupkg"
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $WebView2Url -OutFile $TmpPkg -UseBasicParsing -TimeoutSec 60
    } catch {
        Write-Error ("Failed to download WebView2 NuGet package ({0}). Manual steps:`n" +
            "  1. Download {1}`n" +
            "  2. Verify SHA256 == {2}`n" +
            "  3. Rename .nupkg to .zip and copy:`n" +
            "     - lib\net462\Microsoft.Web.WebView2.Core.dll -> client\lib\`n" +
            "     - lib\net462\Microsoft.Web.WebView2.WinForms.dll -> client\lib\`n" +
            "     - runtimes\win-x64\native\WebView2Loader.dll -> client\lib\") `
            -f $_.Exception.Message, $WebView2Url, $WebView2Sha256
        exit 1
    }
    $ActualHash = (Get-FileHash -LiteralPath $TmpPkg -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ActualHash -ne $WebView2Sha256) {
        Remove-Item -LiteralPath $TmpPkg -Force -ErrorAction SilentlyContinue
        Write-Error "WebView2 nupkg SHA256 mismatch! expected=$WebView2Sha256 actual=$ActualHash"
        exit 1
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $Zip = [System.IO.Compression.ZipFile]::OpenRead($TmpPkg)
    try {
        $Map = @{
            'lib/net462/Microsoft.Web.WebView2.Core.dll'     = 'Microsoft.Web.WebView2.Core.dll'
            'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
            'runtimes/win-x64/native/WebView2Loader.dll'     = 'WebView2Loader.dll'
        }
        foreach ($entry in $Zip.Entries) {
            foreach ($k in $Map.Keys) {
                if ($entry.FullName -ieq $k) {
                    $dst = Join-Path $LibDir $Map[$k]
                    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dst, $true)
                }
            }
        }
    } finally {
        $Zip.Dispose()
        Remove-Item -LiteralPath $TmpPkg -Force -ErrorAction SilentlyContinue
    }
    Write-Host "[WebView2] Verified SHA256 and localized SDK into client\lib\."
}

# 2. Locate C# 5.0 compiler (.NET Framework 4.8) & WinMetadata
$FwDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$CscExe = Join-Path $FwDir 'csc.exe'
$WinMetaDir = 'C:\Windows\System32\WinMetadata'

if (-not (Test-Path -LiteralPath $CscExe)) {
    Write-Error "Missing C# compiler: $CscExe"
    exit 1
}

$CsFiles = @(Get-ChildItem -LiteralPath $SrcDir -Filter '*.cs' -File | Sort-Object Name | ForEach-Object { $_.FullName })
if ($CsFiles.Count -eq 0) {
    Write-Error "No .cs source files found under $SrcDir"
    exit 1
}

$CscArgs = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/codepage:65001',
    '/warnaserror+',
    "/out:$OutExe",
    "/r:$FwDir\System.dll",
    "/r:$FwDir\System.Core.dll",
    "/r:$FwDir\System.Drawing.dll",
    "/r:$FwDir\System.Windows.Forms.dll",
    "/r:$FwDir\System.Web.Extensions.dll",
    "/r:$FwDir\System.Net.Http.dll",
    "/r:$FwDir\System.IO.Compression.dll",
    "/r:$FwDir\System.Runtime.dll",
    "/r:$FwDir\System.Runtime.WindowsRuntime.dll",
    "/r:$FwDir\System.Runtime.InteropServices.WindowsRuntime.dll",
    "/r:$WinMetaDir\Windows.Foundation.winmd",
    "/r:$WinMetaDir\Windows.Media.winmd",
    "/r:$WinMetaDir\Windows.Graphics.winmd",
    "/r:$WinMetaDir\Windows.Storage.winmd",
    "/r:$WinMetaDir\Windows.Globalization.winmd",
    "/r:$LibDir\Microsoft.Web.WebView2.Core.dll",
    "/r:$LibDir\Microsoft.Web.WebView2.WinForms.dll"
) + $CsFiles

$IconPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'client\app_icon.ico'
if (Test-Path -LiteralPath $IconPath) {
    $CscArgs = @("/win32icon:$IconPath") + $CscArgs
    Write-Host "[Build] Embedding app icon: $IconPath"
} else {
    Write-Host "[Build] WARN: client\app_icon.ico not found, building without embedded icon"
}

Write-Host ("[Build] Compiling {0} C# 5.0 source files -> {1}" -f $CsFiles.Count, $OutExe)
& $CscExe @CscArgs
if ($LASTEXITCODE -ne 0) {
    Write-Error "csc.exe failed with exit code $LASTEXITCODE"
    exit $LASTEXITCODE
}

# 3. Copy WebView2 DLLs alongside POE2全能助手.exe
foreach ($dll in $RequiredDlls) {
    Copy-Item -LiteralPath (Join-Path $LibDir $dll) -Destination (Join-Path $RepoRoot $dll) -Force
}

$Info = Get-Item -LiteralPath $OutExe
Write-Host ("[OK] Built {0} ({1:N0} bytes) with 0 errors and 0 warnings." -f $OutExe, $Info.Length)
exit 0
