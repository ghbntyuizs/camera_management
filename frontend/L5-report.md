# Nghiệm thu L5 · Giao diện đăng nhập

## Thiết kế và phạm vi

Tham chiếu trực tiếp hai trang được đóng gói trong `Camera Hub – Thiết kế màn hình đăng nhập.html` và các số đo trong L5. Ảnh gốc riêng không có trong tài liệu tôi nhận được. Logo khách hàng nằm tại `frontend/src/assets/logo-quang-trung.png` và hiển thị trong vùng 64 × 64 px giữa ô 112 × 112 px. Giao diện có ô giữ chỗ nếu tải ảnh thất bại.

Mockup dùng khung cố định 1280 × 800. Bản chạy dùng `100dvh`, tự xuống dòng tiêu đề ở 375 px, đệm mép 16 px và bo thẻ 20 px theo đặc tả di động. Bố cục thẻ, màu và nội dung mặc định/sai mật khẩu bám mockup. Thông báo phiên, trạng thái gửi và khóa tạm, cùng màn đổi mật khẩu được dựng từ bộ thành phần đã chỉ định. Phông Be Vietnam Pro 400/500/600/700 được đóng gói cục bộ theo hai tập ký tự Latin và tiếng Việt. CSS cũ giữ nguyên.

Frontend chuyển về `#/login` khi bị từ chối phiên, lưu route nội bộ đã lọc và tháo màn ứng dụng để ngắt poll, socket và player. Khi đã đăng nhập, kiểm tra `/auth/me` mỗi 15 giây để phát hiện thu hồi ngay cả khi API camera của bản backend cũ còn công khai. Menu chỉ thêm vào bên phải thanh hiện có.

## Kiểm tra

- `npm --prefix frontend test` đạt 10/10. `npm --prefix frontend run build` đạt. Vite còn cảnh báo kích thước gói HLS đã có.
- Chromium chụp mặc định, sai thông tin, 429 và đang gửi tại 1440, 768, 375 px. Đã đo thẻ 448 px ở desktop/tablet và 343 px ở 375 px. Logo, ô nhập, nút và nút mắt lần lượt đạt 112 × 112, cao 48, cao 52 và 44 × 44 px. Không cuộn ngang ở 360 và 375 px.
- Ảnh trước/sau ở 1440 px cho Lưới, Danh sách và Sự kiện dùng cùng một dữ liệu mô phỏng. Tọa độ và kích thước tiêu đề khớp, thanh trên cùng có thêm menu tài khoản.
- Ảnh nghiệm thu nằm trong thư mục tạm `camera-l5-proof-sy4kjF` trên máy đã chạy kiểm thử. Tên file ảnh đăng nhập theo dạng `<chiều-rộng>-<trạng-thái>.png`. Ảnh các trang cũ mang hậu tố `-baseline` và `-l5`.
- `node frontend/test/auth-docker.mjs` trên Docker cô lập xác nhận đăng nhập và phát WebRTC thật. Đăng xuất để lại 0 reader trên path do hệ thống quản lý. Thu hồi phiên bằng SQL rồi kiểm tra cùng tab, giao diện hiện thông báo hết phiên sau 12.415 ms và đứng ở trang đăng nhập. nginx trả đúng ba header bảo vệ, 429 JSON và `Retry-After: 6` khi vượt giới hạn.
- Bộ thử Docker gắn bản Vite đã dựng vào nginx để kiểm tra cấu hình thật. Lượt dựng frontend bên trong Docker chạm thời hạn chờ ở bước build image, nên chưa xác nhận đường dựng image đó trong lượt này.
- Chromium kiểm tra gửi bằng Enter, focus về ô mật khẩu khi sai, nhãn ô, hộp lỗi có `role=alert`, và menu bằng Enter, mũi tên, Esc. Đã kiểm tra ngữ nghĩa hỗ trợ đọc màn hình qua DOM. Chưa chạy phần mềm đọc màn hình để xác nhận giọng đọc thực tế.
- Viewer trên dữ liệu mô phỏng không có trường RTSP hoặc tên đăng nhập camera vẫn mở được Danh sách rút gọn. Kiểm tra trên backend thật sau L4 được ghi bên dưới.

### Tương phản chữ

| Cặp màu | Tỷ lệ |
|---|---:|
| Tiêu đề `#9fcfe0` / thẻ `#1d264a` | 8,73:1 |
| Dòng phụ trắng / thẻ | 14,70:1 |
| Nhãn `#b6bcd4` / thẻ | 7,79:1 |
| Dấu bắt buộc `#ff9a8f` / thẻ | 7,19:1 |
| Chữ nhập `#e8ebf7` / ô `#12172f` | 14,85:1 |
| Placeholder `#8f97b8` / ô nhập | 6,13:1 |
| Chữ nút `#10202a` / nền `#9bc9d9` | 9,31:1 |
| Chân thẻ `#9aa2c2` / thẻ | 5,83:1 |
| Báo lỗi `#ffc2b8` / nền `#3a2133` | 9,45:1 |
| Thông tin `#cfe9f5` / nền `#1b3a52` | 9,37:1 |

## File thay đổi

- `src/AuthProvider.tsx`, `src/AuthForms.tsx`, `src/UserMenu.tsx`, `src/auth-helpers.ts`, `src/auth.css`.
- `src/main.tsx`, `src/api.ts`, `src/useCameras.ts`, `src/CameraManagement.tsx`, `src/EventLog.tsx`.
- `nginx.conf`, `package.json`, `package-lock.json`.
- `test/auth.test.mjs`, `test/auth-browser.mjs`, `test/auth-docker.mjs`, `L5-report.md`.

Bổ sung ma trận giao diện L5. Chỉ admin thấy nút Xóa camera, mục tiêu và checkpoint. Operator giữ Thêm, Sửa, Bật/Tắt và Kiểm tra kết nối camera, cùng Thêm và Sửa mục tiêu, checkpoint.

## Kiểm tra lại sau L4 qua nginx và Chromium

- `npm --prefix frontend test` đạt 10/10, `npm --prefix frontend run build` đạt. `node frontend/test/auth-docker.mjs` chạy với PostgreSQL, MediaMTX, nginx và backend L3–L4 thật trong project Docker cô lập.
- Chromium DevTools Protocol đọc trực tiếp body các phản hồi 200 của danh sách, chi tiết và stream-info khi đăng nhập viewer. Camera thử có thiết lập cả RTSP và tài khoản nguồn. Các phản hồi không có `rtsp_main_url`, `rtsp_sub_url`, `username`, `stream_path` hay chuỗi URL RTSP.
- Thu hồi đúng một phiên viewer trong PostgreSQL. Network nhận lỗi Socket.IO `unauthorized` sau 2.380 ms, trước mọi HTTP 401 từ API. UI về `#/login` với thông báo hết phiên sau 2.411 ms và vẫn ở trang đó sau khi quan sát thêm 1,5 giây.
- Lượt đầu chưa thấy lỗi socket vì trình xử lý disconnect gọi API ngay. Frontend nhận 401 và tháo socket trước khi socket có thể kết nối lại. Bản sửa bỏ tải tức thời khi disconnect, vẫn đồng bộ khi connect hoặc theo chu kỳ. Sau sửa, cả đường phát WebRTC, đăng xuất còn 0 reader và giới hạn đăng nhập nginx đều đạt trong cùng lượt.
