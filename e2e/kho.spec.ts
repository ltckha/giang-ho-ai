import { expect, test } from '@playwright/test';

// anh Kha 30/11: đang chơi ★ Khó thắng xong thì nút "tiếp" mời màn ★ Khó kế tiếp, không mời màn thường
test('Thắng màn ★ Khó → nút tiếp là màn ★ Khó kế tiếp (đã 3 sao), không phải màn thường', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?bot=1');
  await page.evaluate(() => {
    localStorage.setItem(
      'giang_ho_ai_thu_thanh_save_v1',
      JSON.stringify({
        version: 1,
        unlockedStage: 3,
        starsByStage: { stage_1: 3, stage_2: 3, stage_3: 3 },
        bestLivesByStage: { stage_1: 20, stage_2: 20, stage_3: 20 },
        tutorialDone: true,
        updatedAt: Date.now(),
      }),
    );
  });
  await page.reload();
  await page.locator('.td-title-heading').waitFor();
  const back = page.getByTestId('btn-street-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId('street-tab-doc').click();
  await page.getByTestId('btn-hard-stage_1').click();
  await page.waitForFunction(() => (window as unknown as { __TD_SCENE__?: { engine?: unknown } }).__TD_SCENE__?.engine);
  await page.getByTestId('btn-call-wave').click();
  await page.getByTestId('btn-bot-toggle').click();
  await page.evaluate(() => {
    const s = (window as unknown as { __TD_SCENE__: { engine: { status: string; lives: number }; tickSimulation: (d: number) => void } }).__TD_SCENE__;
    let g = 0;
    while (s.engine.status === 'playing' && g < 40000) { s.engine.lives = Math.max(s.engine.lives, 20); s.tickSimulation(0.05); g++; }
  });
  await expect(page.getByTestId('td-result-modal')).toBeVisible();
  const next = page.getByTestId('btn-next-street-stage');
  await expect(next).toContainText('★');
  await expect(next).toContainText('Tiệm Bánh');
});
