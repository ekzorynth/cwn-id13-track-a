"""python -m unittest ai/train/test_common.py -v   (ใช้เฉพาะไลบรารีมาตรฐาน รันได้โดยไม่มี GPU)"""
import hashlib
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
TMP = tempfile.TemporaryDirectory()
os.environ.update({f"HW_{k}": f"{TMP.name}/{k}" for k in ("RESULTS", "PHASE", "HIDDEN", "DATA", "WORK")})
sys.path[:0] = [str(HERE.parent), str(HERE)]
import prepare_data  # noqa: E402
import train  # noqa: E402
from common import hw  # noqa: E402


def ans(car, bus, truck):
    return {"car": car, "bus": bus, "truck": truck}


class Nonce(unittest.TestCase):
    def test_seed_and_tag(self):
        self.assertEqual(hw.SEED, 2629788080)
        self.assertEqual(hw.TAG, "hw-13a-4hkfa7")

    def test_order(self):
        ids = [f"i{n}" for n in range(50)]
        want = sorted(ids, key=lambda i: hashlib.sha256(f"4hkfa772r3rn:{i}".encode()).hexdigest())
        self.assertEqual(hw.order(reversed(ids)), want)
        self.assertNotEqual(want, ids)


class Rules(unittest.TestCase):
    def test_boundary_table(self):
        """ตารางค่าขอบ R1-R3 ในหัวข้อ 5 ของโจทย์"""
        for a, want in [
            ((15, 0, 0), "OK"), ((16, 0, 0), "WARN"), ((17, 0, 0), "WARN"),
            ((30, 0, 0), "WARN"), ((31, 0, 0), "ALERT"), ((32, 0, 0), "ALERT"),
            ((7, 3, 0), "OK"), ((6, 4, 0), "OK"), ((5, 5, 0), "WARN"),
            ((9, 0, 7), "WARN"), ((8, 0, 8), "ALERT"), ((7, 0, 9), "ALERT"), ((0, 0, 0), "OK"),
        ]:
            with self.subTest(a):
                self.assertEqual(hw.evaluate_status(ans(*a)), want)

    def test_r4_and_g7(self):
        for h, want in ((319, "INVALID"), (320, "OK"), (321, "OK")):
            self.assertEqual(hw.evaluate_status(ans(5, 0, 0), 640, h), want)
            self.assertEqual(hw.evaluate_status(ans(5, 0, 0), h, 640), want)
        self.assertEqual(hw.evaluate_status(ans(2, 0, 8), 640, 319), "INVALID")
        self.assertEqual(hw.evaluate_status(ans(2, 0, 8)), "ALERT")


class Metrics(unittest.TestCase):
    truths = [ans(12, 1, 2), ans(20, 0, 1), ans(3, 1, 8), ans(5, 0, 0)]
    answers = [ans(13, 1, 2), ans(18, 0, 1), ans(3, 1, 7), ans(5, 0, 0)]

    def test_example_from_problem(self):
        """ตัวอย่างคำนวณด้วยมือในหัวข้อ 6 ของโจทย์"""
        self.assertEqual([hw.evaluate_status(t) for t in self.truths], ["OK", "WARN", "ALERT", "OK"])
        self.assertEqual([hw.evaluate_status(a) for a in self.answers], ["WARN", "WARN", "WARN", "OK"])
        self.assertEqual(hw.metrics(self.truths, self.answers),
                         {"n": 4, "status_agreement": 50.0, "wape_car": 7.5, "wape_bus": 0.0, "wape_truck": 9.1})

    def test_null_answer(self):
        """answer เป็น null: สถานะไม่ตรงแม้เฉลยเป็น OK และใช้จำนวน 0 ใน WAPE"""
        m = hw.metrics(self.truths, [*self.answers[:3], None])
        self.assertEqual(m["status_agreement"], 25.0)
        self.assertEqual(m["wape_car"], 20.0)  # (1 + 2 + 0 + 5) / 40

    def test_rounding_and_zero(self):
        self.assertEqual(hw.pct1(1, 16), 6.3)  # 6.25 ปัดครึ่งขึ้น (round() ของ Python ได้ 6.2)
        self.assertEqual(hw.pct1(1, 3), 33.3)
        self.assertIsNone(hw.pct1(0, 0))

    def test_length_mismatch(self):
        with self.assertRaises(ValueError):
            hw.metrics(self.truths, self.answers[:3])

    def test_count_boxes(self):
        boxes = [{"cls": "car", "conf": 0.25}, {"cls": "car", "conf": 0.2499}, {"cls": "truck", "conf": 0.9}]
        self.assertEqual(hw.count_boxes(boxes, 0.25), ans(1, 0, 1))


class Files(unittest.TestCase):
    def test_utc_ms(self):
        self.assertRegex(hw.utc_ms(), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")

    def test_phase(self):
        self.assertIsNone(hw.get_phase())
        hw.set_phase("train")
        self.assertEqual(hw.get_phase(), "train")
        with self.assertRaises(ValueError):
            hw.set_phase("training")

    def test_append_jsonl(self):
        p = Path(TMP.name) / "a" / "x.jsonl"
        for i in range(2):
            hw.append_jsonl(p, {"i": i, "ข้อความ": "ทดสอบ"})
        self.assertEqual([json.loads(x)["i"] for x in p.read_text(encoding="utf-8").splitlines()], [0, 1])


class Data(unittest.TestCase):
    def test_class_map(self):
        """ตารางแปลง 12 -> 3 คลาสในหัวข้อ 2 ของโจทย์"""
        want = {"car": [5], "bus": [1, 3, 4, 7], "truck": [2, 6, 8, 9, 10, 11, 12]}
        got = {c: sorted(k for k, v in prepare_data.CATEGORY_TO_CLASS.items() if v == c) for c in hw.CLASSES}
        self.assertEqual(got, want)

    def test_yolo_line(self):
        self.assertEqual(prepare_data.yolo_line("truck", [64, 128, 128, 64], 640, 640), "2 0.200000 0.250000 0.200000 0.100000")
        self.assertEqual(prepare_data.yolo_line("car", [600, 0, 80, 64], 640, 640), "0 0.968750 0.050000 0.062500 0.100000")
        self.assertIsNone(prepare_data.yolo_line("car", [640, 0, 10, 10], 640, 640))

    def test_only_train_and_validation(self):
        self.assertEqual({k: (v[0], v[3]) for k, v in prepare_data.SOURCES.items()},
                         {"train": ("train", 2634), "validation": ("val", 458)})
        for _, filename, _, _ in prepare_data.SOURCES.values():
            self.assertRegex(filename, r"^data/(train|validation)-")
        for f in ("prepare_data.py", "train.py"):
            src = (HERE / f).read_text(encoding="utf-8")
            self.assertIsNone(re.search(r"data/test|import datasets|from datasets|load_dataset\(|split=.test", src), f)


class SelectConf(unittest.TestCase):
    def test_highest_agreement_then_smallest_error(self):
        truths = [ans(16, 0, 0), ans(2, 0, 0)]
        boxes = [[{"cls": "car", "conf": 0.6}] * 16 + [{"cls": "car", "conf": 0.2}] * 2,
                 [{"cls": "car", "conf": 0.6}] * 2]
        conf, sweep = train.select_conf(truths, boxes)
        self.assertEqual(conf, 0.21)  # 0.10-0.20 สถานะตรงเท่ากันแต่นับเกิน 2 · สูงกว่า 0.60 ไม่เหลือกรอบ
        self.assertEqual((sweep[0]["conf"], sweep[-1]["conf"], len(sweep)), (0.10, 0.90, 81))


if __name__ == "__main__":
    unittest.main()
