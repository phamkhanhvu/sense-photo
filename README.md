# Sense AI Photo

Hệ thống trả ảnh ngay tại sự kiện của Sense Group. Chạy trên hosting PHP thường (không cần VPS, không cần database), không tốn phí dịch vụ ngoài.

- **Trạm xử lý** (`/tram/`): mở bằng Chrome trên máy tính tại sự kiện. Chọn thư mục mà máy ảnh đổ ảnh vào; ảnh mới tự được lọc lỗi (mờ, nhắm mắt), cân sáng, mịn da, chèn logo rồi đưa lên album.
- **Album khách** (`/<ten-su-kien>`, ví dụ `/photo/gala-cuoi-nam-2026`): khách quét mã QR để xem và lưu ảnh. Ảnh mới tự hiện lên. Đường dẫn đặt theo tên sự kiện lúc tạo (sửa được trước khi tạo, sau đó giữ nguyên để mã QR đã in không hỏng). Ai biết đường dẫn đều xem được album.
- **Kiểm tra máy** (`/tram/test.html`): chạy thử trên một ảnh, không tải lên đâu cả.
- **Màn hình trình chiếu** (`/show.html?s=<ten-su-kien>`): mở trên máy nối LED hoặc máy chiếu. Ảnh mới được chiếu trước, sau đó quay vòng cả album, góc màn hình có mã QR. Thêm `&t=8` để mỗi ảnh hiện 8 giây.
- **Báo cáo** (`/tram/report.html?e=<mã>`): lượt mở album, xem, lưu, chia sẻ, ảnh được lưu nhiều nhất. In hoặc lưu PDF để gửi ban tổ chức.

## Tính năng cho từng sự kiện (bật trong trạm)

- **Tìm ảnh bằng selfie**: bật sẵn cho sự kiện mới (tắt được ở thẻ "Cho khách" trong trạm). Trạm tính đặc trưng khuôn mặt (128 số mỗi mặt) cho ảnh xử lý trong lúc đang bật; ảnh xử lý lúc tắt thì không tìm được. Khách bấm "Tìm ảnh có tôi", ảnh selfie được xử lý trên điện thoại của khách, chỉ 128 con số được gửi lên để so. Đặc trưng khuôn mặt của album nằm trong file máy chủ không truy cập được từ ngoài. Ngưỡng so khớp là hằng số `FACE_T` trong `api/index.php`.
- **Khung ảnh nhà tài trợ**: PNG nền trong suốt, một khung cho ảnh ngang và một khung cho ảnh dọc.
- **Banner app DalatEvent**: cuối album có một banner nhỏ tải app DalatEvent (nội dung lấy từ dalatevent.com/app). iPhone mở thẳng App Store, máy khác mở trang giới thiệu. Tắt được cho từng sự kiện; lượt bấm có trong báo cáo.
- **Câu chia sẻ**: hashtag hoặc tên chương trình, đi kèm khi khách bấm "Chia sẻ".
- **Màu ảnh theo máy chụp**: trạm đọc tên máy (và số thân máy nếu có) trong EXIF của ảnh. Mỗi máy có một bộ chỉnh riêng bằng thanh kéo (độ sáng, tương phản, vùng sáng, vùng tối, nhiệt độ màu, sắc màu, độ đậm màu, mịn da), xem trước trên ảnh mẫu, bấm lưu cho máy đó. Máy chưa chỉnh riêng dùng bộ mặc định. Nút "Chỉnh lại … ảnh" xử lý lại ảnh đã đăng của máy đó trong phiên (khi trạm còn ảnh gốc) và thay ảnh trong album.
- **Lấy ảnh từ link Google Drive**: dán link thư mục Drive vào trạm, trạm tự lấy ảnh JPEG/PNG trong thư mục (kể cả thư mục con, sâu 2 cấp), xử lý và đưa lên album, rồi kiểm tra ảnh mới mỗi 20 giây. Thư mục phải bật chia sẻ "Bất kỳ ai có đường liên kết". Cần một khoá đọc Drive (API key của dự án Google "Sense AI Photo", giới hạn cho sensegroup.vn và Drive API); quản trị dán khoá ở trang các sự kiện, khoá lưu trên máy chủ chứ không nằm trong mã nguồn.
- **Chép lên Google Drive**: bấm "Kết nối Google Drive" trong trạm (máy phải đang đăng nhập tài khoản ghi trong `assets/config.js`). Mỗi ảnh trong album được chép thêm một bản vào thư mục `Sense AI Photo/<ngày> <tên sự kiện>` trên Drive, kể cả ảnh đã lên trước khi nối. Ứng dụng chỉ có quyền với file do chính nó tạo (quyền `drive.file`). Client ID quản lý tại Google Cloud, dự án "Sense AI Photo"; ứng dụng đang ở chế độ thử nên chỉ tài khoản trong danh sách người dùng thử mới nối được.
- **Tự xoá ảnh khỏi hosting**: mặc định 7 ngày sau lần cuối có ảnh mới (đổi được: không tự xoá, 7, 30, 90 ngày). Sự kiện đã nối Google Drive mà còn ảnh chưa chép sang thì được giữ thêm, tối đa 30 ngày. Việc xoá chạy khi có người mở trạm hoặc mở album. Trước hạn nên bấm "Tải cả album (.zip)".

## Cách dùng tại sự kiện

1. Mở `/tram/`, đăng nhập, tạo sự kiện. In mã QR và đặt ở khu chụp ảnh.
2. Tải logo (PNG nền trong suốt), chọn vị trí.
3. Bấm "Chọn thư mục ảnh" và chọn thư mục máy ảnh đổ ảnh vào (tether, FTP của máy ảnh, hoặc thư mục chép từ thẻ nhớ). Máy ảnh cần lưu JPEG (hoặc RAW + JPEG).
4. Để trang mở suốt sự kiện. Ảnh bị nghi mờ hoặc nhắm mắt nằm ở mục "Cần xem lại" để người trực quyết định.
5. Nhân viên chụp ảnh mở trạm bằng "đường dẫn trạm cho nhân viên" của sự kiện, không cần mật khẩu quản trị.

## Cấu trúc

- `api/index.php`: API lưu ảnh. Dữ liệu nằm trong `data/` (không nằm trong git, deploy không ghi đè).
- `assets/pipeline.js`: xử lý ảnh trong trình duyệt. Ảnh gốc không rời khỏi máy; chỉ bản đã chỉnh (cạnh dài 2048–3200 px) được tải lên.
- `assets/vendor/mediapipe`: MediaPipe Tasks Vision (Apache-2.0). Mô hình khuôn mặt tải từ kho của Google khi mở trạm.
- `assets/vendor/qrcode.js`: qrcode-generator (MIT).
- `assets/vendor/faceapi`: @vladmandic/face-api (MIT), dùng cho tìm ảnh bằng selfie.
- `assets/zip.js`: gói album thành file zip ngay trong trình duyệt.

## Giới hạn hiện tại

- Mịn da là bộ lọc tách tần số, không phải retouch chuyên nghiệp: làm đều da nhẹ, không xoá mụn rõ hay chỉnh dáng mặt.
- Ngưỡng lọc ảnh mờ là giá trị khởi đầu, cần chỉnh lại sau khi chạy với ảnh thật của máy ảnh đang dùng.
- Ảnh lưu trên hosting dùng chung với các website khác. Ảnh sự kiện có trần dung lượng riêng (mặc định 3 GB, quản trị đổi được ở trang các sự kiện); chạm trần thì trạm ngừng nhận ảnh mới. Mỗi 1.000 ảnh ở cỡ mặc định 2048 px chiếm khoảng 0,4–0,6 GB.
- Chép lên Google Drive chạy trong trình duyệt của trạm, nên Google bắt nối lại khoảng mỗi giờ; ảnh chưa kịp chép sẽ được chép bù khi nối lại.
- Tìm ảnh bằng selfie dùng mô hình nhận diện mã nguồn mở; có thể sót hoặc nhầm người, nhất là với mặt nhỏ, nghiêng hoặc đeo khẩu trang.

## Triển khai

Repo này được Plesk Git của sensegroup.vn kéo về thư mục `/sensegroup.vn/photo` (nhánh `main`, chế độ tự động). GitHub có webhook báo cho Plesk mỗi lần push, nên chỉ cần push lên `main` là trang tự cập nhật. Thư mục `data/` trên hosting không nằm trong git và không bị đụng tới khi cập nhật.
