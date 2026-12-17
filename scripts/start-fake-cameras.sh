#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob nocaseglob

export FAKE_VIDEO_DIR=/app/videos
videos=("$FAKE_VIDEO_DIR"/*.mp4)
if (( ${#videos[@]} == 0 )); then
  FAKE_VIDEO_DIR=/tmp/camera-demo
  mkdir -p "$FAKE_VIDEO_DIR"
  if [[ ! -s "$FAKE_VIDEO_DIR/demo.mp4" ]]; then
    echo "Generating a demo clip because /app/videos has no MP4 files."
    ffmpeg -y -nostdin -hide_banner -loglevel error -f lavfi -i 'testsrc2=size=1280x720:rate=30' \
      -t 12 -c:v libx264 -threads 2 -preset veryfast -tune zerolatency \
      -pix_fmt yuv420p -g 30 -bf 0 -f mp4 "$FAKE_VIDEO_DIR/demo.pending"
    mv "$FAKE_VIDEO_DIR/demo.pending" "$FAKE_VIDEO_DIR/demo.mp4"
  fi
fi

exec bash /app/scripts/fake-cameras.sh 10
