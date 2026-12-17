# Video cho camera giả

Nếu muốn thay clip màu mặc định của Docker Compose, đặt một hoặc nhiều tệp MP4 chứa video H.264 vào thư mục này, rồi chạy `docker compose restart fake-cameras` từ thư mục gốc dự án. Dịch vụ lấy track video đầu tiên và dùng lại các tệp theo vòng nếu số camera lớn hơn số tệp. Chọn video H.264 8-bit 4:2:0, không có B-frame và có keyframe mỗi giây để trình duyệt có thể phát luồng nét qua WebRTC.

Nếu cần tự tạo clip có bộ đếm khung hình, dùng FFmpeg có sẵn `libx264` và `drawtext` từ thư mục gốc dự án.

```sh
ffmpeg -f lavfi -i "testsrc2=size=1280x720:rate=30" -vf "drawtext=text=Frame %{n}:x=20:y=20:fontsize=48:fontcolor=white:box=1:boxcolor=black" -t 30 -c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -g 30 -bf 0 videos/demo.mp4
```

Nếu bản FFmpeg thiếu `drawtext`, bỏ tùy chọn `-vf` và chuỗi đi kèm để tạo clip mẫu có hình chuyển động.
