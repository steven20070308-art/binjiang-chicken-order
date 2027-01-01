// 客人頁和後端共用的訂購規則。後端一定會再驗證一次。
export const SLOTS = ['7:00','7:30','8:00','8:30','9:00','9:30','10:00','10:30','11:00','11:30','12:00'];
export const TAGS = ['雞凍多一點','幫我切好','整隻分兩盒','附雞湯'];
export const DAYS = 14, CUTOFF_HOUR = 17, MAX_QTY = 20, MAX_KM = 4;
// 放在 public/photos/ 的預設照片；店家頁換過照片就以店家的為準，都沒有才顯示示意圖
const PHOTOS = ['corn', 'luhua', 'silkie', 'dagong', 'cane', 'salt'];
export const photoOf = p => p.ph ? `/api/photo/${p.id}?v=${p.ph}` : PHOTOS.includes(p.id) ? `/photos/${p.id}.jpg` : '';
export const TERMS_VERSION = '2027-01-01';

const pad = n => String(n).padStart(2, '0');
export const weekday = y => { const [a, m, d] = y.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)).getUTCDay(); };
export const addDays = (y, n) => { const [a, m, d] = y.split('-').map(Number), t = new Date(Date.UTC(a, m - 1, d + n)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
export const isDate = y => typeof y === 'string' && /^\d{4}-\d\d-\d\d$/.test(y) && addDays(y, 0) === y;
export const label = y => { const [, m, d] = y.split('-').map(Number); return `${m}/${d}（${'日一二三四五六'[weekday(y)]}）`; };
export const taipei = now => { const t = new Date(now + 8 * 3600e3); return { date: t.toISOString().slice(0, 10), hour: t.getUTCHours(), stamp: `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` }; };

export const special = (store, y) => store.sp.filter(s => s.a <= y && y <= s.b).pop();
export const isShut = (store, y) => { const s = special(store, y); return s ? s.t === 'off' : store.cw.includes(weekday(y)); };
// 順序：長期下架、公休、單日設定、每週固定販售日
export const sells = (store, p, y) => !p.hide && !isShut(store, y) && (store.ov[y]?.[p.id] ?? p.wk.includes(weekday(y)));
export const calendar = (store, now) => {
  const t = taipei(now);
  return Array.from({ length: DAYS }, (_, i) => {
    const y = addDays(t.date, i + 1), shut = isShut(store, y);
    return { y, x: shut ? '公休' : i === 0 && t.hour >= CUTOFF_HOUR ? '已截止' : '', r: shut ? special(store, y)?.r || '' : '', on: store.P.filter(p => sells(store, p, y)).map(p => p.id) };
  });
};

export const variants = p => p.u !== '隻' ? [{ k: p.id, u: '每' + p.u, p: p.w }] : [{ k: p.id + '-h', u: '半隻', p: p.h }, { k: p.id + '-w', u: '整隻', p: p.w }].filter(v => v.p);
// 自取可以只買加購品（每包、每份賣的）；外送至少要有一份雞肉
export function orderProblem(how, q, products) {
  const has = products.flatMap(p => variants(p).filter(v => q[v.k] > 0).map(() => p));
  if (!has.length) return '請先選商品';
  if (how !== 'pick' && has.every(p => p.u !== '隻')) return '外送需至少訂購半隻雞，其他品項可另外加購。';
  return '';
}

// ---- 外送場：老闆開的場次，每場可以有好幾個取貨點 ----
export const HOLD_MIN = 30; // 進到匯款頁後，限量先保留幾分鐘
export const boxesOf = lines => lines.reduce((a, l) => a + (l.u === '整隻' ? 2 : l.u === '半隻' ? 1 : 0) * l.c, 0); // 半隻 1 盒、整隻 2 盒，每包、每份的不算
export const runSells = (run, p) => !p.hide && !run.off.includes(p.id);
// 場次時間都是台灣時間 YYYY-MM-DDTHH:MM，可以直接比大小
export const runState = (run, used, now) => { const t = new Date(now + 8 * 3600e3).toISOString().slice(0, 16); return t >= run.close ? '已截止' : run.cap && used >= run.cap ? '完售' : run.open && t < run.open ? '尚未開放' : ''; };
export const feeFor = meters => meters <= 2000 ? 80 : meters <= 3000 ? 90 : meters <= 4000 ? 100 : null;
