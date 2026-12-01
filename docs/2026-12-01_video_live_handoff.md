# Bàn giao: Video kênh Gọn & LIVE TikTok cho game Gọn Phố (01/12/2026)

Tách từ phiên game "Gọn Phố" theo lời anh Kha (qua phiên Điều phối, 01/12).

**Phiên mới lo:**
- quay clip máy tự chơi cho kênh @gon.simpli;
- chế độ LIVE TikTok;
- công cụ đọc tim, quà, bình luận;
- không sửa màn, phòng, độ khó (việc của phiên game).

## Đang ở đâu
- Repo `ltckha/giang-ho-ai`, nhánh `main`. Game: https://gon-pho.pages.dev. Phát hành web chỉ khi anh Kha nhắn "phát hành" (đẩy nhánh `phat-hanh`).
- Tài liệu: `docs/VIDEO_QUY_CHUAN.md`, quy chuẩn quay & vận hành video anh Kha gửi ngày 26/11.
  - Không gắn link tải công khai.
  - Khung hình có logo Gọn + @gon.simpli, không ghi tên game.
  - Nhạc game tự soạn trong code, giữ được khi quay.
- Công cụ:
  - `tools/record_gameplay.cjs`: quay clip dọc 9:16 máy tự chơi. Chạy `npm run build && node tools/record_gameplay.cjs <giây> <thư mục> <mã màn>`.
  - Link quay sạch: `?quay=<mã màn>`, thêm `&nhac=0` để tắt nhạc game.
- Code LIVE:
  - `src/game/liveMode.ts`: vào bằng `?live=1`. Sự kiện khán giả `window.gonPhoLive.push(...)` hoặc `?ws=ws://localhost:8787`.
  - `src/core/liveBot.ts`: máy tự chơi.
  - Chế độ quay / LIVE luôn chạy tiếng Việt, bỏ qua mã mời.
- Ảnh bìa mẫu: `docs/marketing/`.

## Đã xong
- Quay được cả 62 màn, máy tự chơi thắng 62/62.
- Chế độ quay sạch có logo Gọn + @gon.simpli.
- Chế độ LIVE:
  - máy tự chơi nối màn;
  - tim / quà giúp tiệm;
  - bảng người xem;
  - nút Máy / Người;
  - nút khán giả THỬ.

## Còn dở / chờ anh Kha
1. ~~Clip có tiếng trong game~~ — xong 01/12: `node tools/record_gameplay.cjs <giây quay> <thư mục> <mã màn> --cao-trao=40` ra clip 40 giây có tiếng, 3 giây đầu là lúc cao trào (máy tự chấm: diệt nhiều quái, trùm trên sân, thắng màn). Màn trùm phố cần quay ~230 giây để trùm kịp ra sân; màn tiệm ~120 giây.
2. Anh Kha quay, duyệt và đăng clip lên @gon.simpli theo quy chuẩn.
3. Hướng dẫn gắn game vào LIVE Studio / OBS (Claude làm).
4. Bộ đọc tim, quà, bình luận thật chạy trên máy Mac của anh. **Chờ kênh ổn và anh nói "làm"**, vì phải cài phần mềm.
5. Anh Kha xem kênh đã đủ điều kiện LIVE chưa (có mục LIVE khi bấm ＋).

## Luật làm việc (giữ nguyên)
- Không làm:
  - vượt captcha LIVE Studio;
  - LIVE nhiều tài khoản cùng lúc;
  - proxy, nuôi tài khoản;
  - vòng quay / rút thăm may mắn.
- TikTok cắt LIVE khi không có người, màn hình lặp lại. Máy chỉ là lớp phụ, luôn có người thật lúc LIVE.
- Không đưa khoá, mật khẩu, token tài khoản vào repo hay cho công cụ khác. Không gửi mã mời / APK cho người lạ trong bình luận.
- Không cài phần mềm / gói mới khi anh chưa nói "làm".
- Cùng repo với phiên game:
  - pull trước khi commit;
  - chỉ sửa `liveMode.ts`, `liveBot.ts`, `tools/record_gameplay.cjs`, tài liệu video;
  - đụng lối chơi thì báo phiên game.
- Commit kèm dòng `Co-Authored-By` như các commit trước. Kiểm tra trước khi đẩy: `npx tsc --noEmit`, `npx vitest run`, `npm run build`, `npx playwright test --trace off` (xong thì `git checkout -- docs/screenshots`).

## Việc đầu tiên của phiên mới
1. Đọc `docs/VIDEO_QUY_CHUAN.md` và mục "Chặng 5", "Chặng 6" trong `docs/LO_TRINH.md`.
2. Quay 3 clip thử 30–45 giây có tiếng game, theo công thức "3 giây đầu cao trào", ở 3 màn khác nhau (1 màn trùm phố).
3. Gửi anh Kha xem kèm 3 câu hỏi kéo bình luận, hỏi anh chọn clip đăng trước.
