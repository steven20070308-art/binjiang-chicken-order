import { SLOTS, TAGS, MAX_QTY, TERMS_VERSION, calendar, taipei, addDays, label, variants, orderProblem, feeFor, isDate } from '../public/rules.js';
import { DEFAULT_STORE, cleanStore } from './store.js';
import { distance } from './distance.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS quotes (token TEXT PRIMARY KEY, created INTEGER NOT NULL, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS orders (no TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, day TEXT NOT NULL, phone TEXT NOT NULL, data TEXT NOT NULL, last5 TEXT NOT NULL, terms TEXT NOT NULL, attn TEXT NOT NULL DEFAULT '', paid INTEGER NOT NULL DEFAULT 0, s INTEGER NOT NULL DEFAULT 0, cancelled INTEGER NOT NULL DEFAULT 0, paid_at INTEGER, paid_by TEXT)`,
  `CREATE INDEX IF NOT EXISTS orders_day ON orders(day)`,
  `CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, data BLOB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, who TEXT NOT NULL, exp INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit (t INTEGER NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL)`,
];
let ready;
const init = db => ready ??= db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready = null; throw e; });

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

// ---- 客人 ----
const ask = shop => shop.contact ? '請聯絡店家：' + shop.contact : '請私訊店家';
// 依目前的價目和日期重算品項，不採信前端金額
function priceCart(store, q, day, now) {
  const cal = calendar(store, now).find(d => d.y === day);
  if (!cal) fail(400, '這個日期不能訂', 'day');
  if (cal.x) fail(409, label(day) + cal.x + '，請換一天', 'day');
  const lines = [], keys = new Map(store.P.flatMap(p => variants(p).map(v => [v.k, { p, v }])));
  for (const [k, n] of Object.entries(q)) {
    if (n === 0) continue;
    if (!Number.isInteger(n) || n < 0 || n > MAX_QTY || !keys.has(k)) fail(400, '商品或數量不對', 'day');
    const { p, v } = keys.get(k);
    if (!cal.on.includes(p.id)) fail(409, `${label(day)}不賣${p.n}，請換一天或拿掉`, 'day');
    lines.push({ id: p.id, k, n: p.n, u: v.u, c: n, t: `${p.n} ${v.u} × ${n}`, a: v.p * n });
  }
  return { lines, sub: lines.reduce((a, l) => a + l.a, 0) };
}
const publicOrder = d => ({ lines: d.lines.map(({ t, a }) => ({ t, a })), sub: d.sub, fee: d.fee, km: d.km, total: d.total, how: d.how, when: label(d.day) + (d.how === 'pick' ? ' ' + d.slot : ' 下午'), note: d.note });

async function config(env) {
  const { v: store } = await getKv(env.DB, 'store', DEFAULT_STORE), { v: shop } = await getShop(env.DB), now = Date.now();
  return json({ open: !!(shop.open && shop.acct), ship: !!(env.GOOGLE_MAPS_API_KEY && env.SHOP_ADDRESS), contact: shop.contact, days: calendar(store, now), terms: TERMS_VERSION, products: store.P.filter(p => !p.hide).map(({ hide, ...p }) => p) });
}
async function checkout(req, env) {
  await limit(env.DB, req, 'checkout', 20, 10);
  const b = await body(req), { v: store } = await getKv(env.DB, 'store', DEFAULT_STORE), { v: shop } = await getShop(env.DB);
  if (!shop.open || !shop.acct) fail(409, '目前沒有開放線上預訂，' + ask(shop));
  if (!['pick', 'ship'].includes(b.how)) fail(400, '請選取貨方式', 'how');
  if (!isDate(b.day)) fail(400, '請選日期', 'day');
  const q = b.q && typeof b.q === 'object' ? b.q : {};
  const { lines, sub } = priceCart(store, q, b.day, Date.now());
  const p = orderProblem(b.how, q, store.P); if (p) fail(400, p, 'how');
  const name = text(b.name, 30), phone = digits(b.phone);
  if (!name) fail(400, '請填姓名', 'name');
  if (!/^09\d{8}$/.test(phone)) fail(400, '手機要 09 開頭、共 10 碼', 'phone');
  let slot = '', address = '', km = null, fee = 0;
  if (b.how === 'pick') { slot = b.slot; if (!SLOTS.includes(slot)) fail(400, '請選到攤時間', 'slot'); }
  else {
    address = text(b.address, 120); if (address.length < 6) fail(400, '請填完整地址', 'address');
    const r = await distance(env, address);
    if (r.error === 'address') fail(400, '找不到這個地址，請填完整的縣市、路名和門牌', 'address');
    if (r.error) fail(503, '現在無法計算運費，請改到攤自取，或' + ask(shop), 'address');
    km = Math.round(r.meters / 100) / 10; fee = feeFor(r.meters);
    if (fee === null) fail(409, `這個地址距離攤位約 ${(r.meters / 1000).toFixed(2)} 公里，超過 4 公里無法外送。請改到攤自取，或${ask(shop)}`, 'address');
  }
  const note = [...(Array.isArray(b.tags) ? TAGS.filter(t => b.tags.includes(t)) : []), text(b.note, 200)].filter(Boolean).join('、');
  const d = { q, lines, sub, fee, km, total: sub + fee, how: b.how, day: b.day, slot, address, name, phone, note }, token = random(20), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO quotes (token,created,data) VALUES (?,?,?)').bind(token, now, JSON.stringify(d)),
    env.DB.prepare('DELETE FROM quotes WHERE created<?').bind(now - 48 * 3600e3),
    env.DB.prepare('DELETE FROM hits WHERE reset<?').bind(now),
  ]);
  return json({ token, ...publicOrder(d), address, name, phone, bank: { bank: shop.bank, code: shop.code, acct: shop.acct } });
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
  const old = await env.DB.prepare('SELECT no,data FROM orders WHERE token=?').bind(String(b.token)).first();
  if (old) return json({ no: old.no, ...publicOrder(JSON.parse(old.data)) }); // 連點或重送，回同一筆
  const row = await env.DB.prepare('SELECT created,data FROM quotes WHERE token=?').bind(String(b.token)).first(), { v: shop } = await getShop(env.DB);
  if (!row) fail(410, '這筆資料已過期。如果已經匯款，' + ask(shop), 'last5');
  const d = JSON.parse(row.data), { v: store } = await getKv(env.DB, 'store', DEFAULT_STORE);
  // 送出前再驗證一次品項規則（用報價當時的品項）
  const rule = !d.lines.length ? '請先選商品' : d.how === 'ship' && d.lines.every(l => l.u === '每包') ? '外送需至少訂購半隻雞，雞湯筍絲可另外加購。' : '';
  if (rule) fail(400, rule, 'last5');
  // 客人可能已經匯款，所以資料有變時照收，但標記給店家處理
  const attn = [];
  if (now - row.created > 3600e3) attn.push('超過 60 分鐘才送出');
  try { if (priceCart(store, d.q, d.day, now).sub !== d.sub) attn.push('價格已調整，客人照原價匯款'); } catch (e) { attn.push(e.message.replace(/，請.*$/, '')); }
  const shot = typeof b.shot === 'string' && b.shot ? jpeg(b.shot) : null;
  if (b.shot && !shot) attn.push('匯款截圖上傳失敗');
  for (let i = 0; i < 5; i++) {
    const no = orderNo();
    try {
      const st = [env.DB.prepare('INSERT INTO orders (no,token,created,day,phone,data,last5,terms,attn) VALUES (?,?,?,?,?,?,?,?,?)').bind(no, b.token, now, d.day, d.phone, JSON.stringify(d), b.last5, b.terms, attn.join('；'))];
      if (shot) st.push(env.DB.prepare('INSERT INTO files (id,data) VALUES (?,?)').bind('shot:' + no, shot));
      st.push(env.DB.prepare('DELETE FROM quotes WHERE token=?').bind(b.token));
      await env.DB.batch(st);
      return json({ no, ...publicOrder(d) });
    } catch (e) {
      const same = await env.DB.prepare('SELECT no FROM orders WHERE token=?').bind(b.token).first();
      if (same) return json({ no: same.no, ...publicOrder(d) });
      if (!/UNIQUE/.test(String(e))) throw e;
    }
  }
  fail(500, '送出失敗，請再按一次', 'last5');
}
async function lookup(req, env) {
  await limit(env.DB, req, 'lookup', 15, 10);
  const b = await body(req), o = await env.DB.prepare('SELECT * FROM orders WHERE no=? AND phone=?').bind(text(b.no, 12).toUpperCase(), digits(b.phone)).first();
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
async function state(env, who) {
  const since = addDays(taipei(Date.now()).date, -30);
  const [store, shop, rows] = await Promise.all([getKv(env.DB, 'store', DEFAULT_STORE), getShop(env.DB), env.DB.prepare(`SELECT o.*, EXISTS(SELECT 1 FROM files f WHERE f.id='shot:'||o.no) AS shot FROM orders o WHERE o.day>=? AND o.cancelled=0 ORDER BY o.created DESC LIMIT 2000`).bind(since).all()]);
  return json({ who, store: store.v, ver: store.ver, shop: shop.v, mapsReady: !!(env.GOOGLE_MAPS_API_KEY && env.SHOP_ADDRESS), orders: rows.results.map(o => {
    const d = JSON.parse(o.data);
    return { no: o.no, name: d.name, phone: d.phone, day: d.day, how: d.how, slot: d.slot, address: d.address, km: d.km, fee: d.fee, sub: d.sub, total: d.total, note: d.note, items: d.lines.map(l => [l.u === '每包' ? l.n : l.n + ' ' + l.u, l.c]), last5: o.last5, at: taipei(o.created).stamp, created: o.created, paid: !!o.paid, s: o.s, attn: o.attn, shot: !!o.shot };
  }) });
}
async function putStore(req, env, who) {
  const b = await body(req, 100000), old = await getKv(env.DB, 'store', DEFAULT_STORE);
  if (b.ver !== old.ver) fail(409, '別人剛改過設定，已更新成最新的，請再改一次');
  const v = JSON.stringify(cleanStore(b, old.v, taipei(Date.now()).date));
  const r = old.ver ? await env.DB.prepare("UPDATE kv SET v=?,ver=ver+1 WHERE k='store' AND ver=?").bind(v, old.ver).run() : await env.DB.prepare("INSERT OR IGNORE INTO kv (k,v,ver) VALUES ('store',?,1)").bind(v).run();
  if (!r.meta.changes) fail(409, '別人剛改過設定，已更新成最新的，請再改一次');
  await audit(env.DB, who, '改設定：' + diffText(old.v, JSON.parse(v))).run();
  return json({ ver: old.ver + 1 });
}
const diffText = (a, b) => {
  const out = [];
  for (const p of b.P) { const o = a.P.find(x => x.id === p.id); if (!o) out.push('新增' + p.n); else for (const k of ['n', 'h', 'w', 'hide', 'wk', 'desc', 'portion']) if (JSON.stringify(o[k]) !== JSON.stringify(p[k])) out.push(`${p.n} ${k} ${JSON.stringify(o[k])}→${JSON.stringify(p[k])}`); }
  for (const k of ['cw', 'sp', 'ov']) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(`${k} ${JSON.stringify(a[k])}→${JSON.stringify(b[k])}`);
  return out.join('；').slice(0, 2000);
};
async function putShop(req, env, who) {
  await limit(env.DB, req, 'bank', 8, 15);
  const b = await body(req); if (!await whoIs(env, b.password)) fail(401, '密碼不對，沒有儲存');
  const s = { bank: text(b.bank, 20), code: digits(b.code).slice(0, 3), acct: digits(b.acct).slice(0, 16), contact: text(b.contact, 60), open: b.open === true };
  if (s.open && (!s.bank || s.code.length !== 3 || s.acct.length < 10)) fail(400, '要先填好銀行、3 碼代碼和帳號，才能開放接單');
  await env.DB.batch([env.DB.prepare("INSERT INTO kv (k,v) VALUES ('shop',?1) ON CONFLICT(k) DO UPDATE SET v=?1,ver=ver+1").bind(JSON.stringify(s)), audit(env.DB, who, `改收款設定，帳號末四碼 ${s.acct.slice(-4)}，${s.open ? '開放' : '關閉'}接單`)]);
  return json({ shop: s });
}
const ACTS = { pay: ['paid=1,paid_at=?1,paid_by=?2', 'paid=0'], unpay: ['paid=0,paid_at=NULL,paid_by=NULL', 'paid=1 AND s=0'], pack: ['s=1', 'paid=1 AND s=0'], done: ['s=2', 'paid=1 AND s=1'], back: ['s=s-1', 's>0'], cancel: ['cancelled=1', 's<2'] };
async function act(req, env, who, no) {
  const { act: a } = await body(req); if (!Object.hasOwn(ACTS, a)) fail(400, '不認得的操作');
  const [set, where] = ACTS[a];
  const st = env.DB.prepare(`UPDATE orders SET ${set} WHERE no=?3 AND cancelled=0 AND ${where} AND ?1>0 AND ?2<>''`).bind(Date.now(), who, no);
  if (!(await st.run()).meta.changes) fail(409, '這筆訂單的狀態已經變了，畫面已更新');
  await audit(env.DB, who, `${no} ${a}`).run();
  return json({ ok: true });
}
async function putPhoto(req, env, who, id) {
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
      return json({ error: '系統忙碌，請稍後再試' }, 500);
    }
  },
};
