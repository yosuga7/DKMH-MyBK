# MyBK ĐKMH Tool — Phiên bản Python CLI & Web UI cục bộ

> Nếu bạn dùng trình duyệt Chrome/Edge/Firefox thông thường và không muốn copy Cookie thủ công, hãy ưu tiên sử dụng bản **[Browser Extension](../extension/README.md)** ở thư mục `extension/`.

Phiên bản Python phù hợp khi muốn chạy trực tiếp từ terminal hoặc treo máy trên server/VPS.

---

## 1. Cài đặt

Yêu cầu Python 3.10+. Chạy các lệnh từ **thư mục gốc** của repo:

```bash
pip install -r cli/requirements.txt
```

---

## 2. Hướng dẫn sử dụng

### Bước 1: Soạn lịch trên Web UI cục bộ & kiểm tra tổ hợp
```bash
python3 cli/main.py ui
```
Mở trình duyệt tại `http://127.0.0.1:8765`:
1. Thêm các môn bạn muốn học và các nhóm lớp dự phòng.
2. Bấm **Tự động xếp lịch** để xem các phương án không trùng tiết.
3. Bấm **Lưu kế hoạch** để lưu vào `cli/config/plan.json`.

Hoặc kiểm tra nhanh phương án xếp lịch trực tiếp trên terminal:
```bash
python3 cli/main.py plan --top 5
```

### Bước 2: Lấy Cookie phiên đăng nhập MyBK
1. Đăng nhập vào `https://mybk.hcmut.edu.vn/dkmh/dangKyMonHocForm.action` trên trình duyệt.
2. Mở **DevTools (`F12`) -> tab Network -> chọn 1 request tới `mybk.hcmut.edu.vn` -> Request Headers -> copy giá trị dòng `Cookie:`**.
3. Tạo file `cli/config/session.local.json` (đã được `.gitignore`, không bị push lên GitHub):
   ```json
   {
     "cookie": "JSESSIONID=..."
   }
   ```
   *(Hoặc truyền qua biến môi trường: `export MYBK_COOKIE="JSESSIONID=..."`)*

### Bước 3: Tra cứu `dotDKId`, `monHocId` và `NLMHId`
1. Xem danh sách đợt đăng ký của một học kỳ (`hocKyId`):
   ```bash
   python3 cli/main.py dots --hoc-ky <hocKyId>
   ```
   Copy `cli/config/settings.example.json` thành `cli/config/settings.local.json` rồi điền `dot_dk_id` và `dot_dk_hoc_vien_id`.
2. Tra cứu mã lớp nội bộ (`monHocId`, `NLMHId`) của từng môn:
   ```bash
   python3 cli/main.py inspect --msmh CO2003
   ```
   *(Thêm `--save-html` nếu cần lưu HTML thô trả về từ MyBK vào `cli/debug_html/` để kiểm tra.)*

### Bước 4: Chạy thử (`--dry-run`) và treo máy thật
Luôn chạy thử trước 1 chu kỳ để kiểm tra cookie và danh sách môn:
```bash
python3 cli/main.py watch --dry-run --max-cycles 1
```

Khi mọi thứ ổn định, chạy treo máy canh slot:
```bash
python3 cli/main.py watch
```

---

## 3. Cấu hình Telegram thông báo (tùy chọn)

Trong `cli/config/settings.local.json`, điền thêm `telegram_bot_token` và `telegram_chat_id`:

```json
{
  "dot_dk_id": "123",
  "dot_dk_hoc_vien_id": "456",
  "min_interval_sec": 4.0,
  "max_interval_sec": 8.0,
  "auto_confirm": true,
  "telegram_bot_token": "123456:ABC...",
  "telegram_chat_id": "987654321"
}
```

Khi đang chạy mà phiên cookie bị hết hạn, bạn chỉ cần cập nhật cookie mới vào `cli/config/session.local.json` — watcher sẽ tự đọc lại và tiếp tục mà không cần khởi động lại tiến trình.

---

## 4. Chạy Unit Test

```bash
python3 -m unittest discover -s cli/tests -v
```
