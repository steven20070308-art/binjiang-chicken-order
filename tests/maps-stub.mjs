// 測試用的假地圖服務：地址寫「3000公尺」就回 3000
import http from 'node:http';
http.createServer((req, res) => {
  let t = ''; req.on('data', c => t += c).on('end', () => {
    const a = t ? JSON.parse(t).destination.address : '', m = Number(a.match(/(\d+)公尺/)?.[1]);
    if (a.includes('地圖故障')) { res.statusCode = 500; return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ routes: [{ distanceMeters: m || 1000 }], geocodingResults: { destination: a.includes('只有路名') ? { partialMatch: true, type: ['route'] } : { type: ['street_address'] } } }));
  });
}).listen(8798);
