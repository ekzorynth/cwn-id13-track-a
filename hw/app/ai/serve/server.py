"""RoadCount detect server · 1 process = 1 GPU = 1 โมเดล + Micro-batching

คำขอทุกตัวเข้าคิวเดียว thread เดียว (InferenceWorker) หยิบจากคิวแล้วเรียกโมเดลครั้งละไม่เกิน MAX_BATCH ภาพ
รอภาพเพิ่มไม่เกิน WAIT_MS นับจากหยิบภาพแรก · พอร์ตเปิดหลัง warm-up เสร็จ ดังนั้น /health ตอบ = พร้อมรับงาน

env: MODEL=baseline|trained  MAX_BATCH  WAIT_MS  PORT  FAKE=1 (ไม่ใช้ torch ไม่ต้องมี weights)
     MODEL_PATH  CONF_THRESHOLD (ใช้เมื่อคำขอไม่ส่งมา)  GPU_MEM_FRACTION
ตรวจ API key ที่ NGINX เท่านั้น process นี้จึงต้องฟังที่ 127.0.0.1 เสมอ · ปกติเปิดผ่าน cluster.sh
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import queue
import random
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path

os.environ.setdefault("YOLO_AUTOINSTALL", "false")  # ห้ามติดตั้งแพ็กเกจเองขณะเปิดบริการ
os.environ.setdefault("YOLO_OFFLINE", "true")  # ไม่ส่งสถิติออกนอกเครื่อง

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import uvicorn  # noqa: E402
from fastapi import FastAPI, Request  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import hw  # noqa: E402

MODEL = os.environ.get("MODEL") or "trained"
MAX_BATCH = int(os.environ.get("MAX_BATCH") or 32)
WAIT_MS = float(os.environ.get("WAIT_MS") or 5)
PORT = int(os.environ.get("PORT") or 8101)
FAKE = os.environ.get("FAKE") == "1"
GPU = os.environ.get("CUDA_VISIBLE_DEVICES", "")
GPU_MEM_FRACTION = float(os.environ.get("GPU_MEM_FRACTION") or 0)  # กัน process บน GPU เดียวกันแย่ง VRAM ตอน warm-up
WEIGHTS = {"baseline": hw.DATA / "yolo11s.pt", "trained": hw.RESULTS / "train" / "weights" / "best.pt"}
if MODEL not in WEIGHTS:
    raise SystemExit(f"MODEL ต้องเป็น baseline หรือ trained ไม่ใช่ {MODEL!r}")
if MAX_BATCH < 1:
    raise SystemExit("MAX_BATCH ต้อง >= 1")
MODEL_PATH = Path(os.environ.get("MODEL_PATH") or WEIGHTS[MODEL])
CLASS_OF = hw.COCO_TO_CLASS if MODEL == "baseline" else dict(enumerate(hw.CLASSES))


def default_conf() -> float:
    if os.environ.get("CONF_THRESHOLD"):
        return float(os.environ["CONF_THRESHOLD"])
    try:
        return float(json.loads((hw.RESULTS / "train" / "train-config.json").read_text())["conf_threshold"])
    except (OSError, KeyError, ValueError):
        return 0.25


CONF_THRESHOLD = default_conf()


class YoloModel:
    def __init__(self):
        import torch
        from ultralytics import YOLO

        self.device = "cuda:0" if torch.cuda.is_available() else "cpu"
        if self.device == "cpu" and os.environ.get("ALLOW_CPU") != "1":
            raise RuntimeError("torch มองไม่เห็น GPU (ซ้อมบน CPU ใช้ ALLOW_CPU=1 หรือ FAKE=1)")
        if self.device != "cpu" and 0 < GPU_MEM_FRACTION < 1:
            torch.cuda.set_per_process_memory_fraction(GPU_MEM_FRACTION, 0)
        self.sha256 = hw.sha256_file(MODEL_PATH)
        self.model = YOLO(str(MODEL_PATH))
        names = self.model.names
        if any(names.get(i) != c for i, c in CLASS_OF.items()):
            raise RuntimeError(f"คลาสใน {MODEL_PATH} ไม่ตรงกับ MODEL={MODEL}: {names}")
        blank = np.full((hw.IMGSZ, hw.IMGSZ, 3), 114, np.uint8)
        n = 1
        while n < MAX_BATCH:
            self([blank] * n)
            n *= 2
        self([blank] * MAX_BATCH)

    def __call__(self, images: list[np.ndarray]) -> list[list[dict]]:
        # rect=False: ทุกภาพเป็น 640x640 เสมอ คำตอบจึงไม่ขึ้นกับว่าถูกรวม batch กับภาพขนาดใด
        results = self.model.predict(images, imgsz=hw.IMGSZ, conf=hw.MIN_CONF, iou=hw.NMS_IOU, max_det=hw.MAX_DET,
                                     classes=list(CLASS_OF), rect=False, device=self.device, verbose=False)
        out = []
        for r in results:
            rows = r.boxes.data.tolist()  # x1 y1 x2 y2 conf cls ในพิกเซลของภาพต้นฉบับ
            out.append([{"cls": CLASS_OF[int(c)], "conf": round(p, 4), "xyxy": [round(v, 1) for v in xyxy]}
                        for *xyxy, p, c in rows])
        return out


class FakeModel:
    """ซ้อมทั้งเส้นทางโดยไม่มี GPU: กรอบสุ่มที่คงที่ต่อภาพ และเวลาที่โตช้ากว่าจำนวนภาพใน batch"""

    device = "fake"
    sha256 = None

    def __call__(self, images: list[np.ndarray]) -> list[list[dict]]:
        time.sleep((6 + 1.5 * len(images)) / 1000)
        out = []
        for im in images:
            rng = random.Random(hashlib.sha256(MODEL.encode() + im.tobytes()).digest())
            h, w = im.shape[:2]
            boxes = []
            for _ in range(rng.randint(0, 40)):
                x, y = rng.uniform(0, w * 0.9), rng.uniform(0, h * 0.9)
                boxes.append({"cls": rng.choices(hw.CLASSES, (8, 1, 2))[0], "conf": round(rng.uniform(hw.MIN_CONF, 0.98), 4),
                              "xyxy": [round(v, 1) for v in (x, y, x + w * 0.08, y + h * 0.08)]})
            out.append(sorted(boxes, key=lambda b: -b["conf"]))
        return out


class InferenceWorker(threading.Thread):
    """thread เดียวที่แตะโมเดล ตั้งแต่โหลดจนปิด"""

    def __init__(self):
        super().__init__(name="inference", daemon=True)
        self.jobs: queue.Queue = queue.Queue()
        self.ready = threading.Event()
        self.error: str | None = None
        self.model = None
        self.images = self.batches = self.largest = 0

    def submit(self, image: np.ndarray) -> asyncio.Future:
        loop = asyncio.get_running_loop()
        future = loop.create_future()
        self.jobs.put((image, loop, future))
        return future

    def take(self) -> list | None:
        job = self.jobs.get()
        if job is None:
            return None
        batch, deadline = [job], time.perf_counter() + WAIT_MS / 1000
        while len(batch) < MAX_BATCH:
            try:
                left = deadline - time.perf_counter()
                job = self.jobs.get(timeout=left) if left > 0 else self.jobs.get_nowait()
            except queue.Empty:
                break
            if job is None:
                self.jobs.put(None)
                break
            batch.append(job)
        return batch

    def run(self) -> None:
        try:
            self.model = FakeModel() if FAKE else YoloModel()
        except Exception as e:
            self.error = f"{type(e).__name__}: {e}"
        self.ready.set()
        while self.error is None and (batch := self.take()) is not None:
            try:
                results, error = self.model([b[0] for b in batch]), None
            except Exception as e:  # คำขอใน batch นี้ได้ 500 แล้วทำ batch ถัดไปต่อ
                print(f"[server] inference failed: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
                results, error = [None] * len(batch), RuntimeError("inference failed")
            self.images += len(batch)
            self.batches += 1
            self.largest = max(self.largest, len(batch))
            for (_, loop, future), result in zip(batch, results, strict=True):
                loop.call_soon_threadsafe(resolve, future, result, error)


def resolve(future: asyncio.Future, result, error) -> None:
    if future.done():  # ผู้เรียกตัดการเชื่อมต่อไปแล้ว
        return
    if error:
        future.set_exception(error)
    else:
        future.set_result(result)


class BadRequest(Exception):
    pass


def parse(body: bytes) -> tuple[np.ndarray, float]:
    """แกะคำขอใน thread pool เพื่อไม่ให้ภาพใหญ่ 1 ภาพหยุด event loop"""
    try:
        data = json.loads(body)
        raw = base64.b64decode(data["image_b64"], validate=True)
    except (ValueError, KeyError, TypeError):
        raise BadRequest("ต้องเป็น JSON ที่มี image_b64 เป็น base64") from None
    conf, imgsz = data.get("conf_threshold", CONF_THRESHOLD), data.get("imgsz", hw.IMGSZ)
    if isinstance(conf, bool) or not isinstance(conf, (int, float)) or not hw.MIN_CONF <= conf <= 0.9:
        raise BadRequest("conf_threshold ต้องอยู่ระหว่าง 0.10 ถึง 0.90")
    if imgsz != hw.IMGSZ:
        raise BadRequest(f"imgsz ต้องเป็น {hw.IMGSZ}")
    try:
        image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR) if raw else None
    except cv2.error:
        image = None
    if image is None:
        raise BadRequest("อ่านภาพไม่ได้")
    return image, conf


worker = InferenceWorker()
pool = ThreadPoolExecutor(4, thread_name_prefix="decode")


@asynccontextmanager
async def lifespan(_: FastAPI):
    worker.start()
    await asyncio.to_thread(worker.ready.wait)
    if worker.error:
        raise RuntimeError(worker.error)
    yield
    worker.jobs.put(None)


app = FastAPI(title="RoadCount detect", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
async def health():
    ok = worker.is_alive() and worker.error is None
    return JSONResponse({
        "status": "ok" if ok else "error", "model": MODEL, "max_batch": MAX_BATCH, "wait_ms": WAIT_MS, "gpu": GPU,
        "device": worker.model.device, "weights_sha256": worker.model.sha256, "fake": FAKE,
        "conf_threshold": CONF_THRESHOLD, "queue": worker.jobs.qsize(),
        "images": worker.images, "batches": worker.batches, "largest_batch": worker.largest,
    }, status_code=200 if ok else 503)


@app.post("/v1/detect")
async def detect(request: Request):
    try:
        image, conf = await asyncio.get_running_loop().run_in_executor(pool, parse, await request.body())
    except BadRequest as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    try:
        boxes = await worker.submit(image)
    except RuntimeError as e:
        return JSONResponse({"error": str(e)}, status_code=500)
    return JSONResponse({"boxes": boxes, "conf_threshold": conf, "imgsz": hw.IMGSZ})


if __name__ == "__main__":
    cv2.setNumThreads(1)  # 4 process ต่อ GPU แย่ง CPU กันเองถ้าปล่อยให้แตก thread
    # keep-alive ต้องนานกว่า keepalive_timeout 60s ของ upstream ใน nginx.conf ไม่อย่างนั้น NGINX เจอ connection ที่เพิ่งปิด
    uvicorn.run(app, host="127.0.0.1", port=PORT, access_log=False, log_level="warning",
                timeout_keep_alive=120, timeout_graceful_shutdown=8, backlog=2048)
