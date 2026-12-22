<#
.SYNOPSIS
    Build the POE2 全能助手 Inno Setup installer (pure-installed architecture, v3.4.0).

.DESCRIPTION
    1. Locates ISCC.exe (Inno Setup 6). If missing, prints manual installation steps and exits 2.
    2. Assembles a strict whitelist payload under cache\installer_stage\payload:
         POE2全能助手.exe, 3 WebView2 DLLs, POE2补丁工具箱.bat, version.json, README*,
         docs\, core\ (without __pycache__), client\web\, assets\, patches\ (dual-font baselines),
         extension\dist\, runtime\.
       NEVER includes .git\, backups\, cache\, reports\, tests\, client\src\, client\lib\,
       extension\node_modules\, extension\.wxt, extension\.output, dist_release\, __pycache__, *.pyc.
    3. Runs built-in whitelist integrity self-check (151 sfx, dual-font patch baselines, extension/dist/manifest.json,
       icons library, zero forbidden paths).
    4. Compiles installer\POE2AllInOne.iss (lzma2/ultra64 + SolidCompression) into
       dist_release\POE2全能助手_Setup_v<version>.exe and writes dist_release\SHA256SUMS.txt.

.PARAMETER IsccPath
    Optional explicit path to ISCC.exe.

.PARAMETER SkipPayloadRebuild
    Reuse an existing cache\installer_stage\payload (faster authoring iterations).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1
#>
[CmdletBinding()]
param(
    [string]$IsccPath = '',
    [switch]$SkipPayloadRebuild
)

$ErrorActionPreference = 'Stop'

$InstallerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot     = Split-Path -Parent $InstallerDir
$IssFile      = Join-Path $InstallerDir 'POE2AllInOne.iss'
$StageRoot    = Join-Path $RepoRoot 'cache\installer_stage'
$PayloadDir   = Join-Path $StageRoot 'payload'
$DistDir      = Join-Path $RepoRoot 'dist_release'

function Write-Step([string]$msg) {
    Write-Host "[build_installer] $msg"
}

function Find-Iscc {
    param([string]$Explicit)
    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($Explicit)) { $candidates += $Explicit }
    if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe') }
    $candidates += 'C:\Program Files (x86)\Inno Setup 6\ISCC.exe'
    $candidates += 'C:\Program Files\Inno Setup 6\ISCC.exe'
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c }
    }
    $cmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

function Copy-TreeFiltered {
    param(
        [Parameter(Mandatory=$true)][string]$SourceDir,
        [Parameter(Mandatory=$true)][string]$DestDir,
        [string[]]$ExcludeDirs = @(),
        [string[]]$ExcludeFiles = @()
    )
    if (-not (Test-Path -LiteralPath $SourceDir)) {
        throw "缺少待打包目录：$SourceDir"
    }
    $srcFull = (Resolve-Path -LiteralPath $SourceDir).Path.TrimEnd('\')
    $dstFull = [System.IO.Path]::GetFullPath($DestDir).TrimEnd('\')
    $exDirs = @{}
    foreach ($d in $ExcludeDirs) { $exDirs[$d.ToLowerInvariant()] = $true }
    $exFiles = @{}
    $exFileGlobs = @()
    foreach ($f in $ExcludeFiles) {
        if ($f -match '[\*\?]') { $exFileGlobs += $f.ToLowerInvariant() }
        else { $exFiles[$f.ToLowerInvariant()] = $true }
    }

    $files = Get-ChildItem -LiteralPath $srcFull -Recurse -File -Force
    $copied = 0
    foreach ($f in $files) {
        $rel = $f.FullName.Substring($srcFull.Length + 1)
        $parts = $rel.Split('\')
        $skip = $false
        for ($i = 0; $i -lt ($parts.Length - 1); $i++) {
            if ($exDirs.ContainsKey($parts[$i].ToLowerInvariant())) { $skip = $true; break }
        }
        $fnameLower = $f.Name.ToLowerInvariant()
        if (-not $skip -and $exFiles.ContainsKey($fnameLower)) { $skip = $true }
        if (-not $skip -and $exFileGlobs.Count -gt 0) {
            foreach ($g in $exFileGlobs) {
                if ($fnameLower -like $g) { $skip = $true; break }
            }
        }
        if ($skip) { continue }
        $dst = Join-Path $dstFull $rel
        $dstParent = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $dstParent)) { New-Item -ItemType Directory -Path $dstParent -Force | Out-Null }
        Copy-Item -LiteralPath $f.FullName -Destination $dst -Force
        $copied++
    }
    return $copied
}

function Copy-SingleFile {
    param([string]$RelPath, [string]$DestDir)
    $src = Join-Path $RepoRoot $RelPath
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) {
        throw "白名单必需文件缺失：$RelPath"
    }
    $name = Split-Path -Leaf $RelPath
    Copy-Item -LiteralPath $src -Destination (Join-Path $DestDir $name) -Force
}

# =============================================================================
# 1. Read version.json (UTF-8)
# =============================================================================
$VersionPath = Join-Path $RepoRoot 'version.json'
if (-not (Test-Path -LiteralPath $VersionPath)) { throw "缺少 version.json：$VersionPath" }
$VersionText = [System.IO.File]::ReadAllText($VersionPath, [System.Text.Encoding]::UTF8)
$VersionDoc = $VersionText | ConvertFrom-Json
$AppVersion = [string]$VersionDoc.toolbox_version
if ([string]::IsNullOrWhiteSpace($AppVersion)) { throw 'version.json 中 toolbox_version 为空' }
Write-Step "版本号：$AppVersion"

# =============================================================================
# 2. Locate ISCC.exe
# =============================================================================
$Iscc = Find-Iscc -Explicit $IsccPath
if (-not $Iscc) {
    Write-Host ''
    Write-Host '[build_installer] 未找到 Inno Setup 6 编译器 ISCC.exe。' -ForegroundColor Yellow
    Write-Host '  手动安装步骤：'
    Write-Host '    1) 打开 https://jrsoftware.org/isdl.php 下载 Inno Setup 6.x 并安装；'
    Write-Host '    2) 或执行：winget install -e --id JRSoftware.InnoSetup --accept-source-agreements --accept-package-agreements'
    Write-Host '    3) 重新运行：powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1'
    exit 2
}
Write-Step "ISCC：$Iscc"

# =============================================================================
# 3. Assemble whitelist payload
# =============================================================================
if (-not $SkipPayloadRebuild) {
    if (Test-Path -LiteralPath $PayloadDir) {
        Remove-Item -LiteralPath $PayloadDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $PayloadDir -Force | Out-Null

    $TopFiles = @(
        'POE2全能助手.exe',
        'Microsoft.Web.WebView2.Core.dll',
        'Microsoft.Web.WebView2.WinForms.dll',
        'WebView2Loader.dll',
        'POE2补丁工具箱.bat',
        'version.json',
        'README.md',
        'README_使用说明.txt'
    )
    foreach ($f in $TopFiles) { Copy-SingleFile -RelPath $f -DestDir $PayloadDir }
    Write-Step ("顶层运行文件 {0} 个已复制" -f $TopFiles.Count)

    $totalCopied = 0
    $totalCopied += Copy-TreeFiltered -SourceDir (Join-Path $RepoRoot 'docs')        -DestDir (Join-Path $PayloadDir 'docs')        -ExcludeDirs @('__pycache__') -ExcludeFiles @('*.pyc')
    $totalCopied += Copy-TreeFiltered -SourceDir (Join-Path $RepoRoot 'core')        -DestDir (Join-Path $PayloadDir 'core')        -ExcludeDirs @('__pycache__') -ExcludeFiles @('*.pyc')
    $totalCopied += Copy-TreeFiltered -SourceDir (Join-Path $RepoRoot 'client\web')  -DestDir (Join-Path $PayloadDir 'client\web')
    foreach ($ci in @('client\app_icon.ico', 'client\app_icon_256.png')) {
        $srcCi = Join-Path $RepoRoot $ci
        if (Test-Path -LiteralPath $srcCi -PathType Leaf) {
            Copy-Item -LiteralPath $srcCi -Destination (Join-Path $PayloadDir $ci) -Force
            $totalCopied++
        }
    }
    $totalCopied += Copy-TreeFiltered -SourceDir (Join-Path $RepoRoot 'assets')      -DestDir (Join-Path $PayloadDir 'assets')      -ExcludeDirs @('__pycache__') -ExcludeFiles @('*.pyc')
    $totalCopied += Copy-TreeFiltered -SourceDir (Join-Path $RepoRoot 'patches')     -DestDir (Join-Path $PayloadDir 'patches')     -ExcludeDirs @('__pycache__') -ExcludeFiles @('*.pyc')
    $totalCopied += Copy-TreeFiltered -SourceDir (Join-Path $RepoRoot 'extension\dist') -DestDir (Join-Path $PayloadDir 'extension\dist') -ExcludeDirs @('__pycache__') -ExcludeFiles @('*.pyc')
    $totalCopied += Copy-TreeFiltered -SourceDir (Join-Path $RepoRoot 'runtime')     -DestDir (Join-Path $PayloadDir 'runtime')     -ExcludeDirs @('__pycache__') -ExcludeFiles @('*.pyc')
    Write-Step ("白名单目录文件共复制 {0} 个" -f $totalCopied)
} else {
    if (-not (Test-Path -LiteralPath $PayloadDir)) { throw "SkipPayloadRebuild 指定但不存在已组装 payload：$PayloadDir" }
    Write-Step "复用既有 payload：$PayloadDir"
}

# =============================================================================
# 4. Built-in whitelist integrity self-check (V5)
# =============================================================================
Write-Step '执行白名单完整性自检...'
$errors = New-Object System.Collections.Generic.List[string]

$RequiredFiles = @(
    'POE2全能助手.exe',
    'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll',
    'WebView2Loader.dll',
    'POE2补丁工具箱.bat',
    'version.json',
    'README.md',
    'README_使用说明.txt',
    'core\cli.py',
    'core\config.py',
    'core\safety.py',
    'core\updater.py',
    'client\web\index.html',
    'client\web\overlay.html',
    'client\web\whisper.html',
    'client\web\app.js',
    'client\web\styles.css',
    'client\app_icon.ico',
    'client\app_icon_256.png',
    'extension\dist\manifest.json',
    'extension\dist\version.json',
    'extension\dist\icon\16.png',
    'extension\dist\icon\32.png',
    'extension\dist\icon\48.png',
    'extension\dist\icon\128.png',
    'extension\dist\data\poe2_runtime_i18n.json',
    'extension\dist\data\poe2_trilingual_dict.json',
    'assets\icons\icon_manifest.json',
    'assets\icons\brand\logo.svg',
    'assets\icons\brand\logo-64.png',
    'assets\icons\brand\logo-128.png',
    'assets\icons\game\poe2-divine.webp',
    'assets\filter\filter_config.json',
    'assets\filter\sound_manifest.json',
    'assets\filter\price_snapshot.json',
    'assets\filter\item_metadata_map.json',
    'assets\i18n\poe2_trilingual_dict.json',
    'assets\rules\mod_weights.json',
    'assets\rules\waystone_mod_rules.json',
    'patches\1.0.0c\_.index.bin',
    'patches\1.0.0c\Tiny.V0.1.bundle.bin',
    'patches\1.0.0c\patch_meta.json',
    'patches\1.0.0c_original\_.index.bin',
    'patches\1.0.0c_original\Tiny.V0.1.bundle.bin',
    'patches\1.0.0c_original\patch_meta.json',
    'runtime\python\poe_python.exe'
)
foreach ($rf in $RequiredFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $PayloadDir $rf) -PathType Leaf)) {
        $errors.Add("缺少必需文件: $rf")
    }
}

# 151 sfx
$SfxDir = Join-Path $PayloadDir 'assets\filter\AA音效'
$sfxFiles = @(Get-ChildItem -LiteralPath $SfxDir -Filter '*.mp3' -File -ErrorAction SilentlyContinue)
if ($sfxFiles.Count -ne 151) { $errors.Add("AA音效 数量=$($sfxFiles.Count)（期望 151）") }

# extension manifest (MV3 + runtime i18n WAR + zero unrelated domains)
$ExtManifest = Join-Path $PayloadDir 'extension\dist\manifest.json'
if (Test-Path -LiteralPath $ExtManifest) {
    try {
        $rawM = [System.IO.File]::ReadAllText($ExtManifest, [System.Text.Encoding]::UTF8)
        $m = $rawM | ConvertFrom-Json
        if (-not $m.manifest_version) { $errors.Add('extension/dist/manifest.json 缺少 manifest_version') }
        if ([string]$m.version -ne [string]$AppVersion) { $errors.Add("extension/dist/manifest.json version=$($m.version) 与工具箱版本 $AppVersion 不一致") }
        foreach ($sz in @('16', '32', '48', '128')) {
            $icProp = $null
            if ($m.icons) { $icProp = $m.icons.PSObject.Properties[$sz] }
            if (-not $icProp -or [string]::IsNullOrWhiteSpace([string]$icProp.Value)) { $errors.Add("extension/dist/manifest.json 缺少 icons.$sz") }
            $actProp = $null
            if ($m.action -and $m.action.default_icon) { $actProp = $m.action.default_icon.PSObject.Properties[$sz] }
            if (-not $actProp -or [string]::IsNullOrWhiteSpace([string]$actProp.Value)) { $errors.Add("extension/dist/manifest.json 缺少 action.default_icon.$sz") }
        }
        if ($rawM -notmatch 'poe2_runtime_i18n\.json') { $errors.Add('extension/dist/manifest.json 缺少 data/poe2_runtime_i18n.json web_accessible_resources') }
        if ($rawM -match 'qq\.com|kakaogames\.com') { $errors.Add('extension/dist/manifest.json 残留无关域名(qq/kakaogames)') }
    } catch { $errors.Add("extension/dist/manifest.json 解析失败: $($_.Exception.Message)") }
}

# icons library (official PoE2/Atlas .webp game icons + monochrome nav/ui SVGs)
$IconsDir = Join-Path $PayloadDir 'assets\icons'
if (Test-Path -LiteralPath $IconsDir) {
    $svgCount = @(Get-ChildItem -LiteralPath $IconsDir -Recurse -Filter '*.svg' -File).Count
    $webpCount = @(Get-ChildItem -LiteralPath $IconsDir -Recurse -Filter '*.webp' -File).Count
    if ($svgCount -lt 30) { $errors.Add("图标库导航/控件 SVG 数量过少: $svgCount") }
    if ($webpCount -lt 90) { $errors.Add("图标库官方游戏 .webp 数量过少: $webpCount（期望 >= 90）") }
}

# dual-font patch baselines (non-empty binaries)
foreach ($bin in @('patches\1.0.0c\_.index.bin','patches\1.0.0c\Tiny.V0.1.bundle.bin','patches\1.0.0c_original\_.index.bin','patches\1.0.0c_original\Tiny.V0.1.bundle.bin')) {
    $bp = Join-Path $PayloadDir $bin
    if ((Test-Path -LiteralPath $bp) -and ((Get-Item -LiteralPath $bp).Length -lt 1000000)) {
        $errors.Add("底板文件体积异常（疑似占位/损坏）: $bin")
    }
}

# Forbidden paths / files anywhere inside payload
$ForbiddenDirNames = @('backups', 'node_modules', '__pycache__', '.git', '.wxt', '.output', 'dist_release', '.pytest_cache', 'tests')
$allPayloadItems = Get-ChildItem -LiteralPath $PayloadDir -Recurse -Force
$forbiddenHits = New-Object System.Collections.Generic.List[string]
foreach ($it in $allPayloadItems) {
    $rel = $it.FullName.Substring($PayloadDir.Length + 1)
    $relLower = $rel.ToLowerInvariant()
    if ($it.PSIsContainer) {
        $leaf = $it.Name.ToLowerInvariant()
        if ($ForbiddenDirNames -contains $leaf) { $forbiddenHits.Add($rel) }
    } else {
        if ($it.Extension.ToLowerInvariant() -eq '.pyc') { $forbiddenHits.Add($rel) }
        if ($relLower -like 'client\src\*' -or $relLower -like 'client\lib\*') { $forbiddenHits.Add($rel) }
        if ($relLower -like 'cache\*' -or $relLower -like 'reports\*' -or $relLower -like 'backups\*') { $forbiddenHits.Add($rel) }
    }
}
if ($forbiddenHits.Count -gt 0) {
    $preview = ($forbiddenHits | Select-Object -First 8) -join ', '
    $errors.Add("检测到禁止打包的路径/文件 $($forbiddenHits.Count) 处: $preview")
}

if ($errors.Count -gt 0) {
    Write-Host '[build_installer] 白名单完整性自检失败：' -ForegroundColor Red
    foreach ($e in $errors) { Write-Host "  - $e" -ForegroundColor Red }
    exit 3
}

$payloadStats = Get-ChildItem -LiteralPath $PayloadDir -Recurse -File -Force | Measure-Object Length -Sum
$payloadMb = [math]::Round($payloadStats.Sum / 1MB, 1)
Write-Step ("白名单自检通过：文件 {0} 个 / {1} MB | AA音效 151/151 | 双字体底板齐全 | extension/dist/manifest.json OK | 图标库 OK | 禁用目录 0 处" -f $payloadStats.Count, $payloadMb)

# =============================================================================
# 5. Compile installer
# =============================================================================
if (-not (Test-Path -LiteralPath $DistDir)) { New-Item -ItemType Directory -Path $DistDir -Force | Out-Null }

$IsccArgs = @(
    '/Q',
    "/DAppVersion=$AppVersion",
    "/DStageDir=$PayloadDir",
    "/DRepoDir=$RepoRoot",
    "/DOutputDir=$DistDir",
    $IssFile
)
Write-Step '正在调用 ISCC 编译安装包（lzma2/ultra64 + SolidCompression，大体积底板压缩需数分钟）...'
$sw = [System.Diagnostics.Stopwatch]::StartNew()
& $Iscc @IsccArgs
$isccExit = $LASTEXITCODE
$sw.Stop()
if ($isccExit -ne 0) {
    Write-Host "[build_installer] ISCC 编译失败，退出码=$isccExit" -ForegroundColor Red
    exit $isccExit
}

$SetupName = "POE2全能助手_Setup_v$AppVersion.exe"
$SetupPath = Join-Path $DistDir $SetupName
if (-not (Test-Path -LiteralPath $SetupPath -PathType Leaf)) {
    throw "ISCC 返回成功但未找到安装包产物：$SetupPath"
}

# =============================================================================
# 6. SHA256SUMS.txt
# =============================================================================
$hash = (Get-FileHash -LiteralPath $SetupPath -Algorithm SHA256).Hash.ToLowerInvariant()
$sumFile = Join-Path $DistDir 'SHA256SUMS.txt'
$sumLine = "$hash  $SetupName"
[System.IO.File]::WriteAllText($sumFile, $sumLine + "`n", (New-Object System.Text.UTF8Encoding($false)))

$setupInfo = Get-Item -LiteralPath $SetupPath
Write-Step ("编译完成：{0}（{1:N1} MB，用时 {2:N1}s）" -f $SetupPath, ($setupInfo.Length / 1MB), $sw.Elapsed.TotalSeconds)
Write-Step ("SHA256：{0}" -f $hash)
Write-Step ("校验文件：{0}" -f $sumFile)
exit 0