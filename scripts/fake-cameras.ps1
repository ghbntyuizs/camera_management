param(
    [ValidateRange(1, 999999999)]
    [int]$Count = 10
)

$ErrorActionPreference = 'Stop'
$videoDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) 'videos'
$videos = @(Get-ChildItem -LiteralPath $videoDirectory -File -Filter '*.mp4' | Sort-Object Name)
if ($videos.Count -eq 0) {
    throw "Add an H.264 MP4 to $videoDirectory first (see videos/README.md)."
}
$ffmpeg = (Get-Command ffmpeg -CommandType Application | Select-Object -First 1).Source
$publishers = [System.Collections.Generic.List[System.Diagnostics.Process]]::new()

try {
    for ($index = 1; $index -le $Count; $index++) {
        $video = $videos[($index - 1) % $videos.Count]
        $url = "rtsp://127.0.0.1:8554/cam$index"
        $ffmpegArguments = @(
            '-nostdin', '-hide_banner', '-loglevel', 'warning', '-stream_loop', '-1', '-re', '-i', ('"{0}"' -f $video.FullName)
            '-map', '0:v:0', '-c', 'copy', '-f', 'rtsp', '-rtsp_transport', 'tcp', "${url}_main"
            '-map', '0:v:0', '-vf', 'scale=640:360', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency'
            '-pix_fmt', 'yuv420p', '-b:v', '500k', '-maxrate', '500k', '-bufsize', '500k'
            '-force_key_frames', 'expr:gte(t,n_forced*1)', '-f', 'rtsp', '-rtsp_transport', 'tcp', "${url}_sub"
        )
        $publisher = Start-Process -FilePath $ffmpeg -ArgumentList $ffmpegArguments -WindowStyle Hidden -PassThru
        $publishers.Add($publisher)
        Write-Host "Camera ${index}: ${url}_main and ${url}_sub"
    }

    while ($true) {
        foreach ($publisher in $publishers) {
            if ($publisher.HasExited) {
                throw "FFmpeg (PID $($publisher.Id)) stopped with exit code $($publisher.ExitCode). Check the MP4 and the MediaMTX server."
            }
        }
        Start-Sleep -Seconds 1
    }
} finally {
    foreach ($publisher in $publishers) {
        if (!$publisher.HasExited) {
            Stop-Process -InputObject $publisher -ErrorAction SilentlyContinue
        }
        $publisher.Dispose()
    }
}
