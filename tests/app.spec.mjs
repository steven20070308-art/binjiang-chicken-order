import { test, expect } from '@playwright/test';
import { transform } from 'esbuild';
const BOSS = 'boss-test-password', origin = 'http://localhost:8799', TERMS = '2027-01-01';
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
  expect(await go('1000公尺', { bamboo: 1 })).toMatchObject({ s: 400, error: '外送需至少訂購半隻雞，其他品項可另外加購。' });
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

test('店員：可收款、備貨、單日停賣；不能改價、公休、收款帳號、照片，也不能取消', async ({ request, playwright }) => {
  const { j } = await place(request), { j: k } = await place(request);
  expect((await post(request, '/api/login', { password: 'staff-test-password' })).status()).toBe(200);
  const s = await state(request); expect(s).toMatchObject({ who: '店員', boss: false }); expect(s.shop.acct).toBeUndefined();
  const put = f => { const n = structuredClone(s.store); f(n); return request.put('/api/admin/store', { data: { ...n, ver: s.ver }, headers: H() }); };
  for (const f of [n => { n.P[0].h = 1; }, n => { n.P[0].hide = true; }, n => { n.P[0].wk = [6]; }, n => { n.P[0].desc = 'x'; }, n => { n.cw = [2]; }, n => { n.sp.push({ id: 9, a: '2099-01-01', b: '2099-01-01', t: 'off', r: '' }); }, n => { n.P.push({ ...n.P[0], id: 'zz', n: '新品' }); }]) expect((await put(f)).status()).toBe(403);
  expect((await request.put('/api/admin/shop', { data: { bank: 'x', code: '999', acct: '9999999999999', open: true, password: 'staff-test-password' }, headers: H() })).status()).toBe(403);
  expect((await request.put('/api/admin/photo/corn', { data: { img: 'x' }, headers: H() })).status()).toBe(403);
  expect((await act(request, k.no, 'cancel')).status()).toBe(403); expect((await act(request, j.no, 'pay')).status()).toBe(200); expect((await act(request, j.no, 'unpay')).status()).toBe(403);
  for (const a of ['pack', 'done']) expect((await act(request, j.no, a)).status()).toBe(200);
  const day = (await days(request)).filter(d => !d.x).at(-1).y; expect((await put(n => { n.ov[day] = { dagong: false }; })).status()).toBe(200);
  expect((await days(request)).find(d => d.y === day).on).not.toContain('dagong');
  const b = await playwright.request.newContext({ baseURL: origin }); await login(b); expect((await act(b, k.no, 'pay')).status()).toBe(200); expect((await act(b, k.no, 'unpay')).status()).toBe(200); expect((await act(b, k.no, 'cancel')).status()).toBe(200);
  await store(b, n => { delete n.ov[day]; }); await b.dispose();
});
test('畫面：店員看不到老闆的功能', async ({ page, request }) => {
  await place(request); await page.goto('/shop/'); await page.fill('#pw', 'staff-test-password'); await page.click('#login button');
  await expect(page.locator('#who')).toHaveText('目前登入：店員'); await expect(page.locator('#t-c')).toBeHidden(); await expect(page.locator('[data-a="cancel"]').first()).toBeHidden(); await expect(page.locator('[data-a="pay"].go').first()).toBeVisible();
  await page.click('#t-m'); await expect(page.locator('#p-corn-h')).toBeHidden(); await expect(page.locator('#na')).toBeHidden(); await expect(page.locator('[data-s="corn"]')).toBeVisible(); await expect(page.locator('#ml')).toContainText('半隻 350 元');
  await page.screenshot({ path: 'test-results/staff.png' });
  await page.click('#out'); await page.fill('#pw', BOSS); await page.click('#login button'); await expect(page.locator('#who')).toHaveText('目前登入：老闆'); await expect(page.locator('#t-c')).toBeVisible();
});

// ---- Google 試算表 ----
const S = 'http://127.0.0.1:8797', set = (r, x) => r.post(S + '/_set', { data: x }), dump = async r => (await r.get(S + '/_dump')).json();
const rowsOf = async (r, no) => Object.entries((await dump(r)).tabs).flatMap(([tab, rows]) => rows.filter(x => x[0] === no).map(row => ({ tab, row })));
const cron = (r, t) => r.get(`/cdn-cgi/handler/scheduled?cron=10+20+*+*+*&time=${t}`);
test.afterEach(async ({ request }) => { await set(request, { fail: null, slow: 0 }); });

test('試算表：自動建立取貨日期分頁，寫入完整一列，狀態是待對帳', async ({ request }) => {
  const day = (await days(request)).filter(d => !d.x).at(-1).y; expect((await dump(request)).tabs[day]).toBeUndefined();
  const { j } = await place(request, { how: 'ship', day, address: '測試市測試路 2500公尺', note: '=1+1' }), t = (await dump(request)).tabs;
  expect(day).toMatch(/^\d{4}-\d\d-\d\d$/); expect(t[day][0]).toEqual(['訂單編號', '建立時間', '取貨日期', '取貨時間', '取貨方式', '品項與數量', '商品金額', '運費', '總金額', '姓名', '電話', '外送地址', '備註', '匯款末五碼', '訂單狀態', '完成時間', '提醒']);
  const r = t[day][1]; expect(r[0]).toBe(j.no); expect(r.slice(2)).toEqual([day, '下午', '外送', '香甜玉米雞 半隻 × 1', 350, 90, 440, '測試客人', '0900000000', '測試市測試路 2500公尺', '=1+1', '04417', '待對帳', '', '']);
  await place(request, { day }); expect((await dump(request)).tabs[day]).toHaveLength(3);
});
test('試算表：同時或重複送出只有一列', async ({ request }) => {
  await set(request, { slow: 60 });
  const q = await (await post(request, '/api/checkout', await cart(request))).json(), b = { token: q.token, last5: '33333', agree: true, terms: TERMS };
  const all = await Promise.all([1, 2, 3].map(() => post(request, '/api/orders', b))), nos = await Promise.all(all.map(async x => (await x.json()).no));
  expect(new Set(nos).size).toBe(1); expect((await (await post(request, '/api/orders', b)).json()).no).toBe(nos[0]); expect(await rowsOf(request, nos[0])).toHaveLength(1);
});
test('試算表：寫入失敗要說沒送出，店家看得到提醒；重送後只有一列', async ({ request }) => {
  await login(request);
  for (const fail of [{ op: 'append' }, { op: 'append', after: true }]) { // 沒寫進去；以及寫進去了但回應失敗
    const q = await (await post(request, '/api/checkout', await cart(request, { name: '重送客人' }))).json(), b = { token: q.token, last5: '44444', agree: true, terms: TERMS };
    await set(request, { fail }); const x = await post(request, '/api/orders', b), e = await x.json();
    expect(x.status()).toBe(503); expect(e.error).toContain('還沒有成功送出'); expect(e.no).toBeUndefined();
    const s = await state(request); expect(s.failed).toHaveLength(1); expect(s.orders.some(o => o.name === '重送客人' && o.last5 === '44444' && !o.no)).toBe(false);
    await set(request, { fail: null }); const y = await post(request, '/api/orders', b); expect(y.status()).toBe(200);
    expect(await rowsOf(request, (await y.json()).no)).toHaveLength(1); expect((await state(request)).failed).toHaveLength(0);
  }
});
test('試算表連不上時，不給匯款帳號', async ({ request }) => {
  await set(request, { fail: { op: 'read' } }); const c = await post(request, '/api/checkout', await cart(request)), j = await c.json();
  expect(c.status()).toBe(503); expect(j.bank).toBeUndefined(); expect(j.error).toContain('先不要匯款');
});
test('試算表：狀態更新在同一列，完成時記錄時間，退回時清掉', async ({ request }) => {
  const { j } = await place(request); await login(request); const st = async () => { const r = await rowsOf(request, j.no); expect(r).toHaveLength(1); return r[0].row; };
  for (const [a, w] of [['pay', '待備貨'], ['pack', '待取貨'], ['done', '已完成']]) { expect((await act(request, j.no, a)).status()).toBe(200); expect((await st())[14]).toBe(w); }
  expect((await st())[15]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/); await act(request, j.no, 'back'); expect((await st()).slice(14, 16)).toEqual(['待取貨', '']);
});
test('試算表：店家更新失敗時狀態不變；那一列被刪掉時不會亂新增', async ({ request }) => {
  const { j } = await place(request); await login(request); const get = async () => (await state(request)).orders.find(o => o.no === j.no);
  await set(request, { fail: { op: 'update' } }); const x = await act(request, j.no, 'pay'); expect(x.status()).toBe(502); expect((await x.json()).error).toContain('沒有更新'); expect((await get()).paid).toBe(false);
  await set(request, { fail: null, removeRow: j.no }); expect((await act(request, j.no, 'pay')).status()).toBe(424); expect(await rowsOf(request, j.no)).toHaveLength(0); expect((await get()).paid).toBe(false);
  expect((await act(request, j.no, 'restore')).status()).toBe(200); expect((await act(request, j.no, 'pay')).status()).toBe(200); expect((await rowsOf(request, j.no))[0].row[14]).toBe('待備貨');
});
test('每日清除：完成滿 7 天才刪，個資一起刪；未完成和分頁保留', async ({ request }) => {
  const jpg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString('base64');
  const a = (await place(request, { name: '要刪除的人' }, { shot: jpg })).j.no, b = (await place(request, { name: '未完成的人' })).j.no; await login(request);
  const t0 = Date.now(); for (const x of ['pay', 'pack', 'done']) await act(request, a, x); const t1 = Date.now(); for (const x of ['pay', 'pack']) await act(request, b, x);
  const day = (await rowsOf(request, a))[0].tab, W = 7 * 864e5, shot = () => request.get('/api/admin/shot/' + a);
  expect((await cron(request, t0 + W - 60e3)).status()).toBe(200); await expect.poll(async () => (await rowsOf(request, a)).length).toBe(1); expect((await shot()).status()).toBe(200);
  await set(request, { fail: { op: 'delete' } }); await cron(request, t1 + W + 1000); expect((await state(request)).orders.some(o => o.no === a)).toBe(true); // 試算表刪不掉就先不動
  await set(request, { fail: null }); await cron(request, t1 + W + 1000); await expect.poll(async () => (await rowsOf(request, a)).length).toBe(0);
  const d = await dump(request); expect(JSON.stringify(d.tabs)).not.toContain('要刪除的人'); expect(d.tabs[day][0][0]).toBe('訂單編號'); expect(await rowsOf(request, b)).toHaveLength(1);
  await expect.poll(async () => (await shot()).status()).toBe(404); const s = await state(request); expect(JSON.stringify(s)).not.toContain('要刪除的人'); expect(s.orders.some(o => o.no === b)).toBe(true);
  await cron(request, t1 + W * 100); await expect.poll(async () => (await rowsOf(request, b)).length).toBe(1);
  expect((await post(request, '/api/lookup', { no: a, phone: '0900000000' })).status()).toBe(404);
});
test('金鑰和試算表 ID 不會出現在任何公開回應', async ({ request }) => {
  for (const p of ['/', '/shop/', '/rules.js', '/api/config']) expect(await (await request.get(p)).text()).not.toMatch(/test-sheet|PRIVATE KEY|test@example\.com/);
});
test('畫面：送出失敗不顯示成功，再按一次就成功', async ({ page, request }) => {
  await page.goto('/'); await page.click('[data-k="corn-h"][data-d="1"]'); await page.click('#next'); await page.click('[data-l="8:30"]'); await page.fill('#name', '測試'); await page.fill('#phone', '0900000000');
  await page.click('#g1'); await page.click('#g2'); await page.fill('#last5', '66666'); await page.check('#agree'); await set(request, { fail: { op: 'append' } }); await page.click('#g3');
  await expect(page.locator('#e-last5')).toContainText('還沒有成功送出'); await expect(page.locator('#v-done')).toBeHidden(); await set(request, { fail: null });
  await page.click('#g3'); await expect(page.locator('#v-done')).toBeVisible();
});

test('畫面：平日的鵝有價格，按日期按鈕就能選數量', async ({ page, request }) => {
  await page.goto('/'); const off = (await days(request)).find(d => !d.x && !d.on.includes('goose'));
  await page.click(`[data-y="${off.y}"]`); const g = page.locator('[data-p="goose"]');
  await expect(g).toContainText('750'); await expect(g).toContainText('只有週六、週日賣'); await expect(g.locator('.q')).toHaveCount(0);
  await g.locator('[data-to]').first().click(); await g.locator('[data-k="goose-h"][data-d="1"]').click(); await expect(page.locator('#amt')).toHaveText('750 元');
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

test('舊手機：輸出的網頁沒有舊瀏覽器讀不懂的語法', async ({ request }) => {
  for (const u of ['/', '/remote', '/shop/']) {
    const h = await (await request.get(u)).text(), js = h.slice(h.lastIndexOf('<script>') + 8, h.lastIndexOf('</script>'));
    await transform(js, { target: 'es2015', logLevel: 'silent' });
    expect(js).not.toMatch(/\?\?|\?\.[a-z[(]|catch\s*\{|\basync\b|\bimport\b/);
    expect(h).not.toMatch(/light-dark\(|(padding|margin)-(inline|block)|inset:/);
    expect(h).toContain('/logo.jpg');
  }
  expect((await request.get('/logo.jpg')).headers()['content-type']).toBe('image/jpeg');
});
test('舊手機：網頁啟動失敗時會說明，不會空白', async ({ page }) => {
  await page.route('**/shop/', async r => { const x = await r.fetch(), h = await x.text(), i = h.lastIndexOf('<script>') + 8; await r.fulfill({ response: x, body: h.slice(0, i) + 'let 1x;' + h.slice(i) }); });
  await page.goto('/shop/'); await expect(page.locator('#boot')).toContainText('瀏覽器太舊');
});

const tw = (days, t) => new Date(Date.now() + 8 * 3600e3 + days * 864e5).toISOString().slice(0, 10) + (t ? 'T' + t : '');
const RUN = (x = {}) => ({ id: 'r1', name: '台中場', day: tw(5), open: '', close: tw(4, '12:00'), cap: 4, hide: false, off: ['goose'], points: [{ id: 'p2', a: '19:00', b: '19:30', place: '火車站後站', addr: '測試路 2 號' }, { id: 'p1', a: '17:30', b: '18:30', place: '公園停車場', addr: '測試路 1 號' }], ...x });
const setRuns = (r, runs) => store(r, s => { s.runs = runs; });
const runCart = (x = {}) => ({ q: { 'corn-h': 1 }, how: 'run', run: 'r1', point: 'p1', name: '外送客人', phone: '0900000000', tags: [], note: '', ...x });
const buy = async (r, x) => { const c = await post(r, '/api/checkout', runCart(x)), q = await c.json(); return { c, q }; };
const send = async (r, q) => (await post(r, '/api/orders', { token: q.token, last5: '04417', agree: true, terms: TERMS })).json();

test('外送場：取貨點照時間排，不加運費，寫進同一份試算表和店家頁', async ({ request }) => {
  await login(request); await setRuns(request, [RUN({ cap: 0 })]);
  const g = (await (await request.get('/api/config')).json()).runs[0];
  expect(g.points.map(p => p.place)).toEqual(['公園停車場', '火車站後站']); expect(g.on).not.toContain('goose'); expect(g.left).toBe(null);
  const { q } = await buy(request, { q: { 'corn-w': 1, bamboo: 1 }, point: 'p2' }); expect(q).toMatchObject({ total: 760, fee: 0, run: '台中場', place: '火車站後站（測試路 2 號）' });
  const { no } = await send(request, q), o = (await state(request)).orders.find(o => o.no === no);
  expect(o).toMatchObject({ run: '台中場', slot: '19:00–19:30', boxes: 2, how: 'run', day: tw(5) });
  expect((await act(request, no, 'pay')).status()).toBe(200);
  const l = await (await post(request, '/api/lookup', { no, phone: '0900000000' })).json(); expect(l.place).toContain('火車站後站'); expect(l.status).toContain('訂單成立');
});
test('外送場：不賣的品項、只買筍絲、沒選取貨點、場次關閉或時間不對都擋', async ({ request }) => {
  await login(request); await setRuns(request, [RUN({ id: 'r1', cap: 0 }), RUN({ id: 'r2', name: '未開場', open: tw(3, '12:00') }), RUN({ id: 'r3', name: '關閉場', hide: true })]);
  for (const [x, m] of [[{ q: { 'goose-h': 1 } }, '不賣鵝'], [{ q: { bamboo: 1 } }, '半隻雞'], [{ point: 'x' }, '取貨點'], [{ run: 'r2' }, '尚未開放'], [{ run: 'r3' }, '沒有開放'], [{ run: 'zz' }, '沒有開放']]) {
    const { c, q } = await buy(request, x); expect(c.ok(), m).toBe(false); expect(q.error).toContain(m);
  }
  const s = await state(request), put = runs => request.put('/api/admin/store', { data: { ...s.store, runs, ver: s.ver }, headers: H() });
  for (const x of [{ close: tw(6, '12:00') }, { points: [] }, { open: tw(4, '13:00') }, { name: '' }]) expect((await put([RUN(x)])).status()).toBe(400);
});
test('外送場：限量不會超賣，同時搶最後一盒只有一個成功，回上一步會放掉，取消會補回', async ({ request }) => {
  await login(request); await setRuns(request, [...(await state(request)).store.runs.filter(r => r.id === 'r1'), RUN({ id: 'cap', name: '限量場', cap: 4 })]);
  const left = async () => (await (await request.get('/api/config')).json()).runs.find(r => r.id === 'cap').left;
  const a = await buy(request, { run: 'cap', q: { 'corn-w': 1, bamboo: 3 } }); expect(a.q.hold).toMatch(/^\d\d:\d\d$/); expect(await left()).toBe(2);
  const b = await buy(request, { run: 'cap', q: { 'corn-h': 1 }, old: a.q.token }); expect(await left()).toBe(3); // 重選後舊的放掉
  const race = await Promise.all([1, 2, 3].map(() => buy(request, { run: 'cap', q: { 'corn-w': 1 } })));
  expect(race.filter(x => x.c.ok()).length).toBe(1); expect(race.find(x => !x.c.ok()).q.error).toContain('只剩 1 盒'); expect(await left()).toBe(1);
  const { no } = await send(request, b.q); expect(await left()).toBe(1); // 送出後不會重複算
  await buy(request, { run: 'cap' }); expect(await left()).toBe(0);
  expect((await (await request.get('/api/config')).json()).runs.find(r => r.id === 'cap').x).toBe('完售');
  const bad = await request.put('/api/admin/store', { data: { ...(await state(request)).store, runs: [], ver: (await state(request)).ver }, headers: H() }); expect(bad.status()).toBe(409); expect((await bad.json()).error).toContain('不能刪除');
  expect((await act(request, no, 'cancel')).status()).toBe(200); expect(await left()).toBe(1);
});
test('外送場：舊版店家頁存檔不會清掉場次；店員不能改場次', async ({ request, playwright }) => {
  await login(request); const s = await state(request), { runs, ...old } = s.store; expect(runs.length).toBeGreaterThan(0);
  expect((await request.put('/api/admin/store', { data: { ...old, ver: s.ver }, headers: H() })).status()).toBe(200); expect((await state(request)).store.runs).toEqual(runs);
  const r = await playwright.request.newContext({ baseURL: origin }); await post(r, '/api/login', { password: 'staff-test-password' }); const t = await state(r);
  expect((await r.put('/api/admin/store', { data: { ...t.store, runs: t.store.runs.map(x => ({ ...x, cap: 999 })), ver: t.ver }, headers: H() })).status()).toBe(403); await r.dispose();
});
test('畫面：老闆開場次 → 客人選取貨點下單 → 店家備貨照取貨點分開', async ({ page, browser }) => {
  await page.goto('/shop/'); await page.fill('#pw', BOSS); await page.click('#login .go'); await page.click('#t-g'); await page.click('#gn');
  await page.fill('#g-name', '新竹場'); await page.fill('#g-day', tw(6)); await page.fill('#g-cap', '200'); await page.fill('#g-close', tw(5, '12:00'));
  await page.fill('[data-i="0"][data-k=a]', '17:00'); await page.fill('[data-i="0"][data-k=b]', '17:30'); await page.fill('[data-i="0"][data-k=place]', '第一站');
  await page.click('#gf .exp .go'); await expect(page.locator('#gm')).toHaveText('已儲存 新竹場');
  await page.locator('.rn', { hasText: '新竹場' }).getByText('修改').click(); await page.click('#ga');
  await page.fill('[data-i="1"][data-k=a]', '18:30'); await page.fill('[data-i="1"][data-k=b]', '19:00'); await page.fill('[data-i="1"][data-k=place]', '第二站');
  await page.screenshot({ path: 'test-results/run-edit.png', fullPage: true });
  await page.click('#gf .exp .go'); await expect(page.locator('.rn', { hasText: '新竹場' })).toContainText('第二站');
  await page.screenshot({ path: 'test-results/run-list.png', fullPage: true });
  const c = await (await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: { 'cf-connecting-ip': '10.9.9.9' } })).newPage();
  await c.goto('/remote'); await expect(c).toHaveTitle('雞の兄弟｜外送場預訂'); await c.locator('#days button', { hasText: '新竹場' }).click();
  await c.screenshot({ path: 'test-results/remote.png', fullPage: true });
  for (const [pt, n] of [['第一站', '甲'], ['第二站', '乙']]) {
    await c.locator('#days button', { hasText: '新竹場' }).click(); await c.locator('[data-p=corn] .p').first().click(); await c.click('#next');
    await c.locator('#slots button', { hasText: pt }).click(); await c.fill('#name', n); await c.fill('#phone', '0900000000'); if (n === '甲') await c.screenshot({ path: 'test-results/remote-info.png', fullPage: true });
    await c.click('#g1'); await expect(c.locator('#s-check')).toContainText(pt); await c.click('#g2'); await expect(c.locator('#hold')).toContainText('保留到');
    if (n === '甲') await c.screenshot({ path: 'test-results/remote-pay.png', fullPage: true });
    await c.fill('#last5', '12345'); await c.check('#agree'); await c.click('#g3'); await expect(c.locator('#no')).toContainText('BJ-'); await c.click('#again');
  }
  await page.reload(); await page.click('#t-r'); for (const n of ['甲', '乙']) { await page.locator('#rl .rec', { hasText: n }).locator('button').click(); await expect(page.locator('#rd')).toContainText(n); }
  await page.click('#t-p'); await page.locator('#pd button', { hasText: '新竹場' }).click(); await expect(page.locator('#bag .ph3')).toHaveCount(2); await expect(page.locator('#tot')).toContainText('1 隻');
  await page.screenshot({ path: 'test-results/run-bag.png', fullPage: true });
});
test('商品照片：有預設照片的顯示真實照片，鵝和筍絲先顯示示意圖', async ({ page, request }) => {
  const c = await (await request.get('/api/config')).json(); expect(c.products.length).toBeGreaterThan(6);
  await page.goto('/'); await expect(page.locator('.item').first()).toBeVisible();
  for (const id of ['luhua', 'silkie', 'dagong', 'cane', 'salt']) expect((await request.get(`/photos/${id}.jpg`)).headers()['content-type']).toBe('image/jpeg');
  await expect(page.locator('.item', { hasText: '大公雞' }).locator('.ph img')).toHaveAttribute('src', /dagong/);
  await expect(page.locator('.item', { hasText: '雞湯筍絲' }).locator('.ph')).toContainText('示意圖');
  await page.evaluate(() => document.querySelectorAll('.ph img').forEach(i => i.loading = 'eager')); await page.waitForTimeout(500);
  expect(await page.evaluate(() => [...document.querySelectorAll('.ph img')].every(i => i.naturalWidth > 100))).toBe(true);
  await page.locator('#menu').screenshot({ path: 'test-results/menu.png' });
});
test('鵝前胸、後腿、鵝頭：假日才賣、每份計價，備貨數量和試算表文字正確', async ({ page, request }) => {
  const p = (await (await request.get('/api/config')).json()).products.filter(p => p.u === '份'); expect(p.map(p => [p.n, p.w])).toEqual([['鵝前胸', 380], ['鵝後腿', 380], ['鵝頭', 60]]);
  const d = (await days(request)).filter(d => !d.x), off = d.find(d => !d.on.includes('goosehead')), on = d.find(d => d.on.includes('goosehead')), q = { goosefront: 2, gooseleg: 1, goosehead: 3 };
  expect((await post(request, '/api/checkout', await cart(request, { q, day: off.y }))).status()).toBe(409);
  const r = await post(request, '/api/checkout', await cart(request, { q, day: on.y })); expect(r.status(), await r.text()).toBe(200); expect((await r.json()).total).toBe(1320);
  await page.goto('/'); await page.click(`[data-y="${on.y}"]`); const it = page.locator('.item', { hasText: '鵝前胸' }); await expect(it).toContainText('每份 380 元'); await expect(it).toContainText('1/4 隻');
  await page.click('[data-k="goosefront"][data-d="1"]'); await page.click('[data-k="goosehead"][data-d="1"]'); await expect(page.locator('#amt')).toHaveText('440 元'); await page.locator('#menu').screenshot({ path: 'test-results/goose.png' });
  const g = await post(request, '/api/checkout', await cart(request, { how: 'ship', q: { goosefront: 1 }, day: on.y, address: '測試市測試路 1000公尺' })); expect((await g.json()).error).toContain('半隻雞');
  const o = (await post(request, '/api/checkout', await cart(request, { q, day: on.y }))); const no = (await (await post(request, '/api/orders', { token: (await o.json()).token, last5: '38038', agree: true, terms: TERMS })).json()).no;
  await login(request); const x = (await state(request)).orders.find(x => x.no === no); expect(x.items).toEqual([['鵝前胸 每份', 2], ['鵝後腿 每份', 1], ['鵝頭 每份', 3]]);
  await page.goto('/shop/'); await page.fill('#pw', BOSS); await page.click('#login .go'); await page.click('#t-r'); await page.locator('#rl .rec', { hasText: no }).locator('button').click(); await expect(page.locator('#rd')).toContainText(no);
  await page.click('#t-p'); await page.locator('#pd button', { hasText: x.day ? String(+x.day.slice(5, 7)) + '/' + +x.day.slice(8) + '（' : '' }).click(); await expect(page.locator('#tot .tot', { hasText: '鵝前胸' })).toContainText('2 份'); await expect(page.locator('#tot .tot', { hasText: '鵝頭' })).toContainText('3 份');
});
test('外送場：沒有開放的場次時，最上面會清楚說明；重新打開從訂購頁開始', async ({ page, request }) => {
  await login(request); await store(request, s => { s.runs.forEach(r => { r.hide = true; }); }); await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/remote'); await expect(page.locator('#ban')).toContainText('還沒有開放的外送場'); await page.click('#n-find'); await page.reload(); await expect(page.locator('#v-menu')).toBeVisible(); await expect(page.locator('#ban')).toBeVisible();
  await page.screenshot({ path: 'test-results/none.png' }); await page.goto('/'); await expect(page.locator('#v-menu')).toBeVisible(); await expect(page.locator('#ban')).toBeHidden();
});
