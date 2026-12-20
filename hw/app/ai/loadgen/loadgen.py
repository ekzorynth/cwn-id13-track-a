#!/usr/bin/env python3
"""ยิงโหลดวัดความจุตาม protocol ของโจทย์ · รันบนเครื่องที่เช่า ยิงผ่าน NGINX 127.0.0.1:8080 เท่านั้น

    bash ai/serve/cluster.sh start c1 trained          # เปิดแบบที่จะวัดก่อน (c1 · c2 · c3)
    python3 ai/loadgen/loadgen.py --config c1
    ... --rehearsal                                    # ซ้อมกับ FAKE=1 cluster.sh · เวลาย่อ · เขียนคนละโฟลเดอร์

- closed-loop · think time 0 · N = 1 2 4 8 16 32 48 64 96 128 192 256 · warm-up 10 วินาที + วัด 60 วินาที
- หยุดเมื่อไม่ผ่าน SLO 2 ขั้นติดกัน (p95 ≤ 500 ms และ error < 1%)
- ผู้ใช้ u ส่งครั้งที่ j ด้วย ORDER[(u + j) % len(ORDER)]
- ทุกคำขอต่อท้าย results/serving/loadgen_raw.jsonl ขณะรัน (รวม warm-up และ error) ไม่ลบ ไม่เขียนทับ
- ล้มเหลวเร็วกว่า 50 ms: รอ 50 ms ก่อนส่งต่อ กันการวนส่งหลายพันครั้งต่อวินาทีตอนระบบล่ม
- t_end ของคำขอที่ล้มเหลว = เวลาที่รู้ว่าล้มเหลว

แบบที่มีผลอยู่แล้วจะไม่รันซ้ำเอง: --resume ทำต่อจากขั้นถัดไป · --rerun วัดใหม่เป็น run ถัดไป (ผู้ตรวจใช้รอบแรก)
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import multiprocessing as mp
import os
import signal
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))
import client  # noqa: E402
import protocol as P  # noqa: E402
import summarize as S  # noqa: E402

FLUSH_S = 0.5
STOP_OK, STOP_SIGNAL, STOP_KEY = 0, 1, 2


def worker(k: int, users: range, items: list[tuple[str, bytes]], meta: dict, clock: P.Clock, t0: float, duration: float,
           stop, busy) -> None:
    """1 process ดูแลผู้ใช้หลายคน · เขียนทั้งบรรทัดด้วย O_APPEND หลาย process จึงต่อท้ายไฟล์เดียวกันได้"""
    lines: list[str] = []
    fd = os.open(P.RAW, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    level_start, t_stop = clock.iso(t0), t0 + duration

    def flush() -> None:
        if lines:
            data = "".join(lines).encode()
            lines.clear()
            while data:
                data = data[os.write(fd, data):]

    async def user(u: int) -> None:
        c = client.Client(P.HOST, P.PORT, P.TIMEOUT_S)
        j = 0
        while not stop.value and time.monotonic() < t_stop:
            item_id, request = items[(u + j) % len(items)]
            j += 1
            r = await c.post(request)
            lines.append(json.dumps({
                "tag": P.hw.TAG, **meta, "user": u, "item_id": item_id, "request_id": r.request_id,
                "x_upstream": r.x_upstream, "level_start": level_start, "t_start": clock.iso(r.t_start),
                "t_first": r.t_first and clock.iso(r.t_first), "t_end": clock.iso(r.t_end),
                "status": r.status, "error": r.error}, separators=(",", ":")) + "\n")
            if r.status == 401:
                stop.value = STOP_KEY
            if r.fast_failure:
                await asyncio.sleep(0.05)
        c.close()

    async def flusher() -> None:
        while True:
            await asyncio.sleep(FLUSH_S)
            flush()

    async def main() -> None:
        await asyncio.sleep(max(0.0, t0 - time.monotonic()))
        cpu = time.process_time()
        background = asyncio.ensure_future(flusher())
        await asyncio.gather(*(user(u) for u in users))
        background.cancel()
        busy[k] = (time.process_time() - cpu) / (time.monotonic() - t0)

    try:
        client.run(main())
    finally:
        flush()


def run_level(config: str, n: int, run: int, items: list[tuple[str, bytes]], duration: float,
              at: tuple[float, Callable[[str], None]] | None = None) -> tuple[list[tuple], str]:
    """ยิง 1 ขั้น คืน (แถวของขั้นนี้, level_start) · at = (วินาที, งานที่เรียกด้วย level_start ระหว่างยิง)"""
    P.SERVING.mkdir(parents=True, exist_ok=True)
    offset = P.RAW.stat().st_size if P.RAW.exists() else 0
    procs = min(n, max(1, min(8, (os.cpu_count() or 2) // 2)), math.ceil(n / 16))
    ctx = mp.get_context("fork")  # ใช้ภาพที่เตรียมไว้ร่วมกันโดยไม่คัดลอก
    stop, busy = ctx.RawValue("i", STOP_OK), ctx.RawArray("d", procs)
    clock = P.Clock()
    t0 = time.monotonic() + 0.5 + 0.05 * procs

    def on_signal(*_):  # ให้คำขอที่ส่งแล้วจบและถูกบันทึกก่อนออก
        stop.value = stop.value or STOP_SIGNAL

    old = {s: signal.signal(s, on_signal) for s in (signal.SIGINT, signal.SIGTERM)}
    meta = {"config": config, "n": n, "run": run}
    workers = [ctx.Process(target=worker, args=(k, range(k, n, procs), items, meta, clock, t0, duration, stop, busy))
               for k in range(procs)]
    try:
        for w in workers:
            w.start()
        if at:
            time.sleep(max(0.0, t0 + at[0] - time.monotonic()))
            if not stop.value:
                at[1](clock.iso(t0))
        for w in workers:
            w.join()
        reason = stop.value
    finally:
        stop.value = stop.value or STOP_SIGNAL  # at ล้มเหลว: หยุดยิงแล้วออก
        for w in workers:
            if w.pid:
                w.join()
        for s, h in old.items():
            signal.signal(s, h)
    if any(w.exitcode for w in workers):
        raise SystemExit("[loadgen] process ยิงโหลดล้ม · ขั้นนี้ไม่สมบูรณ์")
    if reason == STOP_KEY:
        raise SystemExit("[loadgen] API key ไม่ถูกต้อง (401)")
    if reason == STOP_SIGNAL:
        raise SystemExit(f"[loadgen] ถูกสั่งหยุดระหว่าง {config} N={n} · แถวที่ส่งแล้วยังอยู่ในไฟล์และนับเป็นรอบแรกของขั้นนี้")
    if max(busy) > 0.85:
        P.log(f"[warn] ตัวยิงโหลดใช้ CPU {max(busy):.0%} ของ 1 core · p95 อาจสูงเพราะตัวยิงเอง ไม่ใช่ระบบ")
    return S.read_levels(P.RAW, offset)[config, n, run], clock.iso(t0)


def load_requests() -> list[tuple[str, bytes]]:
    key, conf = P.api_key(), P.conf_threshold()
    return [(r["id"], P.build_request(r["path"], conf, key)) for r in P.load_items("hidden")]


def upstream_share(offset: int) -> str:
    with P.RAW.open() as f:
        f.seek(offset)
        seen = Counter((json.loads(line)["x_upstream"] or "-").split(", ")[-1].rpartition(":")[2] for line in f)
    return " ".join(f"{port}={count}" for port, count in sorted(seen.items()))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", required=True, choices=P.CONFIGS)
    ap.add_argument("--model", default="trained", choices=("trained", "baseline"), help="โมเดลที่ต้องเปิดอยู่")
    ap.add_argument("--rehearsal", action="store_true")
    again = ap.add_mutually_exclusive_group()
    again.add_argument("--resume", action="store_true")
    again.add_argument("--rerun", action="store_true")
    args = ap.parse_args()

    done = S.config_levels(S.read_levels(P.RAW), args.config)
    if done and not (args.resume or args.rerun):
        raise SystemExit(f"[loadgen] มีผลของ {args.config} แล้ว {len(done)} ขั้น · ใช้ --resume หรือ --rerun")
    run = max((s["run"] for s in done), default=0) + 1 if args.rerun else 1
    stats = [] if args.rerun else S.first_runs(done)
    P.verify_cluster(args.config, args.model)
    items = load_requests()
    P.enter_phase("load")
    P.log(f"[loadgen] {args.config} {args.model} · {len(items)} ภาพ · conf {P.conf_threshold()} · "
          f"{P.WARMUP_S:g} + {P.MEASURE_S:g} วินาทีต่อขั้น · run {run} · uvloop {'ใช้' if client.uvloop else 'ไม่มี'}")
    for n in P.LEVELS:
        if S.stopped(stats):
            break
        if any(s["n"] == n for s in stats):
            continue
        P.wait_idle(args.config)
        offset = P.RAW.stat().st_size if P.RAW.exists() else 0
        rows, _ = run_level(args.config, n, run, items, P.WARMUP_S + P.MEASURE_S)
        s = S.level_stats(n, run, rows)
        stats.append(s)
        P.log(f"N={n:<3} {'PASS' if s['pass'] else 'FAIL'} p95 {s['p95_ms']} ms · error {s['errors']}/{s['requests']} · "
              f"{s['throughput_rps']:.1f}/s · {upstream_share(offset)}")
    P.log(f"[loadgen] {args.config} ความจุ = {S.capacity(stats)} ผู้ใช้พร้อมกัน")


if __name__ == "__main__":
    main()
