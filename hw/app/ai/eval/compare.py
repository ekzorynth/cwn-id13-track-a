#!/usr/bin/env python3
"""ตัวชี้วัดของ Baseline และโมเดลที่เทรนบน validation จาก val_predictions.jsonl (ใช้เขียน COMPARE.md)

    python3 ai/eval/compare.py [--rehearsal] [--json]
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "loadgen"))
import protocol as P  # noqa: E402

hw = P.hw
MODELS = ("baseline", "trained")


def compare(rows: list[dict]) -> dict:
    by = {m: {r["id"]: r for r in rows if r["model"] == m} for m in MODELS}
    if not by["baseline"] or by["baseline"].keys() != by["trained"].keys() or len(rows) != 2 * len(by["trained"]):
        raise SystemExit("[compare] ต้องมีผลของทั้ง 2 โมเดล ครบ id เดียวกันและไม่ซ้ำ")
    out = {}
    for m in MODELS:
        truths, answers = [r["truth"] for r in by[m].values()], [r["answer"] for r in by[m].values()]
        out[m] = {**hw.metrics(truths, answers), "errors": sum(a is None for a in answers),
                  "confusion": Counter((hw.evaluate_status(t), hw.evaluate_status(a) if a else "ERROR") for t, a in zip(truths, answers))}
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rehearsal", action="store_true")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    m = compare(P.read_jsonl(P.PREDICTIONS["val", "trained"]))
    if args.json:
        print(json.dumps({k: {**v, "confusion": {">".join(p): c for p, c in sorted(v["confusion"].items())}} for k, v in m.items()},
                         ensure_ascii=False, indent=2))
        return
    b, t = m["baseline"], m["trained"]
    gain = round(t["status_agreement"] - b["status_agreement"], 1)
    print(f"validation {t['n']} ภาพ · conf_threshold {P.conf_threshold()} · imgsz {hw.IMGSZ}\n")
    print("| ตัวชี้วัด | Baseline | โมเดลที่เทรน |\n|---|---|---|")
    for key in ("status_agreement", *(f"wape_{c}" for c in hw.CLASSES), "errors"):
        print(f"| `{key}` | {b[key]} | {t[key]} |")
    print(f"\n`status_agreement` เพิ่มขึ้น {gain:+.1f} จุด\n")
    for name in MODELS:
        c = m[name]["confusion"]
        cols = ("OK", "WARN", "ALERT", "ERROR")
        print(f"{name} · แถว = สถานะจากเฉลย · คอลัมน์ = สถานะจากโมเดล\n\n| | {' | '.join(cols)} |\n|---|{'---|' * len(cols)}")
        for s in cols[:3]:
            print(f"| {s} | {' | '.join(str(c[s, a]) for a in cols)} |")
        print()


if __name__ == "__main__":
    main()
