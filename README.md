# Camera Hub

Demo giám sát 10 camera IP trên máy cá nhân. Dùng FFmpeg để phát lặp MP4 thành RTSP, MediaMTX để chuyển tiếp luồng, NestJS và PostgreSQL để quản lý camera, React để xem WebRTC hoặc HLS.

**Chỉ chạy cục bộ. Không đưa bản demo này ra Internet.** Giao diện và API quản lý yêu cầu đăng nhập. Luồng video chưa được bảo vệ. **KHÔNG mở cổng 8889 và 8888 ra ngoài máy này.**

## Chạy demo trong khoảng 15 phút

Chuẩn bị Docker Desktop chạy Linux containers hoặc Docker Engine kèm Compose v2 và trình duyệt Chrome/Edge. Compose chạy FFmpeg trong container, nên có thể cài demo trên Windows chỉ với Docker. Lần chạy đầu cần mạng để tải image và các gói phụ thuộc.

Chạy các lệnh ở thư mục có `docker-compose.yml`.

```sh
docker info
docker compose version
```

Nếu `docker info` báo không kết nối được với Docker Engine, mở Docker Desktop, đợi Engine sẵn sàng rồi chạy lại.

## Dịch vụ trong Docker

Docker Compose dùng tên thư mục làm tên project theo mặc định. Với thư mục `camera`, Docker Desktop hiển thị năm container dưới project `camera`.

| Dịch vụ Compose | Container mặc định | Image | Vai trò và cổng |
| --- | --- | --- | --- |
| `frontend` | `camera-frontend-1` | `camera-frontend:latest`, build từ [frontend/Dockerfile](frontend/Dockerfile) | Nginx chạy giao diện React và chuyển tiếp `/api/` sang backend. Máy thật vào [cổng 5173](http://127.0.0.1:5173/), container nghe cổng `80`. |
| `backend` | `camera-backend-1` | `camera-backend:latest`, build từ [backend/Dockerfile](backend/Dockerfile) | API NestJS quản lý camera và cấu hình MediaMTX. Cổng `3000` trên máy thật và trong container. |
| `mediamtx` | `camera-mediamtx-1` | `bluenviron/mediamtx:1.22.1` | Nhận RTSP trên `8554`, phục vụ WebRTC trên `8889` và HLS trên `8888`. WebRTC dùng `8189` UDP/TCP cho ICE. Control API `9997` chỉ truy cập trong mạng Docker. |
| `fake-cameras` | `camera-fake-cameras-1` | `camera-fake-cameras:latest`, build từ [scripts/fake-cameras.Dockerfile](scripts/fake-cameras.Dockerfile) | FFmpeg phát 10 camera với 20 path RTSP vào `mediamtx:8554` trong mạng Docker. |
| `postgres` | `camera-postgres-1` | `postgres:17` | PostgreSQL nghe `5432` trong mạng Docker. Dữ liệu nằm ở volume `camera_postgres-data`. |

Các image upstream được Compose tải khi cần. Frontend và backend dùng `node:24-slim` ở giai đoạn build. Image frontend dùng `nginx:1.28-alpine` để chạy giao diện. Image camera giả dùng `debian:bookworm-slim` và cài FFmpeg khi build.

## Tìm URL Camera Hub trong Docker Desktop

Mở **Docker Desktop → Containers**, mở rộng project **camera**, rồi tìm container **camera-frontend-1**. Trong cột **Port(s)**, bấm cổng **5173** để mở [Camera Hub](http://127.0.0.1:5173/). Nếu project có tên khác, tìm container tương ứng với dịch vụ `frontend`.

Từ thư mục dự án, cũng có thể xem cổng được công bố bằng lệnh sau.

```sh
docker compose port frontend 80
```

Kết quả mặc định là `127.0.0.1:5173`. Cổng `80` là cổng Nginx bên trong container. Dùng cổng `5173` trong trình duyệt trên máy đang chạy Docker.

## Các bước khởi động

### 1. Tạo cấu hình cục bộ

Chọn lệnh phù hợp với hệ điều hành. Lệnh tạo `.env` từ `.env.example` nếu chưa có tệp. Giữ khóa này cho các lần chạy sau để backend đọc được mật khẩu camera đã lưu.

**Windows PowerShell**

```powershell
if (-not (Test-Path .env)) {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $key = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    (Get-Content .env.example) -replace '^CAMERA_ENCRYPTION_KEY=$', "CAMERA_ENCRYPTION_KEY=$key" |
        Set-Content .env -Encoding ascii
}
```

**Bash với OpenSSL**

```bash
if [ ! -f .env ]; then
  key=$(openssl rand -hex 32) &&
    sed "s/^CAMERA_ENCRYPTION_KEY=$/CAMERA_ENCRYPTION_KEY=$key/" .env.example > .env
fi
```

### 2. Khởi động Docker Compose

Dùng một trong hai cách sau.

**Khởi động cả năm dịch vụ**

```sh
docker compose up -d --build
docker compose ps
```

**Khởi động từng dịch vụ theo thứ tự**

```sh
docker compose up -d mediamtx
docker compose up -d --build fake-cameras
docker compose up -d postgres
docker compose exec -T postgres pg_isready -U camera -d camera
docker compose up -d --build backend
docker compose up -d --build frontend
docker compose ps
docker compose images
```

Nếu PostgreSQL còn khởi tạo, đợi vài giây và chạy lại `pg_isready` cho đến khi thấy `accepting connections`. Compose cũng đợi PostgreSQL healthy trước khi chạy backend.

Khi backend sẵn sàng, [trang health](http://127.0.0.1:3000/health) trả về `{"status":"ok"}`.

### 3. Kiểm tra nguồn camera giả

Dịch vụ `fake-cameras` tự tạo clip màu trong container nếu thư mục `videos/` trống. Nếu muốn dùng video riêng, đặt clip H.264 vào `videos/` rồi chạy `docker compose restart fake-cameras`. Container đọc thư mục này ở chế độ chỉ đọc. [Yêu cầu codec của clip đầu vào](videos/README.md)

```sh
docker compose logs --tail=30 fake-cameras
```

Nếu đang nâng cấp từ phiên bản chạy FFmpeg trên máy thật, hãy dừng script cũ trước khi chạy Compose để tránh hai tiến trình cùng phát vào một path RTSP.

### 4. Seed cơ sở dữ liệu và mở web

Tại thư mục dự án, chạy lệnh sau. Chạy lại seed sẽ không tạo bản ghi trùng.

```sh
docker compose exec backend npm run seed
```

1. Mở [Lưới giám sát](http://127.0.0.1:5173/), cuộn qua danh sách để xem 10 camera. Lưới chỉ phát các ô đang trong màn hình. Bấm đúp một ô để xem luồng nét rồi quay lại lưới. Nếu WebRTC không kết nối được, trình phát chuyển sang HLS và hiện nhãn **Trễ ~3-10s**.
2. Mở [Danh sách](http://127.0.0.1:5173/#/manage). Để thử thêm camera giả, chọn hãng **Camera giả** và dùng `rtsp://mediamtx:8554/cam1_main` cùng `rtsp://mediamtx:8554/cam1_sub`. Bấm **Kiểm tra kết nối**, lưu, mở lưới xem hình rồi xóa camera vừa thêm.
3. Để mở [Swagger](http://127.0.0.1:3000/api/docs/) trên máy cục bộ, đặt `SWAGGER_ENABLED=true` trong `.env` rồi chạy `docker compose up -d backend`. Mặc định Swagger tắt.

## Kiểm tra từng dịch vụ

```sh
docker compose ps
docker compose images
docker compose logs --tail=50 frontend backend postgres fake-cameras
docker compose exec -T postgres psql -U camera -d camera -c "SELECT brand, COUNT(*) FROM cameras GROUP BY brand;"
docker compose exec -T backend node -e "fetch('http://mediamtx:9997/v3/paths/list?itemsPerPage=100').then(r=>r.json()).then(d=>console.table(d.items.map(({name,ready})=>({name,ready}))))"
```

Khi dịch vụ `fake-cameras` đã phát hình, trong MediaMTX các path `cam1_main` đến `cam10_main` và `cam1_sub` đến `cam10_sub` có trạng thái `ready`. Các path có tiền tố `camera_` là luồng do backend quản lý. MediaMTX chỉ kéo nguồn cho các path đó khi có người xem.

Nếu MediaMTX khởi động lại, backend tự đối chiếu và khôi phục các path `camera_` theo `RECONCILE_INTERVAL_SEC` (mặc định 20 giây). Xem thông báo khôi phục bằng `docker compose logs --tail=30 backend`.

Nếu lưới chưa có hình, xem log của `fake-cameras` và mở [luồng trực tiếp của camera giả số 1](http://127.0.0.1:8889/cam1_main/). Trong địa chỉ RTSP của camera giả được lưu qua form, dùng hostname `mediamtx` vì MediaMTX đọc nguồn từ bên trong container.

Nếu thấy nhãn HLS trên tất cả các ô, kiểm tra cổng WebRTC `8189` trên máy chạy Docker. Compose công bố cả UDP và TCP trên loopback để WebRTC có thể dùng TCP khi UDP không kết nối được.

### Chẩn đoán RTSP

Khi kết nối trực tiếp bị từ chối hoặc hết giờ sau khi địa chỉ đã được xác minh, nút **Kiểm tra kết nối** sẽ thử đúng cấu hình vừa nhập qua một path MediaMTX tạm. Nếu MediaMTX nhận được dữ liệu và có track video hỗ trợ, giao diện báo `OK` và ghi kèm mã kiểm tra trực tiếp. Nếu cả hai cách không thành công, giao diện giữ mã lỗi trực tiếp. Với hai URL, kết quả hiển thị riêng cho luồng nét và luồng nhẹ.

Bấm **Kiểm tra kết nối** trong form hoặc trong danh sách camera để xem mã lỗi và gợi ý xử lý. Form có thể kiểm tra riêng luồng nhẹ. Backend thăm dò trực tiếp bằng RTSP/TCP trong tối đa khoảng 5 giây, rồi để MediaMTX xác nhận luồng nếu SDP hợp lệ. Hãy chọn H.264 nếu camera chỉ trả H.265. Độ phân giải chỉ hiện trong kết quả khi SDP có khai báo kích thước.

Camera LAN có thể dùng IP riêng. Địa chỉ loopback, link-local IPv4 và các tên dịch vụ nội bộ bị chặn khi nhập URL. `RTSP_ALLOWED_INTERNAL_HOSTS` mặc định là `mediamtx` và áp dụng cho camera hãng **Camera giả**.

Xem cảnh báo bằng `docker compose logs --tail=50 mediamtx`. Cấu hình mặc định dùng mức `warn`. Trong môi trường thử của MediaMTX 1.22.1 ở mức `info`, có 2 dòng báo cổng từ chối kết nối và 2 dòng báo lỗi xác thực. Tìm tiền tố canary cho kết quả 0 dòng, kể cả khi mật khẩu nằm trong URL dưới dạng mã hóa phần trăm.

## Dừng demo và kiểm kê Docker

```sh
docker compose stop
docker compose start
```

`stop` dừng năm container. `start` chạy lại các container đó và dịch vụ `fake-cameras` tự phát lại.

```sh
docker compose down
docker compose up -d --build
```

`down` gỡ các container và mạng của project. Image và volume PostgreSQL vẫn dùng được cho lần sau. Chỉ thêm `--volumes` khi chủ động đặt lại toàn bộ dữ liệu demo. [Tài liệu Docker Compose down](https://docs.docker.com/reference/cli/docker/compose/down/)

Để rà soát tài nguyên, dùng `docker compose ps -a`, `docker compose images`, `docker image ls` và `docker volume ls`. Chỉ gỡ các image kiểm thử đã xác định theo tên bằng `docker image rm`.

## Migration PostgreSQL

Backend tự chạy TypeORM migration trước khi mở API. Khi nâng cấp từ bản cũ, migration baseline ghi nhận bảng `cameras` đã có và giữ dữ liệu trong volume PostgreSQL. Migration tiếp theo thêm các cột trạng thái và bảng `camera_events`. Xem kết quả qua `docker compose logs --tail=30 backend`. [Tài liệu TypeORM](https://typeorm.io/docs/migrations/setup/)

Để chạy các migration còn thiếu bằng tay khi backend đang chạy, dùng:

```sh
docker compose exec backend npm run migration:run
```

Để thử rollback trên cơ sở dữ liệu thử, dừng backend để nó không tự chạy lại migration trong lúc kiểm tra. Mỗi lệnh `migration:revert` hoàn tác một migration, bắt đầu từ migration mới nhất.

```sh
docker compose stop backend
docker compose run --rm --no-deps backend npm run migration:revert
docker compose run --rm --no-deps backend npm run migration:run
docker compose up -d backend frontend
```

Lần rollback đầu gỡ danh mục Mục tiêu và Checkpoint. Tên vị trí đã gắn vào camera vẫn nằm trong bảng camera, còn mục tiêu hoặc checkpoint chưa gắn camera sẽ mất khi rollback. Lần thứ hai xóa trường `checkpoint` và dữ liệu của trường đó. Các lần tiếp theo lần lượt xóa lịch sử `deleted`, rồi xóa bảng sự kiện và ba cột trạng thái. Baseline được bảo vệ khỏi rollback để tránh xóa bảng camera đã có từ phiên bản cũ.

## Mục tiêu, checkpoint và đồng hồ

Mở **Mục tiêu** để thêm, sửa hoặc xóa mục tiêu và các checkpoint của từng mục tiêu. Khi đổi tên, camera đã gắn sẽ hiển thị tên mới. Trước khi xóa, hãy chuyển hoặc gỡ các camera đang dùng vị trí đó. Một mục tiêu cũng cần dọn các checkpoint trước khi xóa.

Chạy `node scripts/test/run.mjs --targets-ui` để kiểm tra các thao tác thêm, xem, đổi tên và xóa qua Chromium trên Docker Compose thử nghiệm.

Trong **Danh sách**, thêm hoặc sửa camera để chọn **Mục tiêu** là địa điểm giám sát, chẳng hạn **Công ty Dược**, và **Checkpoint** là điểm lắp camera, chẳng hạn **Cổng chính** hoặc **Kho dược**. Nhiều camera có thể cùng thuộc một checkpoint. Trên lưới và danh sách, chọn mục tiêu trước để lọc các checkpoint thuộc địa điểm đó.

Dữ liệu nhóm vị trí đã lưu được dùng làm mục tiêu. Các camera cũ có thể được bổ sung checkpoint qua form. Khi seed vào DB trống, dữ liệu mẫu gồm **Công ty Dược** và **Công ty Nội thất**, mỗi mục tiêu có năm checkpoint.

Khi video phát qua WebRTC hoặc HLS, góc dưới khung hình hiển thị ngày và giờ của thiết bị đang xem. Lớp giờ thuộc giao diện, nên thời gian hiển thị là giờ xem trực tiếp của trình duyệt. Phép đo độ trễ T8.7 E2 dùng đồng hồ từ nguồn thử để đối chiếu riêng.

## Trạng thái và sự kiện camera

Backend kiểm tra các camera đang bật. Nếu path luồng nét đang sẵn sàng, backend xác nhận camera online. Nếu chưa, backend mặc định chỉ gửi RTSP DESCRIBE trực tiếp tới camera để đọc SDP. Sau khi khởi động, camera đang bật về `connecting` trong lúc chờ kiểm tra. Camera tắt có trạng thái `unknown`.

- `GET /api/cameras` qua nginx trả thêm `status`, `last_seen_at` và `last_status_change_at`.
- `GET /api/cameras/summary` trả số lượng camera theo trạng thái.
- `GET /api/events?cameraId=&type=&page=1&pageSize=50` liệt kê các sự kiện mới nhất, với tối đa 200 bản ghi mỗi trang. Sự kiện `deleted` vẫn lọc được theo ID gốc của camera đã xóa.

Các biến cấu hình nằm trong [`.env.example`](.env.example). Sau khi sửa `.env`, chạy `docker compose up -d backend` để backend nhận cấu hình mới.

| Biến | Mặc định | Tác dụng |
|---|---:|---|
| `RECONCILE_INTERVAL_SEC` | 20 | Số giây giữa hai lần đối chiếu DB và MediaMTX. |
| `HEALTH_CHECK_INTERVAL_SEC` | 20 | Chu kỳ kiểm tra camera đang bật, tính bằng giây. |
| `HEALTH_PROBE_MODE` | `direct` | Hỏi SDP trực tiếp. Dùng `mediamtx` để đo đối chứng với hành vi kéo nguồn qua MediaMTX. |
| `OFFLINE_THRESHOLD_SEC` | 30 | Ngưỡng thời gian trước khi chuyển sang offline sau nhiều lần kiểm tra thất bại. |
| `HEALTH_CONCURRENCY` | 3 | Số camera tối đa kiểm tra cùng lúc. |
| `EVENTS_RETENTION_DAYS` | 90 | Số ngày giữ sự kiện. Backend dọn khi khởi động và mỗi ngày. |
| `RTSP_ALLOWED_INTERNAL_HOSTS` | `mediamtx` | Danh sách hostname nội bộ được dùng cho hãng **Camera giả**. Nhiều tên phân cách bằng dấu phẩy. |
| `AUTH_SESSION_HOURS` | `12` | Thời hạn tuyệt đối của phiên. Tài khoản có thể dùng thời hạn riêng. |
| `AUTH_COOKIE_SECURE` | `false` | Đặt `true` khi phục vụ qua HTTPS để cookie phiên chỉ đi qua kết nối bảo mật. |
| `AUTH_ALLOWED_ORIGINS` | Rỗng | Danh sách Origin bổ sung, phân cách bằng dấu phẩy. Các yêu cầu cùng nguồn được chấp nhận. |
| `AUTH_EVENTS_RETENTION_DAYS` | `180` | Số ngày giữ lịch sử xác thực. Tác vụ dọn chạy hằng ngày. |
| `SWAGGER_ENABLED` | `false` | Đặt `true` để bật giao diện và bản đặc tả Swagger. |

### Tạo và quản lý tài khoản

Khởi động Docker Desktop và chạy `docker compose up -d --build` từ thư mục gốc. Khi backend đã áp dụng migration, tạo quản trị viên đầu tiên bằng lệnh dưới đây. Mở [Camera Hub](http://127.0.0.1:5173/) và đăng nhập bằng tài khoản vừa tạo.

```powershell
docker compose exec backend npm run user:create -- --username admin --role admin
docker compose exec backend npm run user:list
docker compose exec backend npm run user:reset-password -- --username admin
```

CLI hỏi mật khẩu hai lần trên terminal và ẩn ký tự nhập. Khi tự động hóa, dùng `docker compose exec -T` và truyền đúng một dòng qua đầu vào chuẩn từ nguồn giữ bí mật. Khi đặt lại mật khẩu, CLI thu hồi các phiên hiện có của tài khoản. Tùy chọn `--generate` tạo mật khẩu 20 ký tự, in một lần ra đầu ra chuẩn và yêu cầu đổi mật khẩu ở lần đăng nhập sau. Chạy tùy chọn này trên terminal riêng. `user:create` cũng nhận `--display-name` và `--session-hours`.

Chạy `node scripts/test/run.mjs --auth-data` để kiểm tra migration và CLI trên Docker Compose cô lập.

Chạy `node scripts/test/run.mjs --auth-api` để kiểm tra riêng API xác thực trên cổng backend loopback của project thử.

Để chạy nhóm G, dùng Node.js 24, Docker Compose và Chrome hoặc Edge. Cài gói thử một lần rồi chạy lệnh sau.

```powershell
npm --prefix backend ci
npm --prefix frontend ci
node scripts/test/run.mjs --group-g
```

Nhóm G dùng PostgreSQL và cổng riêng, tạo tài khoản `test-*`, kiểm tra cả trình duyệt thật rồi dọn project. Thời gian chạy gồm 65 giây chờ sau ca giới hạn nginx. Lần đầu có thể cần thêm thời gian tải image và gói npm. Xem [báo cáo đăng nhập](docs/login-report.md) để biết các ca và số đo.

Nhóm A–F tự tạo tài khoản `test-*` trong PostgreSQL của project Compose thử nghiệm. Tài khoản vận hành thêm và sửa dữ liệu. Tài khoản quản trị thực hiện thao tác xóa. Chromium dùng cookie phiên và nhóm C đăng nhập qua biểu mẫu thật. Bộ chạy thu hồi phiên bằng cách xóa các tài khoản thử đã tạo và dọn project sau khi kết thúc.

Chạy `node scripts/test/run.mjs --contract=camera-api-contract.json` để xuất hợp đồng API. Tệp gồm tập route và phản hồi của phiên quản trị, kể cả `/auth/*`, cùng hai phản hồi camera của người xem để đối chiếu các trường bị ẩn. Bộ chạy loại thông tin phiên khỏi tệp chụp.

Chạy `node scripts/test/permissions-docker.mjs --helper-check --realtime` để kiểm thử helper xác thực L6.1 cùng ma trận quyền và socket. Helper `scripts/test/auth.mjs` tạo các tài khoản `test-*` bằng CLI qua stdin, quản lý cookie theo vai trò và dọn đúng các tài khoản nó đã tạo hoặc đặt lại trong project thử.

Lưới **Giám sát** và bảng **Danh sách** cập nhật trạng thái qua Socket.IO, namespace `/realtime` trên đường dẫn nginx `/socket.io/`. Chấm xanh là trực tuyến, đỏ là mất kết nối, vàng là đang kết nối và xám là đã tắt hoặc chưa xác định. Ô camera mất kết nối hiển thị thời điểm cuối cùng thấy camera. Nếu backend tạm dừng, trang giữ dữ liệu gần nhất và tự thử lại.

Mở **Nhật ký sự kiện** ở thanh điều hướng để lọc sự kiện theo camera hoặc theo loại và xem từng trang.

## Chạy test

Backend được tổ chức theo trách nhiệm trong `backend/src/`.

```text
main.ts       Khởi động ứng dụng và các tác vụ nền
app.module.ts Đăng ký controller, provider và kết nối dữ liệu
common/       Cấu hình ứng dụng, thông báo lỗi và guard
cameras/      CRUD, dữ liệu camera và thông tin kết nối đã mã hóa
streams/      MediaMTX và đồng bộ cấu hình luồng
health/       Kiểm tra nền, trạng thái camera và tình trạng hệ thống
events/       Nhật ký sự kiện và số liệu tổng quan
locations/    Mục tiêu và checkpoint
diagnostics/  Kiểm tra kết nối RTSP
realtime/     Gửi thay đổi trạng thái qua Socket.IO
migrations/   Các bước cập nhật cấu trúc PostgreSQL
```

Dùng Node.js 24 và npm từ thư mục gốc dự án.

```sh
npm --prefix backend ci
npm --prefix backend test
npm --prefix frontend ci
npm --prefix frontend test
```

Các test chạy cục bộ và bao phủ mã hóa AES-256-GCM, giữ mật khẩu khi sửa, từ chối dữ liệu mã hóa bị thay đổi, cùng mẫu URL RTSP của Tapo, Hikvision, Dahua và Imou.

Sau khi cài gói backend bằng `npm --prefix backend ci`, mở Docker Desktop và chạy một lệnh từ thư mục gốc để kiểm thử tích hợp các nhóm A–F.

```sh
node scripts/test/run.mjs
```

Cần Node.js 24, Docker Compose 2.24.4 trở lên và trình duyệt Chromium. Trên Windows, bộ chạy tìm Chrome hoặc Edge ở đường dẫn mặc định. Có thể đặt `CAMERA_TEST_BROWSER` thành đường dẫn trình duyệt nếu cài ở chỗ khác. Lần đầu Docker có thể cần tải image và build các dịch vụ. Bộ chạy dùng project Compose tên ngẫu nhiên, PostgreSQL riêng và các cổng loopback riêng. Fixture FFmpeg phát H.264 cho Basic/Digest và H.265 để kiểm tra codec. Fixture timeout nhận kết nối TCP rồi giữ im lặng, để thời gian đo không phụ thuộc định tuyến mạng LAN.

Mỗi phép thử in `PASS` hoặc `FAIL` kèm thời gian và số liệu. Bộ chạy kiểm tra các mã chẩn đoán RTSP, luồng nhẹ riêng, khôi phục path sau khi restart MediaMTX, chuyển online/offline, Socket.IO và sự kiện CRUD. Khi kết thúc, nó dọn container, mạng, volume và image build thuộc đúng project thử nghiệm. Mã thoát khác 0 nếu có test hoặc bước dọn thất bại.

Nhóm A chạy 10 camera seed trên cùng một tab Chrome headless. A1 đo thời gian khôi phục 20 path và 10 ô phát hình sau khi restart MediaMTX. A2 kiểm tra `/health` khi mỗi dịch vụ dừng và đo thời gian để lưới tự phục hồi trên tab đang mở. A3 chạy năm lần khởi động lại backend, trong đó có một lần tạo lại container, rồi chạy seed hai lần và kiểm tra số dòng, path và sự kiện. A4 đối chiếu dấu vân tay schema PostgreSQL và lịch sử migration sau khi chạy lại migration và restart. Chạy riêng bằng `node scripts/test/run.mjs --group-a`.

Nhóm B kiểm tra CRUD, giữ mật khẩu sau khi sửa, cascade, rollback và request song song. Proxy MediaMTX trong Compose thử nghiệm có thể trả lỗi đúng ở lần xóa path thứ hai, sau khi path chính đã bị xóa. Bộ chạy kiểm tra path chính được khôi phục ngay, bản ghi camera còn nguyên và lần xóa thành công sau đó dọn cả hai path. Chạy riêng B1–B6 với `node scripts/test/run.mjs --group-b`. Chế độ này không cần mở Chrome.

Chạy riêng nhóm C với `node scripts/test/run.mjs --group-c`. Nhóm C kiểm tra mã và lý do tiếng Việt, thử mật khẩu canary qua form Chrome đến PostgreSQL và MediaMTX, đo giới hạn 15 giây và kiểm tra path `probe_*` sau các phép thử. Fixture chậm cộng thời gian chờ ở cả bước RTSP trực tiếp và bước tạo path.

Chạy riêng nhóm D với `node scripts/test/run.mjs --group-d`. Nhóm D kiểm tra ciphertext và IV, quét phản hồi API, Swagger, log dịch vụ, pg_dump và bundle JS. Hai backend dùng khóa thử khác được khởi động riêng trên DB thử để xác nhận lỗi định dạng và lỗi giải mã có thông báo rõ ràng. Khi giữ lại dữ liệu PostgreSQL qua một lần cài lại, cần giữ cả `CAMERA_ENCRYPTION_KEY` gốc để backend mở được mật khẩu camera đã lưu.

Chạy riêng nhóm E với `node scripts/test/run.mjs --group-e`. Nhóm E dùng Chromium headless và FFmpeg/ffprobe trong Docker. Nó kiểm tra passthrough, lấy mẫu CPU/RAM riêng MediaMTX mỗi 30 giây trong 5 phút khi 10 ô luồng nhẹ đang phát, đo thời gian đến khung hình đầu tiên và đọc thống kê WebRTC. Phép thử lưu CSV và ảnh hai đồng hồ vào thư mục tạm, với đường dẫn in trong kết quả. Đồng hồ khắc vào video có độ phân giải một giây. Để đo tay bằng camera điện thoại, đặt điện thoại sao cho camera thấy tay và màn hình Camera Hub cùng lúc, rồi quay cảnh vẫy tay và đối chiếu thời điểm cử động ngoài đời với hình xuất hiện trên lưới.

Nhóm E tắt WebRTC trong tab thử để kiểm tra HLS, rồi bật lại để xác nhận Camera Hub tự chuyển về WebRTC khi đã có hình. HLS tiếp tục phát trong lúc thử kết nối. Ca cuối kiểm tra reader và nguồn khi chuyển giữa lưới, chế độ xem nét toàn màn hình và trạng thái ẩn tab mô phỏng.

Dùng `node scripts/test/run.mjs --group-e --skip-video-load` để chạy lại E2–E4 hoặc `node scripts/test/run.mjs --group-e --video-load-only` để đo lại riêng E1.
Dùng `node scripts/test/run.mjs --group-e --video-readers-only` để chạy riêng E4.

Dùng `node scripts/test/run.mjs --health-benchmark --group-a --group-e --video-load-only --group-f` để đo T9.1. Lệnh đo CPU/RAM riêng MediaMTX trong 10 phút cho mỗi chế độ khi không có người xem, rồi chạy A, E1 và F với chế độ `direct`.

Khi so sánh số liệu tải, bộ kiểm thử dùng chu kỳ health check 4 giây và ngưỡng offline 12 giây. Các số đo T8 dùng cơ chế cũ, tương ứng với `HEALTH_PROBE_MODE=mediamtx`, nên health check có thể mở luồng nét trong lúc lưới đang xem luồng nhẹ.

Chạy riêng nhóm F bằng `node scripts/test/run.mjs --group-f`. F3 theo dõi 10 camera trong **30 phút thực**, lấy mẫu số UPDATE từ PostgreSQL và đếm số lần `last_seen_at` đổi qua trigger chỉ có trong DB thử nghiệm. Kết quả nghiệm thu nằm trong [báo cáo T8](docs/t8-test-report.md).

## Log debug MediaMTX

MediaMTX mặc định ghi mức `warn` ra stdout. Để bật tạm mức `debug`, tạo lại riêng dịch vụ MediaMTX với tệp override.

```sh
docker compose -f docker-compose.yml -f docker-compose.debug.yml up -d --no-deps --force-recreate mediamtx
docker compose logs -f --tail=100 mediamtx
```

Sau khi xem log, trở về cấu hình mặc định và tạo lại riêng MediaMTX. Việc này cũng xóa log thuộc container debug cũ. Nếu đã xuất log debug ra tệp, xóa tệp đó sau khi chẩn đoán. Backend tự khôi phục các path camera sau khi MediaMTX lên lại.

```sh
docker compose up -d --no-deps --force-recreate mediamtx
```
