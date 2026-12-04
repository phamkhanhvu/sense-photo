# Sense AI Photo

Hệ thống trả ảnh ngay tại sự kiện của Sense Group. Chạy trên hosting PHP thường (không cần VPS, không cần database), không tốn phí dịch vụ ngoài.

- **Trạm xử lý** (`/tram/`): mở bằng Chrome trên máy tính tại sự kiện. Chọn thư mục mà máy ảnh đổ ảnh vào; ảnh mới tự được lọc lỗi (mờ, nhắm mắt), cân sáng, mịn da, chèn logo rồi đưa lên album.
- **Album khách** (`/<ten-su-kien>`, ví dụ `/photo/gala-cuoi-nam-2026`): khách quét mã QR để xem và lưu ảnh. Ảnh mới tự hiện lên. Đường dẫn đặt theo tên sự kiện lúc tạo (sửa được trước khi tạo, sau đó giữ nguyên để mã QR đã in không hỏng). Ai biết đường dẫn đều xem được album.
- **Kiểm tra máy** (`/tram/test.html`): chạy thử trên một ảnh, không tải lên đâu cả.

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

## Giới hạn hiện tại

- Mịn da là bộ lọc tách tần số, không phải retouch chuyên nghiệp: làm đều da nhẹ, không xoá mụn rõ hay chỉnh dáng mặt.
- Ngưỡng lọc ảnh mờ là giá trị khởi đầu, cần chỉnh lại sau khi chạy với ảnh thật của máy ảnh đang dùng.
- Ảnh lưu trên hosting. Mỗi sự kiện khoảng 0,5–1 GB cho 1.000 ảnh; nên xoá sự kiện cũ sau khi giao ảnh.
- Chưa có: đồng bộ Google Drive, tìm ảnh theo khuôn mặt, tải cả album thành một file.

## Triển khai

Repo này được Plesk Git của sensegroup.vn kéo về thư mục `/sensegroup.vn/photo` (nhánh `main`, chế độ tự động). GitHub có webhook báo cho Plesk mỗi lần push, nên chỉ cần push lên `main` là trang tự cập nhật. Thư mục `data/` trên hosting không nằm trong git và không bị đụng tới khi cập nhật.
