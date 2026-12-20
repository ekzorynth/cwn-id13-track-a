# คำตอบของ AI · ระยะ M และ C

| ขั้น | ไฟล์ | ผล |
|---|---|---|
| M1 | `train/DATA-CARD.md` · `train/split.json` | เทรน 2,634 ภาพ · validation 458 ภาพ · ไม่ซ้ำกับชุดลับ |
| M2 | `train/train-log.csv` · `train/model-card.json` | เทรน 106 epoch ในช่วง `train` 26.1 นาที · เลือก epoch 31 |
| M3 | `train/val_predictions.jsonl` | `status_agreement` 52.6 → 69.0 |
| M4 | `train/COMPARE.md` | เห็นผิดชัด 5 ภาพ · Overfitting เล็กน้อยหลัง epoch 31 |
| C1 | `deploy/E2E.md` | สำเร็จ 10/10 · GPU 0 6 รายการ · GPU 1 4 รายการ |
| C2 | `quality/predictions.jsonl` | 200 ภาพ 2 รอบ · error 0 |
| C3 | `serving/summary.json` | ความจุ 16 · 64 · 256 คน |
| C4 | `serving/failover_timeline.json` | error 0 ทุกช่วง |
| C5 | `serving/SERVING.md` | คอขวดของ c3 คือ GPU |
