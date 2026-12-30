// 測試用的假 Google：檢查服務帳戶簽章，並模擬試算表的分頁、寫入、刪除列
import http from 'node:http';
import { verify } from 'node:crypto';
export function startSheets(publicKey, port = 8797) {
  let sheets = {}, id = 1, log = [], fail = null, slow = 0;
  const send = (res, o, s = 200) => { res.statusCode = s; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
  http.createServer((req, res) => {
    let t = ''; req.on('data', c => t += c).on('end', async () => {
      const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname), b = t && t[0] === '{' ? JSON.parse(t) : null;
      if (p === '/token') {
        const [h, c, s] = new URLSearchParams(t).get('assertion').split('.'), ok = verify('RSA-SHA256', Buffer.from(h + '.' + c), publicKey, Buffer.from(s, 'base64url'));
        return ok ? send(res, { access_token: 'good', expires_in: 3600 }) : send(res, {}, 401);
      }
      if (p === '/_dump') return send(res, { tabs: Object.fromEntries(Object.entries(sheets).map(([k, v]) => [k, v.rows])), log });
      if (p === '/_set') { if ('fail' in b) fail = b.fail; if ('slow' in b) slow = b.slow; if (b.clearLog) log = []; if (b.removeRow) for (const s of Object.values(sheets)) s.rows = s.rows.filter(r => r[0] !== b.removeRow); return send(res, {}); }
      if (req.headers.authorization !== 'Bearer good') return send(res, {}, 401);
      const [, tab, r] = p.match(/^\/v4\/spreadsheets\/test-sheet\/values\/'(.+)'!([A-Z0-9:]+)/) || [];
      const op = p.endsWith(':batchUpdate') ? (b.requests[0].addSheet ? 'addSheet' : 'delete') : p.endsWith(':append') ? 'append' : req.method === 'PUT' ? 'update' : 'read';
      log.push(op); if (slow) await new Promise(ok => setTimeout(ok, slow));
      const f = fail; if (f?.op === op && !f.after) return send(res, {}, 500);
      let out = {};
      if (op === 'addSheet') { const n = b.requests[0].addSheet.properties.title; if (sheets[n]) return send(res, {}, 400); sheets[n] = { id: id++, rows: [] }; }
      else if (op === 'delete') for (const { deleteDimension: { range: g } } of b.requests) Object.values(sheets).find(s => s.id === g.sheetId).rows.splice(g.startIndex, g.endIndex - g.startIndex);
      else if (tab) {
        const s = sheets[tab]; if (!s) return send(res, {}, 400);
        if (op === 'append') s.rows.push(b.values[0]); else if (op === 'update') s.rows[Number(r.match(/\d+/)[0]) - 1] = b.values[0]; else out = { values: s.rows.map(x => [x[0]]) };
      } else out = { sheets: Object.entries(sheets).map(([title, s]) => ({ properties: { title, sheetId: s.id } })) };
      if (f?.op === op && f.after) return send(res, {}, 500); // 其實寫進去了，但回應失敗
      send(res, out);
    });
  }).listen(port);
}
