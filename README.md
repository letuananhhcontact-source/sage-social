# Sage Social

Ứng dụng desktop đa tài khoản mạng xã hội giao diện **Liquid Glass** dành cho Windows — quản lý đồng thời nhiều tài khoản **Zalo (Zalo PC App chính chủ `Zalo.exe`), Facebook, Instagram, LinkedIn, Telegram, WhatsApp, LINE Official Account, X, TikTok, Threads, Discord** và bất kỳ trang web nào khác trong một cửa sổ duy nhất mà **không cần Sandboxie**.

---

## Tính năng nổi bật

### 1. Đa tài khoản cách ly 100% — không cần Sandboxie
- **Zalo PC chính chủ (`Zalo.exe`)**: Khởi chạy từng phiên bản Zalo PC độc lập với thư mục dữ liệu cô lập hoàn toàn, nhúng trực tiếp vào giao diện **Sage Social** bằng lõi **Rust N-API + Win32** (`sage-native`), không xung đột với Zalo cá nhân trên máy và hỗ trợ dự phòng Zalo Web / Zalo OA.
- **WhatsApp, Telegram và LINE cũng là ứng dụng thật**: Sage mở đúng app đã cài trên máy và đặt cửa sổ của nó vào khung (`desktopAppManager.ts`). Telegram mở được nhiều tài khoản, mỗi tài khoản một thư mục riêng. WhatsApp và LINE mỗi máy chỉ đăng nhập được một tài khoản, số thứ hai dùng bản web. Dữ liệu do chính app giữ trên máy này, không đồng bộ lên ổ Network.
- **Các nền tảng dạng web** (Facebook, Instagram, TikTok, X, Threads, LinkedIn, Discord, trang tự thêm): Mỗi tài khoản chạy trên phân vùng Chromium độc lập (`session.fromPath`) kèm `WebContentsView` riêng biệt — tách biệt hoàn toàn Cookies, LocalStorage, IndexedDB, Service Worker và Cache.
- **Ảnh đại diện tự động**: thanh bên dùng đúng ảnh của người đang đăng nhập, lấy từ trang đã mở hoặc từ dữ liệu Zalo PC trên máy (`avatarService.ts`). Không chắc là ảnh của chính tài khoản thì giữ chữ cái đầu tên. Ứng dụng WhatsApp, Telegram và LINE không cho đọc ảnh, nên có nút chọn ảnh trong cấu hình tài khoản; WhatsApp từng đăng nhập bản web trong Sage thì dùng lại ảnh của phiên đó.
- Tùy chọn **Proxy riêng cho từng tài khoản** (`HTTP` / `SOCKS5`) giúp tách IP linh hoạt.

### 2. Chọn ổ đĩa lưu dữ liệu linh hoạt (Ổ C / Ổ D / Tùy chỉnh) & Tùy chọn Ổ đĩa Network
- **Thiết lập lần đầu trực quan**: Khi mở **Sage Social** lần đầu tiên, ứng dụng tự động quét dung lượng trống của **ổ C:** và **ổ D:** (cùng các ổ cục bộ khác) để bạn chọn nơi lưu dữ liệu tài khoản & lịch sử chat (khuyên dùng ổ D: nếu có để giữ nhẹ ổ C:).
- **Đổi vị trí lưu bất cứ lúc nào trong Cài đặt**: Vào **Cài đặt → Lưu trữ & Network** để chuyển dữ liệu giữa ổ C:, ổ D: hoặc thư mục tùy chỉnh bất kỳ — có tùy chọn tự động sao chép toàn bộ tài khoản & lịch sử chat hiện có sang vị trí mới.
- **Ổ đĩa Network Vault (Tùy chọn — Mặc định TẮT)**: Dành cho văn phòng hoặc người dùng có ổ mạng LAN / NAS (`Z:\` hoặc `\\server\share`). Khi bật trong Cài đặt, ứng dụng kích hoạt đồng bộ gia tăng đa luồng bằng **Rust (`rayon`)**, xoay vòng bản sao lưu Snapshot, mã hóa Cookie di động AES-256-GCM và tự lưu file tải về theo tháng lên ổ mạng.

### 3. Đầy đủ chức năng gốc của các nền tảng
- **Thông báo của mọi tài khoản**: tài khoản nào cũng chạy nền (tắt được trong cấu hình tài khoản), và tin nhắn hay cuộc gọi mới hiện thành thông báo Windows có tên và ảnh đại diện của đúng tài khoản nhận, bên dưới là ảnh, tên người gửi và nội dung, kể cả khi mở nhiều Zalo cùng lúc (`accountNotifier.ts`, `appAlerts.ts`, `webAlerts.ts`). Thông báo gốc của Zalo, WhatsApp và Telegram được thay bằng thông báo này; bấm vào là mở đúng tài khoản. Khi Windows bật Không làm phiền, app tự vẽ thông báo ở góc màn hình (`alertPopups.ts`, tắt được trong Cài đặt). Có nút thử trong Cài đặt, mục Chung.
- Chống đăng xuất Zalo (khóa vân tay Chrome chuẩn, cấp quyền `persistent-storage`, chạy nền không ngủ đông & thu nhỏ xuống System Tray).
- Đầy đủ gọi thoại/video WebRTC, chia sẻ màn hình có bộ chọn cửa sổ/màn hình kèm âm thanh hệ thống, xem video/Stories/Reels mượt mà, tải lên/tải xuống tệp, thông báo badge chưa đọc theo thời gian thực, tìm kiếm trong trang (`Ctrl+F`), zoom (`Ctrl +/-/0`), menu chuột phải tiếng Việt.
- **Đăng nhập bằng Google**: Google không cho đăng nhập trong app nhúng trình duyệt, nên Sage mở một cửa sổ Chrome hoặc Edge riêng để bạn đăng nhập, rồi chỉ lấy phiên của trang đó về tài khoản và xóa cửa sổ tạm (`browserSignIn.ts`). Có thể mở tay trong cấu hình tài khoản khi trang báo lỗi đăng nhập kiểu khác.
- Bộ định tuyến Popup thông minh: OAuth, 2FA và cuộc gọi Messenger/Zalo mở trong cửa sổ con dùng chung phiên tài khoản; liên kết ngoài mở bằng trình duyệt mặc định.

### 4. Giao diện Liquid Glass (Tối & Sáng) + Lõi Hybrid Rust N-API
- Thiết kế **Liquid Glass** kết hợp nền **Windows 11 Mica Alt** với 2 chủ đề **Tối (Obsidian Aurora)** và **Sáng (Crystal Frost)**.
- Hiệu ứng di chuyển giọt kính liên tục (**Continuous Liquid Lens**) trượt vật lý theo lò xo giữa các nút nền tảng, tab tài khoản và tab cài đặt.
- Lõi **Rust N-API** (`native/sage-native`) xử lý Win32 nhúng cửa sổ Zalo mượt mà không giật khung hình và đồng bộ dữ liệu đa luồng hiệu năng cao.

---

## Yêu cầu hệ thống

- **Hệ điều hành**: Windows 10 / Windows 11 (x64)
- **Node.js**: v20 trở lên (khi chạy từ mã nguồn)
- **Zalo PC** *(tùy chọn)*: Cài sẵn Zalo PC nếu muốn dùng chế độ **Zalo PC App (Chính chủ)**; nếu chưa cài vẫn dùng được **Zalo Web** ngay lập tức.
- **WhatsApp, Telegram Desktop, LINE** *(tùy chọn)*: Cài app nào thì dùng được dạng ứng dụng của app đó; chưa cài thì Sage đưa sẵn liên kết tới trang tải chính thức.
- **Visual Studio Build Tools** *(tùy chọn)*: Chỉ cần khi sửa `native/app-host`, biên dịch lại bằng `npm run build:app-host`.
- **Rust toolchain** *(tùy chọn)*: Bản dựng sẵn `native/bin/sage_native.win32-x64-msvc.node` đã đi kèm trong repo. Chỉ cần cài Rust nếu bạn muốn chỉnh sửa và biên dịch lại mã nguồn Rust trong `native/sage-native`.

---

## Cài đặt & Chạy từ mã nguồn

```bash
git clone https://github.com/letuananhhcontact-source/sage-social.git
cd sage-social
npm install
npm run dev
```

## Kiểm thử & Đóng gói bộ cài Windows (.exe)

```bash
# Kiểm tra kiểu TypeScript
npm run typecheck

# Chạy toàn bộ unit test (Storage Bootstrap, AppStore, Network Vault, Zalo Guard, Rust N-API, Win32 Frame)
npm test

# Biên dịch lại lõi Rust N-API (chỉ cần khi sửa code trong native/sage-native)
npm run build:rust

# Build production
npm run build

# Đóng gói bộ cài Windows (.exe NSIS Setup & Portable)
npm run dist:win
```

Bộ cài sau khi đóng gói sẽ nằm trong thư mục `dist/`:
- `Sage-Social-Setup-1.0.0-x64.exe` (Trình cài đặt NSIS)
- `Sage-Social-Portable-1.0.0-x64.exe` (Bản Portable chạy ngay)

---

## Phím tắt nhanh

| Phím tắt | Chức năng |
| --- | --- |
| `Ctrl + 1..9` | Chuyển nhanh giữa các nền tảng đang có tài khoản, theo thứ tự trên thanh bên |
| `Ctrl + Tab` | Chuyển qua lại các tài khoản trong nền tảng hiện tại |
| `Ctrl + N` | Thêm tài khoản mới |
| `Ctrl + F` | Tìm kiếm trong trang hiện tại |
| `Ctrl + R` | Tải lại trang hiện tại |
| `Ctrl + + / - / 0` | Phóng to / Thu nhỏ / Đặt lại kích thước |
| `Ctrl + ,` | Mở Cài đặt |

## Giấy phép

MIT License
