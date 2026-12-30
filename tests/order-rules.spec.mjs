import { test, expect } from '@playwright/test';
const page_url = new URL('../index.html', import.meta.url).href;
const TIP = '外送需至少訂購半隻雞，雞湯筍絲可另外加購。';
const add = (page, key) => page.click(`[data-k="${key}"][data-d="1"]`);

// 這份測試檢查 GitHub Pages 上的示範頁
test.beforeEach(async ({ page }) => {
  await page.route(/^https?:/, r => r.abort()); // 測試不需要外部字型
  await page.goto(page_url);
});

async function fill(page, how) {
  await page.click(`[data-h="${how}"]`);
  if (how === 'ship') await page.fill('#address', '測試區測試路 100 號');
  else await page.click('[data-l="8:30"]');
  await page.fill('#name', '測試');
  await page.fill('#phone', '0900000000');
}
async function pay(page) {
  await page.click('#g1');
  await expect(page.locator('#v-check')).toBeVisible();
  await page.click('#g2');
  await page.fill('#last5', '12345');
  await page.check('#agree');
}

test('現場取貨只買雞湯筍絲可以下單', async ({ page }) => {
  await add(page, 'bamboo');
  await page.click('#next');
  await fill(page, 'pick');
  await expect(page.locator('#e-how')).toHaveText('');
  await pay(page);
  await expect(page.locator('#due')).toHaveText('60 元');
  await page.click('#g3');
  await expect(page.locator('#v-done')).toBeVisible();
});

test('外送只買雞湯筍絲不能進入下一步，並顯示提示', async ({ page }) => {
  await add(page, 'bamboo');
  await page.click('#next');
  await fill(page, 'ship');
  await expect(page.locator('#e-how')).toHaveText(TIP);
  await page.click('#g1');
  await expect(page.locator('#v-info')).toBeVisible();
  await expect(page.locator('#v-check')).toBeHidden();
});

test('外送半隻雞加購雞湯筍絲可以下單', async ({ page }) => {
  await add(page, 'corn-h');
  await add(page, 'bamboo');
  await page.click('#next');
  await fill(page, 'ship');
  await expect(page.locator('#e-how')).toHaveText('');
  await pay(page);
  await expect(page.locator('#due')).toHaveText('490 元');
  await page.click('#g3');
  await expect(page.locator('#v-done')).toBeVisible();
});

test('切換取貨方式會更新驗證結果，切回現場取貨可以繼續', async ({ page }) => {
  await add(page, 'bamboo');
  await page.click('#next');
  await fill(page, 'pick');
  await page.click('[data-h="ship"]');
  await expect(page.locator('#e-how')).toHaveText(TIP);
  await page.click('[data-h="pick"]');
  await expect(page.locator('#e-how')).toHaveText('');
  await page.click('#g1');
  await expect(page.locator('#v-check')).toBeVisible();
});

test('外送被擋後，回上一步加半隻雞就能繼續', async ({ page }) => {
  await add(page, 'bamboo');
  await page.click('#next');
  await fill(page, 'ship');
  await page.click('#g1');
  await page.click('#b1');
  await add(page, 'corn-h');
  await page.click('#next');
  await expect(page.locator('#e-how')).toHaveText('');
  await page.click('#g1');
  await expect(page.locator('#v-check')).toBeVisible();
});

test('在匯款頁繞過畫面改成外送，送出時仍會被擋下', async ({ page }) => {
  await add(page, 'bamboo');
  await page.click('#next');
  await fill(page, 'pick');
  await pay(page);
  await page.evaluate(() => document.querySelector('[data-h="ship"]').click());
  await page.click('#g3');
  await expect(page.locator('#v-done')).toBeHidden();
  await expect(page.locator('#v-info')).toBeVisible();
  await expect(page.locator('#e-how')).toHaveText(TIP);
});

test('竄改暫存資料直接跳到匯款頁，會被退回取貨資料', async ({ page }) => {
  await add(page, 'bamboo');
  await page.evaluate(() => {
    const k = 'binjiang-order-v1', s = JSON.parse(localStorage.getItem(k));
    localStorage.setItem(k, JSON.stringify({ ...s, v: 'pay', how: 'ship' }));
  });
  await page.reload();
  await expect(page.locator('#v-pay')).toBeHidden();
  await expect(page.locator('#e-how')).toHaveText(TIP);
});

test('示範頁：平日的鵝顯示價格，改選週末後可以選數量', async ({ page }) => {
  const goose = page.locator('.item', { hasText: '只有週六、週日賣' });
  for (const d of await page.locator('#days button:not([disabled])').all()) { await d.click(); if (await goose.count()) break; }
  await expect(goose).toContainText('1550');
  await goose.locator('[data-to]').first().click();
  await add(page, 'goose-h');
  await expect(page.locator('#amt')).toHaveText('775 元');
});
