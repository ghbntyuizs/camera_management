# Báo cáo kiểm thử Camera Hub T8

Kiểm thử trong các project Docker Compose cô lập trên Windows, với PostgreSQL, MediaMTX 1.22.1 và Chromium headless. Mỗi project dùng volume PostgreSQL và cổng loopback riêng. Cấu hình đo dùng reconcile 20 giây, health check 4 giây, ngưỡng offline 12 giây và tối đa 3 camera được kiểm tra đồng thời. Giá trị chạy demo mặc định lần lượt là 20 giây, 20 giây, 30 giây và 3 camera.

`ĐẠT` nghĩa là ca đã chạy và đáp ứng tiêu chí. `KHÔNG ĐẠT` đánh dấu tiêu chí đã chạy và chưa đáp ứng. `CHƯA ĐO` đánh dấu tiêu chí chưa có bằng chứng đủ để kết luận. CPU và RAM của E1 là mục tiêu tham khảo.

## Lệnh và phạm vi

| Lệnh ghi trong bảng | Lệnh đã chạy |
|---|---|
| A | `node scripts/test/run.mjs` ở lần nghiệm thu nhóm A trước khi bổ sung B–F |
| B | `node scripts/test/run.mjs --group-b` |
| C | `node scripts/test/run.mjs --group-c` |
| D | `node scripts/test/run.mjs --group-d` |
| E | `node scripts/test/run.mjs --group-e` |
| E4 riêng | `node scripts/test/run.mjs --group-e --video-readers-only` |
| Chạy lại A, C, E4 | `node scripts/test/run.mjs --group-a --group-c --group-e --video-readers-only` |
| A2 riêng | `node scripts/test/run.mjs --group-a --restart-service=mediamtx --restart-service=all` |
| F | `node scripts/test/run.mjs --group-f` |
| F1 riêng | `node scripts/test/run.mjs --group-f --status-publisher-only` |
| Unit | `npm --prefix backend test`, `npm --prefix frontend test` |

## A. Khởi động lại và migration

| Mã | Mô tả | Lệnh | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|---|---|
| A0 | Seed và mở lưới | Chạy lại A/C/E4 | Có 10 camera, 20 path, 10 ô WebRTC trước các ca restart | Đúng 10 camera, 20 path và 10/10 WebRTC. | ĐẠT |
| A1 | Restart MediaMTX | A | 20 path và 10 ô có hình trong ≤50 giây, backend giữ nguyên tiến trình, có `sync_repaired` | Path 14,9 giây, 10/10 WebRTC 15,3 giây, 10 sự kiện. Backend không restart. | ĐẠT |
| A2.1 | Restart PostgreSQL | A | `/health` 503 khi dừng, lưới tự phục hồi ≤60 giây | API trực tiếp và qua nginx đều 503. Lưới hồi phục 10,3 giây. | ĐẠT |
| A2.2 | Restart backend | A | API mất tạm thời, lưới tự phục hồi ≤60 giây | Không có HTTP trực tiếp, nginx 502. Lưới hồi phục 13,2 giây. | ĐẠT |
| A2.3 | Restart frontend | A | Backend vẫn khỏe, lưới cùng tab tự phục hồi ≤60 giây | Trực tiếp 200, nginx không có HTTP. Lưới hồi phục 14,0 giây. | ĐẠT |
| A2.4 | Restart MediaMTX | A, A2 riêng | `/health` 503 khi dừng, lưới tự phục hồi ≤60 giây | Cả hai đường API đều 503. Lượt chạy lại riêng hồi phục 10/10 WebRTC sau 13,6 giây. | ĐẠT |
| A2.5 | Restart `fake-cameras` | A | `/health` 200, lưới tự phát lại ≤60 giây | Cả hai đường API đều 200. Lưới hồi phục 9,6 giây. | ĐẠT |
| A2.6 | Restart toàn bộ stack | A, A2 riêng | API và lưới cùng tab tự phục hồi ≤60 giây | Không có HTTP khi toàn bộ stack dừng. Lượt đầu hồi phục 26,2 giây, lượt chạy lại riêng hồi phục 10/10 WebRTC sau 47,9 giây. | ĐẠT |
| A3 | 5 lần restart backend và seed lại 2 lần | A | Có `--force-recreate`, 10 dòng, 20 path, không có path trùng/mồ côi/probe hay sự kiện CRUD giả | 5 lần gồm một lần tạo lại, mỗi lần 12,8–19,8 giây. 10 camera, 20 path. Không có path thừa hoặc `added`/`deleted` mới. | ĐẠT |
| A4 | Migration chạy lặp và restart | A | Schema và lịch sử migration giữ nguyên | Hai lần `migration:run`, hai lần restart. Ba migration và dấu vân tay schema giữ nguyên. | ĐẠT |

Sau mỗi lượt A2 đạt, `/health` trả 200 và đủ 10 ô phát hình. Bộ chạy giữ cùng một tab và kiểm tra dấu nhận dạng của trang. Một số lượt đầu phục hồi bằng HLS.

Khi chạy lại A/C/E4 đồng thời với phép đo F3, hai ca A2 restart MediaMTX và restart toàn bộ đã hết hạn 60 giây. Lượt chạy lại riêng giữ nguyên giới hạn, kiểm tra publisher trực tiếp qua API MediaMTX để giảm thời gian gọi Docker CLI trong vòng thăm dò và đạt cả hai ca.

## B. CRUD và đồng bộ

| Mã | Mô tả | Lệnh | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|---|---|
| B1 | Tạo và kiểm tra đầu vào | B | Tạo 201 và hai path, trùng tên 409, URL sai hoặc trường lạ 400 | Đúng hai path. Ba URL sai và một trường lạ đều trả 400. | ĐẠT |
| B2 | Đổi tên, đổi nguồn, giữ mật khẩu | B | Đổi tên không ghi MediaMTX. URL thay đổi, mật khẩu cũ vẫn hoạt động với dữ liệu trống hoặc che dấu. | Đổi tên ghi 0 lần. Path cập nhật. Hai lần xác thực Basic thành công, ciphertext giữ nguyên. | ĐẠT |
| B3 | Tắt và bật | B | Tắt xóa path và cho `unknown`, bật khôi phục và chuyển `connecting` → `online` | Đúng trình tự trạng thái và 0 → 2 path. | ĐẠT |
| B4 | Xóa, cascade và rollback | B | Lỗi giữa chừng giữ bản ghi và phục hồi path. Xóa thành công dọn path và cascade. | Proxy trả 503 ở path phụ khi path chính đã mất. Rollback khôi phục path chính. Xóa thật trả 204, cascade sự kiện cũ và lưu một `deleted` theo ID gốc. | ĐẠT |
| B5 | POST khi MediaMTX tắt | B | HTTP 503 và không thêm dòng DB/path rác | 503, 0 dòng mới, 0 path rác sau reconcile. | ĐẠT |
| B6 | POST và probe song song | B | 1×201 + 4×409, hai path cho camera thắng, dọn hết 5 probe | Đúng phân bố HTTP, hai path, 5 probe OK, 0 `probe_*`. | ĐẠT |

## C. Chẩn đoán và giới hạn thời gian

| Mã | Mô tả | Lệnh | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|---|---|
| C1.1 | H.264 với Basic và Digest | C | `OK`, giải thích tiếng Việt, không lộ tài khoản, URL có tài khoản hoặc mật khẩu | Hai fixture trả `OK`, codec H.264. | ĐẠT |
| C1.2 | Thiếu thông tin xác thực | C | `AUTH_REQUIRED` | 401 từ camera, lý do yêu cầu nhập thông tin RTSP. | ĐẠT |
| C1.3 | Sai mật khẩu | C | `AUTH_FAILED` | 401 từ camera, lý do yêu cầu kiểm tra tài khoản và mật khẩu. | ĐẠT |
| C1.4 | Sai đường dẫn | C | `PATH_NOT_FOUND` | 404 từ camera, lý do yêu cầu kiểm tra đường dẫn. | ĐẠT |
| C1.5 | H.265 | C | `UNSUPPORTED_CODEC` | Trả H.265, hướng dẫn chọn H.264. | ĐẠT |
| C1.6 | Máy chủ nhận kết nối và im lặng | C | `HOST_TIMEOUT` | RTSP hết thời gian chờ sau 5.001 ms, lý do kiểm tra IP và LAN. | ĐẠT |
| C1.7 | Sai cổng | C | `CONNECTION_REFUSED` | Cổng đóng bị từ chối, lý do kiểm tra cổng RTSP. | ĐẠT |
| C1.8 | Tên miền `.invalid` | C | `DNS_FAILED` | DNS thất bại, lý do kiểm tra hostname và DNS. | ĐẠT |
| C1.9 | SDP thiếu video, lỗi RTSP và lỗi kéo luồng | C | `NO_VIDEO_TRACK`, `RTSP_ERROR`, `MEDIAMTX_FAILED` | Đúng ba mã, RTSP khác 461. Kiểm tra riêng luồng nhẹ trả OK. | ĐẠT |
| C2 | Canary từ form đến PostgreSQL và MediaMTX | C, chạy lại A/C/E4 | Lưu và phát được fixture xác thực khi mật khẩu có ký tự đặc biệt | Lượt chạy lại ghi form 875 ms, probe lại bằng bản ghi DB 608 ms, hai luồng OK, có hình WebRTC. | ĐẠT |
| C3 | Deadline của probe và dọn path | C, chạy lại A/C/E4 | ≤15 giây, 0 `probe_*` sau từng request | 14 request gồm fixture MediaMTX chậm. Lượt chạy lại chậm nhất 11.662 ms, 0 path tạm tồn dư. | ĐẠT |

## D. Mã hóa và chống lộ

| Mã | Mô tả | Lệnh | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|---|---|
| D1 | Hai camera dùng cùng mật khẩu | D | Không có plaintext trong `password_encrypted`, ciphertext và IV khác nhau | Hai ciphertext, hai IV, 0 kết quả plaintext hoặc percent-encoded. | ĐẠT |
| D2 | Quét canary rõ và percent-encoded | D | 0 kết quả ở 15 nguồn | 0 kết quả ở cả 15 nguồn liệt kê bên dưới. | ĐẠT |
| D3 | Thử khóa khác và khóa sai định dạng | D | Khởi động thất bại, thông báo phân biệt hai lỗi, log không in bí mật | Cả hai tiến trình thoát mã 1, có lý do tương ứng, 0 canary và 0 giá trị khóa. | ĐẠT |
| D4 | Unit test mã hóa và giải mã | D, Unit | Các ca hiện có đạt | 3/3 mã hóa, 15/15 backend và 7/7 frontend. | ĐẠT |

Các nguồn quét D2 gồm response `GET /cameras`, `GET /cameras/:id`, `stream-info`, `test-connection` thành công, `test-connection` thất bại, `PATCH`, response HTTP 400, `/events` và Swagger JSON. Các nguồn còn lại gồm log backend, nginx, PostgreSQL, MediaMTX, bản `pg_dump` và bundle JavaScript. Canary chỉ dùng làm dữ liệu đầu vào của fixture. Báo cáo không ghi giá trị đó.

## E. Luồng video và tài nguyên

| Mã | Mô tả | Lệnh | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|---|---|
| E1 | Passthrough, 10 ô và 5 phút `docker stats` | E | MediaMTX/backend không chạy FFmpeg, codec và độ phân giải giữ nguyên, bitrate xấp xỉ, CPU/RAM ghi riêng MediaMTX | Không có FFmpeg trong hai dịch vụ. H.264 1280×720, 4.720/4.736 kbps. 11 mẫu, 10/10 WebRTC. CPU trung bình/đỉnh 177,5%/270,4%, RAM 86,2/88,6 MB. | ĐẠT phép đo, vượt mốc tham khảo CPU 30% |
| E2 | Khung hình đầu tiên, getStats, độ trễ qua đồng hồ | E | Đo cả giao thức, WebRTC dưới 2 giây độ trễ hình | TTFF 1.738 ms WebRTC, 2.690 ms HLS. Độ trễ hình WebRTC 0–855 ms, HLS 1.302–2.302 ms. Jitter buffer 23,4 ms, RTT 56 ms. | ĐẠT |
| E3 | Ép WebRTC lỗi và kết nối lại | E | HLS có hình và nhãn, ghi hành vi khi gỡ ép lỗi | HLS 3,66 giây, có nhãn trễ. Gỡ ép lỗi vẫn HLS, tạm dừng/phát lại chuyển WebRTC sau 3,05 giây. | ĐẠT |
| E4 | Đóng nguồn, ẩn tab và lặp 10 vòng | E4 riêng, chạy lại A/C/E4 | Ready và có reader khi xem, reader về 0 và nguồn ngắt ≤10 giây | 10 vòng. Lượt chạy lại đo nét tối đa 3,00 giây, nhẹ tối đa 3,33 giây, ẩn tab mô phỏng 2,58 giây. Kiểm tra cả path quản lý và reader tại publisher gốc. | ĐẠT |

CPU là phần tải tính cho container MediaMTX khi phát WebRTC và chạy cùng health check 4 giây. Health check có thể mở các luồng nét theo nhu cầu và log MediaMTX đã xuất hiện cảnh báo khi đóng nguồn. Phép đo chưa định lượng phần CPU riêng của health check. Mốc RAM dưới 200 MB đạt trong toàn bộ mẫu. Đồng hồ trên hình có độ phân giải một giây. Một lượt E2 riêng ghi HLS 7.361–8.361 ms, cho thấy độ trễ HLS thay đổi giữa các lượt.

Lượt đo lại trong đợt T8.8 ghi 11 mẫu đến giây 308 với 10/10 WebRTC. CPU trung bình/đỉnh là 83,2%/101,4%, RAM 85,8/88,0 MB. Cả hai lượt đều vượt mốc CPU tham khảo. WebRTC có độ trễ hình 162–1.162 ms và HLS 1.282–2.282 ms trong lượt đo lại này.

## F. Trạng thái và sự kiện

| Mã | Mô tả | Lệnh | Mong đợi | Kết quả thực | Kết luận |
|---|---|---|---|---|---|
| F1 | Ngắt và bật lại FFmpeg, thử gián đoạn ngắn | F1 riêng | Đúng một offline và một online, gián đoạn ngắn không thêm sự kiện | Offline sau 13.825 ms, online sau 11.717 ms kể từ lệnh bật. Đúng một sự kiện mỗi loại. Nhịp ngắt 5.891 ms ghi thêm 0 sự kiện. | ĐẠT |
| F2 | Camera tắt và backend restart | F | Camera tắt không bị probe/cảnh báo, không có offline giả sau restart | 10 camera online sau 16.739 ms, camera tắt 0 probe, 0 cảnh báo, 0 offline giả. | ĐẠT |
| F3 | Đo 10 camera ổn định trong 30 phút | F | Không thêm sự kiện, tối đa 6 lần lưu `last_seen_at` mỗi camera trong 30 phút | Đủ 30 phút 1,29 giây. 10 camera online ở mọi mẫu, +0 event, +58 UPDATE, 58 lần lưu `last_seen_at`, tối đa 6 lần mỗi camera. | ĐẠT |

## Lỗi tìm thấy và các bản sửa

| Vấn đề | Nguyên nhân | File đã sửa |
|---|---|---|
| Path mất khi MediaMTX restart | Các path thêm bằng API chỉ nằm trong bộ nhớ tiến trình MediaMTX. | `backend/src/cameras.service.ts`, `backend/src/path-reconciliation.ts`, `backend/src/mediamtx.ts` |
| nginx mất backend sau khi container đổi IP | Tên backend bị giữ ở địa chỉ trước đó. Proxy qua biến cần giữ lại hành vi cắt tiền tố `/api/`. | `frontend/nginx.conf`, `docker-compose.yml` |
| Kiểm tra DB hoặc DNS chờ quá lâu khi dịch vụ dừng | Timeout kết nối DB và phân giải DNS mặc định làm phép đo downtime kéo dài. | `backend/src/database.ts`, `frontend/nginx.conf` |
| Schema tự thay đổi theo phiên bản entity | TypeORM dùng đồng bộ tự động thay vì lịch sử migration. | `backend/src/database.ts`, `backend/src/migrations/`, `backend/src/migration-cli.ts` |
| Kiểm tra RTSP chỉ báo lỗi chung, probe có thể vượt 15 giây | Lỗi DNS, TCP, xác thực và SDP chưa được phân loại. Hai bước dò có timeout riêng cộng dồn. | `backend/src/rtsp-diagnostics.ts`, `backend/src/rtsp-auth.ts`, `backend/src/rtsp-sdp.ts`, `backend/src/rtsp-host.ts`, `backend/src/cameras.service.ts`, `backend/src/mediamtx.ts` |
| Khóa sai khiến lỗi đọc mật khẩu khó chẩn đoán | Mật khẩu mã hóa chỉ được mở khi tạo cấu hình luồng. | `backend/src/connection.ts`, `backend/src/cameras.service.ts`, `backend/src/main.ts` |
| Xóa camera cũng xóa sự kiện cuối | Toàn bộ sự kiện dùng cùng khóa ngoại cascade. | `backend/src/camera-events.ts`, `backend/src/migrations/1760000002000-preserve-deleted-camera-events.ts` |
| Lưới và bảng không tự nhận thay đổi | Danh sách ban đầu không đăng ký trạng thái realtime và thiếu cơ chế thử lại API. | `backend/src/realtime.gateway.ts`, `frontend/src/useCameras.ts`, `frontend/src/CameraStatus.tsx`, `frontend/src/EventLog.tsx`, `frontend/src/main.tsx` |
| Cổng test đổi sau restart hoặc phép đo Chrome/Docker thiếu mẫu | Cổng Docker cấp động có thể đổi sau stop/start. CDP và Docker stats có lúc hết thời gian chờ. | `docker-compose.test.yml`, `scripts/test/run.mjs`, `scripts/test/browser.mjs`, `scripts/test/video.mjs` |
| Lượt chạy chung hết thời gian chờ tại C2, bước chuẩn bị A và bước chuẩn bị E4 | Bộ chạy cũ mở lưới ngay sau seed hoặc lưu form, và dùng chung phiên phát cho E3–E4. Bộ chạy mới xác nhận camera đã online trước khi mở lưới và dùng phiên Chrome riêng cho E4. Giới hạn 60 giây của A2 và 10 giây của mỗi lượt đóng luồng vẫn áp dụng. | `scripts/test/connection-form.mjs`, `scripts/test/resilience.mjs`, `scripts/test/video.mjs` |
| Nhịp ngắt thử F1 dài hơn ngưỡng | Hai lệnh Docker riêng cộng thêm thời gian điều phối và lần thử đầu đo thấy 14.384 ms, vượt ngưỡng 12.000 ms. Fixture mới ngắt FFmpeg từ bên trong container và đo đến khi FFmpeg gửi lại khung hình. | `docker-compose.test.yml`, `scripts/test/state-publisher.sh`, `scripts/test/status.mjs` |

## Nghiệm thu giao diện và cấu hình

Trong lần nghiệm thu T8.6 trên Chrome, ngắt publisher làm chấm chuyển đỏ và toast xuất hiện sau 26 giây. Bật lại làm chấm chuyển xanh cùng toast sau 5,1 giây. Khi restart backend, cùng tab khôi phục WebRTC sau 18,4 giây. WebSocket kết nối qua nginx. Trang Nhật ký sự kiện có lọc theo camera, loại và phân trang.

`backend/src/database.ts` đặt `synchronize: false`. Compose debug dùng `MTX_LOGLEVEL=debug` cho MediaMTX, cấu hình chuẩn để mức `warn`. Lệnh bật và tắt debug có trong [README](../README.md#log-debug-mediamtx).

## Lịch sử các lần chạy lại

- Lượt tích hợp A–E trong đợt báo cáo ghi 34 PASS, 3 FAIL ở C2, bước mở lưới ban đầu của A và bước chuẩn bị của E4. Sau khi tách bước chuẩn bị, lần chạy lại A/C/E4 ghi 31 PASS, 2 FAIL vì hai ca A2 vượt thời gian trong lúc F3 cũng đang chạy. C2, A0 và E4 đã đạt ở lượt này.
- Hai ca A2 được chạy lại trong project riêng sau khi F3 kết thúc. Cả hai đạt mốc 60 giây. Các kết quả A–F trong báo cáo tổng hợp từ nhiều lượt thực nghiệm.
- Lượt F ban đầu ghi 4 PASS, 1 FAIL vì nhịp ngắt F1 vượt ngưỡng 12 giây. F2 và F3 vẫn hoàn tất. F1 sau khi sửa fixture đạt ở lượt riêng với 3 PASS, 0 FAIL, gồm cả bước khởi động và dọn project.

## Trích đoạn bằng chứng

```text
PASS A1 ... 20 path sau 14.9s · lưới 15.3s (giới hạn 50.0s) · 10/10 WebRTC · 10 sync_repaired
PASS A2 Restart mediamtx ... lưới 10/10 sau 13.6s · 10/10 WebRTC · cùng trang
PASS A2 Restart toàn bộ ... lưới 10/10 sau 47.9s · 10/10 WebRTC · cùng trang
PASS B6 ... 1×201, 4×409 · đúng 2 path mới · 5 probe OK · 0 probe_ còn lại
PASS C3 ... 14 request · tối đa 11512 ms · 0 probe_ sau mỗi request
PASS D2 Quét response, log, pg_dump và bundle ... 0 khớp
PASS E1 ... h264 1280×720 · 4720/4736 kbps · CPU TB/đỉnh 177.5/270.4% · RAM TB/đỉnh 86.2/88.6 MB
PASS E4 ... 10 vòng · nét ngắt tối đa 4.04s · nhẹ ngắt tối đa 3.83s, khi ẩn 6.47s
PASS F1 ... offline 13825 ms · online 11717 ms · 1 offline, 1 online · gián đoạn 5891/12000 ms thêm 0 event
PASS F2 ... 10 camera online sau 16739 ms · camera tắt 0 probe, 0 cảnh báo · 0 offline giả
PASS F3 ... 1801291 ms · +0 event · 58 UPDATE · 58 ghi last_seen_at · tối đa 6/camera
```

## Việc còn lại

- Mốc tham khảo CPU 30% chưa đạt trong phép đo Docker Desktop này. Chưa có phép đo để tách phần tải WebRTC, on-demand và chu kỳ health check.
- Số đo độ trễ lấy từ camera giả trong Docker trên cùng máy. Chưa đo độ trễ từ camera điện thoại qua mạng LAN thực tế.
