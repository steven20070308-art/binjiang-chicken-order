# 濱江市場雞肉預訂

- 根目錄的 `index.html`：GitHub Pages 上的**示範頁**，不會真的收單。
- `public/`、`src/`：**正式版**。客人頁 `/`、店家頁 `/shop/`、後端 API 和資料庫（Cloudflare Workers + D1），訂單同步寫進 Google 試算表。

## 部署

Cloudflare 已連接這個 repo，推送到 `main` 就會自動部署。以下在 Cloudflare 後台的 Settings → Variables and Secrets 用 Secret 類型填寫：

| 名稱 | 內容 |
|---|---|
| `BOSS_PASSWORD` | 老闆登入密碼，至少 10 個字 |
| `STAFF_PASSWORD` | 店員登入密碼，至少 10 個字 |
| `SHOP_ADDRESS` | 攤位完整地址，計算外送距離用 |
| `GOOGLE_MAPS_API_KEY` | 已開啟 Routes API 的金鑰；沒有填時只開放自取 |
| `SHEET_ID` | 試算表網址 `/d/` 和 `/edit` 中間那一段 |
| `GOOGLE_SERVICE_ACCOUNT` | Google 服務帳戶的 JSON 金鑰，整份內容 |

這些都是密鑰，不要寫進程式或 commit。部署後到店家頁「公休」最下面填收款帳號並開放接單，客人才能下單。

## Google 試算表設定

1. 開一份**新的** Google 試算表，不要用現有的訂單表或記帳表。
2. 到 Google Cloud 建立專案，啟用 **Google Sheets API**（要外送再啟用 **Routes API**）。
3. 建立「服務帳戶」，不用給任何專案角色，再建立一把 JSON 金鑰並下載。
4. 把試算表**共用**給服務帳戶的 Email（JSON 裡的 `client_email`），權限選「編輯者」。一般存取權維持「限制」。
5. 部署時填入 `SHEET_ID` 和 `GOOGLE_SERVICE_ACCOUNT`，填完就刪掉下載的 JSON 檔。

### 訂單怎麼寫入

- 每個取貨日期一個分頁，名稱是 `YYYY-MM-DD`，沒有會自動建立。
- 狀態：待對帳 → 待備貨（已收款）→ 待取貨 → 已完成；另有已取消。
- 試算表寫入成功，客人才會看到送出成功；店家改狀態也是試算表成功才算數。
- 狀態請在店家頁改。直接在試算表改狀態，不會回傳到店家頁。不要改標題列和訂單編號。
- 每天台灣時間凌晨 4:10 檢查，刪除完成滿 7 天的訂單（試算表整列、資料庫、匯款截圖）。未完成和已取消的訂單不會自動刪除。
- Google 試算表的「版本記錄」和資料庫備份會另外保留舊內容一段時間，這部分程式無法刪除。

## 老闆和店員

看登入時用的是哪一個密碼。店員可以看訂單、確認收款、備貨、標記取貨、設定哪天賣不賣；只有老闆可以改價格、品項、照片、公休、收款帳號、開關接單、取消訂單和取消收款。後端會檢查，不只是隱藏按鈕。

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

## 舊手機

`public/` 是原始碼。`wrangler dev` 和 `wrangler deploy` 會先跑 `build.mjs`，把語法轉成 2018 年左右的瀏覽器也能執行的版本，放到 `dist/`。不要直接改 `dist/`。
