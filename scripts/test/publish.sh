set -eu

publish() {
  local codec=$1 host=$2
  shift 2
  while true; do
    ffmpeg -nostdin -hide_banner -loglevel error -re -f lavfi -i testsrc2=size=320x180:rate=15 \
      -c:v "$codec" -preset ultrafast -tune zerolatency -threads 1 -pix_fmt yuv420p -g 15 "$@" \
      -f rtsp -rtsp_transport tcp "rtsp://$host:8554/live" || sleep 1
  done
}

publish libx264 fixture-auth &
publish libx264 fixture-digest &
publish libx265 fixture-h265 -x265-params pools=1:frame-threads=1:log-level=error &
wait
