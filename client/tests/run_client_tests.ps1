[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$TestDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$ClientDir = Split-Path -Parent $TestDir
$RepoRoot = Split-Path -Parent $ClientDir
$SrcDir   = Join-Path $ClientDir 'src'
$FwDir    = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$CscExe   = Join-Path $FwDir 'csc.exe'
$OutExe   = Join-Path ([System.IO.Path]::GetTempPath()) 'poe2_client_unit_tests.exe'

$Sources = @(
    (Join-Path $SrcDir 'AppConfig.cs'),
    (Join-Path $SrcDir 'CoreServices.cs'),
    (Join-Path $SrcDir 'NativeMethods.cs'),
    (Join-Path $SrcDir 'HotkeyManager.cs'),
    (Join-Path $SrcDir 'CliBridge.cs'),
    (Join-Path $SrcDir 'TrilingualDict.cs'),
    (Join-Path $SrcDir 'ItemParser.cs'),
    (Join-Path $SrcDir 'ModWeightEvaluator.cs'),
    (Join-Path $SrcDir 'WaystoneRuleEvaluator.cs'),
    (Join-Path $SrcDir 'RateLimiter.cs'),
    (Join-Path $SrcDir 'PriceEngine.cs'),
    (Join-Path $SrcDir 'ExchangeIndex.cs'),
    (Join-Path $SrcDir 'SpecialPricing.cs'),
    (Join-Path $SrcDir 'ClientLogMonitor.cs'),
    (Join-Path $SrcDir 'StashHighlightForm.cs'),
    (Join-Path $SrcDir 'ForegroundWindowMonitor.cs'),
    (Join-Path $SrcDir 'TrayMenuForm.cs'),
    (Join-Path $TestDir 'ClientUnitTests.cs')
)

$CscArgs = @(
    '/nologo',
    '/target:exe',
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
    "/r:$FwDir\System.Net.Http.dll"
) + $Sources

& $CscExe @CscArgs
if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to compile ClientUnitTests.cs (exit $LASTEXITCODE)"
    exit $LASTEXITCODE
}

& $OutExe $RepoRoot
$rc = $LASTEXITCODE
Remove-Item -LiteralPath $OutExe -Force -ErrorAction SilentlyContinue
exit $rc
