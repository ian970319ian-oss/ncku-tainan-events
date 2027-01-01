# 成大＋台南活動查詢

某天有空時，打開就能看到那天有什麼活動可以去：成大的講座與校內活動，加上台南的藝文與節慶活動。

**網站：<https://ian970319ian-oss.github.io/ncku-tainan-events/>**

- 一打開就看到還能報名的活動，依報名截止日排序，14 天內截止的排在最前面
- 上方日期列直接顯示未來兩週每天有幾個活動，也能看這週末、其他日期或月曆
- 按 ☆ 收進「想去」，月曆也會標出來；也能把活動加到 Google 日曆
- 已截止、已額滿的活動不會出現，除非已加入「想去」
- 可用關鍵字搜尋，也可篩選類型（可複選）、校內校外、免費；篩選條件會留在網址裡
- 報名一律連到原報名頁；「想去」清單只存在使用者的瀏覽器，本站不收集任何資料

## 資料來源

| 來源 | 取得方式 |
|---|---|
| [成大全校活動資訊系統](https://activity.ncku.edu.tw) | 只讀不必登入的公開頁面 |
| [文化部「藝文活動-所有類別」](https://data.gov.tw/dataset/6478) | 開放資料，依[政府資料開放授權條款－第1版](https://data.gov.tw/license)使用，只保留台南市 |
| [觀光署「活動－觀光資訊資料庫」](https://data.gov.tw/dataset/7778) | 開放資料，授權同上，只保留台南市 |

活動內容的權利屬於原主辦單位，**資訊以原報名頁為準**。

抓取規範：
- 每次請求至少間隔 2 秒，設有逾時與重試上限。
- 不輸出承辦人姓名欄位，並過濾文字中的電話與信箱。
- 成大網站或觀光署資料主機若以 robots.txt 禁止抓取，程式會自動停止抓取該來源。
- 文化部資料主機的 robots.txt 禁止爬取，但開放資料平臺公布了該主機上的下載網址。本專案每天最多請求這個網址一次，失敗不重試，也不抓其他頁面。

如果你是資料提供單位，希望調整或停止抓取，請開 [issue](https://github.com/ian970319ian-oss/ncku-tainan-events/issues)。

## 運作方式

```
GitHub Actions（每天約 05:17）
  → scraper/ 抓取、清理、去重
  → site/data/events.json（commit 回 repo）
  → GitHub Pages 發佈 site/
```

| 路徑 | 內容 |
|---|---|
| `scraper/ncku.py`、`moc.py`、`tad.py` | 成大、文化部、觀光署的抓取與解析 |
| `scraper/clean.py` | 日期、費用、截止判斷、去重、個資過濾 |
| `scraper/health.py` | 和上次比較，找出悄悄變少的資料 |
| `scraper/fetch.py` | 請求間隔、逾時、重試、robots.txt |
| `site/js/logic.js` | 前端的日期、分類與篩選邏輯 |
| `site/js/saved.js` | 「想去」清單（存在瀏覽器的 localStorage） |
| `site/js/ui.js`、`index.js`、`calendar.js` | 畫面 |
| `.github/workflows/update.yml` | 每日更新與部署 |

某個來源失敗時，網站沿用該來源上次的資料，並在頁尾註明；Actions 會顯示失敗，原因列在執行摘要。

除了連不上，以下情況也算失敗：
- 超過一半的資料無法解析。只有少數幾筆壞掉時，略過那幾筆。
- 和上次相比，活動數少了一半以上，或截止日、地點等欄位全部消失，通常代表來源改版。如果連續 3 天都這樣，就接受新資料。

## 在自己的電腦執行

需要 Python 3.11 以上。以下是 Windows PowerShell 指令：

```powershell
py -3 -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt

.venv\Scripts\python -m pytest -q     # 測試，不連網
.venv\Scripts\python -m scraper       # 更新資料，約 1 分鐘
.venv\Scripts\python -m http.server 8000 --bind 127.0.0.1
```

最後一行執行後，打開 <http://127.0.0.1:8000/site/>。前端測試在 <http://127.0.0.1:8000/tests/logic.html>，分頁標題顯示 `PASS` 就是通過。

- 機器人每天會 commit 新資料，改程式前先執行 `git pull`。
- 更新資料前也要先 `git pull`：程式靠 `events.json` 的紀錄判斷今天是否已請求過文化部。
- 在本機更新過資料後，下次 `git pull` 前先執行 `git restore site/data/events.json`，避免和機器人的版本衝突。

## 資料格式

`events.json` 的 `events` 每筆代表一個場次，欄位有：
`id`、`title`、`source`、`category`、`start_time`、`end_time`、`location`、`address`、`is_free`、`price_note`、`register_url`、`register_deadline`、`remaining_slots`、`eligibility`、`description`、`updated_at`

- 時間是 ISO 8601、台北時區；來源沒有提供的欄位是 `null`，不猜測。
- `is_free` 只有在來源明確寫出時才是 `true` 或 `false`。「非售票」不算免費。
- `remaining_slots` 由成大頁面的「正取 已錄取／名額」相減而得。

## 已知限制

- 資料每天更新一次，剩餘名額不是即時的。
- 文化部與觀光署資料沒有報名截止日、名額和參加資格，也很少標示票價。
- 來源只給起訖日時，無法得知中間哪幾天沒有活動。
- 公開 repo 若 60 天沒有任何活動，GitHub 會停用排程，要到 Actions 頁面重新啟用。
