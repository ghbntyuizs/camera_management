set -eu

pid_file=/tmp/t87-state.pid
pulse_file=/tmp/t87-state-pulse
progress_file=/tmp/t87-state-progress
publisher=
pulse_start=
printf '%s\n' "$$" > "$pid_file"

pulse() {
  kill "$publisher"
  wait "$publisher" || true
  pulse_start=$(date +%s%3N)
  sleep 5
}
trap pulse USR1
trap 'kill "$publisher" 2>/dev/null || true; exit 0' TERM INT

while true; do
  : > "$progress_file"
  ffmpeg -nostdin -loglevel error -re -f lavfi -i testsrc2=size=320x180:rate=15 \
    -c:v libx264 -threads 1 -tune zerolatency -g 15 -stats_period 0.2 -progress "$progress_file" \
    -f rtsp -rtsp_transport tcp rtsp://mediamtx:8554/cam12_main &
  publisher=$!
  if [[ -n $pulse_start ]]; then
    for ((attempt = 0; attempt < 100; attempt++)); do
      if grep -Eq '^out_time_us=[1-9][0-9]*' "$progress_file"; then
        printf '%s\n' "$(( $(date +%s%3N) - pulse_start ))" > "$pulse_file"
        break
      fi
      sleep 0.1
    done
    pulse_start=
  fi
  wait "$publisher" || true
done
