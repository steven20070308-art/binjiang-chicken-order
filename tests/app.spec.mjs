import { test, expect } from '@playwright/test';
const BOSS = 'boss-test-password', origin = 'http://localhost:8799', TERMS = '2026-12-30';
let ip = 1;
const H = () => ({ origin, 'cf-connecting-ip': '10.0.0.' + ip++ });
const post = (r, path, data) => r.post(path, { data, headers: H() });
const days = async r => (await (await r.get('/api/config')).json()).days;
const cart = async (r, x = {}) => ({ q: { 'corn-h': 1 }, how: 'pick', day: (await days(r)).find(d => !d.x).y, slot: '8:30', address: '', name: '測試客人', phone: '0900-000-000', tags: [], note: '', ...x });
const place = async (r, x, y = {}) => { const c = await post(r, '/api/checkout', await cart(r, x)); expect(c.status(), await c.text()).toBe(200); const q = await c.json(); const o = await post(r, '/api/orders', { token: q.token, last5: '04417', agree: true, terms: TERMS, ...y }); return { q, o, j: await o.json() }; };
const login = async r => expect((await post(r, '/api/login', { password: BOSS })).status()).toBe(200);
const state = async r => (await r.get('/api/admin/state')).json();
const store = async (r, f) => { const s = await state(r), n = structuredClone(s.store); f(n); const x = await r.put('/api/admin/store', { data: { ...n, ver: s.ver }, headers: H() }); expect(x.status(), await x.text()).toBe(200); };
const act = (r, no, a) => r.patch('/api/admin/orders/' + no, { data: { act: a }, headers: H() });

test.beforeAll(async ({ playwright }) => {
  const r = await playwright.request.newContext({ baseURL: origin }), c = await post(r, '/api/checkout', await cart(r));
  expect(c.status()).toBe(409); // 沒設定收款帳號前不能下單
  await login(r);
  const x = await r.put('/api/admin/shop', { data: { bank: '測試銀行', code: '000', acct: '0000000000000', contact: '測試 LINE', open: true, password: BOSS }, headers: H() });
  expect(x.status(), await x.text()).toBe(200); await r.dispose();
});

test('未登入者看不到也改不了店家資料', async ({ request, page }) => {
  const { j } = await place(request, { name: '機密姓名' });
  for (const p of ['/api/admin/state', '/api/admin/shot/' + j.no]) expect((await request.get(p)).status()).toBe(401);
  expect((await act(request, j.no, 'pay')).status()).toBe(401);
  for (const p of ['store', 'shop', 'photo/corn']) expect((await request.put('/api/admin/' + p, { data: {}, headers: H() })).status()).toBe(401);
  expect((await request.get('/api/admin/state', { headers: { cookie: '__Host-shop=' + 'a'.repeat(64) } })).status()).toBe(401);
  await page.goto('/shop/'); await expect(page.locator('#login')).toBeVisible(); await expect(page.locator('#app')).toBeHidden();
  expect(await page.content()).not.toContain('機密姓名');
});
test('密碼錯誤不能登入，連續嘗試會被擋；登出後失效', async ({ request }) => {
  const h = { origin, 'cf-connecting-ip': '10.9.9.9' }, s = [];
  for (let i = 0; i < 9; i++) s.push((await request.post('/api/login', { data: { password: 'wrong-password' }, headers: h })).status());
  expect(s.slice(0, 8)).toEqual(Array(8).fill(401)); expect(s[8]).toBe(429);
  await login(request); expect((await request.get('/api/admin/state')).status()).toBe(200);
  await post(request, '/api/admin/logout', {}); expect((await request.get('/api/admin/state')).status()).toBe(401);
});
test('別的網站不能代替店家送出操作', async ({ request }) => {
  const { j } = await place(request); await login(request);
  expect((await request.patch('/api/admin/orders/' + j.no, { data: { act: 'pay' }, headers: { origin: 'https://evil.example' } })).status()).toBe(403);
});
test('鵝：平日不能訂，週末可以；直接呼叫 API 也擋', async ({ request }) => {
  const d = (await days(request)).filter(d => !d.x), off = d.find(d => !d.on.includes('goose')), on = d.find(d => d.on.includes('goose'));
  const a = await post(request, '/api/checkout', await cart(request, { q: { 'goose-h': 1 }, day: off.y })); expect(a.status()).toBe(409); expect((await a.json()).error).toContain('不賣鵝');
  expect((await post(request, '/api/checkout', await cart(request, { q: { 'goose-h': 1 }, day: on.y }))).status()).toBe(200);
});
test('外送：運費、總額、4 公里界線、地址找不到、地圖故障', async ({ request }) => {
  const go = async (m, q = { 'corn-h': 1, bamboo: 1 }) => { const c = await post(request, '/api/checkout', await cart(request, { how: 'ship', q, address: `測試市測試路 ${m}` })); return { s: c.status(), ...(await c.json()) }; };
  for (const [m, fee] of [[2000, 80], [3000, 90], [4000, 100]]) expect(await go(m + '公尺')).toMatchObject({ s: 200, sub: 410, fee, total: 410 + fee });
  const far = await go('4001公尺'); expect(far.s).toBe(409); expect(far.error).toContain('超過 4 公里'); expect(far.error).toContain('測試 LINE'); expect(far.token).toBeUndefined();
  expect(await go('只有路名')).toMatchObject({ s: 400, field: 'address' }); expect((await go('地圖故障')).s).toBe(503);
  expect(await go('1000公尺', { bamboo: 1 })).toMatchObject({ s: 400, error: '外送需至少訂購半隻雞，雞湯筍絲可另外加購。' });
});
test('前端竄改價格、數量、日期都無效', async ({ request }) => {
  const c = await post(request, '/api/checkout', { ...await cart(request), total: 1, fee: 0, sub: 1 }); expect((await c.json()).total).toBe(350);
  for (const q of [{ 'corn-h': -1 }, { 'corn-h': 1.5 }, { 'corn-h': 999 }, { nope: 1 }, {}]) expect((await post(request, '/api/checkout', await cart(request, { q }))).status()).toBe(400);
  expect((await post(request, '/api/checkout', await cart(request, { day: '2020-01-01' }))).status()).toBe(400);
});
test('連續送出兩次只有一筆訂單', async ({ request }) => {
  const q = await (await post(request, '/api/checkout', await cart(request))).json(), b = { token: q.token, last5: '11111', agree: true, terms: TERMS };
  const [x, y] = await Promise.all([post(request, '/api/orders', b), post(request, '/api/orders', b)]); expect([x.status(), y.status()]).toEqual([200, 200]);
  const n = [(await x.json()).no, (await y.json()).no]; expect(n[0]).toBe(n[1]);
  await login(request); expect((await state(request)).orders.filter(o => o.no === n[0])).toHaveLength(1);
});
test('付款期間改價或停賣：照收原價並標記給店家', async ({ request }) => {
  const q = await (await post(request, '/api/checkout', await cart(request))).json(); await login(request);
  await store(request, s => { s.P[0].h = 360; });
  const o = await (await post(request, '/api/orders', { token: q.token, last5: '22222', agree: true, terms: TERMS })).json(); expect(o.total).toBe(350);
  expect((await state(request)).orders.find(x => x.no === o.no).attn).toContain('價格已調整'); await store(request, s => { s.P[0].h = 350; });
});
test('收款、備貨、取貨會保存；跳步或重複操作會被拒絕', async ({ request }) => {
  const { j } = await place(request); await login(request); const get = async () => (await state(request)).orders.find(o => o.no === j.no);
  expect(await get()).toMatchObject({ paid: false, last5: '04417' }); expect((await act(request, j.no, 'pack')).status()).toBe(409);
  expect((await act(request, j.no, 'pay')).status()).toBe(200); expect((await act(request, j.no, 'pay')).status()).toBe(409);
  await act(request, j.no, 'pack'); await act(request, j.no, 'done'); expect(await get()).toMatchObject({ paid: true, s: 2 });
  const l = await (await post(request, '/api/lookup', { no: j.no, phone: '0900000000' })).json(); expect(l.status).toBe('已完成'); expect(JSON.stringify(l)).not.toContain('測試客人');
  expect((await post(request, '/api/lookup', { no: j.no, phone: '0900000001' })).status()).toBe(404);
});
test('改收款帳號要再輸入密碼', async ({ request }) => {
  await login(request); expect((await request.put('/api/admin/shop', { data: { bank: 'x', code: '999', acct: '9999999999999', open: true, password: 'nope-nope-nope' }, headers: H() })).status()).toBe(401);
  expect((await state(request)).shop.code).toBe('000');
});

test('畫面：平日的鵝有價格，按日期按鈕就能選數量', async ({ page, request }) => {
  await page.goto('/'); const off = (await days(request)).find(d => !d.x && !d.on.includes('goose'));
  await page.click(`[data-y="${off.y}"]`); const g = page.locator('[data-p="goose"]');
  await expect(g).toContainText('775'); await expect(g).toContainText('只有週六、週日賣'); await expect(g.locator('.q')).toHaveCount(0);
  await g.locator('[data-to]').first().click(); await g.locator('[data-k="goose-h"][data-d="1"]').click(); await expect(page.locator('#amt')).toHaveText('775 元');
});
test('畫面：客人外送下單 → 店家看到同一筆、金額一致 → 操作後重新整理還在', async ({ page, browser }) => {
  await page.goto('/'); await page.click('[data-k="corn-h"][data-d="1"]'); await page.click('[data-k="bamboo"][data-d="1"]'); await page.click('#next');
  await page.click('[data-h="ship"]'); await page.fill('#address', '測試市測試路 4500公尺'); await page.fill('#name', '<b>畫面測試'); await page.fill('#phone', '0900000000');
  await page.click('#g1'); await expect(page.locator('#e-address')).toContainText('超過 4 公里');
  await page.fill('#address', '測試市測試路 2500公尺'); await page.click('#g1'); await expect(page.locator('#s-check')).toContainText('500 元'); await page.click('#g2');
  await expect(page.locator('#due')).toHaveText('500 元'); await expect(page.locator('#acct')).toHaveText('0000000000000');
  await page.fill('#last5', '55555'); await page.reload(); await expect(page.locator('#last5')).toHaveValue('55555');
  await page.setInputFiles('#file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') });
  await page.check('#agree'); await page.click('#g3'); await expect(page.locator('#v-done')).toBeVisible(); const no = await page.locator('#no').textContent();
  const ctx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Taipei' }), s = await ctx.newPage(), errs = []; s.on('pageerror', e => errs.push(String(e)));
  await s.goto('/shop/'); await s.fill('#pw', BOSS); await s.click('#login button'); const card = s.locator('#list article', { hasText: no });
  await expect(card).toContainText('運費 90 元'); await expect(card).toContainText('合計 500 元'); await expect(card).toContainText('<b>畫面測試'); await expect(card).toContainText('約 2.5 公里');
  await s.click('#t-r'); await expect(s.locator('.rec', { hasText: no }).locator('a')).toHaveText('看截圖'); await s.click('#t-o');
  await card.getByText('確認收款').click(); await expect(card).toContainText('待備貨'); await card.getByText('備貨完成').click(); await expect(card).toContainText('待取貨');
  await s.reload(); await expect(card).toContainText('待取貨');
  await page.click('#n-find'); await page.fill('#fno', no); await page.fill('#fph', '0900000000'); await page.click('#g4'); await expect(page.locator('#s-find')).toContainText('已備好');
  expect(errs).toEqual([]); await ctx.close();
});
test('畫面：店家改價、停賣、填說明、換照片，客人頁跟著變', async ({ page, browser }) => {
  await page.goto('/shop/'); await page.fill('#pw', BOSS); await page.click('#login button'); await page.click('#t-m');
  await page.fill('#p-luhua-h', '460'); await page.click('#ps'); await page.fill('[data-g="portion"][data-p="luhua"]', '測試份量'); await page.locator('[data-g="portion"][data-p="luhua"]').blur();
  await page.locator('#md button').nth(1).click(); await page.click('[data-s="silkie"]'); await page.waitForTimeout(500);
  await page.setInputFiles('[data-f="luhua"]', { name: 'a.png', mimeType: 'image/png', buffer: await page.screenshot() }); await expect(page.locator('.im img').first()).toBeVisible();
  await page.reload(); await page.click('#t-m'); await expect(page.locator('#p-luhua-h')).toHaveValue('460');
  const c = await browser.newPage({ baseURL: origin }); await c.goto('/'); const l = c.locator('[data-p="luhua"]'); await expect(l).toContainText('460'); await expect(l).toContainText('測試份量'); await expect(l.locator('img')).toBeVisible();
  expect(await l.locator('img').evaluate(i => i.decode().then(() => i.naturalWidth))).toBeGreaterThan(100); await c.close();
});
