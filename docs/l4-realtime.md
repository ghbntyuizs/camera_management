# Nghiệm thu L4 · Xác thực socket

`/realtime` dùng cookie `camera_session` và tra phiên trong PostgreSQL khi bắt tay Socket.IO. Socket có Origin được kiểm tra theo cùng quy tắc với API. Phiên bị thu hồi, hết hạn hoặc có tài khoản vô hiệu hay buộc đổi mật khẩu bị từ chối bằng `connect_error` với thông điệp `unauthorized`. Phiên đang mở được kiểm tra theo lô trước khi gửi sự kiện và định kỳ mỗi 5 giây. Khi phiên mất hiệu lực, backend đóng transport để lần kết nối lại đi qua xác thực.

| Kiểm tra | Kết quả |
|---|---|
| `npm --prefix backend test` | 35/35. Có ca xác minh socket phiên thu hồi không nhận thêm trạng thái và payload không chứa thông tin nguồn. |
| `node scripts/test/permissions-docker.mjs --realtime` | Đạt trên Docker cô lập với PostgreSQL, Socket.IO client thật, WebSocket và polling. Viewer, operator và admin đều nhận sự kiện đổi camera với đúng `{id}`. |
| Cookie thiếu hoặc không hợp lệ, Origin lạ, hết hạn, tài khoản bị vô hiệu hoặc buộc đổi mật khẩu | Đều trả `unauthorized`. |
| Đăng xuất khi còn socket mở | Socket ngắt và lần kết nối lại trả `connect_error` `unauthorized` sau 1.840 ms. Bắt tay mới bằng cookie đã thu hồi cũng bị từ chối. |
| Hồi quy L3 | 28 route thiếu phiên trả 401. Viewer nhận dữ liệu rút gọn, operator xóa nhận 403, admin xóa được. |

Phép thử Docker kết nối trực tiếp tới cổng backend của project cô lập. Chưa chạy kiểm tra giao diện L5 qua nginx hoặc DevTools. Không sửa frontend và không triển khai vào project Docker đang dùng.
