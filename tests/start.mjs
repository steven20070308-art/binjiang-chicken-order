// 每次測試都用全新的本機資料庫、假地圖和假試算表
import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { startSheets } from './sheets-stub.mjs';
rmSync('.wrangler/test', { recursive: true, force: true });
await import('./maps-stub.mjs');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
startSheets(publicKey);
const v = {
  BOSS_PASSWORD: 'boss-test-password', STAFF_PASSWORD: 'staff-test-password', SHOP_ADDRESS: '測試攤位', GOOGLE_MAPS_API_KEY: 'test', MAPS_URL: 'http://127.0.0.1:8798/',
  SHEET_ID: 'test-sheet', SHEETS_URL: 'http://127.0.0.1:8797', GOOGLE_TOKEN_URL: 'http://127.0.0.1:8797/token', GOOGLE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'test@example.com', private_key: privateKey }),
};
const p = spawn('node_modules/.bin/wrangler', ['dev', '--port', '8799', '--test-scheduled', '--persist-to', '.wrangler/test', ...Object.entries(v).flatMap(([k, x]) => ['--var', `${k}:${x}`])], { stdio: 'inherit' });
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { p.kill(); process.exit(); });
