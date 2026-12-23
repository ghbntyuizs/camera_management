# L6.2 · Kiểm thử Camera Hub có đăng nhập

Lệnh chạy trên một project Docker Compose thử nghiệm với PostgreSQL riêng.

```powershell
node scripts/test/run.mjs --group-a --group-b --group-c --group-d --group-e --group-f --targets-ui "--contract=$env:TEMP\camera-l62-contract.json"
node scripts/test/run.mjs --group-a --restart-service=postgres --targets-ui
node scripts/test/run.mjs --group-a --restart-service=postgres --restart-service=postgres --restart-service=postgres
npm --prefix backend test
npm --prefix frontend test
```

Backend đạt 36/36 test đơn vị. Frontend đạt 10/10.

## Hợp đồng API

Đã chụp 23 route, 25 phản hồi quản trị và hai phản hồi người xem. `POST /auth/login` và `GET /auth/me` trả 200. `POST /auth/logout`, `POST /auth/change-password` và `GET /auth/verify` trả 204.

Cả `GET /cameras` và `GET /cameras/:id` có cùng tập trường giữa hai vai trò sau khi bỏ đúng bốn trường khỏi bản quản trị. Các trường đó là `rtsp_main_url`, `rtsp_sub_url`, `username` và `stream_path`. Tệp chụp nằm trong thư mục tạm, không kèm cookie hoặc thông tin đăng nhập.

## Thời gian phục hồi

Số T9 lấy từ [báo cáo T9](t9-report.md). A1 cần có đủ 20 path và lưới có hình trong 50 giây. A2 yêu cầu 10 ô tự có hình trên cùng tab trong 60 giây.

| Phép đo | T9 | L6.2 | Chênh lệch |
| --- | ---: | ---: | ---: |
| A1 · MediaMTX có đủ 20 path | 8,7 giây | 10,8 giây | +2,1 giây |
| A1 · Lưới có đủ 10 ô WebRTC | 9,0 giây | 11,1 giây | +2,1 giây |
| A2 · PostgreSQL | 5,3 giây | 8,7 giây | +3,4 giây |
| A2 · Backend | 10,0 giây | 10,9 giây | +0,9 giây |
| A2 · Frontend | 3,5 giây | 3,1 giây | −0,4 giây |
| A2 · MediaMTX | 19,0 giây | 19,4 giây | +0,4 giây |
| A2 · Camera giả | 2,7 giây | 3,0 giây | +0,3 giây |
| A2 · Toàn bộ | 12,2 giây | 13,3 giây | +1,1 giây |

A1 ghi 10 sự kiện `sync_repaired` và giữ nguyên tiến trình backend. A2 xác nhận `/health` trả 503 khi dừng PostgreSQL hoặc MediaMTX. Sau ba lượt khởi động lại PostgreSQL, backend và frontend, lưới có đủ hình qua HLS tại thời điểm đo.

PostgreSQL có một mẫu 22,5 giây khi hai project thử nghiệm chạy song song. Khi chỉ còn một project thử nghiệm, ba lượt liên tiếp đo 6,7, 6,2 và 5,5 giây, trung vị 6,2 giây so với 5,3 giây của T9. Cả ba lượt đều phục hồi 10/10 WebRTC trên cùng tab. Lượt đo riêng có 6 PASS, 0 FAIL và project đã được dọn.

## Kết quả theo nhóm

| Nhóm | Kết quả |
| --- | --- |
| A | Đạt A0–A4. Năm lượt khởi động lại backend và hai lần seed giữ 10 camera, 20 path và 0 sự kiện thêm/xóa giả. Dấu vân tay schema giữ nguyên. |
| B | Đạt B1–B6. Năm yêu cầu tạo trùng tên trả một 201 và bốn 409. Năm phép thử kết nối song song không để lại path tạm. |
| C | Đạt các mã chẩn đoán và kiểm tra Basic/Digest. Chromium đăng nhập qua biểu mẫu thật, sau đó kiểm tra và lưu camera bằng tài khoản vận hành. C3 thực hiện 14 yêu cầu, lâu nhất 11.535 ms. |
| D | Đạt D1–D4. Hai bản mã và hai IV khác nhau. Quét phản hồi, Swagger, bốn log dịch vụ, bản xuất PostgreSQL và gói JavaScript cho 0 kết quả khớp canary. |
| E1 | Passthrough H.264 1280 × 720. Bitrate nguồn và đầu ra lần lượt 4.699 và 4.736 kbps. Lưới giữ 10/10 WebRTC trong 5 phút. MediaMTX trung bình/đỉnh 53,0%/60,4% CPU và 95,5/97,3 MB RAM. CPU vượt mục tiêu tham khảo 30%. |
| E2 | Khung hình đầu WebRTC sau 912 ms, HLS sau 1.568 ms. Độ trễ đối chiếu đồng hồ WebRTC 16–1.016 ms, HLS 287–1.287 ms. Bộ đệm jitter 23,0 ms và RTT 3,0 ms. |
| E3 | Khi ép WebRTC lỗi, HLS có hình sau 1,58 giây và hiện nhãn độ trễ. Gỡ ép vẫn ở HLS. Khi kích hoạt lại, WebRTC có hình sau 1,06 giây. |
| E4 | Đạt 10 vòng vào/ra. Luồng nét và luồng nhẹ ngắt tối đa 2,26 giây. Luồng nhẹ ngắt tối đa 2,36 giây khi ẩn tab. Số reader luồng nét còn lại là 0. |
| F1 | Offline sau 13.795 ms và online lại sau 11.727 ms. Mỗi lần chuyển sinh đúng một sự kiện. Gián đoạn 5.236 ms dưới ngưỡng 12.000 ms sinh 0 sự kiện. |
| F2 | Camera tắt có 0 lần thăm dò và 0 cảnh báo. Sau restart backend, 10 camera online trong 8.005 ms, không có sự kiện offline giả. |
| F3 | Đạt 30 phút thực. Cả 10 camera online ở mọi mẫu, thêm 0 sự kiện, có đúng 60 UPDATE và 60 lần ghi `last_seen_at`, tối đa 6 lần/camera. |

Lượt tích hợp chính có 51 PASS và 1 FAIL ở phép thử giao diện mục tiêu do quá hạn sau khi chuyển phiên. Bộ thử đã sửa cách tìm nút trong danh sách để dùng đúng tên mục tiêu và đặt cookie Chromium trước lần mở trang đầu tiên. Lượt chạy lại gồm ca này và A2 PostgreSQL có 5 PASS, 0 FAIL. Hai project thử nghiệm đã được dọn.

Các phép đo chạy trên mã nguồn ứng dụng hiện có trong thư mục làm việc, gồm các thay đổi khôi phục camera đã có trước L6.2. Phần thay đổi L6.2 nằm trong bộ kiểm thử và tài liệu.
