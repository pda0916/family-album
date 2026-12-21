# 家的時光

公開的家庭相簿，直接開啟網址即可瀏覽。可按年份和月份看照片，點開日期瀏覽當天相片，篩選多人合照、收藏喜歡的照片，或播放幻燈片。手機可左右滑動，在電腦上可用方向鍵換圖、Esc 關閉。

## 公開範圍

- 所有訪客都能查看、下載和轉傳已發布的照片及拍攝日期。頁面請搜尋引擎不要收錄，這項設定無法限制訪問。
- 網站只從本站的 `photos/` 讀取入選照片的 WebP 副本及 `album.json`。原始分享網址、檔名、原尺寸檔案和 EXIF 未包含在網站中。副本可能拍到姓名、地點等畫面資訊。
- 收藏留在自己的瀏覽器，沒有跨裝置同步。
- 移除網站上的照片無法收回訪客已下載的內容。先前已取得原始 pCloud 分享連結的人仍可依原分享設定存取資料夾。

## 月份和選片

「月份相簿」每個年月各有一張封面。點開後可切換鄰近月份，並保留單人或多人篩選。「時光牆」和「我的收藏」也會按年月分段。

經檢查後排除的照片記錄在 `tools/exclude.sha256`。每行是網站照片代號的 SHA-256，不含副檔名。同步及發布時都會檢查，排除的檔案不會複製到網站。人工校正過的人數標記由 `tools/selection.py` 處理。新增照片仍需檢查人物辨識結果與隱私。

## 管理者更新

在本機使用 Python 3.11 至 3.13，從專案根目錄執行。請沿用同一份專案外的快取，保留選片和封面設定。

```powershell
python -m pip install -r tools/requirements.txt
python tools/sync.py --cache ..\private-cache
```

依提示貼上美區 pCloud 連結，也可以設定環境變數 `PCLOUD_URL`。程式會同步縮圖，以 [YuNet 和 NanoDet](tools/detector/README.md) 檢測臉和身形，依檔名日期排序。排除影片、PNG、部分螢幕比例圖片及信心不足的結果。模型不辨識身分，路人、海報也可能入選，過暗或受遮擋的人物可能遺漏。

快取的 `curation.json` 可以設定 `exclude` 和 `picks`，各為字串格式的照片 ID 陣列，分別用於排除照片和指定每日代表照。`features` 陣列每筆依序填入照片 ID、標題、垂直與水平焦點百分比。變更後重新執行同步。新增照片不會自動公開。

請在本機先檢查輸出。只有快取內的 `public/photos/` 可以用來出版。不要提交或上傳整個快取。

## GitHub Pages 部署

網站程式碼放在 main，照片包存在本專案的 GitHub Release 草稿，與 Git 版本歷史分開。請保留正在使用的草稿，避免下一次部署缺少檔案。更新照片時將新的公開成品打包為 ZIP，內含 `photos/album.json` 和 `photos/<16 位代號>.webp`，可分成多個名稱為 `web-00.zip`、`web-01.zip` 的檔案，每張照片只放一次。上傳為新的 Release 草稿，並更新 `media.tsv`，每行依序放 GitHub 資產 ID、ZIP 檔名、SHA-256，以空白隔開。

推送到 main 後由 [GitHub Pages 工作流程](.github/workflows/pages.yml) 下載並核對每個照片包，只部署網頁與列在索引內的相片。發布後請以普通網址測試。若要在本機檢查部署內容，將 `LOCAL_PACKAGES` 指向照片包目錄，在尚未建立 `_site` 的專案執行 `python tools/assemble.py`，再使用 `python -m http.server 8080 --bind 127.0.0.1 --directory _site` 預覽。

標題使用[霞鶩文楷 TC](https://github.com/lxgw/LxgwWenkaiTC) 的精簡字元集，授權見 [OFL.txt](OFL.txt)。
