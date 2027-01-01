import { SLOTS, TAGS, MAX_QTY, TERMS_VERSION, calendar, taipei, addDays, label, variants, orderProblem, feeFor, isDate, HOLD_MIN, boxesOf, runSells, runState } from '../public/rules.js';
import { DEFAULT_STORE, cleanStore } from './store.js';
import { distance } from './distance.js';
import { sheetsReady, tabs, upsertRow, updateRow, deleteRows } from './sheets.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS quotes (token TEXT PRIMARY KEY, created INTEGER NOT NULL, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS orders (no TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, day TEXT NOT NULL, phone TEXT NOT NULL, data TEXT NOT NULL, last5 TEXT NOT NULL, terms TEXT NOT NULL, attn TEXT NOT NULL DEFAULT '', paid INTEGER NOT NULL DEFAULT 0, s INTEGER NOT NULL DEFAULT 0, cancelled INTEGER NOT NULL DEFAULT 0, paid_at INTEGER, paid_by TEXT)`,
  `CREATE INDEX IF NOT EXISTS orders_day ON orders(day)`,
  `CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, data BLOB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, who TEXT NOT NULL, exp INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS locks (k TEXT PRIMARY KEY, holder TEXT NOT NULL, exp INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit (t INTEGER NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL)`,
];
let ready;
// sync：已寫進試算表；dirty：試算表那一列可能和這裡不同，等每日檢查修正
const COLUMNS = { sync: 'INTEGER NOT NULL DEFAULT 1', dirty: 'INTEGER NOT NULL DEFAULT 0', done_at: 'INTEGER', run: "TEXT NOT NULL DEFAULT ''", boxes: 'INTEGER NOT NULL DEFAULT 0' }, QUOTE_COLUMNS = { run: COLUMNS.run, boxes: COLUMNS.boxes }; // run：外送場編號；boxes：佔用的限量
const init = db => ready ??= (async () => {
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  for (const [table, cols] of [['orders', COLUMNS], ['quotes', QUOTE_COLUMNS]]) {
  const has = new Set((await db.prepare(`PRAGMA table_info(${table})`).all()).results.map(c => c.name));
  for (const [c, t] of Object.entries(cols)) if (!has.has(c)) await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${c} ${t}`).run().catch(e => { if (!/duplicate/i.test(String(e))) throw e; });
  }
})().catch(e => { ready = null; throw e; });

const fail = (status, error, field) => { throw Object.assign(new Error(error), { status, field }); };
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const orderNo = () => 'BJ-' + [...crypto.getRandomValues(new Uint8Array(6))].map(n => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[n % 31]).join('');
const text = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const digits = v => typeof v === 'string' ? v.replace(/\D/g, '') : '';

async function body(req, max = 20000) {
  if (Number(req.headers.get('content-length')) > max) fail(413, '資料太大');
  const t = await req.text(); if (t.length > max) fail(413, '資料太大');
  try { const j = JSON.parse(t); if (j && typeof j === 'object') return j; } catch {}
  fail(400, '資料格式不對');
}
async function limit(db, req, name, max, minutes) {
  const now = Date.now(), k = name + ':' + await sha(req.headers.get('cf-connecting-ip') || 'local');
  const r = await db.prepare(`INSERT INTO hits (k,n,reset) VALUES (?1,1,?2) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN reset<?3 THEN 1 ELSE n+1 END, reset=CASE WHEN reset<?3 THEN ?2 ELSE reset END RETURNING n`).bind(k, now + minutes * 60e3, now).first();
  if (r.n > max) fail(429, '操作太頻繁，請過幾分鐘再試');
}
async function getKv(db, k, def) { const r = await db.prepare('SELECT v,ver FROM kv WHERE k=?').bind(k).first(); return r ? { v: JSON.parse(r.v), ver: r.ver } : { v: def, ver: 0 }; }
const audit = (db, who, what) => db.prepare('INSERT INTO audit (t,who,what) VALUES (?,?,?)').bind(Date.now(), who, what);
const getShop = db => getKv(db, 'shop', { bank: '', code: '', acct: '', contact: '', open: false });

// 所有寫入試算表的動作一次只做一個，避免重複新增或列號位移時改到別人的訂單
async function withLock(env, job) {
  const me = random(8), stop = Date.now() + 20e3;
  for (;;) {
    const now = Date.now(), r = await env.DB.prepare("INSERT INTO locks (k,holder,exp) VALUES ('sheet',?1,?2) ON CONFLICT(k) DO UPDATE SET holder=?1,exp=?2 WHERE exp<?3 RETURNING holder").bind(me, now + 90e3, now).first();
    if (r) break;
    if (now > stop) fail(503, '現在很多人同時操作，請稍等一下再按一次');
    await new Promise(ok => setTimeout(ok, 250));
  }
  try { return await job(); }
  finally { await env.DB.prepare("DELETE FROM locks WHERE k='sheet' AND holder=?").bind(me).run().catch(() => {}); }
}
const statusOf = o => o.cancelled ? '已取消' : !o.paid ? '待對帳' : ['待備貨', '待取貨', '已完成'][o.s];
const stampFull = t => t ? new Date(t + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ') : '';
const sheetRow = o => { const d = JSON.parse(o.data); return [o.no, stampFull(o.created), o.day, d.how === 'ship' ? '下午' : d.slot, d.how === 'pick' ? '到攤自取' : d.how === 'run' ? '外送場：' + d.run.name : '外送', d.lines.map(l => l.t).join('、'), d.sub, d.fee, d.total, d.name, d.phone, d.how === 'run' ? d.place : d.address, d.note, o.last5, statusOf(o), stampFull(o.done_at), o.attn]; };

// ---- 客人 ----
const ask = shop => shop.contact ? '請聯絡店家：' + shop.contact : '請私訊店家';
// 依目前的價目和日期重算品項，不採信前端金額
function cartLines(store, q, sold, when) {
  const lines = [], keys = new Map(store.P.flatMap(p => variants(p).map(v => [v.k, { p, v }])));
  for (const [k, n] of Object.entries(q)) {
    if (n === 0) continue;
    if (!Number.isInteger(n) || n < 0 || n > MAX_QTY || !keys.has(k)) fail(400, '商品或數量不對', 'day');
    const { p, v } = keys.get(k);
    if (!sold(p)) fail(409, `${when}不賣${p.n}，請換一天或拿掉`, 'day');
    lines.push({ id: p.id, k, n: p.n, u: v.u, c: n, t: `${p.n} ${v.u} × ${n}`, a: v.p * n });
  }
  return { lines, sub: lines.reduce((a, l) => a + l.a, 0) };
}
function priceCart(store, q, day, now, run) {
  if (run) return priceRun(store, q, run, now);
  const cal = calendar(store, now).find(d => d.y === day);
  if (!cal) fail(400, '這個日期不能訂', 'day');
  if (cal.x) fail(409, label(day) + cal.x + '，請換一天', 'day');
  return cartLines(store, q, p => cal.on.includes(p.id), label(day));
}
const publicOrder = d => ({ lines: d.lines.map(({ t, a }) => ({ t, a })), sub: d.sub, fee: d.fee, km: d.km, total: d.total, how: d.how, when: label(d.day) + (d.how === 'ship' ? ' 下午' : ' ' + d.slot), note: d.note, ...(d.run && { run: d.run.name, place: d.place }) });

// ---- 外送場 ----
function findRun(store, id) { return (store.runs || []).find(r => r.id === id && !r.hide) || fail(409, '這個場次沒有開放，請重新選擇', 'day'); }
function priceRun(store, q, id, now) {
  const run = findRun(store, id), st = runState(run, 0, now); // 限量另外算
  if (st) fail(409, `${label(run.day)}${run.name}${st}`, 'day');
  return cartLines(store, q, p => runSells(run, p), run.name);
}
// 已佔用的盒數：沒取消的訂單，加上還在保留時間內、停在匯款頁的
const USED = "(SELECT COALESCE(SUM(boxes),0) FROM orders WHERE run=?1 AND cancelled=0)+(SELECT COALESCE(SUM(boxes),0) FROM quotes WHERE run=?1 AND created>?2 AND token<>?3)";
const usedOf = async (db, id, now, skip = '') => (await db.prepare(`SELECT ${USED} AS n`).bind(id, now - HOLD_MIN * 6e4, skip).first()).n;
async function usedAll(db, now) {
  const r = (await db.prepare("SELECT run, SUM(boxes) n, SUM(c) c FROM (SELECT run,boxes,1 c FROM orders WHERE run<>'' AND cancelled=0 UNION ALL SELECT run,boxes,0 c FROM quotes WHERE run<>'' AND created>?) GROUP BY run").bind(now - HOLD_MIN * 6e4).all()).results;
  return Object.fromEntries(r.map(x => [x.run, { n: x.n, c: x.c }]));
}

async function config(env) {
  const { v: store } = await getKv(env.DB, 'store', DEFAULT_STORE), { v: shop } = await getShop(env.DB), now = Date.now();
  return json({ open: !!(shop.open && shop.acct && sheetsReady(env)), ship: !!(env.GOOGLE_MAPS_API_KEY && env.SHOP_ADDRESS), contact: shop.contact, days: calendar(store, now), runs: await publicRuns(env, store, now), terms: TERMS_VERSION, products: store.P.filter(p => !p.hide).map(({ hide, ...p }) => p) });
}
async function publicRuns(env, store, now) {
  const runs = (store.runs || []).filter(r => !r.hide && r.day >= taipei(now).date); if (!runs.length) return [];
  const used = await usedAll(env.DB, now);
  return runs.map(r => { const n = used[r.id]?.n || 0; return { id: r.id, name: r.name, day: r.day, open: r.open, close: r.close, cap: r.cap, left: r.cap ? Math.max(0, r.cap - n) : null, points: r.points, x: runState(r, n, now), on: store.P.filter(p => runSells(r, p)).map(p => p.id) }; });
}
async function checkout(req, env) {
  await limit(env.DB, req, 'checkout', 20, 10);
  const b = await body(req), { v: store } = await getKv(env.DB, 'store', DEFAULT_STORE), { v: shop } = await getShop(env.DB);
  if (!shop.open || !shop.acct || !sheetsReady(env)) fail(409, '目前沒有開放線上預訂，' + ask(shop));
  if (!['pick', 'ship', 'run'].includes(b.how)) fail(400, '請選取貨方式', 'how');
  const run = b.how === 'run' ? findRun(store, b.run) : null; if (run) b.day = run.day;
  if (!isDate(b.day)) fail(400, '請選日期', 'day');
  const q = b.q && typeof b.q === 'object' ? b.q : {};
  const { lines, sub } = priceCart(store, q, b.day, Date.now(), run?.id);
  const p = orderProblem(b.how, q, store.P); if (p) fail(400, p, 'how');
  const name = text(b.name, 30), phone = digits(b.phone);
  if (!name) fail(400, '請填姓名', 'name');
  if (!/^09\d{8}$/.test(phone)) fail(400, '手機要 09 開頭、共 10 碼', 'phone');
  let slot = '', address = '', km = null, fee = 0, place = '';
  if (run) { const pt = run.points.find(p => p.id === b.point); if (!pt) fail(400, '請選取貨點', 'slot'); slot = pt.a + '–' + pt.b; place = pt.place + (pt.addr ? '（' + pt.addr + '）' : ''); }
  else   if (b.how === 'pick') { slot = b.slot; if (!SLOTS.includes(slot)) fail(400, '請選到攤時間', 'slot'); }
  else {
    address = text(b.address, 120); if (address.length < 6) fail(400, '請填完整地址', 'address');
    const r = await distance(env, address);
    if (r.error === 'address') fail(400, '找不到這個地址，請填完整的縣市、路名和門牌', 'address');
    if (r.error) fail(503, '現在無法計算運費，請改到攤自取，或' + ask(shop), 'address');
    km = Math.round(r.meters / 100) / 10; fee = feeFor(r.meters);
    if (fee === null) fail(409, `這個地址距離攤位約 ${(r.meters / 1000).toFixed(2)} 公里，超過 4 公里無法外送。請改到攤自取，或${ask(shop)}`, 'address');
  }
  // 試算表連不上就先不給匯款帳號，避免客人付了款卻送不出訂單
  try { await tabs(env); } catch (e) { console.error(e.message); fail(503, '系統暫時無法接單，請先不要匯款，稍後再試，或' + ask(shop)); }
  const note = [...(Array.isArray(b.tags) ? TAGS.filter(t => b.tags.includes(t)) : []), text(b.note, 200)].filter(Boolean).join('、');
  const d = { q, lines, sub, fee, km, total: sub + fee, how: b.how, day: b.day, slot, address, name, phone, note, ...(run && { run: { id: run.id, name: run.name }, place }) }, boxes = run ? boxesOf(lines) : 0, token = random(20), now = Date.now();
  // 客人回上一步重選時，先放掉他上一次保留的數量；數量夠才寫得進去，同時搶最後一盒也只有一個人成功
  const [, saved] = await env.DB.batch([
    env.DB.prepare('UPDATE quotes SET boxes=0 WHERE token=?').bind(run ? text(b.old, 40) : ''),
    env.DB.prepare(`INSERT INTO quotes (run,created,token,data,boxes) SELECT ?1,?4,?3,?5,?6 WHERE ?6=0 OR ?7=0 OR ${USED}+?6<=?7`).bind(run?.id || '', now - HOLD_MIN * 6e4, token, now, JSON.stringify(d), boxes, run?.cap || 0),
    env.DB.prepare('DELETE FROM quotes WHERE created<?').bind(now - 48 * 3600e3),
    env.DB.prepare('DELETE FROM hits WHERE reset<?').bind(now),
  ]);
  if (!saved.meta.changes) { const left = Math.max(0, run.cap - await usedOf(env.DB, run.id, now)); fail(409, left ? `${run.name}只剩 ${left} 盒，你選了 ${boxes} 盒，請減少數量` : `${run.name}已經滿了，請選其他場次`, 'day'); }
  return json({ token, hold: boxes && run.cap ? taipei(now + HOLD_MIN * 6e4).stamp.split(' ')[1] : '', ...publicOrder(d), address, name, phone, bank: { bank: shop.bank, code: shop.code, acct: shop.acct } });
}
const jpeg = b64 => { // 截圖和照片只收 JPEG，前端會先壓縮
  let s; try { s = atob(b64.replace(/^data:image\/jpeg;base64,/, '')); } catch { return null; }
  const a = Uint8Array.from(s, c => c.charCodeAt(0));
  return a.length > 100 && a.length <= 900e3 && a[0] === 0xff && a[1] === 0xd8 && a[2] === 0xff ? a : null;
};
async function placeOrder(req, env) {
  await limit(env.DB, req, 'order', 15, 10);
  const b = await body(req, 1300000), now = Date.now();
  if (!/^\d{5}$/.test(b.last5 || '')) fail(400, '請填後五碼，5 個數字', 'last5');
  if (b.agree !== true || b.terms !== TERMS_VERSION) fail(400, '請先勾選同意訂購須知', 'last5');
  const tok = String(b.token), { v: shop } = await getShop(env.DB), find = () => env.DB.prepare('SELECT * FROM orders WHERE token=?').bind(tok).first();
  const notSent = `訂單還沒有成功送出。如果已經匯款，請不要重複匯款，稍等一下再按一次「確認送出訂單」；一直失敗的話，${ask(shop)}`;
  if (!sheetsReady(env)) fail(503, notSent, 'last5');
  return withLock(env, async () => {
    let o = await find();
    if (o?.sync) return json({ no: o.no, ...publicOrder(JSON.parse(o.data)) }); // 連點或重送，回同一筆
    if (o) { await env.DB.prepare('UPDATE orders SET last5=? WHERE token=?').bind(b.last5, tok).run(); o.last5 = b.last5; } // 上次沒寫成功，接著用同一個編號
    else { await createOrder(env, b, tok, now, shop); o = await find(); }
    try { await upsertRow(env, o.day, sheetRow(o)); }
    catch (e) { console.error('order not in sheet', e.message); fail(503, notSent, 'last5'); }
    await env.DB.prepare('UPDATE orders SET sync=1 WHERE token=?').bind(tok).run();
    return json({ no: o.no, ...publicOrder(JSON.parse(o.data)) });
  });
}
async function createOrder(env, b, tok, now, shop) {
  const row = await env.DB.prepare('SELECT created,data FROM quotes WHERE token=?').bind(tok).first();
  if (!row) fail(410, '這筆資料已過期，訂單沒有送出。如果已經匯款，' + ask(shop), 'last5');
  const d = JSON.parse(row.data), { v: store } = await getKv(env.DB, 'store', DEFAULT_STORE);
  // 送出前再驗證一次品項規則（用報價當時的品項）
  const rule = !d.lines.length ? '請先選商品' : d.how !== 'pick' && d.lines.every(l => l.u === '每包' || l.u === '每份') ? '外送需至少訂購半隻雞，其他品項可另外加購。' : '';
  if (rule) fail(400, rule, 'last5');
  // 客人可能已經匯款，所以資料有變時照收，但標記給店家處理
  const attn = [];
  if (now - row.created > 3600e3) attn.push('超過 60 分鐘才送出');
  try { if (priceCart(store, d.q, d.day, now, d.run?.id).sub !== d.sub) attn.push('價格已調整，客人照原價匯款'); } catch (e) { attn.push(e.message.replace(/，請.*$/, '')); }
  const boxes = d.run ? boxesOf(d.lines) : 0, cap = d.run && (store.runs || []).find(r => r.id === d.run.id)?.cap;
  if (cap && boxes) { const over = await usedOf(env.DB, d.run.id, now, tok) + boxes - cap; if (over > 0) attn.push(`超過保留時間才送出，超賣 ${over} 盒`); }
  const shot = typeof b.shot === 'string' && b.shot ? jpeg(b.shot) : null;
  if (b.shot && !shot) attn.push('匯款截圖上傳失敗');
  for (let i = 0; ; i++) {
    const no = orderNo(), st = [env.DB.prepare('INSERT INTO orders (no,token,created,day,phone,data,last5,terms,attn,run,boxes,sync) VALUES (?,?,?,?,?,?,?,?,?,?,?,0)').bind(no, tok, now, d.day, d.phone, JSON.stringify(d), b.last5, b.terms, attn.join('；'), d.run?.id || '', boxes)];
    if (shot) st.push(env.DB.prepare('INSERT INTO files (id,data) VALUES (?,?)').bind('shot:' + no, shot));
    st.push(env.DB.prepare('DELETE FROM quotes WHERE token=?').bind(tok));
    try { return await env.DB.batch(st); } catch (e) { if (i > 4 || !/UNIQUE/.test(String(e))) throw e; } // 編號剛好重複就換一個
  }
}
async function lookup(req, env) {
  await limit(env.DB, req, 'lookup', 15, 10);
  const b = await body(req), o = await env.DB.prepare('SELECT * FROM orders WHERE no=? AND phone=? AND sync=1').bind(text(b.no, 12).toUpperCase(), digits(b.phone)).first();
  if (!o) fail(404, '找不到這筆訂單，請檢查編號和手機');
  const status = o.cancelled ? '已取消' : !o.paid ? '對帳中，店家確認收款後成立' : ['訂單成立，準備中', '訂單成立，已備好', '已完成'][o.s];
  return json({ status, ...publicOrder(JSON.parse(o.data)) }); // 不回傳姓名和地址
}

// ---- 店家 ----
const usable = p => typeof p === 'string' && p.length >= 10;
const cookie = (v, age) => `__Host-shop=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
async function whoIs(env, pass) {
  const h = await sha(String(pass)); let who = null;
  for (const [n, p] of [['老闆', env.BOSS_PASSWORD], ['店員', env.STAFF_PASSWORD]]) if (usable(p) && await sha(p) === h) who ??= n;
  return who;
}
async function login(req, env) {
  await limit(env.DB, req, 'login', 8, 15);
  if (!usable(env.BOSS_PASSWORD) && !usable(env.STAFF_PASSWORD)) fail(503, '還沒設定店家密碼（至少 10 個字）');
  const who = await whoIs(env, (await body(req)).password); if (!who) fail(401, '密碼不對');
  const id = random(32), now = Date.now();
  await env.DB.batch([env.DB.prepare('INSERT INTO sessions (id,who,exp) VALUES (?,?,?)').bind(await sha(id), who, now + 14 * 864e5), env.DB.prepare('DELETE FROM sessions WHERE exp<?').bind(now), audit(env.DB, who, '登入')]);
  return json({ who }, 200, { 'set-cookie': cookie(id, 14 * 86400) });
}
async function session(req, env) {
  const id = (req.headers.get('cookie') || '').match(/(?:^|; )__Host-shop=([0-9a-f]{64})/)?.[1];
  const r = id && await env.DB.prepare('SELECT id,who FROM sessions WHERE id=? AND exp>?').bind(await sha(id), Date.now()).first();
  return r || fail(401, '請先登入');
}
// 權限：店員不能改價目、公休、收款設定，也不能取消訂單或取消收款
const isBoss = who => who === '老闆';
const needBoss = who => { if (!isBoss(who)) fail(403, '這項只有老闆可以操作'); };
async function state(env, who) {
  const since = addDays(taipei(Date.now()).date, -30);
  const [used, store, shop, rows] = await Promise.all([usedAll(env.DB, Date.now()), getKv(env.DB, 'store', DEFAULT_STORE), getShop(env.DB), env.DB.prepare(`SELECT o.*, EXISTS(SELECT 1 FROM files f WHERE f.id='shot:'||o.no) AS shot FROM orders o WHERE (o.day>=? OR o.s<2) AND o.cancelled=0 ORDER BY o.created DESC LIMIT 2000`).bind(since).all()]);
  const rowsOk = rows.results.filter(o => o.sync), failed = rows.results.filter(o => !o.sync).map(o => { const d = JSON.parse(o.data); return { at: taipei(o.created).stamp, name: d.name, phone: d.phone, total: d.total, last5: o.last5 }; });
  return json({ who, boss: isBoss(who), failed, used, sheetReady: sheetsReady(env), store: store.v, ver: store.ver, shop: isBoss(who) ? shop.v : { open: shop.v.open }, mapsReady: !!(env.GOOGLE_MAPS_API_KEY && env.SHOP_ADDRESS), orders: rowsOk.map(o => {
    const d = JSON.parse(o.data);
    return { no: o.no, name: d.name, phone: d.phone, day: d.day, how: d.how, slot: d.slot, run: d.run?.name || '', place: d.place || '', boxes: o.boxes, address: d.address, km: d.km, fee: d.fee, sub: d.sub, total: d.total, note: d.note, items: d.lines.map(l => [l.u === '每包' ? l.n : l.n + ' ' + l.u, l.c]), last5: o.last5, at: taipei(o.created).stamp, created: o.created, paid: !!o.paid, s: o.s, attn: o.attn, shot: !!o.shot };
  }) });
}
async function putStore(req, env, who) {
  const b = await body(req, 100000), old = await getKv(env.DB, 'store', DEFAULT_STORE);
  if (b.ver !== old.ver) fail(409, '別人剛改過設定，已更新成最新的，請再改一次');
  const today = taipei(Date.now()).date, next = cleanStore(b, old.v, today), v = JSON.stringify(next);
  if (!isBoss(who)) { // 店員只能改「哪天賣不賣」
    const now = cleanStore(old.v, old.v, today);
    if (['cw', 'sp', 'P', 'runs'].some(k => JSON.stringify(now[k]) !== JSON.stringify(next[k]))) needBoss(who);
  }
  // 已經有訂單的場次不能刪除或改日期，要先跟客人處理完
  const used = await usedAll(env.DB, Date.now());
  for (const o of old.v.runs || []) if (used[o.id]?.c && o.day >= today) { const n = next.runs.find(r => r.id === o.id); if (!n || n.day !== o.day) fail(409, `${o.name}已經有 ${used[o.id].c} 筆訂單，不能刪除或改日期，可以先按「關閉」`); }
  const r = old.ver ? await env.DB.prepare("UPDATE kv SET v=?,ver=ver+1 WHERE k='store' AND ver=?").bind(v, old.ver).run() : await env.DB.prepare("INSERT OR IGNORE INTO kv (k,v,ver) VALUES ('store',?,1)").bind(v).run();
  if (!r.meta.changes) fail(409, '別人剛改過設定，已更新成最新的，請再改一次');
  await audit(env.DB, who, '改設定：' + diffText(old.v, JSON.parse(v))).run();
  return json({ ver: old.ver + 1 });
}
const diffText = (a, b) => {
  const out = [];
  for (const p of b.P) { const o = a.P.find(x => x.id === p.id); if (!o) out.push('新增' + p.n); else for (const k of ['n', 'h', 'w', 'hide', 'wk', 'desc', 'portion']) if (JSON.stringify(o[k]) !== JSON.stringify(p[k])) out.push(`${p.n} ${k} ${JSON.stringify(o[k])}→${JSON.stringify(p[k])}`); }
  for (const k of ['cw', 'sp', 'ov', 'runs']) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(`${k} ${JSON.stringify(a[k])}→${JSON.stringify(b[k])}`);
  return out.join('；').slice(0, 2000);
};
async function putShop(req, env, who) {
  needBoss(who);
  await limit(env.DB, req, 'bank', 8, 15);
  const b = await body(req); if (!await whoIs(env, b.password)) fail(401, '密碼不對，沒有儲存');
  const s = { bank: text(b.bank, 20), code: digits(b.code).slice(0, 3), acct: digits(b.acct).slice(0, 16), contact: text(b.contact, 60), open: b.open === true };
  if (s.open && (!s.bank || s.code.length !== 3 || s.acct.length < 10)) fail(400, '要先填好銀行、3 碼代碼和帳號，才能開放接單');
  if (s.open) { if (!sheetsReady(env)) fail(400, '還沒設定 Google 試算表，不能開放接單'); try { await tabs(env); } catch (e) { console.error(e.message); fail(502, '連不上 Google 試算表，請檢查金鑰、試算表 ID，以及有沒有共用給服務帳戶'); } }
  await env.DB.batch([env.DB.prepare("INSERT INTO kv (k,v) VALUES ('shop',?1) ON CONFLICT(k) DO UPDATE SET v=?1,ver=ver+1").bind(JSON.stringify(s)), audit(env.DB, who, `改收款設定，帳號末四碼 ${s.acct.slice(-4)}，${s.open ? '開放' : '關閉'}接單`)]);
  return json({ shop: s });
}
// 每個操作：什麼狀態可以按、按了變成什麼
const ACTS = {
  pay: [o => !o.paid, (o, t, who) => ({ paid: 1, paid_at: t, paid_by: who })],
  unpay: [o => o.paid && o.s === 0, () => ({ paid: 0, paid_at: null, paid_by: null })],
  pack: [o => o.paid && o.s === 0, () => ({ s: 1 })],
  done: [o => o.paid && o.s === 1, (o, t) => ({ s: 2, done_at: t })],
  back: [o => o.s > 0, o => ({ s: o.s - 1, done_at: null })],
  cancel: [o => o.s < 2, () => ({ cancelled: 1 })],
  restore: [() => true, () => ({})], // 試算表那一列被刪掉時補回來
};
async function act(req, env, who, no) {
  const { act: a } = await body(req); if (!Object.hasOwn(ACTS, a)) fail(400, '不認得的操作');
  if (a === 'cancel' || a === 'unpay') needBoss(who);
  if (!sheetsReady(env)) fail(503, '還沒設定 Google 試算表，狀態沒有更新');
  return withLock(env, async () => {
    const o = await env.DB.prepare('SELECT * FROM orders WHERE no=? AND sync=1 AND cancelled=0').bind(no).first(), [can, change] = ACTS[a];
    if (!o || !can(o)) fail(409, '這筆訂單的狀態已經變了，畫面已更新');
    const n = { ...o, ...change(o, Date.now(), who) };
    await env.DB.prepare('UPDATE orders SET dirty=1 WHERE no=?').bind(no).run();
    let found;
    try { found = a === 'restore' ? !!await upsertRow(env, o.day, sheetRow(n)) : await updateRow(env, o.day, sheetRow(n)); }
    catch (e) { console.error('status not in sheet', e.message); fail(502, '試算表寫入失敗，狀態沒有更新，請再按一次'); }
    if (!found) fail(424, '試算表裡找不到這筆訂單，可能被刪掉了，狀態沒有更新');
    await env.DB.batch([env.DB.prepare('UPDATE orders SET paid=?,paid_at=?,paid_by=?,s=?,done_at=?,cancelled=?,dirty=0 WHERE no=?').bind(n.paid, n.paid_at, n.paid_by, n.s, n.done_at, n.cancelled, no), audit(env.DB, who, `${no} ${a}`)]);
    return json({ ok: true });
  });
}

// ---- 每天自動檢查 ----
const KEEP_MS = 7 * 864e5;
async function daily(env, now) {
  await init(env.DB);
  await env.DB.batch([ // 沒送出的報價、過期登入、超過 7 天仍沒送成功的資料
    env.DB.prepare('DELETE FROM quotes WHERE created<?').bind(now - 48 * 3600e3), env.DB.prepare('DELETE FROM sessions WHERE exp<?').bind(now), env.DB.prepare('DELETE FROM hits WHERE reset<?').bind(now),
    env.DB.prepare("DELETE FROM files WHERE id IN (SELECT 'shot:'||no FROM orders WHERE sync=0 AND created<=?)").bind(now - KEEP_MS), env.DB.prepare('DELETE FROM orders WHERE sync=0 AND created<=?').bind(now - KEEP_MS),
  ]);
  if (!sheetsReady(env)) return;
  await withLock(env, async () => {
    // 只刪「已完成」且完成滿 7 天的訂單；先刪試算表，成功才刪資料庫，失敗就留到隔天再試
    const old = (await env.DB.prepare('SELECT no,day FROM orders WHERE sync=1 AND cancelled=0 AND s=2 AND done_at IS NOT NULL AND done_at<=? ORDER BY day LIMIT 1000').bind(now - KEEP_MS).all()).results;
    const all = await tabs(env), days = [...new Set(old.map(o => o.day))].slice(0, 12);
    for (const day of days) {
      const nos = old.filter(o => o.day === day).map(o => o.no);
      try {
        await deleteRows(env, day, all, nos);
        await env.DB.batch([env.DB.prepare("DELETE FROM files WHERE id IN (SELECT 'shot:'||value FROM json_each(?))").bind(JSON.stringify(nos)), env.DB.prepare('DELETE FROM orders WHERE no IN (SELECT value FROM json_each(?))').bind(JSON.stringify(nos)), audit(env.DB, '系統', `刪除完成滿 7 天的訂單 ${nos.length} 筆（${day}）`)]);
      } catch (e) { console.error('cleanup failed', day, e.message); }
    }
    for (const o of (await env.DB.prepare('SELECT * FROM orders WHERE sync=1 AND dirty=1 LIMIT 4').all()).results)
      try { if (await updateRow(env, o.day, sheetRow(o))) await env.DB.prepare('UPDATE orders SET dirty=0 WHERE no=?').bind(o.no).run(); } catch (e) { console.error('repair failed', e.message); }
  });
}

async function putPhoto(req, env, who, id) {
  needBoss(who);
  const b = await body(req, 1300000), img = typeof b.img === 'string' && jpeg(b.img); if (!img) fail(400, '照片格式不對或太大');
  const old = await getKv(env.DB, 'store', DEFAULT_STORE), p = old.v.P.find(p => p.id === id); if (!p) fail(404, '沒有這個品項');
  const P = old.v.P.map(p => p.id === id ? { ...p, ph: Date.now() } : p);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO files (id,data) VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET data=?2').bind('photo:' + id, img),
    env.DB.prepare("INSERT INTO kv (k,v) VALUES ('store',?1) ON CONFLICT(k) DO UPDATE SET v=?1,ver=ver+1").bind(JSON.stringify({ ...old.v, P })),
    audit(env.DB, who, '換照片：' + p.n)]);
  return json({ ok: true });
}
async function file(env, id, cache) {
  const r = await env.DB.prepare('SELECT data FROM files WHERE id=?').bind(id).first(); if (!r) fail(404, '沒有圖片');
  return new Response(new Uint8Array(r.data), { headers: { 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': cache } });
}

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname, m = req.method, is = (a, b) => m === a && p === b;
  if (m !== 'GET' && req.headers.get('origin') !== url.origin) fail(403, '來源不對');
  await init(env.DB);
  if (is('GET', '/api/config')) return config(env);
  if (m === 'GET' && p.startsWith('/api/photo/')) return file(env, 'photo:' + p.slice(11), 'public, max-age=31536000, immutable');
  if (is('POST', '/api/checkout')) return checkout(req, env);
  if (is('POST', '/api/orders')) return placeOrder(req, env);
  if (is('POST', '/api/lookup')) return lookup(req, env);
  if (is('POST', '/api/login')) return login(req, env);
  if (p.startsWith('/api/admin/')) { // 以下全部要登入
    const { id, who } = await session(req, env);
    if (is('POST', '/api/admin/logout')) { await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(id).run(); return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) }); }
    if (is('GET', '/api/admin/state')) return state(env, who);
    if (is('PUT', '/api/admin/store')) return putStore(req, env, who);
    if (is('PUT', '/api/admin/shop')) return putShop(req, env, who);
    if (m === 'PATCH' && p.startsWith('/api/admin/orders/')) return act(req, env, who, p.slice(18));
    if (m === 'PUT' && p.startsWith('/api/admin/photo/')) return putPhoto(req, env, who, p.slice(17));
    if (m === 'GET' && p.startsWith('/api/admin/shot/')) return file(env, 'shot:' + p.slice(16), 'private, no-store');
  }
  fail(404, '找不到');
}
export default {
  async fetch(req, env) {
    try { return await route(req, env); }
    catch (e) {
      if (e.status) return json({ error: e.message, field: e.field }, e.status);
      console.error(e.stack || e); // 不記錄客人資料
      return json({ error: new URL(req.url).pathname === '/api/orders' ? '訂單還沒有成功送出。如果已經匯款，請不要重複匯款，稍等一下再按一次「確認送出訂單」' : '系統忙碌，請稍後再試', field: 'last5' }, 500);
    }
  },
  scheduled(event, env, ctx) { ctx.waitUntil(daily(env, event.scheduledTime)); },
};
