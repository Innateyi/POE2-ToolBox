# Build multi-size Windows ICO from a square source PNG.
# Sizes: 16,20,24,32,40,48,64,128,256. Sizes <=48 are stored as 32bpp DIB+AND mask, 64+ as PNG.
param(
    [Parameter(Mandatory=$true)][string]$SourcePng,
    [Parameter(Mandatory=$true)][string]$OutputIco,
    [string]$PreviewPng = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$sizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
$src = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $SourcePng).Path)
try {
    $entries = @()
    foreach ($s in $sizes) {
        $bmp = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $g.Clear([System.Drawing.Color]::Transparent)
        $g.DrawImage($src, 0, 0, $s, $s)
        $g.Dispose()

        $ms = New-Object System.IO.MemoryStream
        if ($s -ge 64) {
            $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $data = $ms.ToArray()
        } else {
            # 32bpp BGRA DIB: BITMAPINFOHEADER (40) + pixels (top-down/bottom-up) + AND mask
            $bw = New-Object System.IO.BinaryWriter($ms)
            $bw.Write([uint32]40)
            $bw.Write([int32]$s)
            $bw.Write([int32]($s * 2)) # height * 2 (XOR + AND)
            $bw.Write([uint16]1)
            $bw.Write([uint16]32)
            $bw.Write([uint32]0) # BI_RGB
            $bw.Write([uint32]($s * $s * 4))
            $bw.Write([int32]0); $bw.Write([int32]0)
            $bw.Write([uint32]0); $bw.Write([uint32]0)
            for ($y = $s - 1; $y -ge 0; $y--) {
                for ($x = 0; $x -lt $s; $x++) {
                    $c = $bmp.GetPixel($x, $y)
                    $bw.Write([byte]$c.B); $bw.Write([byte]$c.G); $bw.Write([byte]$c.R); $bw.Write([byte]$c.A)
                }
            }
            $rowBytes = [int]([Math]::Ceiling($s / 32.0) * 4)
            $mask = New-Object byte[] ($rowBytes * $s)
            for ($i = 0; $i -lt $mask.Length; $i++) { $mask[$i] = 0 }
            $bw.Write($mask)
            $bw.Flush()
            $data = $ms.ToArray()
            $bw.Dispose()
        }
        $ms.Dispose()
        $entries += [pscustomobject]@{ Size = $s; Data = $data }
        if ($PreviewPng -ne '' -and $s -eq 256) { $bmp.Save($PreviewPng, [System.Drawing.Imaging.ImageFormat]::Png) }
        $bmp.Dispose()
    }
} finally {
    $src.Dispose()
}

$outStream = [System.IO.File]::Create((Join-Path (Split-Path -Parent $OutputIco) (Split-Path -Leaf $OutputIco)))
$bw = New-Object System.IO.BinaryWriter($outStream)
try {
    $bw.Write([uint16]0) # reserved
    $bw.Write([uint16]1) # ICO type
    $bw.Write([uint16]$entries.Count)
    $offset = 6 + 16 * $entries.Count
    foreach ($e in $entries) {
        $dim = if ($e.Size -ge 256) { 0 } else { $e.Size }
        $bw.Write([byte]$dim)
        $bw.Write([byte]$dim)
        $bw.Write([byte]0) # palette
        $bw.Write([byte]0) # reserved
        $bw.Write([uint16]1) # planes
        $bw.Write([uint16]32) # bpp
        $bw.Write([uint32]$e.Data.Length)
        $bw.Write([uint32]$offset)
        $offset += $e.Data.Length
    }
    foreach ($e in $entries) { $bw.Write($e.Data) }
} finally {
    $bw.Dispose()
    $outStream.Dispose()
}
Write-Host ("[OK] ICO written: {0} ({1} entries, {2} bytes)" -f $OutputIco, $entries.Count, (Get-Item -LiteralPath $OutputIco).Length)