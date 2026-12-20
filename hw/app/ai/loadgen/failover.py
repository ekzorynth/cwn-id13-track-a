#!/usr/bin/env python3
"""ทดสอบ Failover ของ c3: ยิง N_f = max(1, ความจุ c3 ÷ 2) คน 90 วินาที · วินาทีที่ 30 หยุดทุก process ของ GPU 1

    bash ai/serve/cluster.sh start c3 trained
    python3 ai/loadgen/failover.py [--rehearsal]

เขียนต่อใน loadgen_raw.jsonl (config = failover) และเขียน failover_timeline.json · เปิด GPU 1 กลับหลังครบ 90 วินาที
ทำได้ครั้งเดียว เพราะผู้ตรวจใช้รอบแรก และไฟล์เวลาต้องตรงกับรอบนั้น
"""
from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import loadgen as L  # noqa: E402
import protocol as P  # noqa: E402
import summarize as S  # noqa: E402


def refused_delays(stop_utc: str, log_path: Path = P.SERVING / "nginx_error.log") -> list[float]:
    """วินาทีหลังเวลาหยุดของบรรทัดที่ NGINX ต่อพอร์ต 82xx ไม่ได้ · error_log ใช้เวลาท้องถิ่นของเครื่อง"""
    stop, out = P.ms_of(stop_utc) / 1000, []
    with log_path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            if "connect() failed (111" in line and re.search(r'upstream: "http://127\.0\.0\.1:82\d\d', line):
                out.append(datetime.strptime(line[:19], "%Y/%m/%d %H:%M:%S").timestamp() - stop)
    return [d for d in out if d >= -1]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rehearsal", action="store_true")
    ap.parse_args()

    levels = S.read_levels(P.RAW)
    if any(c == "failover" for c, _, _ in levels):
        raise SystemExit("[failover] มีผลของ failover แล้ว ไม่รันซ้ำ")
    c3 = S.config_levels(levels, "c3")
    if not S.stopped(c3):
        raise SystemExit("[failover] วัดความจุของ c3 ให้จบก่อน")
    n = max(1, S.capacity(c3) // 2)
    P.verify_cluster("c3", "trained")
    items = L.load_requests()
    P.enter_phase("failover")
    P.wait_idle("c3")

    timeline = {"tag": P.hw.TAG}

    def stop_gpu1(t0_utc: str) -> None:
        got = P.cluster("stop-gpu1")
        timeline.update(t0_utc=t0_utc, stop_utc=got["stop_utc"], restart_utc=None,
                        stopped_upstreams=got["stopped_upstreams"], n_users=n)
        P.write_json(P.TIMELINE, timeline)
        P.log(f"[failover] หยุด GPU 1 เวลา {got['stop_utc']} · {' '.join(got['stopped_upstreams'])}")

    P.log(f"[failover] N_f = {n} · {P.FAILOVER_S:g} วินาที · หยุด GPU 1 วินาทีที่ {P.STOP_AT_S:g}")
    try:
        rows, t0_utc = L.run_level("failover", n, 1, items, P.FAILOVER_S, at=(P.STOP_AT_S, stop_gpu1))
    finally:
        if "stop_utc" in timeline:  # ยิงครบ 90 วินาทีแล้ว หรือรอบนี้ล้ม
            timeline["restart_utc"] = P.cluster("start-gpu1")["restart_utc"]
            P.write_json(P.TIMELINE, timeline)

    stop_ms = P.ms_of(timeline["stop_utc"]) - P.ms_of(t0_utc)
    late = stop_ms / 1000 - P.STOP_AT_S
    result = S.failover_stats(n, rows, stop_ms)
    delays = refused_delays(timeline["stop_utc"])
    P.log(f"[failover] {result}")
    P.log(f"[failover] หยุดช้ากว่ากำหนด {late:.2f} วินาที {'(ผ่าน ±2)' if abs(late) <= 2 else '(เกิน ±2)'} · Connection refused แรก "
          + (f"{min(delays):.1f} วินาทีหลังหยุด {'(ผ่าน ≤ 10)' if min(delays) <= 11 else '(ช้าเกิน)'}" if delays else "ไม่พบใน nginx_error.log"))


if __name__ == "__main__":
    main()
