// public/ 是原始碼，轉成舊手機也能開的版本放到 dist/。wrangler dev 和 deploy 會自動先跑這支
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
const target = 'es2015'; // 約 2017 年以後的 iPhone 和 Android
rmSync('dist', { recursive: true, force: true });
cpSync('public', 'dist', { recursive: true });
for (const f of ['dist/index.html', 'dist/shop/index.html']) {
  const html = readFileSync(f, 'utf8'), at = html.lastIndexOf('<script'), from = html.indexOf('>', at) + 1, to = html.indexOf('</script>', from);
  const code = `import './polyfills.js';\n` + html.slice(from, to).replace(/from\s*'\/rules\.js'/, `from './public/rules.js'`);
  const r = await build({ stdin: { contents: code, resolveDir: '.', sourcefile: f }, bundle: true, write: false, format: 'iife', target, charset: 'utf8', minifySyntax: false });
  const js = r.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
  const out = html.slice(0, at) + '<script>\n' + js + html.slice(to);
  writeFileSync(f, out);
  // 外送場用同一份網頁，只換標題和說明，網址是 /remote
  if (f === 'dist/index.html') writeFileSync('dist/remote.html', out.replaceAll('雞の兄弟｜濱江市場雞肉預訂', '雞の兄弟｜外送場預訂').replaceAll('濱江市場雞肉線上預訂，到攤位自取。', '選場次和取貨點，線上預訂。').replaceAll('線上預訂，到濱江市場攤位自取。', '選場次和取貨點，線上預訂。'));
}
