# Bàn giao: Phát hành & đóng gói app Gọn Phố (01/12/2026)

Tách từ phiên game "Gọn Phố" theo lời anh Kha (qua phiên Điều phối, 01/12).

**Phiên mới lo:**
- đưa game ra ngoài: chơi thử nội bộ, đóng gói app, bản quốc tế, giấy tờ, pháp lý;
- không sửa lối chơi, màn, phòng, độ khó (việc của phiên game).

## Đang ở đâu
- Repo `ltckha/giang-ho-ai`, nhánh `main`.
  - Phát hành web: đẩy nhánh `phat-hanh` → Cloudflare Pages `gon-pho` → https://gon-pho.pages.dev.
  - Chỉ đẩy khi anh Kha nhắn "phát hành".
- Lộ trình chung: `docs/LO_TRINH.md`. Trang lộ trình: https://claude.ai/artifact/BAgrGpqaNpLMbny9PdMgTv, phiên game giữ trang này.
- Tài liệu chính:
  - `docs/PHAT_HANH.md`: 3 giai đoạn phát hành, việc anh Kha chốt ngày 26/11, việc còn chờ.
  - `docs/QUOC_TE.md`: bản tiếng Anh "Little Shops of Dalat".
- Code liên quan:
  - `src/game/invite.ts`: mã mời. Kho chỉ lưu mã băm; mã thật anh Kha giữ, **không ghi mã thật vào kho**.
  - `src/game/region.ts`: cờ vùng Việt Nam (nhãn 00+, cảnh báo 180 phút).
  - `src/game/i18n.ts` + `src/i18n/en.json`: tiếng Anh.
  - `src/game/freshness.ts`: tự cập nhật bản mới.
  - `vite.config.ts`: service worker + `version.json`.
  - `public/manifest*.webmanifest`.

## Đã xong
- Giai đoạn 1 (nội bộ):
  - link web khoá bằng mã mời;
  - QR chìa khoá đồng bộ tiến độ (Cloudflare D1);
  - chế độ quay sạch;
  - cờ vùng VN.
- Bản quốc tế bước 1:
  - nút EN / VI;
  - dịch đủ khoảng 2.100 câu;
  - bản đồ và bảng "Slope Street" có bản tiếng Anh;
  - máy để giờ Việt Nam thì vẫn ra tiếng Việt.
- Game tự tải bản mới khi về màn chính, nên mã game và ảnh không lệch bản.

## Còn dở / chờ anh Kha
1. Mời 5–10 người thật chơi thử bằng mã mời, gom góp ý. Anh gửi mã.
2. Bản quốc tế bước 2: 3–5 người nước ngoài chơi thử.
3. Đóng gói app chơi thử nội bộ (TestFlight / Google Play Internal Testing). **Chờ anh nói "làm"** vì phải tải phần mềm và tạo tài khoản nhà phát triển.
4. Hỏi luật sư / Sở về Nghị định 147/2024:
   - web có mã mời có cần giấy phép không;
   - máy chủ lưu tiến độ có làm game bị xếp G2 không;
   - app quốc tế tắt vùng VN có được miễn không.
5. Giai đoạn 3: phát hành tại Việt Nam qua VNappmob (doanh nghiệp đứng tên giấy phép).
6. Nhãn tuổi khi lên cửa hàng: IARC trên Google Play, bảng hỏi riêng của Apple.
7. Thẻ chia sẻ mạng xã hội (`og:` trong `index.html`) vẫn tiếng Việt; làm thêm bản tiếng Anh khi có link quốc tế riêng.

## Luật làm việc (giữ nguyên)
- Không tải phần mềm / gói mới, không tạo tài khoản, không tốn tiền khi anh chưa nói "làm": soạn kế hoạch ngắn trước.
- Không đụng mật khẩu, số tài khoản, giấy tờ.
- Không gửi APK hay mã mời cho người lạ.
- Cùng repo với phiên game:
  - pull trước khi commit;
  - chỉ sửa phần đóng gói / phát hành / tài liệu phát hành;
  - đụng code lối chơi thì báo phiên game.
- Commit kèm dòng `Co-Authored-By` như các commit trước. Kiểm tra trước khi đẩy: `npx tsc --noEmit`, `npx vitest run`, `npm run build`, `npx playwright test --trace off` (xong thì `git checkout -- docs/screenshots`).

## Việc đầu tiên của phiên mới
1. Đọc `docs/PHAT_HANH.md`, `docs/QUOC_TE.md`, mục "Chặng 4" và "Chặng 8" trong `docs/LO_TRINH.md`.
2. Hỏi anh Kha 1 câu trắc nghiệm, có đề xuất, để chọn việc làm trước:
   - (a) gửi mã mời cho người chơi thử và làm mẫu phiếu góp ý (Đề xuất);
   - (b) soạn kế hoạch đóng gói app TestFlight / Google Play để anh duyệt;
   - (c) soạn bộ câu hỏi gửi luật sư về Nghị định 147/2024.
