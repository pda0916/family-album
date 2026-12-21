# 本機人物篩選

以 Python 3.11 至 3.13 執行。初次執行缺少模型時會向 OpenCV 在 Hugging Face 的儲存庫下載約 4 MB 的 ONNX 檔案，核對 SHA-256 後才載入。若兩個模型已放在 `detect.py` 旁，可離線執行。偵測程式在本機讀取相片，不會上傳影像。

在本目錄內安裝套件並執行，將 `photos` 換成照片或縮圖資料夾。

```powershell
python -m pip install -r requirements.txt
python detect.py photos results.jsonl --jobs 4
```

程式會遞迴讀取 JPG、JPEG、WebP 和 PNG，以 YuNet 篩選可見人臉。若沒有找到臉，就用 NanoDet 辨識人物，補入背影等照片。加上 `--all-bodies` 可對所有影像執行兩個模型。判斷只代表畫面中可能有人，無法確認家人身分。海報、螢幕上的人物或路人也可能入選。遠景、遮擋或過暗的相片可能遺漏。

結果逐筆寫入 UTF-8 JSONL，可中斷後以相同指令續跑。請為不同相簿使用不同的輸出檔。若檔案修改或切換偵測模式，程式會附加新紀錄，依 `file` 取最後一筆為準。要移除已不存在的紀錄，可使用新的輸出檔重新掃描。讀取失敗的相片標示 `error`，下次會再試。JSONL 含路徑和位置資料，建議保留在本機。

| 欄位 | 說明 |
| --- | --- |
| `file` | 相對於輸入資料夾的檔名，以 / 分隔 |
| `person` | 至少有一張臉分數達 0.76，或一個人形分數達 0.45 且影像佔比至少 0.6% |
| `score` | 保留框中的最高模型分數。不同模型的分數不能視為同一機率，篩選時請使用 `person` |
| `face_count` | 偵測到的人臉數量，可能少於實際人數 |
| `faces`, `bodies` | 框的陣列，每個框為 [左側, 上緣, 寬, 高, 分數]，各值範圍 0 到 1。人形框含分數達 0.37 的候選 |
| `width`, `height` | 輸入影像解碼後的像素尺寸 |
| `stamp` | 略過未修改影像的本機快取識別值 |

## 模型來源

使用 OpenCV 發布的原始模型，未修改權重。

* [YuNet](https://huggingface.co/opencv/face_detection_yunet) 使用 [MIT 授權](face_detection_yunet-LICENSE)，著作權歸 Shiqi Yu 所有。[模型檔](https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx)的 SHA-256 為 `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`。
* [NanoDet-Plus](https://huggingface.co/opencv/object_detection_nanodet) 使用 [Apache 2.0 授權](object_detection_nanodet-LICENSE)。[模型檔](https://huggingface.co/opencv/object_detection_nanodet/resolve/main/object_detection_nanodet_2022nov.onnx)的 SHA-256 為 `4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186`。
