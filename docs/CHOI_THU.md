# Chơi thử nội bộ: tin mời & phiếu góp ý (01/12/2026)

Dùng cho Chặng 4 (5–10 người Việt) và bản quốc tế bước 2 (3–5 người nước ngoài).
Anh Kha tự gửi tin, tự điền mã mời. **Không ghi mã thật vào kho.**

Cách gửi gọn nhất: dán tin mời vào Zalo / Messenger, người chơi trả lời ngay trong khung chat đó (gõ hoặc gửi tin nhắn thoại đều được). Không cần mở thêm trang biểu mẫu nào.

## 1. Tin mời (tiếng Việt), dán nguyên văn, thay `<MÃ>`

> Chào bạn, mình đang làm game nhỏ tên **Gọn Phố**: dọn tiệm, giữ phố Đà Lạt, chơi ngay trên điện thoại, không cần tải.
> Game đang chơi thử nội bộ, chưa công khai, nhờ bạn đừng chia sẻ link giúp mình nha.
>
> 👉 Bấm: https://gon-pho.pages.dev/#moi=<MÃ>
> (Nếu nó hỏi mã thì nhập: <MÃ>)
>
> Chơi khoảng 15–20 phút, rồi trả lời giúp mình 6 câu ngắn bên dưới ngay trong tin nhắn này (gõ hay gửi tin thoại đều được). Cảm ơn bạn nhiều!

## 2. Phiếu góp ý: 6 câu (gửi tiếp ngay sau tin mời)

> 1. Bạn chơi bằng máy gì? (iPhone / Android, tên máy nếu nhớ)
> 2. Bạn chơi tới đâu, khoảng bao lâu thì dừng? Vì sao dừng?
> 3. Lúc nào bạn thấy **bí, không hiểu phải làm gì**? (kể 1 chỗ là đủ)
> 4. Có chỗ nào **lỗi, đứng hình, chữ che nhau** không? Có chụp màn hình thì gửi mình luôn.
> 5. Bạn **thích nhất** cái gì trong game?
> 6. Chấm 1–10: bạn có muốn chơi tiếp ngày mai không?

## 3. Bản tiếng Anh (cho bước 2, người nước ngoài)

> Hi! I'm making a small game called **Little Shops of Dalat**: tidy little shops and protect real streets of Dalat, Vietnam. It runs in your phone browser, no install.
> It's a private test, not public yet, so please don't share the link.
>
> 👉 Tap: https://gon-pho.pages.dev/?lang=en#moi=<CODE>
> (If it asks for a code, enter: <CODE>)
>
> Play for about 15–20 minutes, then reply to these 6 quick questions right here (text or voice message is fine). Thank you!
>
> 1. What phone did you play on? (iPhone / Android, model if you know)
> 2. How far did you get, and how long did you play? Why did you stop?
> 3. When did you feel **stuck or confused** about what to do? (one moment is enough)
> 4. Any **bugs, freezes or overlapping text**? Screenshots welcome.
> 5. What did you **like most**?
> 6. From 1–10: how much would you want to play again tomorrow?

Câu 3 của bản tiếng Anh nên hỏi thêm nếu họ trả lời: "có chữ nào đọc khó hiểu / dịch lạ không?".

## 4. Gom góp ý

Anh chuyển tiếp (forward) hoặc chụp màn hình câu trả lời gửi Claude. Claude ghi vào bảng dưới (không ghi tên thật, chỉ ghi "Người 1, 2…") và tách:
- lỗi → báo phiên game sửa;
- chỗ bí → gợi ý cho Chặng 3 (gọn giao diện người mới);
- dịch lạ → sửa `src/i18n/en.json`.

| # | Ngày | Máy | Chơi tới / bao lâu | Chỗ bí | Lỗi | Thích nhất | Điểm 1–10 |
|---|------|-----|--------------------|--------|-----|------------|-----------|
|   |      |     |                    |        |     |            |           |

## Ghi chú
- Kho hiện có sẵn 3 mã mời (lưu dạng băm trong `src/game/invite.ts`); 1 mã dùng chung cho nhiều người được. Cần thêm mã riêng cho từng nhóm thì anh đặt mã mới, nhắn Claude để thêm mã băm.
- Người chơi đã nhập mã 1 lần thì lần sau vào thẳng, không hỏi lại.
