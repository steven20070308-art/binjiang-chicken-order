import { isDate, addDays } from '../public/rules.js';
const all = [1, 2, 3, 4, 5, 6, 0];
const P = (id, n, h, w, x = {}) => ({ id, n, h, w, u: h ? '隻' : '包', hide: false, wk: all, desc: '', portion: '', ph: 0, ...x });
export const DEFAULT_STORE = {
  cw: [1], sp: [], ov: {},
  P: [
    P('corn', '香甜玉米雞', 350, 700), P('luhua', '蘆花雞', 450, 900), P('silkie', '烏骨雞', 450, 900), P('dagong', '大公雞', 380, 750),
    P('cane', '甘蔗燻香雞', 280, 550, { desc: '甘蔗燻香口味' }), P('salt', '鹽水甜味雞', 280, 550, { desc: '鹽水帶甜口味' }),
    P('goose', '鵝', 750, 1550, { wk: [6, 0] }),
    P('goosefront', '鵝前胸', null, 380, { u: '份', wk: [6, 0], portion: '1/4 隻' }), P('gooseleg', '鵝後腿', null, 380, { u: '份', wk: [6, 0], portion: '1/4 隻' }), P('goosehead', '鵝頭', null, 60, { u: '份', wk: [6, 0] }),
    P('bamboo', '雞湯筍絲', null, 60, { desc: '雞湯口味的筍絲', portion: '每包一份' }),
  ],
};
const text = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const days = v => Array.isArray(v) ? [...new Set(v)].filter(n => Number.isInteger(n) && n >= 0 && n <= 6) : [];
const price = v => v === null || (Number.isInteger(v) && v > 0 && v < 100000);
// 店家送來的設定逐欄檢查，回傳乾淨的資料；有問題就丟出錯誤
const isTime = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v), isStamp = v => typeof v === 'string' && isDate(v.slice(0, 10)) && v[10] === 'T' && isTime(v.slice(11));
function cleanRuns(runs, bad, ids, today) {
  if (!Array.isArray(runs) || runs.length > 60) bad('場次資料不對');
  const seen = new Set();
  return runs.map(r => {
    const name = text(r.name, 20), off = Array.isArray(r.off) ? [...new Set(r.off)].filter(i => ids.has(i)) : [];
    if (!/^[a-z0-9]{1,24}$/.test(r.id) || seen.has(r.id)) bad('場次編號不對');
    seen.add(r.id);
    if (!name) bad('請填場次名稱');
    if (!isDate(r.day)) bad(name + '的日期不對');
    if (!Array.isArray(r.points) || !r.points.length || r.points.length > 12) bad(name + '至少要有一個取貨點，最多 12 個');
    const pids = new Set(), points = r.points.map(p => {
      const place = text(p.place, 40);
      if (!/^[a-z0-9]{1,24}$/.test(p.id) || pids.has(p.id)) bad('取貨點編號不對');
      pids.add(p.id);
      if (!place) bad(name + '有取貨點還沒填地點');
      if (!isTime(p.a) || !isTime(p.b) || p.b <= p.a) bad(place + '的時間不對，結束要比開始晚');
      return { id: p.id, a: p.a, b: p.b, place, addr: text(p.addr, 80) };
    }).sort((x, y) => x.a < y.a ? -1 : x.a > y.a ? 1 : 0);
    if (!Number.isInteger(r.cap) || r.cap < 0 || r.cap > 9999) bad(name + '的限量不對');
    if (!isStamp(r.close) || r.close > r.day + 'T' + points[0].a) bad(name + '的截止時間要在第一個取貨點開始之前');
    if (r.open && (!isStamp(r.open) || r.open >= r.close)) bad(name + '的開放時間要比截止時間早');
    if (off.length === ids.size) bad(name + '至少要賣一個品項');
    return { id: r.id, name, day: r.day, open: r.open || '', close: r.close, cap: r.cap, hide: !!r.hide, off, points };
  }).filter(r => r.day >= addDays(today, -7)).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0);
}
export function cleanStore(s, old, today) {
  const bad = m => { throw Object.assign(new Error(m), { status: 400 }); };
  if (!s || !Array.isArray(s.P) || !Array.isArray(s.sp) || typeof s.ov !== 'object' || !s.ov) bad('設定格式不對');
  const cw = days(s.cw); if (cw.length === 7) bad('不能七天都公休');
  if (s.P.length > 60 || s.sp.length > 100) bad('設定太多筆');
  const ids = new Set(), names = new Set();
  const P = s.P.map(p => {
    const n = text(p.n, 20).replace(/\s/g, ''), wk = days(p.wk);
    if (!/^[a-z0-9]{1,24}$/.test(p.id) || ids.has(p.id)) bad('品項編號不對');
    if (!n || names.has(n)) bad('品名空白或重複');
    if (!['隻', '包', '份'].includes(p.u) || !price(p.h) || !price(p.w) || (p.u !== '隻' ? !p.w || p.h : !p.h && !p.w)) bad(n + '的價格不對');
    if (!wk.length) bad(n + '至少要有一天賣');
    ids.add(p.id); names.add(n);
    return { id: p.id, n, h: p.h, w: p.w, u: p.u, hide: !!p.hide, wk, desc: text(p.desc, 60), portion: text(p.portion, 40), ph: old.P.find(o => o.id === p.id)?.ph || 0 };
  });
  if (old.P.some(o => !ids.has(o.id))) bad('品項不能刪除，請改用長期下架');
  const sp = s.sp.map(x => { if (!isDate(x.a) || !isDate(x.b) || x.b < x.a || !['off', 'on'].includes(x.t)) bad('特定日期不對'); return { id: Number(x.id) || 0, a: x.a, b: x.b, t: x.t, r: text(x.r, 20) }; }).filter(x => x.b >= addDays(today, -1));
  const ov = {};
  for (const [y, m] of Object.entries(s.ov)) if (isDate(y) && y >= today && m && typeof m === 'object') { const e = Object.entries(m).filter(([k, v]) => ids.has(k) && typeof v === 'boolean'); if (e.length) ov[y] = Object.fromEntries(e); }
  return { cw, sp, ov, P, runs: cleanRuns(s.runs ?? old.runs ?? [], bad, ids, today) }; // 舊版店家頁存檔時沒有 runs，保留原本的
}
