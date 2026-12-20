#!/usr/bin/env python3
"""คำนวณ summary.json จาก loadgen_raw.jsonl ด้วยนิยามเดียวกับ hw_checker (K10)

    python3 ai/loadgen/summarize.py [--rehearsal] [--partial]

- คำขอที่นับ = t_start อยู่ใน [level_start + 10 วินาที, level_start + 70 วินาที)
- p95 แบบ nearest-rank บนคำขอที่นับและสำเร็จ · throughput = สำเร็จ ÷ 60 · error rate = error ÷ คำขอที่นับ
- ความจุ = N สูงสุดที่ผ่าน SLO โดยใช้รอบแรก (run ต่ำสุด) ของแต่ละขั้น
- failover: ใช้ stop_utc จาก failover_timeline.json เพื่อย้ายคำขอที่ยังไม่จบตอนหยุดไปช่วง [30, 40)
--partial: ยอมเขียนแม้ยังวัดไม่ครบทุกแบบ
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from collections import defaultdict
from pathlib import Path
from typing import Iterable, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))
import protocol as P  # noqa: E402


def percentile(values: Iterable[float], q: float):
    """nearest-rank: p(q) = xs[ceil(q * len(xs)) - 1] · ไม่มีค่า = None"""
    xs = sorted(values)
    return xs[math.ceil(q * len(xs)) - 1] if xs else None


def is_error(row: dict) -> bool:
    return row["status"] != 200 or row["error"] is not None


def read_levels(path: Path, offset: int = 0) -> dict[tuple[str, int, int], list[tuple]]:
    """(config, n, run) -> [(t_start − level_start, t_end − level_start, error, level_start)] หน่วย ms"""
    levels: dict = defaultdict(list)
    try:
        f = P.open_text(path)
    except FileNotFoundError:
        return levels
    with f:
        f.seek(offset)
        for line in f:
            r = json.loads(line)
            t0 = P.ms_of(r["level_start"])
            end = P.ms_of(r["t_end"]) - t0 if r["t_end"] else None
            levels[r["config"], r["n"], r["run"]].append((P.ms_of(r["t_start"]) - t0, end, is_error(r), t0))
    return levels


def level_stats(n: int, run: int, rows: Sequence[tuple], warmup_s: float = P.WARMUP_S, measure_s: float = P.MEASURE_S) -> dict:
    lo, hi = round(warmup_s * 1000), round((warmup_s + measure_s) * 1000)
    counted = [r for r in rows if lo <= r[0] < hi]
    ok = [end - start for start, end, bad, _ in counted if not bad]
    errors, p95 = len(counted) - len(ok), percentile(ok, 0.95)
    return {
        "n": n, "run": run, "requests": len(counted), "errors": errors,
        "error_rate_pct": round(errors / len(counted) * 100, 6) if counted else None,
        "throughput_rps": round(len(ok) / measure_s, 6),
        "p95_ms": p95,
        "pass": p95 is not None and p95 <= P.SLO_P95_MS and errors * 100 < P.SLO_ERROR_PCT * len(counted),
    }


def first_runs(levels: Sequence[dict]) -> list[dict]:
    """รอบแรกของแต่ละขั้น เรียงตาม N"""
    best: dict[int, dict] = {}
    for s in levels:
        if s["n"] not in best or s["run"] < best[s["n"]]["run"]:
            best[s["n"]] = s
    return [best[n] for n in sorted(best)]


def capacity(levels: Sequence[dict]) -> int:
    return max((s["n"] for s in first_runs(levels) if s["pass"]), default=0)


def stopped(levels: Sequence[dict]) -> bool:
    """กติกาหยุด: ไม่ผ่าน 2 ขั้นติดกัน หรือครบทุกขั้น · รับเฉพาะขั้นที่รันตามลำดับโดยไม่ข้าม"""
    done = first_runs(levels)
    if [s["n"] for s in done] != list(P.LEVELS[:len(done)]):
        return False
    return len(done) == len(P.LEVELS) or (len(done) >= 2 and not done[-1]["pass"] and not done[-2]["pass"])


def failover_stats(n: int, rows: Sequence[tuple], stop_ms: int | None = None) -> dict:
    """stop_ms = เวลาหยุดนับจากเริ่มยิง"""
    stop_at, recover, end = (round(s * 1000) for s in (P.STOP_AT_S, P.RECOVER_S, P.FAILOVER_S))
    stop_ms = stop_at if stop_ms is None else stop_ms
    errors, total = [0, 0, 0], [0, 0, 0]
    for t_start, t_end, bad, _ in rows:
        if not 0 <= t_start < end:
            continue
        part = 0 if t_start < stop_at else 1 if t_start < recover else 2
        if part == 0 and (t_end is None or t_end > stop_ms):
            part = 1
        total[part] += 1
        errors[part] += bad
    return {"n_users": n, "errors_0_30": errors[0], "errors_30_40": errors[1], "errors_40_90": errors[2],
            "requests_0_30": total[0], "requests_30_40": total[1], "requests_40_90": total[2],
            "pass": errors[2] == 0 and total[2] > 0}


def config_levels(levels: dict, config: str) -> list[dict]:
    return [level_stats(n, run, rows) for (c, n, run), rows in sorted(levels.items()) if c == config]


def summarize(levels: dict, timeline: dict | None) -> dict:
    out: dict = {"tag": P.hw.TAG, "slo": {"p95_ms": P.SLO_P95_MS, "error_rate_pct": P.SLO_ERROR_PCT}}
    for c in P.CONFIGS:
        if stats := config_levels(levels, c):
            out[c] = {"capacity": capacity(stats), "levels": stats}
    if runs := sorted((run, n) for c, n, run in levels if c == "failover"):
        run, n = runs[0]
        rows = levels["failover", n, run]
        out["failover"] = failover_stats(n, rows, P.ms_of(timeline["stop_utc"]) - rows[0][3] if timeline else None)
    return out


def load_timeline() -> dict | None:
    return json.loads(P.TIMELINE.read_text()) if P.TIMELINE.exists() else None


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rehearsal", action="store_true")
    ap.add_argument("--partial", action="store_true")
    args = ap.parse_args()
    s = summarize(read_levels(P.RAW), load_timeline())
    problems = [f"ไม่มี {k}" for k in (*P.CONFIGS, "failover") if k not in s]
    problems += [f"{c} ยังไม่ถึงกติกาหยุด" for c in P.CONFIGS if c in s and not stopped(s[c]["levels"])]
    if "failover" in s and not P.TIMELINE.exists():
        problems.append("ไม่มี failover_timeline.json")
    for c in P.CONFIGS:
        for lv in s.get(c, {}).get("levels", ()):
            P.log(f"{c} N={lv['n']:<3} run {lv['run']} · {lv['requests']:>6} คำขอ · error {lv['error_rate_pct']}% · "
                  f"p95 {lv['p95_ms']} ms · {lv['throughput_rps']:.1f}/s · {'PASS' if lv['pass'] else 'FAIL'}")
        if c in s:
            P.log(f"{c} ความจุ = {s[c]['capacity']}")
    P.log(f"failover {s.get('failover')}")
    if problems:
        P.log("[summarize] ยังไม่ครบ: " + " · ".join(problems))
        if not args.partial:
            raise SystemExit(1)
    P.write_json(P.SUMMARY, s)
    P.log(f"[summarize] เขียน {P.SUMMARY}")


if __name__ == "__main__":
    main()
