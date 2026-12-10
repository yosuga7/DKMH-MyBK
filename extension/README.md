# Extension Trợ lý ĐKMH MyBK (Chrome & Firefox)

Tiện ích trình duyệt MV3 giúp sinh viên Bách Khoa TP.HCM (HCMUT) **soạn lịch sẵn**, **tìm môn & tải lớp đã ĐK trực tiếp từ MyBK**, **đồng bộ Google Calendar đủ màu sắc**, và **treo máy canh slot** mà **không cần copy Cookie thủ công hay chạy dòng lệnh**.

---

## 1. Tính năng chính của Extension

- **Tự dùng phiên đăng nhập trình duyệt:** Tự nhận cookie MyBK khi bạn đăng nhập tại `mybk.hcmut.edu.vn/dkmh/` (có nút nổi **⚡ Trợ lý ĐKMH** ngay góc phải trang MyBK).
- **Tải Học kỳ, Đợt ĐK & lớp đã ĐK:** Tự lấy danh sách học kỳ/đợt mở và tải các lớp bạn đã đăng ký (bao gồm thứ, tiết, phòng, tuần học, số tín chỉ) vào lưới TKB.
- **Soạn lịch & Tự động xếp lịch:** Tìm môn trực tiếp trên MyBK, thêm nhiều nhóm dự phòng (`NV1, NV2...`), lọc **Tránh tiết 1**, **Tránh Thứ 7**, **Ưu tiên ít ngày học**, tự lọc trùng tiết và hiển thị đầy đủ tên môn trên thời khóa biểu.
- **Đồng bộ Google Calendar:**
  - Chọn bảng màu riêng từng môn (11 màu chuẩn Google Calendar, đồng bộ màu giữa TKB trên tool và Google Calendar).
  - Đăng nhập Google OAuth & import trực tiếp chỉ với 1 bấm; tự động giữ lại & làm mới lịch phụ (`SV262`, ...), retry thông minh nếu gặp giới hạn tốc độ Google API, và tùy chọn dọn sự kiện MyBK cũ trùng trên lịch chính.
  - Có nút **📥 Tải file `.ics` (dự phòng)** nếu không muốn đăng nhập OAuth.
- **Treo máy canh slot & tự hủy môn ngoài nguyện vọng:**
  - Tùy chọn tốc độ (*An toàn 4–8s/lần* khuyên dùng), tự chuyển sang nhóm dự phòng không trùng lịch khi `NV1` đầy, tự xác nhận kết quả (`autoConfirm`).
  - Hỗ trợ **Tự động hủy môn đã ĐK ngoài danh sách nguyện vọng** *(mặc định tắt)* trước khi bắt đầu canh; hỗ trợ **Chạy thử (Dry-run)** để kiểm tra trước mà không làm thay đổi đăng ký thật.
  - Tự phát hiện hết phiên CAS SSO để tạm dừng chờ bạn đăng nhập lại rồi tự chạy tiếp; thông báo âm thanh, desktop notification và **Telegram Bot**.

---

## 2. Cài đặt trong 30 giây

Trước tiên, build thư mục `extension/dist/` bằng Python chuẩn (từ thư mục gốc của repo):

```bash
python3 extension/build.py
```

### Trên Chrome / Edge / Brave / Cốc Cốc
1. Mở trang `chrome://extensions` (hoặc `edge://extensions`).
2. Bật công tắc **Developer mode (Chế độ dành cho nhà phát triển)** ở góc trên bên phải.
3. Bấm **Load unpacked (Tải tiện ích đã giải nén)** -> chọn thư mục `extension/dist/chrome`.

### Trên Firefox
1. Mở `about:debugging#/runtime/this-firefox`.
2. Bấm **Load Temporary Add-on...** -> chọn file `extension/dist/firefox/manifest.json`.
3. *(Lưu ý cho Firefox MV3)*: Khi mở popup hoặc bảng điều khiển lần đầu, nếu có banner cảnh báo, bấm nút **"Cấp quyền kết nối MyBK"** để Firefox cấp quyền truy cập cookie phiên đăng nhập `mybk.hcmut.edu.vn`.
4. Sau mỗi lần chạy lại `python3 extension/build.py` để cập nhật code mới, vào lại `about:debugging#/runtime/this-firefox` bấm **Reload** ở extension rồi nhấn `F5` ở tab bảng điều khiển.

> **Nếu muốn đóng gói / phân phối rộng rãi:**
> * Chrome Web Store: dùng file `extension/dist/mybk-dkmh-chrome.zip`.
> * Firefox Add-ons (AMO): dùng hoặc ký (self-distribute sign) file `extension/dist/mybk-dkmh-firefox.xpi` để cài vĩnh viễn không cần `about:debugging`.

---

## 3. Cách sử dụng nhanh

1. **Đăng nhập MyBK:** Mở `https://mybk.hcmut.edu.vn/dkmh/dangKyMonHocForm.action` và đăng nhập bằng tài khoản sinh viên của bạn.
2. **Soạn lịch sẵn (Tab 1):**
   - Bấm **1. Tải Học kỳ & Đợt ĐK từ MyBK** -> chọn học kỳ & đợt đang mở.
   - Bấm **📥 Tải lớp đã ĐK vào lịch** (nếu đã có sẵn môn) và/hoặc tìm thêm môn qua ô **Tìm trên MyBK**.
   - Bấm **Tự động xếp lịch** -> **Chốt phương án này làm NV1**.
   - *(Tùy chọn)* Bấm **📅 Đồng bộ Google Calendar** để gán màu và đẩy lịch lên Google Calendar (hoặc tải file `.ics`).
3. **Treo máy canh slot (Tab 2):**
   - Chọn tốc độ (*An toàn 4–8s/lần*), cài đặt Telegram nếu muốn.
   - Nếu cần dọn các môn đã ĐK cũ không còn trong nguyện vọng, tick **Tự động hủy môn đã ĐK ngoài danh sách nguyện vọng** — khuyên chạy thử 1 lượt với **Chạy thử (Dry-run)** trước để xem log kiểm chứng, sau đó mới bỏ Dry-run để chạy thật.
   - Bấm **▶ Bắt đầu canh slot**.

---

## 4. Cấu hình Google OAuth Client ID (khi tự host / fork)

Extension đi kèm sẵn một `DEFAULT_GOOGLE_CLIENT_ID` mẫu trong [src/lib/google-calendar.js](src/lib/google-calendar.js) (đang ở chế độ Testing trên Google Cloud hoặc có thể bị giới hạn số người dùng test). Nếu bạn fork repo hoặc phát hành bản riêng cho nhiều sinh viên, hãy tự tạo OAuth Client ID miễn phí trên Google Cloud Console:

1. Vào **Google Cloud Console** -> tạo project -> bật **Google Calendar API**.
2. Cấu hình **OAuth consent screen** (thêm scope `https://www.googleapis.com/auth/calendar` và `https://www.googleapis.com/auth/userinfo.email`; nếu dùng lâu dài cho mọi Gmail ngoài danh sách Test users thì chuyển app sang trạng thái *Production*).
3. Tạo **Credentials -> Create OAuth client ID -> Web application**.
4. Lấy **Redirect URI** hiển thị trong mục *Cấu hình Google OAuth Client ID* trên modal Google Calendar của extension:
   - Trên Chrome/Edge: dạng `https://<extension-id>.chromiumapp.org/oauth2`
   - Trên Firefox: dạng `https://<uuid>.extensions.allizom.org/oauth2`
   Dán URL này vào **Authorized redirect URIs** trên Google Cloud Console.
5. Dán Client ID mới vào ô **Google OAuth Client ID** trên giao diện hoặc cập nhật hằng số `DEFAULT_GOOGLE_CLIENT_ID` trong `extension/src/lib/google-calendar.js` rồi chạy lại `python3 extension/build.py`.

---

## 5. Build & Kiểm thử

Chạy từ thư mục gốc của repo:

```bash
python3 extension/build.py
node --test extension/tests/extension.test.mjs
```
