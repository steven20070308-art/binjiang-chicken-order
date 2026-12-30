// 透過 Google Sheets API 讀寫訂單試算表。服務帳戶金鑰只存在後端的密鑰設定。
export const HEADER = ['訂單編號', '建立時間', '取貨日期', '取貨時間', '取貨方式', '品項與數量', '商品金額', '運費', '總金額', '姓名', '電話', '外送地址', '備註', '匯款末五碼', '訂單狀態', '完成時間', '提醒'];
const LAST = 'Q';
export const sheetsReady = env => !!(env.GOOGLE_SERVICE_ACCOUNT && env.SHEET_ID);

const b64 = x => btoa(typeof x === 'string' ? x : String.fromCharCode(...new Uint8Array(x))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let cached = { key: '', token: '', exp: 0 };
async function token(env) {
  if (cached.key === env.GOOGLE_SERVICE_ACCOUNT && cached.exp > Date.now() + 60e3) return cached.token;
  const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT), now = Math.floor(Date.now() / 1000), url = env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  const der = Uint8Array.from(atob(sa.private_key.replace(/\\n/g, '\n').replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const jwt = head + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head)));
  const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  if (!r.ok) throw new Error('google token ' + r.status);
  const j = await r.json();
  cached = { key: env.GOOGLE_SERVICE_ACCOUNT, token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}
async function call(env, method, path, body) {
  const url = `${env.SHEETS_URL || 'https://sheets.googleapis.com'}/v4/spreadsheets/${env.SHEET_ID}${path}`;
  const r = await fetch(url, { method, signal: AbortSignal.timeout(8000), headers: { authorization: 'Bearer ' + await token(env), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) { if (r.status === 401) cached.exp = 0; await r.body?.cancel(); throw new Error(`sheets ${method} ${r.status}`); } // 不把內容寫進 log，避免留下個資
  return r.json();
}
const range = (tab, r) => '/values/' + encodeURIComponent(`'${tab}'!${r}`);
export const tabs = async env => new Map(((await call(env, 'GET', '?fields=' + encodeURIComponent('sheets.properties(sheetId,title)'))).sheets || []).map(s => [s.properties.title, s.properties.sheetId]));
const columnA = async (env, tab) => ((await call(env, 'GET', range(tab, 'A:A'))).values || []).map(r => r[0] ?? '');

async function ensureTab(env, tab) {
  if (!(await tabs(env)).has(tab)) {
    try { await call(env, 'POST', ':batchUpdate', { requests: [{ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }] }); }
    catch (e) { if (!(await tabs(env)).has(tab)) throw e; } // 別人剛建好就沿用
  }
  const ids = await columnA(env, tab);
  if (ids[0] !== HEADER[0]) {
    if (ids[0]) throw new Error('sheet header changed');
    await call(env, 'PUT', range(tab, `A1:${LAST}1`) + '?valueInputOption=RAW', { values: [HEADER] });
  }
  return ids;
}
const write = (env, tab, n, row) => call(env, 'PUT', range(tab, `A${n}:${LAST}${n}`) + '?valueInputOption=RAW', { values: [row] });
// 新訂單：已經有同編號就更新那一列，不會多一列
export async function upsertRow(env, tab, row) {
  const at = (await ensureTab(env, tab)).indexOf(row[0]);
  if (at > 0) return write(env, tab, at + 1, row);
  return call(env, 'POST', range(tab, `A1:${LAST}1`) + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { values: [row] });
}
// 改狀態：只能更新既有的那一列，找不到回傳 false
export async function updateRow(env, tab, row) {
  if (!(await tabs(env)).has(tab)) return false;
  const at = (await columnA(env, tab)).indexOf(row[0]); if (at < 1) return false;
  await write(env, tab, at + 1, row); return true;
}
// 刪除整列（含所有個資），保留分頁和標題列
export async function deleteRows(env, tab, all, nos) {
  if (!all.has(tab)) return;
  const want = new Set(nos), rows = (await columnA(env, tab)).flatMap((v, i) => i > 0 && want.has(v) ? [i] : []).reverse();
  if (rows.length) await call(env, 'POST', ':batchUpdate', { requests: rows.map(i => ({ deleteDimension: { range: { sheetId: all.get(tab), dimension: 'ROWS', startIndex: i, endIndex: i + 1 } } })) });
}
