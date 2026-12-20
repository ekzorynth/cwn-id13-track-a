"""ค่ากลางของ RoadCount บนเครื่องที่เช่า: nonce, พาธ, เวลา, กติกา R1-R4 + G7 และตัวชี้วัด

ใช้เฉพาะไลบรารีมาตรฐาน (Python 3.10+) เพื่อให้ทุกสคริปต์ใน ai/ และ dashboard/ import ได้

    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from common import hw
"""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Mapping, Sequence

# ---- ค่าที่ได้จาก nonce ----
NONCE = "4hkfa772r3rn"
TAG = "hw-13a-4hkfa7"
SEED = int(hashlib.sha256(NONCE.encode()).hexdigest()[:8], 16)
assert SEED == 2629788080 and TAG.endswith(NONCE[:6])


# ---- พาธ (อ่าน env ครั้งเดียวตอน import) ----
def _path(env: str, default: str) -> Path:
    return Path(os.environ.get(env) or default).expanduser()


RESULTS = _path("HW_RESULTS", "~/hw/results")
PHASE_FILE = _path("HW_PHASE", "~/hw/PHASE")
HIDDEN = _path("HW_HIDDEN", "~/hw/hidden_eval")
DATA = _path("HW_DATA", "~/hw/data")  # ภาพ เฉลย และ yolo11s.pt · อยู่นอก RESULTS
WORK = _path("HW_WORK", "~/hw/work")  # ไฟล์ระหว่างเทรน · อยู่นอก RESULTS

PHASES = ("setup", "train", "eval", "serve", "load", "failover", "teardown")

# ---- ค่าที่การเทรน การเปิดบริการ และการวัดผลต้องใช้ตรงกัน ----
CLASSES = ("car", "bus", "truck")  # ตำแหน่ง = เลขคลาสตอนเทรน
COCO_TO_CLASS = {2: "car", 5: "bus", 7: "truck"}  # Baseline (yolo11s.pt ที่ไม่เทรน)
IMGSZ = 640
MIN_CONF = 0.10  # raw เก็บทุกกรอบที่ conf >= ค่านี้
NMS_IOU = 0.5  # ต้องส่งให้ predict() เอง เพราะค่าเริ่มต้นของ Ultralytics ต่างกันตามรุ่น
MAX_DET = 300


def order(ids: Iterable[str]) -> list[str]:
    """ORDER ของชุดวัดผลลับ"""
    return sorted(ids, key=lambda i: hashlib.sha256(f"{NONCE}:{i}".encode()).hexdigest())


def utc_ms() -> str:
    """เวลา UTC แบบ ISO 8601 ละเอียดถึงมิลลิวินาที เช่น 2026-12-20T08:15:30.123Z"""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def set_phase(name: str) -> None:
    """เขียนชื่อช่วงแบบ atomic เพื่อไม่ให้ recorder อ่านเจอไฟล์ว่าง"""
    if name not in PHASES:
        raise ValueError(f"unknown phase: {name!r}")
    PHASE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = PHASE_FILE.with_name(PHASE_FILE.name + ".tmp")
    tmp.write_text(name + "\n", encoding="utf-8")
    (WORK / "hold").unlink(missing_ok=True)
    os.replace(tmp, PHASE_FILE)


def hold_capture() -> None:
    """บอกตัวจับภาพให้หยุดก่อนจบช่วง · รอให้ heartbeat บันทึกภาพสุดท้ายในช่วงเดิมก่อนจึงเปลี่ยน PHASE (K15)"""
    WORK.mkdir(parents=True, exist_ok=True)
    (WORK / "hold").touch()


def get_phase() -> str | None:
    try:
        return PHASE_FILE.read_text(encoding="utf-8").strip() or None
    except FileNotFoundError:
        return None


def append_jsonl(path: str | os.PathLike, row: Mapping) -> None:
    """ต่อท้าย 1 บรรทัดแล้วปิดไฟล์ทันที จึง flush ทุกบรรทัด"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")


def sha256_file(path: str | os.PathLike) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


# ---- กติกา R1-R4 และ G7 ----
SEVERITY = ("OK", "WARN", "ALERT", "INVALID")  # G7: ตัวหลังชนะตัวหน้า


def worst(statuses: Iterable[str]) -> str:
    return max(statuses, key=SEVERITY.index)


def evaluate_status(answer: Mapping[str, int], width: int | None = None, height: int | None = None) -> str:
    """R1-R3 + G7 · ใช้ R4 เฉพาะเมื่อส่งขนาดภาพมา (status_agreement ไม่ใช้ R4)"""
    car, bus, truck = (int(answer[c]) for c in CLASSES)
    total, heavy = car + bus + truck, bus + truck
    found = ["OK" if total <= 15 else "WARN" if total <= 30 else "ALERT"]  # R1
    if total >= 1 and heavy * 100 > 40 * total:  # R2
        found.append("WARN")
    if truck >= 8:  # R3
        found.append("ALERT")
    if width is not None and height is not None and min(width, height) < 320:  # R4
        found.append("INVALID")
    return worst(found)


def count_boxes(boxes: Iterable[Mapping], conf_threshold: float) -> dict[str, int]:
    """answer = จำนวนกรอบที่ conf >= conf_threshold · boxes เป็นรูปแบบเดียวกับ raw.boxes (conf ปัด 4 ตำแหน่งแล้ว)"""
    out = dict.fromkeys(CLASSES, 0)
    for b in boxes:
        if b["conf"] >= conf_threshold:
            out[b["cls"]] += 1
    return out


# ---- ตัวชี้วัด ----
def pct1(num: int, den: int) -> float | None:
    """num / den x 100 ปัดครึ่งขึ้นเป็นทศนิยม 1 ตำแหน่งด้วยจำนวนเต็ม · ตัวหาร 0 ได้ None"""
    return None if den == 0 else (num * 2000 + den) // (2 * den) / 10


def agree_count(truths: Sequence[Mapping[str, int]], answers: Sequence[Mapping[str, int] | None]) -> int:
    return sum(a is not None and evaluate_status(t) == evaluate_status(a) for t, a in zip(truths, answers, strict=True))


def status_agreement(truths, answers) -> float | None:
    """ตัวชี้วัดหลัก · answer ที่เป็น None นับว่าไม่ตรง"""
    return pct1(agree_count(truths, answers), len(truths))


def wape(truths, answers, cls: str) -> float | None:
    """answer ที่เป็น None ใช้จำนวน 0"""
    err = sum(abs((a[cls] if a else 0) - t[cls]) for t, a in zip(truths, answers, strict=True))
    return pct1(err, sum(t[cls] for t in truths))


def metrics(truths, answers) -> dict[str, float | int | None]:
    return {
        "n": len(truths),
        "status_agreement": status_agreement(truths, answers),
        **{f"wape_{c}": wape(truths, answers, c) for c in CLASSES},
    }
