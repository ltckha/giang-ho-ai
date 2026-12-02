import { expect, test } from '@playwright/test';

// anh Kha 02/12: trong màn chơi có nút cho máy chơi / chạm để chơi tiếp; màn có máy giúp không tính sao, không rơi đồ
test('Trong màn: 🤖 Máy chơi đặt món thay, chạm để lấy lại; thắng có máy giúp không tính sao, không rơi đồ', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    if (!localStorage.getItem('giang_ho_ai_thu_thanh_save_v1'))
      localStorage.setItem('giang_ho_ai_thu_thanh_save_v1', JSON.stringify({ version: 1, unlockedStage: 3, starsByStage: { stage_1: 3 }, bestLivesByStage: { stage_1: 20 }, tutorialDone: true, updatedAt: Date.now() }));
  });
  await page.goto('/');
  await page.locator('.td-title-heading').waitFor();
  const back = page.getByTestId('btn-street-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId('street-tab-doc').click();
  await page.getByTestId('btn-start-stage-2').click();
  type W = { __TD_SCENE__: { engine: { towers: unknown[]; status: string; lives: number }; tickSimulation: (d: number) => void } };
  await page.waitForFunction(() => (window as unknown as Partial<W>).__TD_SCENE__?.engine);
  await page.getByTestId('btn-assist').click();
  await expect(page.getByTestId('assist-catch')).toBeVisible();
  await page.waitForFunction(() => (window as unknown as W).__TD_SCENE__.engine.towers.length >= 1, null, { timeout: 30000 });
  await page.getByTestId('assist-catch').click({ position: { x: 200, y: 400 } });
  await expect(page.getByTestId('btn-assist')).toBeVisible();
  await page.evaluate(() => {
    const s = (window as unknown as W).__TD_SCENE__;
    let g = 0;
    while (s.engine.status === 'playing' && g < 40000) { s.engine.lives = Math.max(s.engine.lives, 15); s.tickSimulation(0.05); g++; }
  });
  await expect(page.getByTestId('td-result-modal')).toContainText('Máy có chơi giúp');
  await expect(page.getByTestId('td-result-drops')).toHaveCount(0);
  const stars = await page.evaluate(() => JSON.parse(localStorage.getItem('giang_ho_ai_thu_thanh_save_v1')!).starsByStage.stage_2 ?? 0);
  expect(stars).toBe(0);
});
