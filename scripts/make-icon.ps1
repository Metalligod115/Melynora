$ErrorActionPreference = 'Stop'
# Renders the same bars as src/assets/melynora.svg (viewBox 40, stroke #bfa5ff, round caps)
# into a multi-size .ico that the launcher build embeds as the EXE icon.
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot 'melynora.ico'

# The SVG path "M4 18v6m8-15v23m8-18v12m8-20v23m8-13v6" resolved to absolute x1,y1,x2,y2.
$bars = @(
    @(4, 18, 4, 24),
    @(12, 9, 12, 32),
    @(20, 14, 20, 26),
    @(28, 6, 28, 29),
    @(36, 16, 36, 22)
)

$frames = New-Object System.Collections.Generic.List[object]
foreach ($size in 16, 32, 48, 256) {
    $bitmap = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([System.Drawing.Color]::Transparent)
    $scale = $size / 40.0
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 0xbf, 0xa5, 0xff)), ([single](4.4 * $scale))
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    foreach ($bar in $bars) {
        $graphics.DrawLine($pen,
            [single]($bar[0] * $scale), [single]($bar[1] * $scale),
            [single]($bar[2] * $scale), [single]($bar[3] * $scale))
    }
    $pen.Dispose()
    $graphics.Dispose()

    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    $frames.Add([pscustomobject]@{ Size = $size; Png = $stream.ToArray() })
}

# ICO container: header, one directory entry per frame, then the PNG payloads.
$memory = New-Object System.IO.MemoryStream
$writer = New-Object System.IO.BinaryWriter $memory
$writer.Write([uint16]0)
$writer.Write([uint16]1)
$writer.Write([uint16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($frame in $frames) {
    $dimension = if ($frame.Size -ge 256) { 0 } else { $frame.Size }
    $writer.Write([byte]$dimension)
    $writer.Write([byte]$dimension)
    $writer.Write([byte]0)
    $writer.Write([byte]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]32)
    $writer.Write([uint32]$frame.Png.Length)
    $writer.Write([uint32]$offset)
    $offset += $frame.Png.Length
}
foreach ($frame in $frames) { $writer.Write($frame.Png) }
$writer.Flush()
[IO.File]::WriteAllBytes($out, $memory.ToArray())
Write-Host "Wrote $out"
