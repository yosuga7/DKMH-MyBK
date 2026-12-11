# MyBK ĐKMH Tool — Soạn lịch, Đồng bộ Google Calendar & Treo máy canh slot

Công cụ hỗ trợ đăng ký môn học dành cho sinh viên **ĐH Bách Khoa TP.HCM (HCMUT)** trên cổng **MyBK** (`https://mybk.hcmut.edu.vn/dkmh/`), gồm:
- **Browser Extension MV3 (Chrome / Edge / Brave / Cốc Cốc / Firefox)** — *khuyên dùng cho mọi người, tự dùng phiên đăng nhập trình duyệt, không cần copy cookie hay cài thư viện*.
- **Python CLI & Web UI cục bộ** ([cli/](cli/README.md)) — *tùy chọn dành cho chạy terminal/server*.

---

## 1. Tính năng nổi bật

- **Không cần copy Cookie thủ công (bản Extension):** Đăng nhập MyBK trên trình duyệt như bình thường, extension tự nhận phiên đăng nhập hiện tại và thêm nút nổi **⚡ Trợ lý ĐKMH** ngay trên trang MyBK.
- **Tải học kỳ, đợt ĐK & lớp đã đăng ký:** Tự động tải danh sách học kỳ, đợt đăng ký đang mở và kéo toàn bộ môn đã đăng ký (kèm số tín chỉ, thứ, tiết, phòng, tuần học) lên lưới thời khóa biểu.
- **Soạn lịch thông minh & xếp lịch tự động:** Tìm mã môn trực tiếp trên MyBK, thêm các nhóm dự phòng theo thứ tự ưu tiên (`NV1`, `NV2`, ...), lọc **Tránh tiết 1**, **Tránh Thứ 7**, **Ưu tiên ít ngày học**, tự loại tổ hợp trùng tiết và hiển thị rõ tên môn trên TKB.
- **Đồng bộ Google Calendar 1-click:** Chọn màu riêng từng môn (11 bảng màu chuẩn của Google Calendar), đẩy trực tiếp lên lịch Google (ví dụ `SV262`), tự động dọn sự kiện MyBK cũ bị trùng, hỗ trợ tải file `.ics` dự phòng.
- **Treo máy canh slot tự động:**
  - Quét định kỳ với giãn cách ngẫu nhiên an toàn (`4–8 giây/lần`).
  - Tự động chuyển sang nhóm dự phòng không trùng lịch nếu `NV1` hết chỗ, hỗ trợ tự xác nhận kết quả (`xacNhanKetQuaDangKy.action`).
  - **Tự động hủy môn đã ĐK ngoài danh sách nguyện vọng** *(tùy chọn, mặc định tắt)* trước khi canh slot, có chế độ **Chạy thử (Dry-run)** để kiểm tra trước.
  - Tự phát hiện hết phiên CAS SSO để tạm dừng chờ bạn đăng nhập lại rồi tự chạy tiếp; hỗ trợ thông báo âm thanh & **Telegram Bot**.

---

## 2. Cấu trúc thư mục

```text
mybk-dkmh-tool/
├── .github/workflows/ci.yml   # GitHub Actions: tự động build & test Extension + Python CLI
├── .gitignore
├── LICENSE                    # Giấy phép MIT
├── README.md                  # Tài liệu chính hướng dẫn cài đặt & sử dụng
├── extension/                 # Extension Chrome & Firefox (MV3 - Khuyên dùng)
│   ├── build.py               # Build ra dist/chrome, dist/firefox, .zip, .xpi (Python chuẩn)
│   ├── README.md              # Hướng dẫn chi tiết riêng cho Extension & OAuth tự host
│   ├── src/                   # Mã nguồn MV3 (manifest.base.json, popup, content, background, app, lib/)
│   └── tests/                 # Unit tests bằng Node.js built-in test runner (extension.test.mjs)
└── cli/                       # Công cụ Python CLI & Web UI cục bộ (dự phòng / chạy server)
    ├── main.py                # CLI entry point (ui, plan, dots, inspect, watch)
    ├── web_ui.py              # Giao diện Web UI cục bộ (http://127.0.0.1:8765)
    ├── watcher.py             # Vòng lặp treo máy canh slot
    ├── planner.py             # Thuật toán xếp lịch & kiểm tra trùng tiết
    ├── mybk_client.py         # HTTP client & HTML/JSON parser cho MyBK
    ├── models.py              # Đọc/ghi cấu hình JSON
    ├── notifier.py            # Gửi cảnh báo Telegram
    ├── requirements.txt       # requests>=2.31.0
    ├── config/                # Mẫu cấu hình plan.example.json & settings.example.json
    ├── tests/                 # Unit tests Python (test_all.py)
    └── README.md              # Hướng dẫn sử dụng Python CLI & Web UI
```

---

## 3. Cài đặt nhanh (Extension Chrome & Firefox)

### Bước 0: Tải mã nguồn & build gói extension
Yêu cầu máy có **Python 3** (không cần cài thêm package npm hay pip cho extension):

```bash
git clone https://github.com/yosuga7/DKMH-MyBK.git
cd mybk-dkmh-tool
python3 extension/build.py
```

Lệnh trên sẽ tạo sẵn:
- Thư mục `extension/dist/chrome` (và gói nén `extension/dist/mybk-dkmh-chrome.zip`)
- Thư mục `extension/dist/firefox` (và gói nén `extension/dist/mybk-dkmh-firefox.xpi`)

*(Ngoài ra có thể tải trực tiếp artifact `mybk-dkmh-extension-packages` từ tab **Actions** trên GitHub sau mỗi lần build.)*

### Cài trên Chrome / Edge / Brave / Cốc Cốc
1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật công tắc **Developer mode (Chế độ dành cho nhà phát triển)** ở góc trên bên phải.
3. Bấm **Load unpacked (Tải tiện ích đã giải nén)** và chọn thư mục `extension/dist/chrome`.

### Cài trên Firefox
1. Mở `about:debugging#/runtime/this-firefox`.
2. Bấm **Load Temporary Add-on...** và chọn file `extension/dist/firefox/manifest.json`.
3. Khi mở bảng điều khiển lần đầu, nếu thấy banner nhắc cấp quyền, bấm **"Cấp quyền kết nối MyBK"** để Firefox cho phép extension đọc cookie phiên đăng nhập `mybk.hcmut.edu.vn`.

*(Xem thêm chi tiết đóng gói/phân phối trong [extension/README.md](extension/README.md).)*

---

## 4. Hướng dẫn sử dụng (4 bước)

1. **Đăng nhập MyBK bình thường:**
   Truy cập `https://mybk.hcmut.edu.vn/dkmh/dangKyMonHocForm.action` và đăng nhập tài khoản sinh viên của bạn. Mở extension từ biểu tượng trên thanh công cụ hoặc bấm nút nổi **⚡ Trợ lý ĐKMH** ở góc dưới bên phải trang MyBK.
2. **Tải đợt ĐK & Soạn lịch sẵn (Tab 1):**
   - Bấm **1. Tải Học kỳ & Đợt ĐK từ MyBK**, chọn đúng Học kỳ và Đợt ĐK.
   - Bấm **📥 Tải lớp đã ĐK vào lịch** để lấy các môn bạn đã đăng ký (hoặc dùng ô **Tìm trên MyBK** để thêm môn mới & các nhóm lớp dự phòng).
   - Chọn bộ lọc nếu muốn (**Tránh tiết 1**, **Tránh Thứ 7**, **Ưu tiên ít ngày học**) rồi bấm **Tự động xếp lịch** -> **Chốt phương án này làm NV1**.
3. **Đồng bộ Google Calendar (tùy chọn):**
   - Bấm **📅 Đồng bộ Google Calendar**.
   - Chọn **màu riêng cho từng môn** (11 màu Google Calendar), chọn ngày Thứ 2 của Tuần 1 và tên lịch (ví dụ `SV262`).
   - Bấm **🔑 Đăng nhập Google** -> **⚡ Tự động import vào Google Calendar** (hoặc dùng **📥 Tải file .ics (dự phòng)** nếu không muốn cấp quyền OAuth).
4. **Treo máy canh slot (Tab 2):**
   - Chọn tốc độ quét (*An toàn 4–8 giây/lần* khuyên dùng) và bật thông báo Telegram nếu cần.
   - Nếu bạn muốn **tự động hủy các môn đã ĐK trên MyBK không còn nằm trong danh sách nguyện vọng đang bật**, tick thêm **Tự động hủy môn đã ĐK ngoài danh sách nguyện vọng**. *(Khuyên chạy thử 1 lần với **Chạy thử (Dry-run)** để kiểm tra danh sách sẽ hủy/đăng ký trước khi chạy thật.)*
   - Bấm **▶ Bắt đầu canh slot**.

---

## 5. Phiên bản Python CLI & Web UI cục bộ

Nếu muốn chạy bằng terminal hoặc treo trên server/VPS với cookie thủ công, xem hướng dẫn chi tiết tại **[cli/README.md](cli/README.md)**.

---

## 6. Phát triển & Kiểm thử

Yêu cầu: Python 3.10+ và Node.js 20+ (chỉ cần Node.js khi chạy unit test JS).

```bash
# 1. Build lại Chrome & Firefox extension (tạo icon PNG + dist/ + zip/xpi)
python3 extension/build.py

# 2. Chạy toàn bộ unit test của Extension (14 tests, gồm kiểm tra MV3 CSP)
node --test extension/tests/extension.test.mjs

# 3. Cài dependencies và chạy unit test cho Python CLI
pip install -r cli/requirements.txt
python3 -m unittest discover -s cli/tests -v
```

---

## 7. Lưu ý an toàn, quyền riêng tư & miễn trừ trách nhiệm

- **Tốc độ quét an toàn:** Không chỉnh tốc độ quá nhanh dưới `3–4 giây/lần` để tránh làm quá tải hệ thống đăng ký môn học của trường hoặc bị khóa phiên.
- **Quyền riêng tư:** Toàn bộ cookie phiên MyBK, danh sách môn, cấu hình Telegram và Google OAuth access token chỉ được lưu cục bộ ngay trong trình duyệt của bạn (`chrome.storage.local` / `browser.storage.local`), **không gửi về bất kỳ máy chủ bên thứ ba nào**. Các request chỉ đi trực tiếp tới `mybk.hcmut.edu.vn`, `www.googleapis.com` (khi bạn đồng bộ Google Calendar) và `api.telegram.org` (khi bạn cấu hình bot Telegram).
- **Trách nhiệm sử dụng:** Công cụ được cung cấp theo giấy phép [MIT](LICENSE) nhằm hỗ trợ sinh viên chủ động soạn lịch và theo dõi slot; người dùng tự kiểm tra lại kết quả đăng ký chính thức trên MyBK trước khi hết hạn đợt đăng ký.
