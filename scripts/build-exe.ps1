$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$release = New-Item -ItemType Directory -Force release
$work = New-Item -ItemType Directory (Join-Path $release.FullName ([guid]::NewGuid()))
try {
    $app = New-Item -ItemType Directory (Join-Path $work.FullName 'app')
    Copy-Item dist -Recurse -Destination $app.FullName
    Copy-Item package.json, server.js, youtube-import.js, youtube-url.js, psarc-import.js, psarc-import.py, vocal-separation.js, vocal_separation.py, transcribe.py -Destination $app.FullName
    Copy-Item (Get-Command node.exe).Source -Destination $app.FullName
    Copy-Item node_modules/ffmpeg-static/ffmpeg.exe* -Destination $app.FullName
    if (Test-Path yt-dlp.exe) {
        Copy-Item yt-dlp.exe -Destination $app.FullName
    } else {
        Write-Warning 'YouTube import will need yt-dlp installed separately.'
    }

    $sdk = Join-Path $release.FullName 'sdk'
    New-Item -ItemType Directory -Force $sdk | Out-Null
    $package = Join-Path $sdk 'webview.zip'
    if (!(Test-Path $package)) {
        Invoke-WebRequest -UseBasicParsing 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg' -OutFile $package
    }
    if ((Get-FileHash $package).Hash -ne '5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA') {
        throw 'WebView2 package checksum mismatch.'
    }
    $archive = [IO.Compression.ZipFile]::OpenRead($package)
    try {
        foreach ($entry in 'lib/net462/Microsoft.Web.WebView2.Core.dll', 'lib/net462/Microsoft.Web.WebView2.WinForms.dll', 'build/native/x64/WebView2Loader.dll', 'LICENSE.txt') {
            $target = Join-Path $app.FullName (Split-Path $entry -Leaf)
            [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry), $target)
        }
    } finally {
        $archive.Dispose()
    }

    $zip = Join-Path $work.FullName 'app.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($app.FullName, $zip, 'Fastest', $false)
    & $compiler /nologo /target:winexe /win32icon:scripts\melynora.ico "/lib:$($app.FullName)" /reference:Microsoft.Web.WebView2.Core.dll /reference:Microsoft.Web.WebView2.WinForms.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /platform:x64 /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/resource:$zip,app.zip" /out:release\Melynora.exe scripts\Launcher.cs
    if ($LASTEXITCODE) { throw 'Launcher compilation failed.' }
    Write-Host "Built $release\Melynora.exe"
} finally {
    Remove-Item -LiteralPath $work.FullName -Recurse -Force
}
