# Kiểm thử đăng nhập

## Độ phủ trước L6.3

| Mã | Script đã phủ | Phần cần bổ sung |
| --- | --- | --- |
| G1 | `permission-fixture.cjs`, `permissions-docker.mjs` | Dùng router để kiểm tra trực tiếp trên Docker. |
| G2 | `permission-matrix.test.cjs`, `permissions-docker.mjs` | Dùng chung dữ liệu, chạy thao tác thật theo từng vai trò, kiểm tra tác dụng phụ và nội dung stream-info. |
| G3 | `auth-api.mjs` | Mở khóa bằng SQL và kiểm tra IP khác vẫn đăng nhập được. |
| G4 | `auth-api.mjs` | Kiểm cookie Secure. |
| G5 | `auth-api.mjs`, `permission-matrix.test.cjs` | Thêm phiên bị vô hiệu hóa và thử đầy đủ luồng buộc đổi mật khẩu trên Docker. |
| G6 | `realtime-docker.mjs` | Đo ngắt socket đang mở do thu hồi và vô hiệu hóa, dùng tài khoản buộc đổi mật khẩu riêng. |
| G8 | `auth-api.mjs` | Xác nhận yêu cầu khác Origin không tạo dữ liệu. |
| G9 | `auth-api.mjs`, `encryption.mjs` | Quét phản hồi, log, dữ liệu và đầu ra bộ chạy bằng canary đăng nhập cùng token. |
| G10 | `resilience.mjs` | Kiểm tra phiên và điều hướng trên tab đang phục hồi. |
| G12 | `auth-browser.mjs`, `auth-docker.mjs`, `auth.test.mjs` | Nối kiểm tra vào Compose chung, bổ sung các trạng thái và phép đo còn thiếu. |
| G13 | `auth-docker.mjs` | Kiểm tra giới hạn nginx và Retry-After. |
| G14 | | Đo 10 lần đăng nhập và 200 lượt đọc đã xác thực. |

## Bằng chứng L1–L6.2

| Bước | Lệnh hoặc báo cáo | Phạm vi |
| --- | --- | --- |
| L1 | `node scripts/test/run.mjs --auth-data` | Chạy lại 6 PASS, 0 FAIL. Migration lên, xuống và lặp, CLI qua đầu vào chuẩn và terminal, thu hồi phiên khi đặt lại mật khẩu. |
| L2 | `node scripts/test/run.mjs --auth-api`, `backend/test/auth.test.cjs` | Chuẩn hóa tên đăng nhập, mã lỗi, cookie, giới hạn theo tên và IP, vòng đời phiên và Origin. |
| L3 | [Báo cáo quyền API](l3-permissions.md) | 30 route, ba vai trò, thứ tự guard và các trường camera bị ẩn. |
| L4 | [Báo cáo Socket.IO](l4-realtime.md) | Socket yêu cầu phiên hợp lệ và ngắt phiên đã thu hồi. |
| L5 | `frontend/test/auth-browser.mjs`, `frontend/test/auth-docker.mjs` | Giao diện, vai trò, Chromium qua nginx, luồng sau đăng nhập và sau đăng xuất. G12 kiểm lại các luồng chính trên Docker thật. |
| L6.2 | [Báo cáo A–F có đăng nhập](l6-2-report.md) | A–F đã đạt sau chạy lại ca giao diện. Unit backend 36/36, frontend 10/10. Có số đo phục hồi đối chiếu T9. |

## Phạm vi còn lại

Trang quản lý người dùng, quản trị viên thu hồi phiên, giao diện nhật ký đăng nhập, G7 bảo vệ quản trị viên cuối cùng, G11 bảo vệ luồng video và triển khai HTTPS thuộc đợt sau.

## Kết quả nhóm G

Lệnh dùng chung là `node scripts/test/run.mjs --group-g`. Các yêu cầu cố ý không gửi cookie dùng để xác nhận từ chối ở G1 và G6. Các phép thử nghiệp vụ dùng phiên thử do backend cấp.

Lượt xác nhận cuối có **21 PASS, 0 FAIL** và mất **341,1 giây** trên máy đã có Docker, trình duyệt và các gói npm. Chưa đo thời gian tải gói và image trên máy hoàn toàn mới. Trước khi dọn project, SQL báo 0 tài khoản, camera, mục tiêu hoặc checkpoint mang tiền tố `test-`. Sau đó Compose xóa tài nguyên của riêng project thử nghiệm.

Sau bản sửa ứng dụng, `node scripts/test/run.mjs --group-c --group-a` chạy lại **32 PASS, 0 FAIL** trên một project riêng. A1 có đủ path sau 11,8 giây và 10 ô WebRTC sau 12,2 giây, so với 8,7 và 9,0 giây ở T9. Sáu lượt A2 phục hồi trong 2,4–18,7 giây. PostgreSQL trong lượt A/C mất 10,3 giây qua HLS tại thời điểm có đủ hình, so với mẫu 5,5 giây qua WebRTC của G10. A3 có năm lượt restart với 0 path thừa, A4 giữ nguyên schema. B, D, E và F dùng kết quả chạy đầy đủ ở L6.2.

`npm --prefix backend test`, `npm --prefix frontend test` và `npm --prefix frontend run build` hoàn tất. Unit test backend có 36 ca và frontend có 10 ca.

| Mã | Mong đợi | Kết quả thực | Kết luận |
| --- | --- | --- | --- |
| G1 | Router thật bắt buộc phiên | 28 route trả 401, 2 route công khai. | ĐẠT |
| G2 | Đúng quyền, thao tác thật khi đủ quyền | 90 tổ hợp. Operator bị chặn xóa cả 3 loại tài nguyên, admin xóa được. ID vắng vẫn trả 403 cho viewer. Quyền đổi có hiệu lực trên phiên cũ. Chi tiết ở bảng bên dưới. | ĐẠT |
| G3 | 401 đồng nhất, khóa ở lần 5, giới hạn IP riêng | Tên lạ, sai mật khẩu và tài khoản bị vô hiệu hóa cùng trả 401. Khóa tạm sau lần sai thứ 5 trả 429 với Retry-After. SQL mở khóa tài khoản thử. Sau 20 lần sai, IP khác vẫn đăng nhập được. | ĐẠT |
| G4 | Cookie và lưu phiên đúng | Hai token khác nhau, chỉ lưu SHA-256. Kiểm dấu HttpOnly, SameSite=Strict, Path=/, Secure và thời hạn riêng 3.600 giây. | ĐẠT |
| G5 | Phiên bị vô hiệu hóa hoặc hết hạn không dùng được | Hết hạn, đăng xuất, vô hiệu hóa và phiên khác sau đổi mật khẩu trả 401. Phiên hiện tại vẫn dùng được. Mật khẩu yếu trả WEAK_PASSWORD. Tài khoản buộc đổi mật khẩu bị chặn 25 route và dùng được đúng 3 route xác thực cho phép. | ĐẠT |
| G6 | Socket cần phiên và ngắt trong 15 giây | Thiếu cookie và buộc đổi mật khẩu bị từ chối. Ba vai trò nhận `camera:updated`. Đăng xuất, thu hồi và vô hiệu hóa ngắt sau 3.415, 5.066 và 5.015 ms. | ĐẠT |
| G8 | Origin lạ và định dạng khác JSON bị từ chối | Origin lạ 403 và 0 bản ghi. Không có Origin tạo được một bản ghi thử rồi đã dọn. Nội dung dạng text trả 400. | ĐẠT |
| G9 | Không có canary hay token ngoài header cấp phiên | Quét 513 phản hồi HTTP, bốn log, `auth_events`, `pg_dump`, gói JavaScript và đầu ra bộ chạy được 0 khớp. Phản hồi cấp phiên đặt token trong `Set-Cookie` theo thiết kế. | ĐẠT |
| G10 | Giữ nguyên phiên và đủ 10 ô sau mỗi restart trong 60 giây | Sau bản sửa, backend 12,2 giây và PostgreSQL 5,5 giây. Cả hai phục hồi 10/10 WebRTC trên cùng tab và cookie ban đầu vẫn hợp lệ. T9 lần lượt là 10,0 và 5,3 giây. | ĐẠT |
| G12 | Chromium kiểm tra biểu mẫu, điều hướng, vai trò và thu hồi | Mật khẩu sai bị xóa và focus về ô mật khẩu. Đúng thì về route đã lưu. Ba dạng route nguy hiểm về `#/`. Admin có nút xóa, operator và viewer không có. Tài khoản buộc đổi mật khẩu ở lại đúng trang. Viewer sạch RTSP trong Network và DOM. Đăng xuất còn 0 reader. Thu hồi về đăng nhập sau 2.617 ms, không tiếp tục gọi `/auth/me` trong 16 giây quan sát. | ĐẠT |
| G13 | 429 JSON, Retry-After và 3 header bảo vệ | 5/9 yêu cầu bị nginx giới hạn. Có Retry-After, đủ 3 header và chờ 65 giây trước khi dọn. | ĐẠT |
| G14 | Ghi số đo, không đặt ngưỡng | 10 lần đăng nhập có trung vị 176,2 ms và p95 225,0 ms. Trung vị của 200 yêu cầu `GET /cameras` đã xác thực là 14,5 ms. | ĐẠT · ĐÃ ĐO |

## Lỗi phát hiện

- G10 tái hiện việc UI về đăng nhập và không phục hồi trong 60 giây khi PostgreSQL đang dừng. Gateway dùng cùng lỗi `unauthorized` cho phiên sai và truy vấn phiên thất bại. Commit `1c5fd53` tách lỗi tạm thời thành `unavailable`, để giao diện thử nối lại và giữ cách đăng xuất với `unauthorized`. Tệp sửa là `backend/src/realtime/realtime.gateway.ts`, `frontend/src/useCameras.ts` và `backend/test/realtime.test.cjs`.
- Fixture camera có tên đăng nhập RTSP thiếu mật khẩu bị MediaMTX từ chối khi thêm path. Ca ma trận dùng nguồn camera giả có thể phát ngay. Ca Network giữ một camera tắt có metadata RTSP để kiểm tra việc ẩn dữ liệu.
- Ca Chromium thử route nguy hiểm bị quá hạn khi điều hướng thẳng từ URL ban đầu. Bộ thử bắt đầu ở trang đăng nhập, chuyển hash khi không có phiên và chờ giao diện hoàn tất điều hướng trước khi gửi biểu mẫu. Cả ba ca đều đạt sau khi sửa bộ thử.
- Ca CLI L1 ban đầu chờ tiến trình terminal quá hạn. Bộ thử đóng đầu vào sau khi CLI báo đã tạo tài khoản. Chạy lại xác nhận hai lần hỏi và 0 mật khẩu hiện trên terminal.
- C2 dùng cách điền và bấm biểu mẫu đã có từ L6.2. G12 dùng nhập bằng bàn phím Chromium. Chạy lại C2 có hai luồng hợp lệ và hình WebRTC. Trình chẩn đoán hoàn tất 14 yêu cầu trong giới hạn, lâu nhất 11.531 ms.

## Tệp thay đổi

Bộ thử thêm `scripts/test/group-g.mjs`, `scripts/test/group-g-permissions.mjs`, `scripts/test/group-g-browser.mjs` và dữ liệu dùng chung `backend/test/permission-data.cjs`. Các tệp cập nhật gồm `scripts/test/run.mjs`, `auth.mjs`, `auth-api.mjs`, `auth-data.mjs`, `realtime-docker.mjs`, `resilience.mjs`, `backend/test/permission-matrix.test.cjs`, README và báo cáo này.

## G2 · Mã HTTP theo route và vai trò

| Route | Viewer | Operator | Admin |
| --- | ---: | ---: | ---: |
| `GET /health` | 200 | 200 | 200 |
| `POST /auth/login` | 200 | 200 | 200 |
| `GET /auth/me` | 200 | 200 | 200 |
| `GET /auth/verify` | 204 | 204 | 204 |
| `POST /auth/logout` | 204 | 204 | 204 |
| `POST /auth/change-password` | 204 | 204 | 204 |
| `GET /cameras` | 200 | 200 | 200 |
| `GET /cameras/summary` | 200 | 200 | 200 |
| `GET /cameras/:id` | 200 | 200 | 200 |
| `GET /cameras/:id/stream-info` | 200 | 200 | 200 |
| `POST /cameras` | 403 | 201 | 201 |
| `POST /cameras/test-connection` | 403 | 200 | 200 |
| `PATCH /cameras/:id` | 403 | 200 | 200 |
| `PATCH /cameras/:id/enabled` | 403 | 200 | 200 |
| `DELETE /cameras/:id` | 403 | 403 | 204 |
| `GET /targets` | 200 | 200 | 200 |
| `GET /events` | 200 | 200 | 200 |
| `POST /targets` | 403 | 201 | 201 |
| `PATCH /targets/:targetId` | 403 | 200 | 200 |
| `DELETE /targets/:targetId` | 403 | 403 | 204 |
| `POST /targets/:targetId/checkpoints` | 403 | 201 | 201 |
| `PATCH /targets/:targetId/checkpoints/:id` | 403 | 200 | 200 |
| `DELETE /targets/:targetId/checkpoints/:id` | 403 | 403 | 204 |
| `GET /api/docs` | 403 | 403 | 200 |
| `GET /api/docs-json` | 403 | 403 | 200 |
| `GET /api/docs-yaml` | 403 | 403 | 200 |
| `GET /api/docs/LICENSE` | 403 | 403 | 404 |
| `GET /api/docs/index.html` | 403 | 403 | 200 |
| `GET /api/docs/swagger-ui-init.js` | 403 | 403 | 200 |
| `GET /api/docs/docs/swagger-ui-init.js` | 403 | 403 | 200 |

Swagger LICENSE trả 404 cho admin theo thư viện. Viewer và operator bị guard chặn trước khi tra tài nguyên.
