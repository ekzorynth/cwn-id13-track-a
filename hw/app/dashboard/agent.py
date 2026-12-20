"""Dashboard agent · รันบนเครื่องเช่า ฟัง 127.0.0.1:9100 ส่งสถานะเป็น JSON (GET /state) · ใช้ stdlib เท่านั้น
    nohup python3 dashboard/agent.py > ~/hw/work/agent.out 2>&1 &
env: ตาม ai/common/hw.py · EVIDENCE_DIR (~/evidence) · AGENT_PORT (9100) · AGENT_FAKE=1 (ข้อมูลจำลอง)
"""
import csv, json, os, subprocess, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai"))
from common import hw  # noqa: E402  ใช้ nonce ป้าย และพาธชุดเดียวกับสคริปต์เทรนและวัดผล

HOME = Path.home()
RESULTS, PHASE = hw.RESULTS, hw.PHASE_FILE
METRIC = "mAP50"
EVID = Path(os.environ.get("EVIDENCE_DIR", HOME / "evidence"))
FAKE = os.environ.get("AGENT_FAKE") == "1"


def read_csv(p):
    try:
        with open(p, newline="") as f:
            return list(csv.DictReader(f))
    except OSError:
        return []


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def gpus():
    try:
        o = subprocess.run(["nvidia-smi", "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu",
                            "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=4).stdout
        out = []
        for ln in o.strip().splitlines():
            p = [x.strip() for x in ln.split(",")]
            out.append({"index": int(p[0]), "name": p[1], "util": num(p[2]), "mem_used": num(p[3]), "mem_total": num(p[4]), "temp": num(p[5])})
        return out
    except Exception:
        return []


def jsonl_stats(p):
    """นับจากไฟล์ผลจริง · ข้ามบรรทัดสุดท้ายที่กำลังเขียน · upstream = ผู้ตอบจริง (ที่อยู่สุดท้ายใน x_upstream)"""
    n = err = 0
    up = {}
    try:
        with open(p, encoding="utf-8") as f:
            for ln in f:
                try:
                    r = json.loads(ln)
                except ValueError:
                    continue
                n += 1
                err += r.get("error") is not None
                port = (r.get("x_upstream") or "-").split(",")[-1].strip().rpartition(":")[2]
                up[port] = up.get(port, 0) + 1
    except OSError:
        pass
    return {"n": n, "errors": err, "upstream": dict(sorted(up.items()))}


def eval_total():
    try:
        with open(hw.HIDDEN / "manifest.csv", encoding="utf-8-sig") as f:
            return sum(1 for ln in f if ln.strip()) - 1
    except OSError:
        return None


def commit_sha():
    try:
        return subprocess.run(["git", "-C", str(EVID), "rev-parse", "--short=7", "HEAD"], capture_output=True, text=True, timeout=3).stdout.strip() or None
    except Exception:
        return None


def state():
    base = {"utc": hw.utc_ms(), "tag": hw.TAG, "nonce": hw.NONCE, "metric": METRIC, "sha": commit_sha(),
            "hold": (hw.WORK / "hold").exists()}
    if FAKE:
        k = int(time.time() / 5) % 60
        up = {"8101": 75, "8201": 75}
        return {**base, "phase": "train",
                "gpus": [{"index": i, "name": "FAKE", "util": 60 + (k + i * 7) % 35, "mem_used": 14000 + i * 300, "mem_total": 24564, "temp": 70} for i in range(2)],
                "train": [{"step": s, "train_loss": round(2.5 / (1 + s / 40) + 0.1, 4)} for s in range(1, 200)],
                "val": [{"epoch": e, "step": e * 40, "val_loss": round(2.0 / (1 + e) + 0.2, 3), "val_metric": round(0.2 + e * 0.05, 3)} for e in range(1, 5)],
                "eval": {"total": 200, "baseline": {"n": 150, "errors": 0, "upstream": up}, "trained": {"n": 0, "errors": 0, "upstream": {}}}}
    tr = [r for r in read_csv(RESULTS / "train/train-log.csv") if num(r.get("gpu_mem_mb")) is not None]  # ตัดบรรทัดที่กำลังเขียน
    va = read_csv(RESULTS / "train/val-log.csv")
    step = max(1, len(tr) // 400)
    pick = tr[::step] + (tr[-1:] if tr and (len(tr) - 1) % step else [])  # จุดสุดท้ายต้องอยู่เสมอ ตัวเลขในภาพจึงตรงล็อก
    rows = [{"step": num(r.get("step")), "train_loss": num(r.get("train_loss"))} for r in pick]
    vals = [{k: num(r.get(k)) for k in ("epoch", "step", "val_loss", "val_metric")} for r in va]
    return {**base, "phase": hw.get_phase() or "unknown", "gpus": gpus(),
            "train": [r for r in rows if r["step"] is not None and r["train_loss"] is not None],
            "val": [r for r in vals if None not in r.values()],
            "eval": {"total": eval_total(), "baseline": jsonl_stats(RESULTS / "quality/baseline_predictions.jsonl"),
                     "trained": jsonl_stats(RESULTS / "quality/predictions.jsonl")}}


class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] not in ("/", "/state"):
            self.send_response(404); self.end_headers(); return
        body = json.dumps(state()).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("AGENT_PORT", "9100"))), H).serve_forever()
