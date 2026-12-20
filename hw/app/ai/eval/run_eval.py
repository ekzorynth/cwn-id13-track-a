#!/usr/bin/env python3
"""วัดคุณภาพผ่าน NGINX แบบ c3 · 1 คำขอต่อ 1 รายการ · พร้อมกัน 4 · ตามลำดับ ORDER · ไม่ส่งซ้ำ

    bash ai/serve/cluster.sh start c3 baseline
    python3 ai/eval/run_eval.py --set val    --model baseline     -> results/train/val_predictions.jsonl
    python3 ai/eval/run_eval.py --set hidden --model baseline     -> results/quality/baseline_predictions.jsonl
    bash ai/serve/cluster.sh start c3 trained                     แล้วทำซ้ำด้วย --model trained (hidden -> predictions.jsonl)
    ... --rehearsal     ซ้อมกับ FAKE=1 cluster.sh เขียนคนละโฟลเดอร์

เขียนผลทันทีทีละบรรทัด · Ctrl-C จะรอคำขอที่ส่งแล้วให้จบก่อนออก · --resume ส่งเฉพาะ id ที่ยังไม่มีผล
"""
from __future__ import annotations

import argparse
import asyncio
import json
import shutil
import signal
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "loadgen"))
import client  # noqa: E402
import protocol as P  # noqa: E402

hw = P.hw


def parse_answer(body: bytes, conf: float) -> tuple[dict, dict]:
    """-> (raw, answer) · คำตอบผิดรูปแบบโยน ValueError KeyError หรือ TypeError"""
    d = json.loads(body)
    raw = {"boxes": d["boxes"], "conf_threshold": d["conf_threshold"], "imgsz": d["imgsz"]}
    if raw["conf_threshold"] != conf or raw["imgsz"] != hw.IMGSZ:
        raise ValueError("conf_threshold หรือ imgsz ไม่ตรงกับที่ส่ง")
    for b in raw["boxes"]:
        if b["cls"] not in hw.CLASSES or not hw.MIN_CONF <= b["conf"] <= 1 or len(b["xyxy"]) != 4:
            raise ValueError("กรอบผิดรูปแบบ")
    return raw, hw.count_boxes(raw["boxes"], conf)


def to_row(item: dict, model: str, conf: float, r: client.Reply, clock: P.Clock) -> dict:
    raw, answer, error = {}, None, r.error
    if error is None:
        try:
            raw, answer = parse_answer(r.body, conf)
        except (ValueError, KeyError, TypeError) as e:
            error = f"bad_answer: {type(e).__name__}: {e}"
    row = {"tag": hw.TAG, "id": item["id"], "model": model, "request_id": r.request_id, "x_upstream": r.x_upstream,
           "t_send": clock.iso(r.t_start), "t_recv": clock.iso(r.t_end), "status": r.status, "raw": raw, "answer": answer}
    if "truth" in item:
        row["truth"] = item["truth"]
    return {**row, "error": error}


async def send_all(items: list[dict], model: str, conf: float, key: str, out: Path) -> tuple[int, Counter]:
    """คืน (จำนวนที่ส่งแล้ว, จำนวนตาม upstream และ error)"""
    clock, queue, seen, sent, stop = P.Clock(), iter(items), Counter(), 0, False

    def ask_stop() -> None:
        nonlocal stop
        stop = True

    for s in (signal.SIGINT, signal.SIGTERM):
        asyncio.get_running_loop().add_signal_handler(s, ask_stop)

    async def lane() -> None:
        nonlocal sent, stop
        c = client.Client(P.HOST, P.PORT, P.TIMEOUT_S)
        while not stop and (item := next(queue, None)) is not None:
            row = to_row(item, model, conf, await c.post(P.build_request(item["path"], conf, key)), clock)
            hw.append_jsonl(out, row)
            sent += 1
            seen["error" if row["error"] else row["x_upstream"]] += 1
            if row["status"] == 401:  # key ผิด: หยุดก่อนที่ล็อกจะมีบรรทัดที่ไม่มี upstream เพิ่ม
                stop = True
            if row["error"]:
                P.log(f"[eval] {row['id']}: {row['error']}")
            if sent % 50 == 0:
                P.log(f"[eval] {sent}/{len(items)} · error {seen['error']}")
        c.close()

    await asyncio.gather(*(lane() for _ in range(P.EVAL_CONCURRENCY)))
    return sent, seen


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--set", dest="which", required=True, choices=("val", "hidden"))
    ap.add_argument("--model", required=True, choices=("baseline", "trained"))
    ap.add_argument("--rehearsal", action="store_true")
    ap.add_argument("--resume", action="store_true")
    args = ap.parse_args()

    out = P.PREDICTIONS[args.which, args.model]
    have = {r["id"] for r in P.read_jsonl(out) if r["model"] == args.model}
    if have and not args.resume:
        raise SystemExit(f"[eval] {out.name} มีผลของ {args.model} แล้ว {len(have)} รายการ · ห้ามส่งซ้ำ (--resume = ส่งเฉพาะที่ขาด)")
    P.verify_cluster("c3", args.model)
    items, conf, key = P.load_items(args.which), P.conf_threshold(), P.api_key()
    todo = [r for r in items if r["id"] not in have]
    if args.which == "hidden" and not (P.QUALITY / "manifest.csv").exists():
        P.QUALITY.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(hw.HIDDEN / "manifest.csv", P.QUALITY / "manifest.csv")
    P.enter_phase("eval")
    P.log(f"[eval] {args.which} {args.model} · {len(todo)} รายการ · conf {conf} · พร้อมกัน {P.EVAL_CONCURRENCY}")
    sent, seen = client.run(send_all(todo, args.model, conf, key, out))
    P.log(f"[eval] ส่ง {sent} · {dict(sorted(seen.items(), key=str))} -> {out}")
    if sent < len(todo):
        raise SystemExit(f"[eval] หยุดก่อนครบ เหลือ {len(todo) - sent} รายการ · ทำต่อด้วย --resume")


if __name__ == "__main__":
    main()
