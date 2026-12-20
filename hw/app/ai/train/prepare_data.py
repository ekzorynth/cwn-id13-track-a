"""M1 · เตรียมข้อมูล (ช่วง setup): โหลดเฉพาะ train และ validation แล้วแปลงเฉลย 12 ชนิดเป็น 3 คลาส

    python ai/train/prepare_data.py                 # ข้อมูลจริง 2,634 + 458 ภาพ
    HW_RESULTS=/tmp/r HW_DATA=/tmp/d HW_WORK=/tmp/w HW_PHASE=/tmp/PHASE \
        python ai/train/prepare_data.py --fake 24 8  # ซ้อมด้วยภาพสังเคราะห์ (โหลดแค่ yolo11s.pt 19 MB)

ดาวน์โหลดไฟล์ parquet ทีละ split ตามชื่อที่ตรึงไว้ ไม่ใช้ datasets.load_dataset
เพราะคำสั่งนั้นดึงไฟล์ของทุก split ลงเครื่องแม้ขอ split เดียว

ผลใน RESULTS/train: split.json · class-map.json · DATA-CARD.md
ผลใน DATA: images/ · labels/ · data.yaml · truth_val.json · meta.json · yolo11s.pt
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import shutil
import statistics
import sys
import urllib.request
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import hw  # noqa: E402

REPO = "Francesco/vehicles-q0x2v"
REVISION = "c8685b5cdb5d505fe9e79286a8c532729bcac470"
# split ต้นทาง -> (ชื่อใน split.json, ไฟล์, sha256, จำนวนภาพตามโจทย์)
SOURCES = {
    "train": ("train", "data/train-00000-of-00001-9656595db06ccb29.parquet",
              "b6e081ab603017e13d61ded3270b7c551d1aa6aafc1018af6d723b5216fb1e76", 2634),
    "validation": ("val", "data/validation-00000-of-00001-ca8cc590e7de3d43.parquet",
                   "f8af3e1fa193610246da4e0469e932e776aaf8c8186406a01b52c555f6ad4bd1", 458),
}
BASE_URL = "https://github.com/ultralytics/assets/releases/download/v8.4.0/yolo11s.pt"
BASE_SHA = "85a76fe86dd8afe384648546b56a7a78580c7cb7b404fc595f97969322d502d5"

CATEGORY_NAMES = {
    1: "big bus", 2: "big truck", 3: "bus-l-", 4: "bus-s-", 5: "car", 6: "mid truck", 7: "small bus",
    8: "small truck", 9: "truck-l-", 10: "truck-m-", 11: "truck-s-", 12: "truck-xl-",
}
CATEGORY_TO_CLASS = {5: "car", **dict.fromkeys((1, 3, 4, 7), "bus"), **dict.fromkeys((2, 6, 8, 9, 10, 11, 12), "truck")}


def yolo_line(cls: str, bbox, width: int, height: int) -> str | None:
    """bbox แบบ COCO [x, y, w, h] พิกเซล -> บรรทัด YOLO · None เมื่อตัดขอบภาพแล้วไม่เหลือพื้นที่"""
    x, y, w, h = map(float, bbox)
    x1, x2 = (min(max(v, 0.0), width) for v in (x, x + w))
    y1, y2 = (min(max(v, 0.0), height) for v in (y, y + h))
    if x2 - x1 <= 0 or y2 - y1 <= 0:
        return None
    vals = ((x1 + x2) / 2 / width, (y1 + y2) / 2 / height, (x2 - x1) / width, (y2 - y1) / height)
    return f"{hw.CLASSES.index(cls)} " + " ".join(f"{v:.6f}" for v in vals)


def fetch_parquet(split: str) -> Path:
    from huggingface_hub import hf_hub_download

    _, filename, sha, _ = SOURCES[split]
    path = Path(hf_hub_download(REPO, filename, repo_type="dataset", revision=REVISION))
    if (got := hw.sha256_file(path)) != sha:
        raise SystemExit(f"[data] sha256 ของ {filename} ไม่ตรง: {got}")
    return path


def fake_parquet(split: str, n: int, out: Path) -> Path:
    """ภาพสังเคราะห์ใน schema เดียวกับ Dataset จริง: สี่เหลี่ยมสีตามคลาสบนพื้นหลัง noise"""
    import cv2
    import numpy as np
    import pyarrow as pa
    import pyarrow.parquet as pq

    rng = np.random.default_rng([hw.SEED, n, len(split)])
    color = {"car": (220, 120, 30), "bus": (30, 130, 240), "truck": (40, 40, 210)}
    rows = []
    for i in range(n):
        img = rng.integers(90, 150, (640, 640, 3), dtype=np.uint8)
        boxes, cats = [], []
        for _ in range(int(rng.integers(2, 22))):
            cat = int(rng.choice([5, 5, 5, 5, 1, 7, 2, 11]))
            w, h = (int(v) for v in rng.integers(50, 110, 2))
            x, y = int(rng.integers(0, 640 - w)), int(rng.integers(0, 640 - h))
            cv2.rectangle(img, (x, y), (x + w, y + h), color[CATEGORY_TO_CLASS[cat]], -1)
            boxes.append([float(x), float(y), float(w), float(h)])
            cats.append(cat)
        ok, buf = cv2.imencode(".jpg", img)
        assert ok
        rows.append({"image_id": i, "image": {"bytes": buf.tobytes(), "path": None}, "width": 640, "height": 640,
                     "objects": {"bbox": boxes, "category": cats}})
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{split}.parquet"
    pq.write_table(pa.Table.from_pylist(rows), path)
    return path


def convert(path: Path, name: str, expected: int) -> list[dict]:
    """เขียนไบต์ภาพต้นฉบับลงดิสก์โดยไม่เข้ารหัสใหม่ sha256 จึงเป็นของไฟล์ต้นฉบับ"""
    import pyarrow.parquet as pq

    table = pq.ParquetFile(path)
    if table.metadata.num_rows != expected:
        raise SystemExit(f"[data] {name} มี {table.metadata.num_rows} ภาพ ต้องเป็น {expected}")
    img_dir, lab_dir = hw.DATA / "images" / name, hw.DATA / "labels" / name
    for d in (img_dir, lab_dir):
        d.mkdir(parents=True)
    out = []
    for batch in table.iter_batches(batch_size=64, columns=["image_id", "image", "width", "height", "objects"]):
        for row in batch.to_pylist():
            data, obj = row["image"]["bytes"], row["objects"]
            ext = {b"\xff\xd8\xff": "jpg", b"\x89PN": "png"}.get(data[:3])
            if ext is None:
                raise SystemExit(f"[data] image_id {row['image_id']} ของ {name} ไม่ใช่ JPG หรือ PNG")
            unknown = set(obj["category"]) - CATEGORY_TO_CLASS.keys()
            if unknown:
                raise SystemExit(f"[data] พบเลข category นอกตารางโจทย์: {sorted(unknown)} (image_id {row['image_id']})")
            item_id = f"{name}_{row['image_id']:05d}"
            classes = [CATEGORY_TO_CLASS[c] for c in obj["category"]]
            lines = [yolo_line(c, b, row["width"], row["height"]) for c, b in zip(classes, obj["bbox"], strict=True)]
            (img_dir / f"{item_id}.{ext}").write_bytes(data)
            (lab_dir / f"{item_id}.txt").write_text("".join(f"{x}\n" for x in lines if x))
            counts = Counter(classes)
            out.append({
                "id": item_id, "sha256": hashlib.sha256(data).hexdigest(),
                "path": f"images/{name}/{item_id}.{ext}", "width": row["width"], "height": row["height"],
                "truth": {c: counts[c] for c in hw.CLASSES}, "categories": obj["category"],
                "dropped": lines.count(None), "truncated": ext == "jpg" and not data.endswith(b"\xff\xd9"),
            })
    out.sort(key=lambda r: r["id"])
    if len({r["id"] for r in out}) != expected:
        raise SystemExit(f"[data] id ของ {name} ซ้ำกัน")
    return out


def hidden_overlap(items: list[dict]) -> list[str] | None:
    """ภาพที่ sha256 ตรงกับชุดวัดผลลับ (K6) · None เมื่อยังไม่มี manifest.csv"""
    manifest = hw.HIDDEN / "manifest.csv"
    if not manifest.exists():
        return None
    with manifest.open(newline="", encoding="utf-8-sig") as f:
        hidden = {r["sha256"].strip().lower() for r in csv.DictReader(f)}
    return [r["id"] for r in items if r["sha256"] in hidden]


def data_card(splits: dict[str, list[dict]], overlap: list[str] | None, fake: bool) -> str:
    names = ("train", "val")
    o = io.StringIO()

    def table(head, rows):
        o.write("| " + " | ".join(head) + " |\n|" + "---|" * len(head) + "\n")
        for r in rows:
            o.write("| " + " | ".join(f"{v:,}" if isinstance(v, int) else str(v) for v in r) + " |\n")
        o.write("\n")

    o.write("# DATA-CARD · RoadCount\n\n")
    if fake:
        o.write("> **ข้อมูลสังเคราะห์สำหรับซ้อมเท่านั้น ห้ามใช้เป็นผลส่งงาน**\n\n")
    o.write(f"ป้ายเครื่อง `{hw.TAG}` · สร้างเมื่อ {hw.utc_ms()}\n\n## ที่มา\n\n")
    table(("เรื่อง", "ค่า"), [
        ("Dataset", f"`{REPO}` (Hugging Face)"), ("revision", f"`{REVISION}`"),
        ("split ที่ใช้", "`train` และ `validation` ทั้งหมด"),
        ("split ที่ไม่ได้ดาวน์โหลด", "`test` (โจทย์ห้ามใช้)"),
        ("การแก้ไขภาพ", "ไม่มี · sha256 คิดจากไบต์ต้นฉบับของไฟล์ภาพ"),
    ])
    o.write("## จำนวนแยกตามคลาส\n\n")
    rows = []
    for n in names:
        box = [sum(r["truth"][c] for r in splits[n]) for c in hw.CLASSES]
        rows.append((n, len(splits[n]), *box, sum(box), f"{sum(box) / len(splits[n]):.1f}"))
    table(("split", "ภาพ", *(f"กรอบ `{c}`" for c in hw.CLASSES), "กรอบรวม", "กรอบต่อภาพ"), rows)
    table(("split", *(f"ภาพที่มี `{c}`" for c in hw.CLASSES), "ภาพที่ไม่มีรถ"),
          [(n, *(sum(r["truth"][c] > 0 for r in splits[n]) for c in hw.CLASSES),
            sum(not any(r["truth"].values()) for r in splits[n])) for n in names])
    o.write("## การกระจายของจำนวนรถต่อภาพ\n\n")
    tot = {n: [sum(r["truth"].values()) for r in splits[n]] for n in names}
    table(("split", "ต่ำสุด", "มัธยฐาน", "สูงสุด"), [(n, min(tot[n]), f"{statistics.median(tot[n]):g}", max(tot[n])) for n in names])
    o.write("## สถานะจากเฉลย (R1-R3 และ G7)\n\n")
    st = {n: Counter(hw.evaluate_status(r["truth"]) for r in splits[n]) for n in names}
    table(("split", "OK", "WARN", "ALERT"), [(n, st[n]["OK"], st[n]["WARN"], st[n]["ALERT"]) for n in names])
    o.write("## การแปลง 12 ชนิดเป็น 3 คลาส\n\n")
    raw = {n: Counter(c for r in splits[n] for c in r["categories"]) for n in names}
    table(("category", "ชื่อในเฉลยดิบ", "คลาส", "กรอบ train", "กรอบ val"),
          [(str(c), f"`{CATEGORY_NAMES[c]}`", f"`{CATEGORY_TO_CLASS[c]}`", raw["train"][c], raw["val"][c]) for c in CATEGORY_NAMES])
    o.write("## การตรวจคุณภาพข้อมูล\n\n")
    sha = {n: [r["sha256"] for r in splits[n]] for n in names}
    table(("ตรวจ", "ผล"), [
        ("ภาพซ้ำภายใน train (sha256)", len(sha["train"]) - len(set(sha["train"]))),
        ("ภาพซ้ำภายใน val (sha256)", len(sha["val"]) - len(set(sha["val"]))),
        ("ภาพที่อยู่ทั้งใน train และ val (sha256)", len(set(sha["train"]) & set(sha["val"]))),
        ("ภาพที่ตรงกับชุดวัดผลลับ (sha256)", "ยังไม่ได้ตรวจ (ไม่พบ manifest.csv)" if overlap is None else len(overlap)),
        ("กรอบที่ไม่มีพื้นที่ (นับในเฉลย แต่ไม่ใช้เทรน)", sum(r["dropped"] for n in names for r in splits[n])),
        ("ไฟล์ JPG ที่ไม่จบด้วย FFD9", sum(r["truncated"] for n in names for r in splits[n])),
    ])
    return o.getvalue()


def write_json(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def fetch_base_weights() -> None:
    dst = hw.DATA / "yolo11s.pt"
    if not dst.exists():
        tmp = dst.with_suffix(".part")
        with urllib.request.urlopen(BASE_URL, timeout=120) as r, tmp.open("wb") as f:
            shutil.copyfileobj(r, f)
        os.replace(tmp, dst)
    if (got := hw.sha256_file(dst)) != BASE_SHA:
        raise SystemExit(f"[data] sha256 ของ {dst} ไม่ตรง: {got}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fake", nargs=2, type=int, metavar=("TRAIN", "VAL"), help="สร้างภาพสังเคราะห์แทน Dataset จริง")
    args = ap.parse_args()
    need = ("HW_RESULTS", "HW_DATA", "HW_WORK", "HW_PHASE")
    if args.fake and not all(os.environ.get(k) for k in need):
        raise SystemExit(f"[data] --fake ต้องตั้ง {' '.join(need)} ให้ชี้โฟลเดอร์ซ้อม เพื่อไม่ปนกับผลจริง")

    hw.DATA.mkdir(parents=True, exist_ok=True)
    marker = hw.DATA / ".roadcount"
    for sub in (hw.DATA / "images", hw.DATA / "labels"):  # สร้างใหม่ทั้งชุดทุกครั้ง ไม่ปนกับรอบก่อน
        if sub.exists():
            if not marker.exists():
                raise SystemExit(f"[data] {sub} มีอยู่แล้วและไม่ได้สร้างโดยสคริปต์นี้ ให้ตั้ง HW_DATA เป็นโฟลเดอร์อื่น")
            shutil.rmtree(sub)
    marker.touch()
    splits = {}
    for i, (split, (name, _, _, expected)) in enumerate(SOURCES.items()):
        if args.fake:
            expected = args.fake[i]
            path = fake_parquet(split, expected, hw.DATA / "fake_parquet")
        else:
            path = fetch_parquet(split)
        splits[name] = convert(path, name, expected)
        print(f"[data] {name}: {len(splits[name])} ภาพ", flush=True)
    overlap = hidden_overlap(splits["train"] + splits["val"])

    # JSON เป็น YAML ที่ถูกต้อง จึงไม่ต้องพึ่งไลบรารี yaml · ตั้งใจไม่ใส่ key ของ split ที่ห้ามใช้
    write_json(hw.DATA / "data.yaml", {"path": str(hw.DATA.resolve()), "train": "images/train", "val": "images/val",
                                       "names": dict(enumerate(hw.CLASSES))})
    write_json(hw.DATA / "truth_val.json",
               [{k: r[k] for k in ("id", "path", "sha256", "width", "height", "truth")} for r in splits["val"]])
    write_json(hw.DATA / "meta.json", {"fake": bool(args.fake), "revision": REVISION})

    out = hw.RESULTS / "train"
    out.mkdir(parents=True, exist_ok=True)
    write_json(out / "split.json", {n: [{"id": r["id"], "sha256": r["sha256"]} for r in splits[n]] for n in ("train", "val")})
    write_json(out / "class-map.json", {
        "classes": {str(i): c for i, c in enumerate(hw.CLASSES)},
        "category_to_class": {str(k): CATEGORY_TO_CLASS[k] for k in CATEGORY_NAMES},
        "category_names": {str(k): v for k, v in CATEGORY_NAMES.items()},
    })
    (out / "DATA-CARD.md").write_text(data_card(splits, overlap, bool(args.fake)), encoding="utf-8")
    fetch_base_weights()
    print(f"[data] เสร็จ · {out}", flush=True)
    if overlap:
        print(f"[data] หยุด: {len(overlap)} ภาพตรงกับชุดวัดผลลับ (K6) เช่น {overlap[:5]}", file=sys.stderr)
        raise SystemExit(3)


if __name__ == "__main__":
    main()
