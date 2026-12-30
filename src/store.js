import { isDate, addDays } from '../public/rules.js';
const all = [1, 2, 3, 4, 5, 6, 0];
const P = (id, n, h, w, x = {}) => ({ id, n, h, w, u: h ? '隻' : '包', hide: false, wk: all, desc: '', portion: '', ph: 0, ...x });
export const DEFAULT_STORE = {
  cw: [1], sp: [], ov: {},
  P: [
    P('corn', '香甜玉米雞', 350, 700), P('luhua', '蘆花雞', 450, 900), P('silkie', '烏骨雞', 450, 900), P('dagong', '大公雞', 375, 750),
    P('cane', '甘蔗燻香雞', 280, 550, { desc: '甘蔗燻香口味' }), P('salt', '鹽水甜味雞', 280, 550, { desc: '鹽水帶甜口味' }),
    P('goose', '鵝', 775, 1550, { wk: [6, 0] }), P('bamboo', '雞湯筍絲', null, 60, { desc: '雞湯口味的筍絲', portion: '每包一份' }),
  ],
};
const text = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const days = v => Array.isArray(v) ? [...new Set(v)].filter(n => Number.isInteger(n) && n >= 0 && n <= 6) : [];
const price = v => v === null || (Number.isInteger(v) && v > 0 && v < 100000);
// 店家送來的設定逐欄檢查，回傳乾淨的資料；有問題就丟出錯誤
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
    if (!['隻', '包'].includes(p.u) || !price(p.h) || !price(p.w) || (p.u === '包' ? !p.w || p.h : !p.h && !p.w)) bad(n + '的價格不對');
    if (!wk.length) bad(n + '至少要有一天賣');
    ids.add(p.id); names.add(n);
    return { id: p.id, n, h: p.h, w: p.w, u: p.u, hide: !!p.hide, wk, desc: text(p.desc, 60), portion: text(p.portion, 40), ph: old.P.find(o => o.id === p.id)?.ph || 0 };
  });
  if (old.P.some(o => !ids.has(o.id))) bad('品項不能刪除，請改用長期下架');
  const sp = s.sp.map(x => { if (!isDate(x.a) || !isDate(x.b) || x.b < x.a || !['off', 'on'].includes(x.t)) bad('特定日期不對'); return { id: Number(x.id) || 0, a: x.a, b: x.b, t: x.t, r: text(x.r, 20) }; }).filter(x => x.b >= addDays(today, -1));
  const ov = {};
  for (const [y, m] of Object.entries(s.ov)) if (isDate(y) && y >= today && m && typeof m === 'object') { const e = Object.entries(m).filter(([k, v]) => ids.has(k) && typeof v === 'boolean'); if (e.length) ov[y] = Object.fromEntries(e); }
  return { cw, sp, ov, P };
}
