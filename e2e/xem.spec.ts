import { expect, test } from '@playwright/test';

// anh Kha 02/12: "đang xem video mà muốn tham gia chơi luôn ngay chỗ đó" — ?xem=1
test('Xem rồi chơi: máy tự chơi, chạm là người xem cầm máy giữ nguyên trận, Trả máy thì máy chơi tiếp', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?xem=1&man=street_pho_ca_phe_t3');
  await page.waitForFunction(() => ((window as unknown as { __TD_SCENE__?: { engine?: { towers: unknown[] } } }).__TD_SCENE__?.engine?.towers.length ?? 0) >= 2, null, { timeout: 60000 });
  const towers = await page.evaluate(() => (window as unknown as { __TD_SCENE__: { engine: { towers: unknown[] } } }).__TD_SCENE__.engine.towers.length);
  await expect(page.getByTestId('watch-catch')).toBeVisible();
  await page.getByTestId('watch-catch').click({ position: { x: 200, y: 400 } });
  await expect(page.getByTestId('watch-back')).toBeVisible();
  await expect(page.getByTestId('watch-catch')).toBeHidden();
  const after = await page.evaluate(() => (window as unknown as { __TD_SCENE__: { engine: { towers: unknown[]; status: string } } }).__TD_SCENE__.engine);
  expect(after.towers.length).toBeGreaterThanOrEqual(towers);
  await expect(page.getByTestId('btn-call-wave')).toBeVisible();
  await page.getByTestId('watch-back').click();
  await expect(page.getByTestId('watch-catch')).toBeVisible();
});
