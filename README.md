# LINE 動態表情貼／動態貼圖 APNG 產生器

上傳逐格 PNG，自動合成符合 LINE Creators Market 規格的 APNG，並打包成可直接上傳的 ZIP。全部在瀏覽器內處理，圖片不會上傳到任何伺服器。

## 功能

- **兩種模式**
  - 動態表情貼：180×180，8～40 張，每張小於 300KB，檔名 `001.png`～`040.png` 加上 `tab.png`
  - 動態貼圖：最大 320×270（一邊 ≥ 270），8／16／24 張，每張小於 1MB，檔名 `01.png`～`24.png` 加上 `main.png`（240×240 APNG）與 `tab.png`
- 自動裁掉透明邊、等比縮放置中
- 每張可設定單次播放 1～4 秒、播放 1～4 次，總長不超過 4 秒
- 檢查 5～20 格；連續相同的畫格會自動合併（停留時間相加）
- 超過大小上限時自動減色壓縮
- 匯入方式：逐張拖曳、依檔名前綴分組（`01_1.png`、`01_2.png`…）、資料夾（每個子資料夾＝一張）
- 自動產生 `tab.png`（96×74），也可以上傳自訂圖

## 部署（GitHub Pages）

這個資料夾就是整個網站，沒有建置步驟。

1. 把這些檔案推到 GitHub repo 的根目錄（或 `docs/` 資料夾）
2. 到 repo 的 **Settings → Pages**，Source 選 **Deploy from a branch**，分支選 `main`，資料夾選 `/ (root)`（或 `/docs`）
3. 等一兩分鐘，網址會是 `https://<你的帳號>.github.io/<repo 名稱>/`

## 使用的套件

- [UPNG.js](https://github.com/photopea/UPNG.js)（APNG 編碼，MIT）
- [pako](https://github.com/nodeca/pako)（壓縮，MIT）
- [JSZip](https://stuk.github.io/jszip/)（打包 ZIP，MIT）

規格以 [LINE Creators Market 製作準則](https://creator.line.me/zh-hant/guideline/animationemoji/) 為準。
