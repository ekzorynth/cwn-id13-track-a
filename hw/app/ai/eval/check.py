#!/usr/bin/env python3
"""ตรวจไฟล์ผลทั้งหมดเองก่อนลบเครื่อง ตามนิยามของ K2 K7 K8 K9 K10 K11 ที่ตรวจได้โดยไม่มีเฉลยลับ

    python3 ai/eval/check.py [--rehearsal]      exit 0 = ผ่านทุกข้อ

อ่านอย่างเดียว ไม่แก้ไฟล์ผล · ไม่ใช่ hw_checker ของผู้สอน
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "loadgen"))
import failover as F  # noqa: E402
import protocol as P  # noqa: E402
import summarize as S  # noqa: E402

hw = P.hw
ADDR = re.compile(r"127\.0\.0\.1:8[12]0[1-4]")
ISO = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z")
PRED_KEYS = {"tag", "id", "model", "request_id", "x_upstream", "t_send", "t_recv", "status", "raw", "answer", "error"}
RAW_KEYS = {"tag", "request_id", "x_upstream", "status", "error", "config", "n", "run", "user", "item_id", "level_start",
            "t_start", "t_first", "t_end"}
results: list[bool] = []


def report(name: str, bad, note: str = "") -> None:
    """bad = ตัวอย่างที่ผิด ว่าง = ผ่าน"""
    bad = list(bad) if not isinstance(bad, bool) else (["ไม่ผ่าน"] if bad else [])
    results.append(not bad)
    P.log(f"{'FAIL' if bad else 'PASS'}  {name}" + (f" · {note}" if note else "") + (f" · {len(bad)} จุด เช่น {bad[:3]}" if bad else ""))


def near(a, b) -> bool:
    return a == b or (a is not None and b is not None and abs(a - b) <= 0.01 * abs(b))


def gpu_share(addrs) -> dict[str, float]:
    c = Counter(a.split(", ")[-1].rpartition(":")[2][:2] for a in addrs if a)
    return {g: round(c[g] / max(1, sum(c.values())) * 100, 1) for g in ("81", "82")}


def check_predictions() -> list[tuple]:
    with (P.QUALITY / "manifest.csv").open(newline="", encoding="utf-8-sig") as f:
        hidden = [r["id"].strip() for r in csv.DictReader(f)]
    val = [r["id"] for r in json.loads((P.TRAIN / "split.json").read_text())["val"]] if (P.TRAIN / "split.json").exists() \
        else [r["id"] for r in json.loads((hw.DATA / "truth_val.json").read_text())]
    calls = []
    for (which, model), path in P.PREDICTIONS.items():
        rows, name = [r for r in P.read_jsonl(path) if r.get("model") == model], f"{path.name} {model}"
        keys = PRED_KEYS | ({"truth"} if which == "val" else set())
        report(f"K9 {name}: ครบทุก id ไม่ซ้ำ", sorted(r["id"] for r in rows) != sorted(hidden if which == "hidden" else val), f"{len(rows)} บรรทัด")
        report(f"K9 {name}: ครบทุกช่องตาม schema", [r["id"] for r in rows if r.keys() != keys or r["tag"] != hw.TAG
               or not ISO.fullmatch(r["t_send"]) or not ISO.fullmatch(r["t_recv"]) or (r["answer"] is None) != (r["error"] is not None)])
        report(f"K9 {name}: answer คำนวณซ้ำจาก raw ได้ตรง", [r["id"] for r in rows if r["error"] is None
               and hw.count_boxes(r["raw"]["boxes"], r["raw"]["conf_threshold"]) != r["answer"]])
        good = [r for r in rows if r["error"] is None]
        report(f"K9 {name}: conf ไม่คงที่ และใช้ conf_threshold ค่าเดียว", len({b["conf"] for r in good for b in r["raw"]["boxes"]}) < 2
               or {r["raw"]["conf_threshold"] for r in good} != {P.conf_threshold()}, f"error {len(rows) - len(good)}")
        if which == "hidden":
            order = [r["id"] for r in sorted(rows, key=lambda r: r["t_send"])]
            want = {i: k for k, i in enumerate(hw.order(hidden))}  # ส่งพร้อมกัน 4 จึงสลับกันได้ในกลุ่ม
            report(f"{name}: ส่งตามลำดับ ORDER", [i for k, i in enumerate(order) if abs(want.get(i, 10**9) - k) > 3])
        share = gpu_share(r["x_upstream"] for r in rows)
        report(f"K8 {name}: แต่ละกลุ่ม GPU ≥ 20%", min(share.values()) < 20, str(share))
        calls += [(r["request_id"], r["x_upstream"], P.ms_of(r["t_recv"]), name) for r in rows]
    return calls


def check_raw() -> list[tuple]:
    bad_keys, bad_order, calls = [], [], []
    with (P.QUALITY / "manifest.csv").open(newline="", encoding="utf-8-sig") as f:
        order = hw.order(r["id"].strip() for r in csv.DictReader(f))
    turn: Counter = Counter()
    c3 = []
    with P.open_text(P.RAW) as f:
        for k, line in enumerate(f, 1):
            r = json.loads(line)
            if r.keys() != RAW_KEYS or r["tag"] != hw.TAG or any(not ISO.fullmatch(r[t]) for t in ("level_start", "t_start", "t_end")):
                bad_keys.append(k)
            who = (r["config"], r["n"], r["run"], r["user"])  # แถวของผู้ใช้ 1 คนเรียงตามเวลาเสมอ
            if r["item_id"] != order[(r["user"] + turn[who]) % len(order)]:
                bad_order.append(k)
            turn[who] += 1
            if r["config"] == "c3":
                c3.append(r["x_upstream"])
            calls.append((r["request_id"], r["x_upstream"], P.ms_of(r["t_end"]), "loadgen_raw"))
    report("loadgen_raw.jsonl: ครบทุกช่องตามโจทย์", bad_keys, f"{len(calls)} บรรทัด")
    report("loadgen_raw.jsonl: รายการตาม ORDER[(u + j) % len]", bad_order)
    share = gpu_share(c3)
    report("K8 c3: แต่ละกลุ่ม GPU ≥ 20%", min(share.values()) < 20, str(share))
    return calls


def check_access_log(calls: list[tuple]) -> None:
    seen, bad_addr, bad_tag = {}, [], []
    with P.open_text(P.SERVING / "nginx_access.log") as f:
        for k, line in enumerate(f, 1):
            rid, msec, addr, *_, tag = line.rstrip("\n").split("|")
            if tag != hw.TAG:
                bad_tag.append(k)
            if not all(ADDR.fullmatch(a) for a in addr.split(", ")):
                bad_addr.append((k, addr))
            seen[rid] = (addr, float(msec) * 1000)
    report("K2 nginx_access.log: tag ทุกบรรทัด", bad_tag, f"{len(seen)} คำขอ")
    report("K8 nginx_access.log: upstream เป็น 127.0.0.1 พอร์ตตามโจทย์ทุกบรรทัด", bad_addr)
    ids = [c[0] for c in calls if c[0]]
    report("K7 request_id ไม่ซ้ำและพบในล็อกทุกค่า", [i for i, n in Counter(ids).items() if n > 1 or i not in seen],
           f"{len(ids)} คำขอ · ไม่มี header {len(calls) - len(ids)}")
    known = [c for c in calls if c[0] in seen]
    report("K7 x_upstream ตรงกับล็อก", [c[0] for c in known if c[1] != seen[c[0]][0]])
    gap = max((abs(c[2] - seen[c[0]][1]) for c in known), default=0)
    report("K7 เวลาจบต่างจากล็อก ≤ 2 วินาที", gap > 2000, f"มากสุด {gap:.0f} ms")


def check_serving() -> None:
    summary, levels, timeline = json.loads(P.SUMMARY.read_text()), S.read_levels(P.RAW), S.load_timeline()
    again, bad = S.summarize(levels, timeline), []
    for c in P.CONFIGS:
        a, b = summary.get(c), again.get(c)
        if not a or not b or a["capacity"] != b["capacity"] or len(a["levels"]) != len(b["levels"]):
            bad.append(c)
            continue
        bad += [(c, x["n"], k) for x, y in zip(a["levels"], b["levels"])
                for k in ("n", "run", "requests", "error_rate_pct", "throughput_rps", "p95_ms", "pass") if k not in x or not near(x[k], y[k])]
        if not S.stopped(b["levels"]):
            bad.append((c, "ยังไม่ถึงกติกาหยุด"))
    report("K10 summary.json: c1 c2 c3 ตรงกับข้อมูลดิบ และถึงกติกาหยุด", bad, str({c: again.get(c, {}).get("capacity") for c in P.CONFIGS}))
    report("K10 summary.json: failover ตรงกับข้อมูลดิบ", summary.get("failover") != again.get("failover"), str(again.get("failover")))
    t = timeline or {}
    report("failover_timeline.json: ครบทุกช่อง", {"tag", "t0_utc", "stop_utc", "restart_utc", "stopped_upstreams", "n_users"} - {k for k, v in t.items() if v})
    if t.get("stop_utc") and t.get("restart_utc"):
        t0, stop, back = (P.ms_of(t[k]) / 1000 for k in ("t0_utc", "stop_utc", "restart_utc"))
        report("K11 หยุดตามเวลา ±2 วินาที และเปิดกลับหลังยิงครบ", abs(stop - t0 - P.STOP_AT_S) > 2 or back < t0 + P.FAILOVER_S, f"หยุดวินาทีที่ {stop - t0:.2f}")
        cap = again.get("c3", {}).get("capacity", 0)
        report("N_f = max(1, ความจุ c3 ÷ 2)", t["n_users"] != max(1, cap // 2), str(t["n_users"]))
        delays = F.refused_delays(t["stop_utc"])
        report("K11 nginx_error.log: ต่อ 82xx ไม่ได้ ภายใน 10 วินาทีหลังหยุด", not delays or min(delays) > 11, f"{min(delays):.1f} วินาที" if delays else "ไม่พบ")


def check_secret() -> None:
    key = P.api_key()
    report("ไม่มี API key ในไฟล์ผล", [p.name for d in (P.SERVING, P.QUALITY, P.TRAIN) for p in d.glob("*")
           if p.is_file() and p.suffix in (".conf", ".json", ".jsonl", ".log", ".csv", ".md") and key in p.read_text(errors="replace")])


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rehearsal", action="store_true")
    ap.parse_args()
    check_access_log(check_predictions() + check_raw())
    check_serving()
    check_secret()
    P.log(f"[check] ผ่าน {sum(results)}/{len(results)}")
    raise SystemExit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
