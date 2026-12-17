# T9.1 Health check RTSP

Backend giữ hai bước kiểm tra path MediaMTX. Path chưa cấu hình trả về `undefined`, path đã sẵn sàng trả về online ngay. Với path đã cấu hình nhưng chưa sẵn sàng, chế độ mặc định `direct` dùng `ConnectionSecrets` để tạo nguồn luồng nét và chỉ gửi RTSP DESCRIBE tới camera, với thời hạn 8 giây. Phản hồi 200 có track video được tính là camera hoạt động. Khi chuyển offline, backend ghi ID camera và mã lỗi. Chế độ `mediamtx` giữ hành vi cũ để làm đối chứng.

## Cách tái lập

```sh
npm --prefix backend test
npm --prefix frontend test
node scripts/test/run.mjs --health-benchmark --group-a --group-e --video-load-only --group-f
```

Docker Compose cô lập dùng chu kỳ health check 4 giây, ngưỡng offline 12 giây và 10 camera giả. Bộ đo lần lượt chạy mỗi chế độ trên cùng container MediaMTX, mỗi lượt trên 600 giây. CPU và RAM được lấy từ 11 mẫu `docker stats` riêng container này. Readiness được lấy từ `GET /v3/paths/list`, chỉ đếm path `camera_*`. Log MediaMTX được đếm trong cửa sổ đo.

## Đối chứng khi không có người xem

| Chế độ | Thời gian | Lượt đọc path | Path từng ready | Log cảnh báo đóng nguồn | CPU TB / đỉnh | RAM TB / đỉnh |
|---|---:|---:|---:|---:|---:|---:|
| `mediamtx` | 601,64 s | 828 | 10 | 210 | 38,98% / 45,85% | 34,95 / 36,60 MB |
| `direct` | 601,64 s | 821 | 0 | 0 | 25,68% / 29,48% | 35,68 / 36,57 MB |

Hai lượt có khoảng cách lớn nhất giữa hai lần đọc path lần lượt là 878 và 983 ms. CPU trung bình riêng MediaMTX giảm 13,29 điểm phần trăm. Publisher giả vẫn phát tới MediaMTX suốt phép đo.

Unit test backend 21/21 và frontend 7/7. Các ca mới bao gồm path sẵn sàng hoặc chưa cấu hình, kết quả DESCRIBE thành công hoặc lỗi, path biến mất trong lúc thử, lỗi API MediaMTX và việc giữ nhánh `mediamtx` để đo đối chứng.

Lượt chạy chung đầu tiên đã hoàn tất hai cửa sổ đo. Bước kiểm thử Socket.IO khởi đầu giả định DB trống dù phép đo đã seed camera. Kịch bản kiểm tra log F1 cũng chưa tính dấu chấm cuối dòng. Hai chỗ này đã được sửa. Các ca hồi quy được chạy lại trên DB thử mới bằng `node scripts/test/run.mjs --group-a --group-e --video-load-only --group-f`.

## E1 lúc xem 10 ô

| Phép đo | CPU TB / đỉnh của MediaMTX | RAM TB / đỉnh |
|---|---:|---:|
| T8 · lượt 1 | 177,5% / 270,4% | 86,2 / 88,6 MB |
| T8 · lượt 2 | 83,2% / 101,4% | 85,8 / 88,0 MB |
| T9.1 · `direct` | 59,4% / 63,4% | 93,7 / 97,2 MB |

T9.1 ghi đủ 11 mẫu đến giây 302, với 10/10 ô WebRTC ở mọi mẫu. Nguồn và luồng qua MediaMTX cùng H.264 1280×720, bitrate lần lượt 4.691 và 4.694 kbps. CPU giảm so với hai lượt T8 nhưng vẫn vượt mốc tham khảo 30%. Hai lượt T8 là số lịch sử. Phép đối chứng cùng project nằm ở mục không có người xem.

## Hồi quy F

| Ca | Số liệu thực nghiệm |
|---|---|
| F1 | Offline sau 14.139 ms, online sau 300 ms. Đúng một sự kiện mỗi loại. Gián đoạn 5.233 ms dưới ngưỡng 12.000 ms không thêm sự kiện. Có đúng một log offline với mã `PATH_NOT_FOUND`. |
| F2 | Restart backend, 10 camera online sau 10.024 ms. Camera tắt có 0 probe, 0 cảnh báo. Không có offline giả. |
| F3 | 30 phút với 10 camera online. Không thêm sự kiện. PostgreSQL đếm 60 lượt `UPDATE`, khớp 60 lượt ghi `last_seen_at`, tối đa 6 lượt/camera. |

Mốc F1 trong báo cáo T8 là 13.825 ms offline và 11.717 ms online. Lượt T9.1 đo offline chậm hơn 314 ms và online sớm hơn 11.417 ms.

## Hồi quy nhóm A

`node scripts/test/run.mjs --group-a` kết thúc với 16 PASS, 0 FAIL và đã dọn project thử. Lượt chạy chung trước đó dừng nhóm A ở A0 vì trình duyệt chỉ có 6/10 ô WebRTC. Kịch bản hiện thử lại một lần bằng phiên Chrome mới nếu A0 thấy giao thức hỗn hợp. Nhóm A vẫn yêu cầu 10/10 WebRTC trước khi bắt đầu đo restart.

A1 khôi phục đủ 20 path sau 12,0 giây và 10/10 ô WebRTC sau 12,4 giây, trong giới hạn 50 giây. Backend giữ nguyên, có 10 sự kiện `sync_repaired`.

| A2 restart | `/health` trực tiếp / qua nginx khi dịch vụ tắt | Lưới phục hồi | Ô WebRTC lúc phục hồi |
|---|---|---:|---:|
| postgres | 503 / 503 | 10,7 s | 0/10 |
| backend | Không có HTTP / 502 | 18,7 s | 0/10 |
| frontend | 200 / Không có HTTP | 8,7 s | 0/10 |
| mediamtx | 503 / 503 | 13,2 s | 10/10 |
| fake-cameras | 200 / 200 | 6,9 s | 10/10 |
| Toàn bộ | Không có HTTP / Không có HTTP | 11,7 s | 10/10 |

Cả sáu lượt A2 có hình ở 10/10 ô trên cùng trang, không cần F5, và `/health` qua nginx trở về 200. Ba lượt đầu đang phát HLS tại thời điểm ghi nhận phục hồi.
