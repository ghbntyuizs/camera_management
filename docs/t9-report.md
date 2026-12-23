# Báo cáo nghiệm thu Camera Hub T9

Phép thử chạy trên Windows với Docker Compose và Chromium headless. Mỗi project có cổng loopback và volume PostgreSQL riêng. Bộ tích hợp dùng reconcile 20 giây, health check 4 giây, ngưỡng offline 12 giây và tối đa 3 camera được kiểm tra đồng thời. Demo mặc định dùng health check 20 giây và ngưỡng offline 30 giây.

## T9.1–T9.4

| Hạng mục | Lệnh đã chạy | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|---|
| T9.1 · Thăm dò trực tiếp | `npm --prefix backend test`, `node scripts/test/run.mjs --health-benchmark --group-a --group-e --video-load-only --group-f` và các lượt chạy lại trong [báo cáo T9.1](t9-1-health-probe.md) | RTSP DESCRIBE trực tiếp, path đã sẵn sàng không cần thăm dò. Không mở path quản lý khi không có người xem. A1, A2 và F1–F3 vẫn đạt. | Hai lượt đối chứng đủ 10 phút. `direct` ghi 0 path `camera_*` chuyển `ready` và 0 cảnh báo đóng nguồn. F1 đúng một sự kiện mỗi lần chuyển, F2 có 0 probe cho camera tắt, F3 có 0 sự kiện trong 30 phút và tối đa 6 lượt ghi mỗi camera. A1 khôi phục 20 path sau 12,0 giây và 10 ô WebRTC sau 12,4 giây. | ĐẠT |
| T9.2 · Tiếng Việt và mã lỗi | `npm --prefix backend test`, `npm --prefix frontend test`, `npm --prefix frontend run build`, `node scripts/test/run.mjs --group-b --group-c --group-d` | Các lỗi 400/404/409/503 và 500 giả lập có thông báo tiếng Việt và mã ổn định, giữ `statusCode` và `message`. Test quét literal đạt. | 24/24 unit backend, 7/7 frontend, Docker 28 PASS, 0 FAIL. Ca 500 trả `INTERNAL_ERROR` và che lỗi gốc. B xác nhận `INVALID_FIELDS`, `INVALID_RTSP_URL`, `UNKNOWN_FIELD`, `CAMERA_NOT_FOUND`, `CAMERA_NAME_EXISTS`, `CAMERA_DISABLED`, `SERVICE_UNAVAILABLE`. Đã rà JSX, nhãn hỗ trợ truy cập, placeholder và thông báo dự phòng. | ĐẠT |
| T9.3 · Guard và giao diện mục tiêu | `npm --prefix backend test`, `node scripts/test/run.mjs --group-b --targets-ui` | Mọi route nghiệp vụ có guard. Phát hiện khi gỡ guard. Giữ CRUD mục tiêu và checkpoint. | 25/25 unit. Kiểm kê 25 route HTTP từ Nest và router. Giả lập gỡ guard phát hiện đủ 7 route dưới `/targets`. Docker 9 PASS, 0 FAIL, gồm B1–B6 và thêm, xem, đổi tên, xóa mục tiêu/checkpoint trên Chromium. | ĐẠT |
| T9.4 · Tách trách nhiệm và DI | `npm --prefix backend test` và `npm --prefix backend run build` mỗi bước. `docker compose up --build -d --wait` trên project cô lập. `node scripts/test/run.mjs --group-a --group-b --group-c --group-d --group-f --contract=<tệp>`. | Giữ route, phản hồi, migration, thứ tự khởi động, khóa và hoàn tác. Tiêm DataSource/repository. A, B, C, D, F đạt. File dài nhất khoảng 250 dòng trở xuống. | 25/25 unit và build ở cả ba bước. Compose chạy đủ 5 dịch vụ, nginx trả 200 cho `/api/health` và `/api/cameras`, seed đủ 10 camera. 18 route, 20 phản hồi mẫu và lược đồ Swagger trùng SHA-256 sau chuẩn hóa ID, thời gian và cổng. Docker 46 PASS, 0 FAIL. File dài nhất là `cameras.service.ts`, 220 dòng. `main.ts` chỉ điều phối khởi động. | ĐẠT |

`DemoAccessGuard` vẫn cho phép truy cập. Ngoại lệ của phép kiểm gồm `/health`, `/api/docs` và các đường dẫn Swagger tự sinh. Phép thử 401 thuộc phần đăng nhập.

### CPU và RAM MediaMTX ở T9.1

Hai lượt không người xem dùng cùng container MediaMTX, 10 camera giả, health check 4 giây và 11 mẫu `docker stats` mỗi lượt. Chỉ tính tài nguyên riêng của MediaMTX.

| Không người xem | Thời gian | Lượt đọc path | Path từng ready | Cảnh báo đóng nguồn | CPU TB / đỉnh | RAM TB / đỉnh |
|---|---:|---:|---:|---:|---:|---:|
| Trước · `mediamtx` | 601,64 giây | 828 | 10 | 210 | 38,98% / 45,85% | 34,95 / 36,60 MB |
| Sau · `direct` | 601,64 giây | 821 | 0 | 0 | 25,68% / 29,48% | 35,68 / 36,57 MB |

CPU trung bình giảm 13,29 điểm phần trăm. Khoảng cách lớn nhất giữa hai lần lấy mẫu lần lượt là 878 và 983 ms.

| Khi xem 10 ô | CPU TB / đỉnh | RAM TB / đỉnh |
|---|---:|---:|
| T8 · lượt 1 | 177,5% / 270,4% | 86,2 / 88,6 MB |
| T8 · lượt 2 | 83,2% / 101,4% | 85,8 / 88,0 MB |
| T9.1 · `direct` | 59,4% / 63,4% | 93,7 / 97,2 MB |

Hai lượt T8 là kết quả lịch sử. T9.1 có 11 mẫu đến giây 302 với 10/10 ô WebRTC. Mốc CPU dưới 30% khi xem là mục tiêu tham khảo của E1.

### File thay đổi

Đường dẫn dưới đây dùng cấu trúc cuối của T9.4.

| Hạng mục | File |
|---|---|
| T9.1 | `.env.example`, `docker-compose.yml`, `README.md`, `docs/t9-1-health-probe.md`, `backend/src/health/camera-health.ts`, `backend/src/health/camera-health-probe.ts`, `backend/src/streams/mediamtx.ts`, `backend/src/diagnostics/rtsp-diagnostics.ts`, `backend/src/cameras/cameras.service.ts`, `backend/test/camera-health-probe.test.cjs`, `scripts/test/health-benchmark.mjs`, `scripts/test/run.mjs`, `scripts/test/resilience.mjs`, `scripts/test/status.mjs` |
| T9.2 | `backend/src/common/api-error.filter.ts`, `backend/src/common/create-app.ts`, `backend/src/main.ts`, controller và DTO trong `cameras/`, `events/`, `health/`, `locations/`, `cameras/connection.ts`, `cameras/cameras.service.ts`, `health/camera-health.ts`, `health/camera-health-probe.ts`, `diagnostics/rtsp-diagnostics.ts`, `streams/mediamtx.ts`, `seed.ts`, `migration-cli.ts`, `migrations/1760000000000-create-cameras.ts` (chỉ câu báo lỗi hoàn tác). Frontend gồm `index.html`, `src/api.ts`, `src/CameraManagement.tsx`, `src/LocationManagement.tsx`, `src/VideoPlayer.tsx`, `src/main.tsx`, `src/whep.ts`. Kiểm thử gồm `backend/test/api-errors.test.cjs`, `backend/test/connection.test.cjs`, `backend/test/vietnamese-messages.test.cjs`, `scripts/test/crud.mjs`, `scripts/test/encryption.mjs`, `scripts/test/status.mjs`, `scripts/test/video.mjs`. |
| T9.3 | `backend/src/common/demo-access.guard.ts`, `backend/src/app.module.ts`, `backend/src/locations/locations.controller.ts`, `backend/test/route-guards.test.cjs`, `scripts/test/run.mjs`, `scripts/test/targets-ui.mjs`, `README.md` |
| T9.4 | `backend/src/main.ts`, `app.module.ts`, `database.ts`, `seed.ts` và các thư mục `common/`, `cameras/`, `streams/`, `health/`, `events/`, `locations/`, `diagnostics/`, `realtime/` trong `backend/src`. Cập nhật import trong `backend/test`, `scripts/test/run.mjs`; thêm `scripts/test/api-contract.mjs`; cập nhật `README.md`. Ba commit là `f7d318c`, `609464d`, `8c3dc33` trên mốc `4142237`. Dùng `git diff --name-status -M 4142237 8c3dc33` để xem từng file và đường dẫn cũ. |
| T9.5 | `docs/t9-report.md` |

## T9.5 · Chạy lại bộ kiểm thử

```sh
npm --prefix backend test
npm --prefix frontend test
node scripts/test/run.mjs
```

Unit test tại T9.5 đạt 25/25 backend và 7/7 frontend. Backend biên dịch TypeScript, kiểm kê 25 route HTTP và quét literal thông điệp lỗi. Lượt tích hợp đầy đủ **A–F đạt 51 PASS, 0 FAIL**, gồm khởi động, kiểm thử mục tiêu trên Chromium và dọn project Docker.


### Hồi quy A–D

| Ca | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|
| A0–A1 | Seed 10 camera, khôi phục 20 path và 10 ô có hình trong 50 giây, có `sync_repaired` | A0 có 10/10 WebRTC. A1 có đủ path sau 8,7 giây, đủ hình WebRTC sau 9,0 giây, 10 sự kiện `sync_repaired`. | ĐẠT |
| A2 | Sáu kịch bản restart tự phục hồi trong 60 giây trên cùng trang | PostgreSQL 5,3 giây, backend 10,0 giây, frontend 3,5 giây, MediaMTX 19,0 giây, publisher 2,7 giây, toàn bộ 12,2 giây. PostgreSQL và MediaMTX trả 503 khi dừng. Cả sáu trả 200 sau hồi phục. Backend và frontend đang phát HLS ở thời điểm ghi nhận đủ hình. | ĐẠT |
| A3–A4 | Restart và seed lặp ổn định, migration chạy lại giữ schema | 5 restart, có tạo lại container, seed hai lần. 10 dòng, 20 path, 0 path dư, 0 sự kiện `added`/`deleted` mới. Hai lượt chạy migration và hai restart giữ nguyên 5 migration và dấu vân tay schema. | ĐẠT |
| B1–B6 | Kiểm tra đầu vào, CRUD, giữ mật khẩu, hoàn tác và thao tác đồng thời | 6/6 ca đạt. Xóa lỗi giữa chừng tự phục hồi path. MediaMTX dừng trả 503, 0 dòng mới. Tạo song song được 1×201 và 4×409, 0 probe tồn dư. | ĐẠT |
| C1–C3 | Mã chẩn đoán đúng, tài khoản dùng được, ≤15 giây và dọn probe | 14 request đo, tối đa 11.520 ms, 0 path tạm sau mỗi request. Hai luồng xác thực qua form, PostgreSQL và MediaMTX đều OK, phát được WebRTC. | ĐẠT |
| D1–D4 | IV riêng, không lộ bí mật, khóa sai bị từ chối | Hai ciphertext và IV khác nhau; 0 kết quả trùng trong phản hồi API gồm Swagger, 4 log dịch vụ, bản `pg_dump` và bundle JS; hai tiến trình dùng khóa không hợp lệ thoát mã 1; 3/3 ca mã hóa đạt. | ĐẠT |
| Giao diện mục tiêu | Thêm, đọc, sửa, xóa cả mục tiêu lẫn checkpoint | Chromium hoàn tất và đã đối chiếu dữ liệu qua API. | ĐẠT |


### Hồi quy E–F

| Ca | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|
| E1 | Passthrough, 10 ô phát và 5 phút đo riêng MediaMTX | Backend và MediaMTX không chạy FFmpeg. H.264 1280×720 ở cả hai đầu, bitrate gốc/qua MediaMTX 4.752/4.717 kbps. 11 mẫu đến giây 302, cả 10 ô đều WebRTC. CPU trung bình/đỉnh 61,4% / 66,6%, RAM 84,6 / 88,8 MB. | ĐẠT phép đo. CPU vượt mốc tham khảo 30%. |
| E2 | Đo khung hình đầu, `getStats` và đồng hồ trên hình. Độ trễ WebRTC dưới 2 giây. | Khung hình đầu WebRTC 255 ms, HLS 1.413 ms. Đồng hồ trên hình ước lượng WebRTC 12–1.012 ms, HLS 0–888 ms, với độ phân giải đồng hồ nguồn 1 giây. Jitter buffer 10,6 ms, RTT 2,0 ms. | ĐẠT |
| E3 | Ép lỗi WebRTC, có HLS và nhãn trễ. Ghi lại hành vi khi thử lại. | HLS có hình sau 1,45 giây và có nhãn trễ. Gỡ ép lỗi vẫn ở HLS. Tạm dừng và kích hoạt lại chuyển về WebRTC sau 1,06 giây. | ĐẠT |
| E4 | Đóng nguồn nét và nhẹ trong 10 giây, không tích lũy reader sau 10 vòng | Nét ngắt tối đa 2,40 giây, nhẹ tối đa 2,38 giây và 2,40 giây khi ẩn tab mô phỏng. Sau 10 vòng còn 0 reader nét. | ĐẠT |
| F1–F2 | Một offline, một online, không thêm sự kiện vì gián đoạn ngắn. Camera tắt không bị dò. Restart không sinh offline giả. | F1 offline sau 14.116 ms, online sau 11.482 ms, đúng một sự kiện mỗi loại. Gián đoạn 5.224 ms thêm 0 sự kiện. F2 có đủ 10 camera online sau 7.835 ms, camera tắt 0 probe, 0 cảnh báo, 0 offline giả. | ĐẠT |
| F3 | 10 camera online trong 30 phút, không có sự kiện mới, tối đa 6 lần ghi `last_seen_at` mỗi camera | 1.800.546 ms, 10 camera online ở mọi mẫu, 0 sự kiện mới, 60 `UPDATE`, 60 lượt ghi `last_seen_at`, tối đa 6 lượt mỗi camera. | ĐẠT |


### Xác nhận health check trên bản cuối

Trong cửa sổ F3 không mở trình duyệt, chạy `docker exec -i <project>-backend-1 node -` trên project thử. Đoạn lệnh xác nhận `HEALTH_PROBE_MODE=direct`, `HEALTH_CHECK_INTERVAL_SEC=4`, có 20 path quản lý trong `GET /v3/config/paths/list`, rồi đọc `GET /v3/paths/list` cách nhau khoảng 700 ms. Mỗi lượt xác nhận 20 luồng gốc `cam1` đến `cam10` đều `ready` và đếm path `camera_*` từng `ready`. Cuối cửa sổ dùng `docker logs --since <mốc UTC> <project>-mediamtx-1` để đếm cảnh báo đóng nguồn của các path quản lý.

| Mong đợi | Kết quả thực | Kết luận |
|---|---|---|
| Đủ 10 phút không có người xem, 20 luồng gốc vẫn sẵn sàng, 0 path quản lý từng `ready` và 0 cảnh báo đóng nguồn | 600,107 giây, 852 lượt đọc, khoảng cách lớn nhất 783 ms, 0 path quản lý từng `ready`, 0 cảnh báo. | ĐẠT |

### Giới hạn và việc còn lại

- CPU khi phát 10 ô vẫn vượt mục tiêu tham khảo 30% của E1. Phép đo đạt về codec, độ phân giải, bitrate, thời lượng lấy mẫu và đủ 10 ô WebRTC. RAM ở dưới 200 MB trong toàn bộ mẫu.
- Đo độ trễ và kiểm tra tải dùng nguồn giả trong Docker. Độ trễ trên camera Wi-Fi thật chưa đo trong T9.5 vì bộ test dùng nguồn xác định được và không cần thông tin đăng nhập camera thật.
- Lượt T9.5 chỉ lặp lại cửa sổ 10 phút ở chế độ `direct`. Bảng đối chứng CPU/RAM cả hai chế độ dùng số đã đo trực tiếp ở T9.1.
- T9.1 từng gặp bước chuẩn bị Socket.IO giả định DB trống sau khi benchmark đã seed, và A0 từng mở được 6/10 WebRTC ở lần đầu. T9.2 từng có B1 bị bộ lọc báo động vì thông báo chứa tiền tố RTSP. Các lần chạy lại đã sửa hoặc kiểm chứng lại các ca đó với tiêu chí ban đầu.


## Mốc trước đăng nhập

Tại bước L0, `npm --prefix backend test` đạt 25/25 và `npm --prefix frontend test` đạt 7/7. Mốc được đánh dấu bằng tag `v0.2-before-login`.
