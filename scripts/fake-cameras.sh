#!/usr/bin/env bash
set -euo pipefail

count=${1:-10}
if (( $# > 1 )) || [[ ! $count =~ ^[1-9][0-9]{0,8}$ ]]; then
  echo "Usage: bash scripts/fake-cameras.sh [positive camera count]" >&2
  exit 1
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
shopt -s nullglob nocaseglob
videos=("${FAKE_VIDEO_DIR:-$root/videos}"/*.mp4)
if (( ${#videos[@]} == 0 )); then
  echo "Add an H.264 MP4 to $root/videos first (see videos/README.md)." >&2
  exit 1
fi
command -v ffmpeg >/dev/null || { echo "FFmpeg is required in PATH." >&2; exit 1; }

pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for ((i = 1; i <= count; i++)); do
  input=${videos[(i - 1) % ${#videos[@]}]}
  url="${RTSP_PUBLISH_BASE:-rtsp://127.0.0.1:8554}/cam$i"
  ffmpeg -nostdin -hide_banner -loglevel warning -filter_threads 1 -stream_loop -1 -re -threads 1 -i "$input" \
    -map 0:v:0 -c copy -f rtsp -rtsp_transport tcp "${url}_main" \
    -map 0:v:0 -vf scale=640:360 -c:v libx264 -threads 1 -preset ultrafast -tune zerolatency \
    -pix_fmt yuv420p -b:v 500k -maxrate 500k -bufsize 500k -force_key_frames 'expr:gte(t,n_forced*1)' \
    -f rtsp -rtsp_transport tcp "${url}_sub" &
  pids+=("$!")
  printf 'Camera %s: %s_main and %s_sub\n' "$i" "$url" "$url"
done

# Poll all publishers so a failed camera is noticed even on Bash 3.
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "An FFmpeg publisher stopped. Check its output above." >&2
      exit 1
    fi
  done
  sleep 1
done
