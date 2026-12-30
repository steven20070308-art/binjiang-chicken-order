// 每次測試都用全新的本機資料庫
import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
rmSync('.wrangler/test', { recursive: true, force: true });
await import('./maps-stub.mjs');
const v = { BOSS_PASSWORD: 'boss-test-password', STAFF_PASSWORD: 'staff-test-password', SHOP_ADDRESS: '測試攤位', GOOGLE_MAPS_API_KEY: 'test', MAPS_URL: 'http://127.0.0.1:8798/' };
const p = spawn('npx', ['wrangler', 'dev', '--port', '8799', '--persist-to', '.wrangler/test', ...Object.entries(v).flatMap(([k, x]) => ['--var', `${k}:${x}`])], { stdio: 'inherit' });
process.on('SIGTERM', () => { p.kill(); process.exit(); });
