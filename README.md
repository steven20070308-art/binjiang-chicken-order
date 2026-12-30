# 濱江市場雞肉預訂

- 根目錄的 `index.html`：GitHub Pages 上的**示範頁**，不會真的收單。
- `public/`、`src/`：**正式版**。客人頁 `/`、店家頁 `/shop/`、後端 API 和資料庫（Cloudflare Workers + D1）。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/steven20070308-art/binjiang-chicken-order)

## 部署

按上面的按鈕，會自動建立資料庫，並要求填寫：

| 名稱 | 內容 |
|---|---|
| `BOSS_PASSWORD` | 老闆登入密碼，至少 10 個字 |
| `STAFF_PASSWORD` | 店員登入密碼，至少 10 個字 |
| `SHOP_ADDRESS` | 攤位完整地址，計算外送距離用 |
| `GOOGLE_MAPS_API_KEY` | 已開啟 Routes API 的金鑰；沒有填時只開放自取 |

這些都是密鑰，不要寫進程式或 commit。部署後到店家頁「公休」最下面填收款帳號並開放接單，客人才能下單。

## 安全

- 訂單、姓名、電話、地址只存在資料庫，沒登入的人從 API 拿不到。
- 金額、運費、可販售日期都由後端重算。
- 不要把真實客人資料放進這個 repo。

## 測試

```
npm install
npx playwright install chromium
npm test
```
