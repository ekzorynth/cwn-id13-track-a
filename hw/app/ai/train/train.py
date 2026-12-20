"""M2 · Fine-tune YOLO11s 3 คลาสบน GPU 1 ใบ แล้วเลือก conf_threshold จาก validation ในช่วง train เดียวกัน

    nohup python ai/train/train.py > ~/hw/work/train.out 2>&1 &     # หลัง prepare_data.py เสร็จ

เวลา
  TRAIN_MAX_MINUTES (40)  ครบแล้วจบ epoch ปัจจุบันแล้วหยุด · ถ้าเครื่องช้าจะลดจำนวน epoch ให้พอดีตั้งแต่ epoch ที่ 3
  55 นาที                 เพดานของทั้งช่วง train นับจากครั้งแรกที่เริ่ม รวมรอบที่ล้ม · ใกล้ครบจะหยุดกลาง epoch
  HEARTBEAT_WAIT (65)     วินาทีที่เว้นก่อน step แรกและหลังบรรทัดล็อกสุดท้าย เพราะ recorder เขียน heartbeat ทุก 60 วินาที
                          ทุก ts_utc ในล็อกจึงอยู่ระหว่าง heartbeat ของช่วง train (K5)
สคริปต์ตั้ง PHASE เป็น train เอง และเปลี่ยนเป็น --next-phase เมื่อจบ เพื่อไม่ให้ช่วง train ยาวต่อโดยไม่มีคนดู

ผลใน RESULTS/train: train-log.csv · val-log.csv · train-config.json · curves.png · model-card.json · weights/best.pt
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import shutil
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import hw  # noqa: E402

PHASE_LIMIT_S = 55 * 60  # ทั้งช่วง train
RESERVE_S = 5 * 60  # เผื่อวัด best.pt เลือก conf_threshold และเขียนไฟล์
THRESHOLDS = [i / 100 for i in range(10, 91)]  # ช่วงที่โจทย์อนุญาต 0.10-0.90
TRAIN_HEAD = ("tag", "ts_utc", "step", "epoch", "train_loss", "lr", "gpu_mem_mb")
VAL_HEAD = ("tag", "ts_utc", "epoch", "step", "val_loss", "val_metric")
OUT = hw.RESULTS / "train"
STATE = hw.WORK / "train_phase.json"


class CsvLog:
    """CSV ที่ flush ทุกบรรทัด ให้ dashboard และ recorder อ่านได้ทันที"""

    def __init__(self, path: Path, head):
        self.f = path.open("w", newline="", encoding="utf-8")
        self.w = csv.writer(self.f, lineterminator="\n")
        self.row(*head)

    def row(self, *values) -> None:
        self.w.writerow(values)
        self.f.flush()


def select_conf(truths: list[dict], boxes: list[list[dict]], thresholds=THRESHOLDS) -> tuple[float, list[dict]]:
    """conf_threshold ที่ status_agreement สูงสุด · เสมอกันเลือกผลรวมความคลาดของจำนวนน้อยสุด แล้วค่าที่ต่ำกว่า"""
    sweep = []
    for t in thresholds:
        answers = [hw.count_boxes(b, t) for b in boxes]
        err = sum(abs(a[c] - g[c]) for a, g in zip(answers, truths, strict=True) for c in hw.CLASSES)
        sweep.append({"conf": t, "agree": hw.agree_count(truths, answers), "abs_err": err, **hw.metrics(truths, answers)})
    best = min(sweep, key=lambda r: (-r["agree"], r["abs_err"], r["conf"]))
    return best["conf"], sweep


def check_inputs(force: bool) -> dict:
    """ตรวจทุกอย่างที่ตรวจได้ก่อนเข้าช่วง train เพื่อไม่ให้เสียเวลาในช่วงที่จำกัด"""
    for p in (hw.DATA / "data.yaml", hw.DATA / "meta.json", hw.DATA / "yolo11s.pt", OUT / "split.json"):
        if not p.exists():
            raise SystemExit(f"[train] ไม่พบ {p} · รัน prepare_data.py ก่อน")
    meta = json.loads((hw.DATA / "meta.json").read_text())
    if meta["fake"] and not all(os.environ.get(k) for k in ("HW_RESULTS", "HW_WORK", "HW_PHASE")):
        raise SystemExit("[train] ข้อมูลเป็นชุดสังเคราะห์ ต้องตั้ง HW_RESULTS HW_WORK HW_PHASE เป็นโฟลเดอร์ซ้อม")
    data = json.loads((hw.DATA / "data.yaml").read_text())
    if set(data) != {"path", "train", "val", "names"}:
        raise SystemExit("[train] data.yaml มี key เกิน train และ val")
    split = json.loads((OUT / "split.json").read_text())
    for name in ("train", "val"):
        want = {r["id"]: r["sha256"] for r in split[name]}
        got = {p.stem: hw.sha256_file(p) for p in (hw.DATA / "images" / name).iterdir()}
        if want != got:
            raise SystemExit(f"[train] ภาพใน images/{name} ไม่ตรงกับ split.json · รัน prepare_data.py ใหม่")
    if (OUT / "train-log.csv").exists():
        if not force:
            raise SystemExit("[train] มี train-log.csv อยู่แล้ว · ใช้ --force เพื่อย้ายของเดิมไป WORK แล้วเทรนใหม่")
        old = hw.WORK / f"aborted_{int(time.time())}"
        old.mkdir(parents=True)
        for n in ("train-log.csv", "val-log.csv", "train-config.json", "curves.png", "model-card.json", "weights"):
            if (OUT / n).exists():
                shutil.move(OUT / n, old / n)
    return meta


def first_start(now: float) -> float:
    """เวลาที่ช่วง train เริ่มครั้งแรก เก็บไว้ให้รอบที่รันซ้ำหลังล้มนับเพดานเวลาต่อจากเดิม"""
    if STATE.exists():
        t = json.loads(STATE.read_text())["first_start"]
        if now - t > PHASE_LIMIT_S - 2 * RESERVE_S:
            raise SystemExit(f"[train] ช่วง train เริ่มมาแล้ว {(now - t) / 60:.0f} นาที เหลือเวลาไม่พอในเพดาน 55 นาที "
                             f"(ถ้า heartbeat ไม่เคยบันทึกช่วง train ให้ลบ {STATE})")
        return t
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps({"first_start": now, "utc": hw.utc_ms()}))
    return now


def fit(args, t_first: float, t_phase: float, wait_s: float) -> dict:
    import torch
    from ultralytics import YOLO
    from ultralytics.models.yolo.detect import DetectionTrainer

    max_s = float(os.environ.get("TRAIN_MAX_MINUTES") or 40) * 60
    hard = t_first + PHASE_LIMIT_S - RESERVE_S
    run = {"step": 0, "epochs": 0, "best_epoch": 0, "stopped_by": "epochs", "pending": False, "last_log": 0.0}
    OUT.mkdir(parents=True, exist_ok=True)
    tlog, vlog = CsvLog(OUT / "train-log.csv", TRAIN_HEAD), CsvLog(OUT / "val-log.csv", VAL_HEAD)

    class Trainer(DetectionTrainer):
        """เลือก best.pt ด้วย mAP50 ตัวเดียวกับ val_metric ใน val-log.csv"""

        def validate(self):
            prev = self.best_fitness
            metrics, _ = super().validate()
            fitness = metrics["metrics/mAP50(B)"]
            self.best_fitness = fitness if prev is None else max(prev, fitness)
            return metrics, fitness

    def on_train_start(tr):
        time.sleep(max(0.0, t_phase + wait_s - time.time()))
        run["t0"] = time.time()
        run["soft"] = min(run["t0"] + max_s, hard)

    def on_train_batch_start(tr):
        if tr.accumulate != 1 or tr.batch_size != args.batch:  # Ultralytics ลด batch เองเมื่อ VRAM ไม่พอ
            raise RuntimeError(f"1 batch ไม่เท่ากับ 1 optimizer step แล้ว (VRAM ไม่พอ?) · รันใหม่ด้วย --batch {args.batch // 2} --force")

    def on_train_batch_end(tr):
        run["step"] += 1
        mem = torch.cuda.memory_reserved(tr.device) / 2**20 if tr.device.type == "cuda" else 0
        loss = sum(float(v) for v in tr.loss_items.values())
        tlog.row(hw.TAG, hw.utc_ms(), run["step"], tr.epoch + 1, f"{loss:.5f}", f"{tr.optimizer.param_groups[0]['lr']:.8f}", round(mem))
        run["last_log"] = time.time()
        if time.time() > hard:
            tr.stop, run["stopped_by"] = True, "phase_limit"

    def on_train_epoch_end(tr):
        run["pending"] = True

    def on_fit_epoch_end(tr):
        if not run["pending"]:  # Ultralytics เรียกซ้ำอีกครั้งหลังวัด best.pt ตอนจบ
            return
        run["pending"] = False
        now, m, epoch = time.time(), tr.metrics, tr.epoch + 1
        val_loss = sum(float(v) for k, v in m.items() if k.startswith("val/") and k.endswith("_loss"))
        vlog.row(hw.TAG, hw.utc_ms(), epoch, run["step"], f"{val_loss:.5f}", f"{m['metrics/mAP50(B)']:.5f}")
        run["last_log"], run["epochs"] = now, epoch
        if tr.fitness == tr.best_fitness:  # เงื่อนไขเดียวกับที่ Ultralytics ใช้เขียน best.pt
            run["best_epoch"] = epoch
        per_epoch = (now - run["t0"]) / epoch
        print(f"[train] epoch {epoch}/{tr.epochs} val_loss={val_loss:.3f} mAP50={m['metrics/mAP50(B)']:.4f} "
              f"{per_epoch:.1f}s/epoch elapsed={(now - run['t0']) / 60:.1f}m", flush=True)
        fits = epoch + int((run["soft"] - now) / per_epoch)
        if epoch == 3 and epoch < fits < tr.epochs:
            # ย่อตารางให้ lr ลดจนสุดและปิด mosaic ทันเวลา (วิธีเดียวกับ time= ของ Ultralytics)
            print(f"[train] ลดจำนวน epoch จาก {tr.epochs} เป็น {fits} ให้จบในเวลา", flush=True)
            tr.epochs = tr.args.epochs = fits
            tr._setup_scheduler()
            tr.scheduler.last_epoch = tr.epoch
            run["stopped_by"] = "epochs_reduced_to_fit_time"
        if now >= run["soft"] and epoch < tr.epochs and not tr.stop:
            tr.stop, run["stopped_by"] = True, "time"

    model = YOLO(str(hw.DATA / "yolo11s.pt"))
    for cb in (on_train_start, on_train_batch_start, on_train_batch_end, on_train_epoch_end, on_fit_epoch_end):
        model.add_callback(cb.__name__, cb)
    model.train(
        trainer=Trainer, data=str(hw.DATA / "data.yaml"), project=str(hw.WORK / "runs"), name="roadcount", exist_ok=True,
        epochs=args.epochs, patience=0, batch=args.batch, nbs=args.batch, imgsz=hw.IMGSZ, seed=hw.SEED, deterministic=True,
        optimizer="AdamW", lr0=args.lr0, lrf=0.01, momentum=0.9, warmup_bias_lr=0.0, close_mosaic=min(10, args.epochs // 3),
        device=args.device, workers=args.workers, plots=False,
    )
    run["train_seconds"] = round(time.time() - run["t0"], 1)
    (OUT / "weights").mkdir(exist_ok=True)
    shutil.copyfile(model.trainer.best, OUT / "weights" / "best.pt")
    return run


def predict_val(args) -> tuple[list[dict], list[list[dict]]]:
    """ผลของ best.pt บน validation ในรูปแบบเดียวกับ raw.boxes (conf ปัด 4 ตำแหน่งก่อนนับ)"""
    from ultralytics import YOLO

    truth = {r["id"]: r["truth"] for r in json.loads((hw.DATA / "truth_val.json").read_text())}
    model = YOLO(str(OUT / "weights" / "best.pt"))
    found = {}
    for r in model.predict(str(hw.DATA / "images" / "val"), stream=True, batch=16, imgsz=hw.IMGSZ, conf=hw.MIN_CONF,
                           iou=hw.NMS_IOU, max_det=hw.MAX_DET, device=args.device, verbose=False):
        found[Path(r.path).stem] = [{"cls": hw.CLASSES[int(c)], "conf": round(float(p), 4)}
                                    for c, p in zip(r.boxes.cls.tolist(), r.boxes.conf.tolist())]
    if found.keys() != truth.keys():
        raise RuntimeError("จำนวนภาพ validation ที่ทำนายไม่ครบ")
    ids = sorted(truth)
    return [truth[i] for i in ids], [found[i] for i in ids]


def draw_curves(path: Path, sweep: list[dict], conf: float, best_epoch: int) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    blue, orange, ink, muted, grid = "#257de0", "#f47230", "#191919", "#666666", "#e6e6e6"
    plt.rcParams.update({"font.size": 10, "text.color": ink, "axes.labelcolor": muted, "xtick.color": muted,
                         "ytick.color": muted, "axes.edgecolor": grid, "axes.titlesize": 11, "axes.titlelocation": "left"})
    with (OUT / "train-log.csv").open() as f:
        train = list(csv.DictReader(f))
    with (OUT / "val-log.csv").open() as f:
        val = list(csv.DictReader(f))
    by_epoch: dict[int, list[float]] = {}
    for r in train:
        by_epoch.setdefault(int(r["epoch"]), []).append(float(r["train_loss"]))
    ep = [int(r["epoch"]) for r in val]
    dot = {"marker": "o", "markersize": 5} if len(ep) < 15 else {}

    fig, (a, b, c) = plt.subplots(1, 3, figsize=(15, 4.4), dpi=130, facecolor="white")
    a.plot(list(by_epoch), [sum(v) / len(v) for v in by_epoch.values()], color=blue, lw=2, label="train loss (epoch mean)", **dot)
    a.plot(ep, [float(r["val_loss"]) for r in val], color=orange, lw=2, label="val loss", **dot)
    a.set(title="Loss (box + cls + dfl)", xlabel="epoch")
    a.set_ylim(bottom=0)
    a.legend(frameon=False)
    b.plot(ep, [float(r["val_metric"]) for r in val], color=blue, lw=2, **dot)
    best = next(float(r["val_metric"]) for r in val if int(r["epoch"]) == best_epoch)
    b.plot([best_epoch], [best], "o", ms=9, color=blue, mec="white", mew=2)
    b.set(title=f"Validation mAP50 (best {best:.3f} at epoch {best_epoch})", xlabel="epoch", ylim=(0, 1))
    c.plot([r["conf"] for r in sweep], [r["status_agreement"] for r in sweep], color=blue, lw=2)
    pick = next(r for r in sweep if r["conf"] == conf)
    c.plot([conf], [pick["status_agreement"]], "o", ms=9, color=blue, mec="white", mew=2)
    c.set(title=f"Validation status_agreement, % (chosen conf {conf:.2f}: {pick['status_agreement']:.1f})",
          xlabel="conf_threshold", ylim=(0, 100))
    for ax in (a, b, c):
        ax.grid(axis="y", color=grid, lw=0.8)
        ax.set_axisbelow(True)
        ax.spines[["top", "right"]].set_visible(False)
    for ax in (a, b):
        ax.xaxis.get_major_locator().set_params(integer=True)
    fig.suptitle(f"RoadCount · YOLO11s · {hw.TAG}", x=0.01, ha="left", fontsize=12)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def write_json(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def finish(args, run: dict, meta: dict) -> None:
    import torch
    import ultralytics

    truths, boxes = predict_val(args)
    conf, sweep = select_conf(truths, boxes)
    chosen = next(r for r in sweep if r["conf"] == conf)
    write_json(hw.WORK / "conf_sweep.json", sweep)
    best = OUT / "weights" / "best.pt"
    write_json(OUT / "train-config.json", {
        "tag": hw.TAG, "base_model": "yolo11s.pt", "method": "finetune", "seed": hw.SEED, "epochs": run["epochs"],
        "batch_size": args.batch, "learning_rate": args.lr0, "image_size": hw.IMGSZ, "gpus": 1, "conf_threshold": conf,
        "selected_checkpoint": f"weights/best.pt (epoch {run['best_epoch']} · mAP50 สูงสุดบน validation)",
        "epochs_requested": args.epochs, "stopped_by": run["stopped_by"], "optimizer_steps": run["step"],
        "optimizer": "AdamW", "lr_final_factor": 0.01, "classes": list(hw.CLASSES),
        "nms_iou": hw.NMS_IOU, "max_det": hw.MAX_DET, "min_conf": hw.MIN_CONF,
        "conf_selection": {"rule": "status_agreement สูงสุดบน validation · ช่วง 0.10-0.90 ทีละ 0.01",
                           **{k: chosen[k] for k in ("n", "status_agreement", "wape_car", "wape_bus", "wape_truck")}},
        "dataset_revision": meta["revision"], "fake_data": meta["fake"],
        "versions": {"ultralytics": ultralytics.__version__, "torch": torch.__version__},
    })
    write_json(OUT / "model-card.json", {
        "tag": hw.TAG, "base_model": "yolo11s.pt", "train_seconds": run["train_seconds"], "best_epoch": run["best_epoch"],
        "files": [{"name": "best.pt", "sha256": hw.sha256_file(best), "bytes": best.stat().st_size}],
    })
    draw_curves(OUT / "curves.png", sweep, conf, run["best_epoch"])
    print(f"[train] conf_threshold={conf:.2f} status_agreement={chosen['status_agreement']} (validation)", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr0", type=float, default=0.001)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--device", default="0", help="GPU ใบเดียว · cpu ใช้ได้เฉพาะข้อมูลสังเคราะห์")
    ap.add_argument("--next-phase", default="serve", choices=hw.PHASES, help="ช่วงที่ตั้งเมื่อเทรนจบ")
    ap.add_argument("--force", action="store_true", help="ย้ายผลเดิมไป WORK แล้วเทรนใหม่")
    args = ap.parse_args()

    meta = check_inputs(args.force)
    os.environ.setdefault("YOLO_AUTOINSTALL", "false")  # ไม่ให้ติดตั้งแพ็กเกจเองกลางการเทรน
    import torch
    from ultralytics import settings

    settings.update({"sync": False})  # ไม่ส่งสถิติการใช้งานออกนอกเครื่อง
    if args.device == "cpu":
        if not meta["fake"]:
            raise SystemExit("[train] ข้อมูลจริงต้องเทรนบน GPU")
    elif not torch.cuda.is_available():
        raise SystemExit("[train] torch มองไม่เห็น GPU")

    wait_s = float(os.environ.get("HEARTBEAT_WAIT") or 65)
    t_phase = time.time()
    t_first = first_start(t_phase)
    hw.set_phase("train")
    try:
        run = fit(args, t_first, t_phase, wait_s)
        finish(args, run, meta)
        time.sleep(max(0.0, run["last_log"] + wait_s - time.time()))
    except BaseException:
        hw.set_phase("setup")  # ไม่ให้ช่วง train เดินต่อโดยไม่มีการเทรน
        raise
    hw.set_phase(args.next_phase)
    print(f"[train] เสร็จ · ช่วง train {(time.time() - t_first) / 60:.1f} นาที · PHASE={args.next_phase} · {OUT}", flush=True)


if __name__ == "__main__":
    main()
