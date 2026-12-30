import { test, expect } from '@playwright/test';
import { calendar, feeFor, orderProblem, sells, weekday } from '../public/rules.js';
import { DEFAULT_STORE as S, cleanStore } from '../src/store.js';
const at = s => Date.parse(s + '+08:00'), on = (store, y, now) => calendar(store, now).find(d => d.y === y);

test('鵝只有週六、週日可以訂', () => {
  for (const d of calendar(S, at('2026-12-30T12:00'))) expect(d.on.includes('goose'), d.y).toBe([6, 0].includes(weekday(d.y)));
});
test('單獨打開或關掉某一天的鵝，不影響其他天', () => {
  const s = { ...S, ov: { '2027-01-01': { goose: true }, '2027-01-02': { goose: false } } }, g = s.P.find(p => p.id === 'goose');
  expect(sells(s, g, '2027-01-01')).toBe(true); expect(sells(s, g, '2027-01-02')).toBe(false); expect(sells(s, g, '2027-01-09')).toBe(true);
});
test('前一天 17:00 截止、週一公休、特定日期優先', () => {
  expect(on(S, '2026-12-31', at('2026-12-30T16:59')).x).toBe(''); expect(on(S, '2026-12-31', at('2026-12-30T17:00')).x).toBe('已截止');
  expect(on(S, '2027-01-04', at('2026-12-30T12:00')).x).toBe('公休');
  const s = { ...S, sp: [{ id: 1, a: '2027-01-04', b: '2027-01-04', t: 'on', r: '' }, { id: 2, a: '2027-01-05', b: '2027-01-06', t: 'off', r: '店休' }] };
  expect(on(s, '2027-01-04', at('2026-12-30T12:00')).x).toBe(''); expect(on(s, '2027-01-06', at('2026-12-30T12:00'))).toMatchObject({ x: '公休', r: '店休' });
});
test('運費分級與 4 公里界線', () => {
  expect([1, 2000, 2001, 3000, 3001, 4000, 4001].map(feeFor)).toEqual([80, 80, 90, 90, 100, 100, null]);
});
test('外送不能只買雞湯筍絲，自取可以', () => {
  expect(orderProblem('pick', { bamboo: 1 }, S.P)).toBe(''); expect(orderProblem('ship', { bamboo: 1 }, S.P)).toContain('至少訂購半隻雞');
  expect(orderProblem('ship', { bamboo: 1, 'corn-h': 1 }, S.P)).toBe(''); expect(orderProblem('pick', {}, S.P)).toBe('請先選商品');
});
test('店家設定會檢查：價格、公休、不能刪品項', () => {
  const c = f => { const s = structuredClone(S); f(s); return () => cleanStore(s, S, '2026-12-30'); };
  expect(c(() => {})).not.toThrow(); expect(c(s => { s.P[0].h = -5; })).toThrow('價格'); expect(c(s => { s.cw = [0, 1, 2, 3, 4, 5, 6]; })).toThrow('公休'); expect(c(s => { s.P.pop(); })).toThrow('不能刪除');
});
