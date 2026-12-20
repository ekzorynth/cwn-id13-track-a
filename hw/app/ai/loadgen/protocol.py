"""ค่าของ protocol วัดผล พาธ และตัวช่วยที่ eval · loadgen · failover · summarize ใช้ร่วมกัน (ไลบรารีมาตรฐานเท่านั้น)

ต้อง import ไฟล์นี้ก่อน common.hw เพราะ --rehearsal ย้ายทุกพาธไปโฟลเดอร์ซ้อม (HW_FAKE_ROOT หรือ /tmp/roadcount-fake)
ซึ่งเป็นโฟลเดอร์เดียวกับที่  FAKE=1 ai/serve/cluster.sh  ใช้ · ผลซ้อมจึงไม่ปนกับ ~/hw/results

    python3 protocol.py phase <ชื่อช่วง>    เปลี่ยน PHASE แล้วรอให้ recorder เห็นช่วงใหม่
"""
from __future__ import annotations

import base64
import csv
import gzip
import json
import os
import random
import struct
import subprocess
import sys
import time
import urllib.request
import zlib
from datetime import datetime, timezone
from pathlib import Path

REHEARSAL = "--rehearsal" in sys.argv or os.environ.get("HW_REHEARSAL") == "1"
if REHEARSAL:
    _root = Path(os.environ.get("HW_FAKE_ROOT") or "/tmp/roadcount-fake")
    for _k, _v in (("RESULTS", "results"), ("DATA", "data"), ("WORK", "work"), ("SECRET", "secret"),
                   ("HIDDEN", "hidden_eval"), ("PHASE", "PHASE")):
        os.environ[f"HW_{_k}"] = os.environ.get(f"HW_{_k}") or str(_root / _v)
    os.environ["FAKE"] = "1"

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import hw  # noqa: E402

if REHEARSAL and hw.RESULTS.resolve() == Path("~/hw/results").expanduser().resolve():
    raise SystemExit("--rehearsal ห้ามเขียนลง ~/hw/results ซึ่งเป็นผลจริง")

# ---- protocol ตายตัวตามโจทย์ · การซ้อมย่อเวลาด้วย REHEARSAL_SCALE (1 = เวลาเต็ม) ----
SCALE = float(os.environ.get("REHEARSAL_SCALE") or 0.04) if REHEARSAL else 1.0
FAILOVER_SCALE = max(0.3, SCALE)  # fail_timeout ของ NGINX คือ 2 วินาทีจริง หลังหยุดจึงต้องเหลือ ≥ 10 วินาทีให้เห็น Connection refused
LEVELS = (1, 2, 4, 8, 16, 32, 48, 64, 96, 128, 192, 256)
CONFIGS = ("c1", "c2", "c3")
WARMUP_S, MEASURE_S = 10 * SCALE, 60 * SCALE
FAILOVER_S, STOP_AT_S, RECOVER_S = 90 * FAILOVER_SCALE, 30 * FAILOVER_SCALE, 40 * FAILOVER_SCALE
TIMEOUT_S = 60.0
SLO_P95_MS, SLO_ERROR_PCT = 500, 1
EVAL_CONCURRENCY = 4

HOST, PORT = "127.0.0.1", 8080
UPSTREAMS = {"c1": (8101,), "c2": (8101,), "c3": (8101, 8102, 8103, 8104, 8201, 8202, 8203, 8204)}
MAX_BATCH = {"c1": 1, "c2": 32, "c3": 32}

SERVING, QUALITY, TRAIN = hw.RESULTS / "serving", hw.RESULTS / "quality", hw.RESULTS / "train"
RAW = SERVING / "loadgen_raw.jsonl"
TIMELINE = SERVING / "failover_timeline.json"
SUMMARY = SERVING / "summary.json"
PREDICTIONS = {("val", "baseline"): TRAIN / "val_predictions.jsonl", ("val", "trained"): TRAIN / "val_predictions.jsonl",
               ("hidden", "baseline"): QUALITY / "baseline_predictions.jsonl",
               ("hidden", "trained"): QUALITY / "predictions.jsonl"}
CLUSTER = Path(__file__).resolve().parents[1] / "serve" / "cluster.sh"


def log(*a) -> None:
    print(*a, flush=True)


# ---- เวลา: ทุกไฟล์ผลละเอียดถึง ms · ตัวเลขทุกตัวคิดจาก ms ที่บันทึก จึงตรงกับที่ hw_checker คิดซ้ำ ----
def iso(ms: int) -> str:
    return f"{time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime(ms // 1000))}.{ms % 1000:03d}Z"


def ms_of(text: str) -> int:
    d = datetime.fromisoformat(text.replace("Z", "+00:00")) - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return (d.days * 86400 + d.seconds) * 1000 + d.microseconds // 1000


class Clock:
    """แปลง time.monotonic() เป็น UTC ms โดยยึดเวลาจริงจุดเดียว latency จึงไม่เพี้ยนเมื่อ NTP ปรับนาฬิกา"""

    def __init__(self):
        self.offset = time.time() - time.monotonic()

    def ms(self, mono: float) -> int:
        return int((mono + self.offset) * 1000)

    def iso(self, mono: float) -> str:
        return iso(self.ms(mono))


# ---- ไฟล์ ----
def open_text(path: Path):
    """อ่านไฟล์ผล หรือ .gz ของไฟล์นั้นถ้าบีบอัดก่อน commit แล้ว"""
    gz = path.with_name(path.name + ".gz")
    if not path.exists() and gz.exists():
        return gzip.open(gz, "rt", encoding="utf-8")
    return open(path, encoding="utf-8")


def read_jsonl(path: Path) -> list[dict]:
    try:
        with open_text(path) as f:
            return [json.loads(line) for line in f if line.strip()]
    except FileNotFoundError:
        return []


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


# ---- PHASE ----
def enter_phase(name: str) -> None:
    """recorder เขียน heartbeat ทุก 60 วินาที (5 วินาทีในช่วง eval load failover) จึงรอให้เห็นช่วงใหม่ก่อนเริ่มงาน"""
    before = hw.get_phase()
    if before == name:
        return
    hw.set_phase(name)
    wait = 0 if REHEARSAL else 6 if before in ("eval", "load", "failover") else float(os.environ.get("HEARTBEAT_WAIT") or 65)
    log(f"[phase] {before} -> {name} · รอ recorder {wait:g} วินาที")
    time.sleep(wait)


# ---- ระบบที่วัด ----
def api_key() -> str:
    """อ่านจากไฟล์เดียวกับที่ cluster.sh สร้างให้ NGINX · key ผิดทำให้ล็อกมีบรรทัดที่ไม่มี upstream"""
    path = Path(os.environ.get("HW_SECRET") or "~/hw/secret").expanduser() / "api_key.env"
    for line in path.read_text().splitlines():
        if line.startswith("AI_API_KEY="):
            return line.split("=", 1)[1].strip()
    raise SystemExit(f"ไม่พบ AI_API_KEY ใน {path}")


def health(port: int) -> dict:
    """/health ไม่เข้า access log และไม่ใช่คำขอของการวัด"""
    with urllib.request.urlopen(f"http://{HOST}:{port}/health", timeout=5) as r:
        return json.loads(r.read())


def verify_cluster(config: str, model: str) -> None:
    """ยืนยันก่อนยิงว่า NGINX และทุก process เป็นแบบและโมเดลที่จะบันทึกในไฟล์ผล"""
    hint = f"เปิดด้วย: {'FAKE=1 ' if REHEARSAL else ''}bash {CLUSTER} start {config} {model}"
    try:
        got = health(PORT).get("config")
        if got != config:
            raise SystemExit(f"NGINX เป็นแบบ {got} ไม่ใช่ {config} · {hint}")
        for port in UPSTREAMS[config]:
            h = health(port)
            want = {"status": "ok", "model": model, "max_batch": MAX_BATCH[config], "fake": REHEARSAL}
            bad = {k: h.get(k) for k, v in want.items() if h.get(k) != v}
            if bad:
                raise SystemExit(f"พอร์ต {port} ไม่ตรงที่ต้องการ {want}: {bad} · {hint}")
    except OSError as e:
        raise SystemExit(f"ระบบ {config} ไม่พร้อม ({e}) · {hint}") from None


def wait_idle(config: str, limit: float = 120) -> None:
    """รอจนคิวของทุก process ว่าง ไม่ให้งานค้างของขั้นก่อน (เช่นหลัง timeout) ปนกับขั้นถัดไป"""
    end, calm = time.monotonic() + limit, 0
    while time.monotonic() < end:
        try:
            calm = calm + 1 if all(health(p)["queue"] == 0 for p in UPSTREAMS[config]) else 0
        except OSError:
            calm = 0
        if calm == 3:
            return
        time.sleep(0.2)
    log(f"[warn] คิวของ {config} ยังไม่ว่างหลัง {limit:g} วินาที")


def cluster(command: str) -> dict:
    """สั่ง cluster.sh แล้วอ่าน JSON บรรทัดสุดท้ายของ stdout"""
    p = subprocess.run(["bash", str(CLUSTER), command], stdout=subprocess.PIPE, text=True, timeout=400)
    if p.returncode:
        raise RuntimeError(f"cluster.sh {command} ล้มเหลว (exit {p.returncode})")
    return json.loads(p.stdout.strip().splitlines()[-1])


# ---- ข้อมูลที่ส่ง ----
def conf_threshold() -> float:
    """ค่าเดียวที่เลือกจาก validation ตอนเทรน ใช้ทั้ง Baseline โมเดลที่เทรน และการยิงโหลด"""
    path = TRAIN / "train-config.json"
    if REHEARSAL and not path.exists():
        return 0.25
    return float(json.loads(path.read_text())["conf_threshold"])


def load_items(which: str) -> list[dict]:
    """รายการ {id, path, truth?} ตามลำดับ ORDER · ตรวจ sha256 ของทุกไฟล์ก่อนส่ง"""
    if REHEARSAL:
        make_rehearsal_data()
    if which == "val":
        rows = json.loads((hw.DATA / "truth_val.json").read_text())
        items = {r["id"]: {"id": r["id"], "path": hw.DATA / r["path"], "sha256": r["sha256"], "truth": r["truth"]} for r in rows}
    else:
        with (hw.HIDDEN / "manifest.csv").open(newline="", encoding="utf-8-sig") as f:
            rows = [{k.strip(): v.strip() for k, v in r.items()} for r in csv.DictReader(f)]
        files = {p.stem: p for p in sorted(hw.HIDDEN.rglob("*")) if p.is_file() and p.name != "manifest.csv"}
        if missing := [r["id"] for r in rows if r["id"] not in files]:
            raise SystemExit(f"ไม่พบไฟล์ของ {len(missing)} id ใน {hw.HIDDEN}: {missing[:5]}")
        items = {r["id"]: {"id": r["id"], "path": files[r["id"]], "sha256": r["sha256"].lower()} for r in rows}
    if not items or len(items) != len(rows):
        raise SystemExit(f"id ของชุด {which} ว่างหรือซ้ำ")
    if bad := [i for i, r in items.items() if hw.sha256_file(r["path"]) != r["sha256"]]:
        raise SystemExit(f"sha256 ไม่ตรง {len(bad)} ไฟล์ของชุด {which}: {bad[:5]}")
    return [items[i] for i in hw.order(items)]


def build_request(path: Path, conf: float, key: str) -> bytes:
    """คำขอ HTTP พร้อมส่ง ตาม API contract (DESIGN หัวข้อ 5)"""
    body = json.dumps({"image_b64": base64.b64encode(path.read_bytes()).decode(), "imgsz": hw.IMGSZ, "conf_threshold": conf}).encode()
    return (f"POST /v1/detect HTTP/1.1\r\nHost: {HOST}:{PORT}\r\nAuthorization: Bearer {key}\r\n"
            f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n").encode() + body


def make_rehearsal_data(hidden: int = 40, val: int = 24) -> None:
    """ภาพ PNG สังเคราะห์ 640x640 (ราว 100 KB เท่าภาพจริง) เฉพาะเมื่อโฟลเดอร์ซ้อมยังไม่มีข้อมูล"""
    rng = random.Random(hw.SEED)

    def png(path: Path) -> str:
        rows = []
        for _ in range(160):
            row = b"\0" + b"".join(rng.randbytes(3) * 4 for _ in range(160))
            rows += [row] * 4
        chunks = ((b"IHDR", struct.pack(">IIBBBBB", 640, 640, 8, 2, 0, 0, 0)), (b"IDAT", zlib.compress(b"".join(rows), 6)), (b"IEND", b""))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\x89PNG\r\n\x1a\n" + b"".join(
            struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d)) for t, d in chunks))
        return hw.sha256_file(path)

    if not (hw.HIDDEN / "manifest.csv").exists():
        ids = [rng.randbytes(4).hex() for _ in range(hidden)]
        text = "id,sha256\n" + "".join(f"{i},{png(hw.HIDDEN / f'{i}.png')}\n" for i in ids)
        (hw.HIDDEN / "manifest.csv").write_text(text)
    if not (hw.DATA / "truth_val.json").exists():
        rows = []
        for k in range(val):
            rel = f"images/val/val_{k:05d}.png"
            rows.append({"id": f"val_{k:05d}", "path": rel, "sha256": png(hw.DATA / rel), "width": 640, "height": 640,
                         "truth": {"car": rng.randint(0, 30), "bus": rng.randint(0, 3), "truck": rng.randint(0, 9)}})
        write_json(hw.DATA / "truth_val.json", rows)


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--rehearsal"]
    if len(args) != 2 or args[0] != "phase":
        raise SystemExit("ใช้: protocol.py phase <ชื่อช่วง> [--rehearsal]")
    enter_phase(args[1])
