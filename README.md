# 台鐵時刻表（PWA）

可以裝到手機桌面的台鐵時刻查詢 App，資料來自交通部 TDX。

## 功能（都可以在「設定 › 功能開關」關掉）
- 站到站查詢、起訖對調、選日期與時間
- 車種篩選：自強（含太魯閣／普悠瑪／3000）、莒光、區間快、區間
- 標示下一班
- 常用路線（星號），長按桌面圖示可直接開「常用路線」
- 點班次看停靠站
- 今日班次即時誤點
- 離線查看查過的時刻

## TDX 金鑰
到 https://tdx.transportdata.tw/ 免費註冊，把 Client Id／Secret 貼到 App 的設定頁。金鑰只存在手機的 localStorage，不在程式碼裡。

## 檔案
- `index.html`、`style.css`、`app.js`：主程式
- `manifest.json`：桌面圖示、全螢幕、捷徑
- `sw.js`：離線快取；改版時把 `VERSION` 加一，手機會出現「有新版本」提示
- `icons/`：圖示

## 本機測試
`python3 -m http.server 8000`，再開 http://localhost:8000
