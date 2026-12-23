# Báo cáo L3 · Quyền API

## Cách chạy

- `npm --prefix backend test` biên dịch backend và chạy 34/34 ca. Test so khớp toàn bộ 30 route HTTP của Nest và Express với ma trận, dùng phiên giả để kiểm thử từng vai trò.
- `node scripts/test/permissions-docker.mjs` tạo ba tài khoản bằng CLI trên PostgreSQL Docker cô lập, đăng nhập qua HTTP và kiểm tra phản hồi thật. Project thử tự dọn.

## Kết quả theo route

Hai route công khai là `GET /health` và `POST /auth/login`. Bảng bên dưới ghi mã HTTP thực của ca ma trận. Mã 400 hoặc 404 ở cột vai trò đủ quyền là kết quả kiểm tra sau guard với fixture thiếu dữ liệu hoặc tài nguyên không có. Swagger LICENSE trả 404 cho admin theo hành vi thư viện.

| Route | Không phiên | Viewer | Operator | Admin | Kết luận |
|---|---:|---:|---:|---:|---|
| `GET /auth/me` | 401 | 200 | 200 | 200 | ĐẠT |
| `GET /auth/verify` | 401 | 204 | 204 | 204 | ĐẠT |
| `POST /auth/logout` | 401 | 204 | 204 | 204 | ĐẠT |
| `POST /auth/change-password` | 401 | 400 | 400 | 400 | ĐẠT |
| `GET /cameras` | 401 | 200 | 200 | 200 | ĐẠT |
| `GET /cameras/summary` | 401 | 200 | 200 | 200 | ĐẠT |
| `GET /cameras/:id` | 401 | 200 | 200 | 200 | ĐẠT |
| `GET /cameras/:id/stream-info` | 401 | 200 | 200 | 200 | ĐẠT |
| `POST /cameras` | 401 | 403 | 400 | 400 | ĐẠT |
| `POST /cameras/test-connection` | 401 | 403 | 400 | 400 | ĐẠT |
| `PATCH /cameras/:id` | 401 | 403 | 404 | 404 | ĐẠT |
| `PATCH /cameras/:id/enabled` | 401 | 403 | 400 | 400 | ĐẠT |
| `DELETE /cameras/:id` | 401 | 403 | 403 | 204 | ĐẠT |
| `GET /targets` | 401 | 200 | 200 | 200 | ĐẠT |
| `GET /events` | 401 | 200 | 200 | 200 | ĐẠT |
| `POST /targets` | 401 | 403 | 400 | 400 | ĐẠT |
| `PATCH /targets/:targetId` | 401 | 403 | 400 | 400 | ĐẠT |
| `DELETE /targets/:targetId` | 401 | 403 | 403 | 204 | ĐẠT |
| `POST /targets/:targetId/checkpoints` | 401 | 403 | 400 | 400 | ĐẠT |
| `PATCH /targets/:targetId/checkpoints/:id` | 401 | 403 | 400 | 400 | ĐẠT |
| `DELETE /targets/:targetId/checkpoints/:id` | 401 | 403 | 403 | 204 | ĐẠT |
| `GET /api/docs` | 401 | 403 | 403 | 200 | ĐẠT |
| `GET /api/docs-json` | 401 | 403 | 403 | 200 | ĐẠT |
| `GET /api/docs-yaml` | 401 | 403 | 403 | 200 | ĐẠT |
| `GET /api/docs/LICENSE` | 401 | 403 | 403 | 404 | ĐẠT |
| `GET /api/docs/index.html` | 401 | 403 | 403 | 200 | ĐẠT |
| `GET /api/docs/swagger-ui-init.js` | 401 | 403 | 403 | 200 | ĐẠT |
| `GET /api/docs/docs/swagger-ui-init.js` | 401 | 403 | 403 | 200 | ĐẠT |

Guard nhận diện phiên trước khi kiểm vai trò. Ca gửi dữ liệu sai vào ID không tồn tại xác nhận thứ tự 401, 403, 400, 404. Khi tài khoản bắt buộc đổi mật khẩu, đúng ba route được phép là xem phiên, đổi mật khẩu và đăng xuất.

Docker xác nhận viewer không nhận `rtsp_main_url`, `rtsp_sub_url`, `username` hay `stream_path` ở cả danh sách và chi tiết camera. Operator và admin còn URL đã che, không nhận mật khẩu. Operator bị chặn xóa camera, checkpoint và mục tiêu với ba phản hồi 403. Admin thực sự xóa cả ba bản ghi thử, nhận ba phản hồi 204. Sau khi đổi vai trò trực tiếp trong PostgreSQL, phiên cũ nhận quyền mới ở yêu cầu kế tiếp.

Kiểm tra tĩnh `rg -n stream_path frontend/src` không có kết quả. Không sửa frontend hay WebSocket trong L3. Đối chiếu Network ở giao diện L5 và tín hiệu socket thuộc bước sau L4. Bộ tích hợp A–F cũ chưa chạy lại vì các bước chuẩn bị của runner gọi API nghiệp vụ khi chưa có phiên.
