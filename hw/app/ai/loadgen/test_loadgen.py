"""python3 -m unittest ai/loadgen/test_loadgen.py -v   (ไลบรารีมาตรฐานเท่านั้น ไม่ต้องมี GPU หรือ NGINX)"""
import asyncio
import math
import os
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
TMP = tempfile.TemporaryDirectory()
os.environ.update({f"HW_{k}": f"{TMP.name}/{k}" for k in ("RESULTS", "PHASE", "HIDDEN", "DATA", "WORK", "SECRET")})
sys.path[:0] = [str(HERE), str(HERE.parent / "eval")]
import client  # noqa: E402
import protocol as P  # noqa: E402
import run_eval  # noqa: E402
import summarize as S  # noqa: E402


def row(start_s, latency_ms, bad=False):
    ms = round(start_s * 1000)
    return ms, ms + latency_ms, bad, 0


class Percentile(unittest.TestCase):
    def test_example_from_problem(self):
        """มี 20 ค่า: p95 = ค่าลำดับที่ 19 · p5 = ค่าลำดับที่ 1"""
        xs = list(range(1, 21))
        self.assertEqual(S.percentile(reversed(xs), 0.95), 19)
        self.assertEqual(S.percentile(xs, 0.05), 1)

    def test_small_and_empty(self):
        self.assertEqual(S.percentile([7], 0.95), 7)
        self.assertEqual(S.percentile([1, 2], 0.95), 2)
        self.assertIsNone(S.percentile([], 0.95))

    def test_float_rank_is_exact(self):
        """ceil(0.95 * n) ต้องไม่เพี้ยนจากเลขทศนิยมเมื่อ 0.95n เป็นจำนวนเต็ม"""
        for n in range(20, 200_000, 20):
            self.assertEqual(math.ceil(0.95 * n), 19 * n // 20)


class Level(unittest.TestCase):
    def test_window_edges(self):
        rows = [row(9.999, 9000), row(10, 100), row(69.999, 5000), row(70, 9000)]
        s = S.level_stats(1, 1, rows, 10, 60)
        self.assertEqual((s["requests"], s["p95_ms"]), (2, 5000))
        self.assertAlmostEqual(s["throughput_rps"], 2 / 60, places=5)

    def test_slo_edges(self):
        ok = [row(10 + i / 100, 500) for i in range(100)]
        self.assertTrue(S.level_stats(1, 1, ok, 10, 60)["pass"])
        self.assertFalse(S.level_stats(1, 1, [row(10, 501)], 10, 60)["pass"])
        one_pct = ok[:99] + [row(11, 1, True)]
        self.assertEqual(S.level_stats(1, 1, one_pct, 10, 60)["error_rate_pct"], 1)
        self.assertFalse(S.level_stats(1, 1, one_pct, 10, 60)["pass"])
        self.assertTrue(S.level_stats(1, 1, ok + [row(11, 1, True)], 10, 60)["pass"])
        self.assertFalse(S.level_stats(1, 1, [row(10, 1, True)], 10, 60)["pass"])

    def test_capacity_and_stop(self):
        def lv(*flags):
            return [{"n": n, "run": 1, "pass": f} for n, f in zip(P.LEVELS, flags)]
        self.assertEqual(S.capacity(lv(True, True, False, True, False, False)), 8)
        self.assertEqual(S.capacity(lv(False, False)), 0)
        self.assertTrue(S.stopped(lv(True, False, False)))
        self.assertFalse(S.stopped(lv(True, False, True, False)))
        self.assertTrue(S.stopped(lv(*[True] * 12)))
        self.assertFalse(S.stopped([]))
        self.assertFalse(S.stopped([{"n": 4, "run": 1, "pass": False}, {"n": 8, "run": 1, "pass": False}]))
        self.assertEqual(S.capacity(lv(True, False) + [{"n": 2, "run": 2, "pass": True}]), 1)  # ใช้รอบแรก


class Failover(unittest.TestCase):
    def test_bins(self):
        rows = [row(0, 5, True), row(29.9, 50, True), row(29.9, 300, True), row(30, 5, True), row(39.999, 5, True),
                row(40, 5, False), row(90, 5, True)]
        s = S.failover_stats(4, rows, 30_020)
        self.assertEqual((s["errors_0_30"], s["errors_30_40"], s["errors_40_90"], s["pass"]), (2, 3, 0, True))
        self.assertFalse(S.failover_stats(4, rows + [row(89.999, 5, True)], 30_020)["pass"])


class Time(unittest.TestCase):
    def test_round_trip(self):
        for ms in (1_797_754_530_123, 1_797_754_530_000, 1_797_754_530_999):
            self.assertEqual(P.ms_of(P.iso(ms)), ms)
        self.assertEqual(P.iso(P.ms_of("2026-12-20T08:15:30.123Z")), "2026-12-20T08:15:30.123Z")


class Answer(unittest.TestCase):
    def test_parse(self):
        body = (b'{"boxes":[{"cls":"car","conf":0.25,"xyxy":[1,2,3,4]},{"cls":"truck","conf":0.2499,"xyxy":[1,2,3,4]}],'
                b'"conf_threshold":0.25,"imgsz":640}')
        self.assertEqual(run_eval.parse_answer(body, 0.25)[1], {"car": 1, "bus": 0, "truck": 0})
        for bad in (b"<html>", b"{}", body.replace(b"640", b"320"), body.replace(b"car", b"van")):
            with self.assertRaises((ValueError, KeyError, TypeError)):
                run_eval.parse_answer(bad, 0.25)


class Client(unittest.TestCase):
    """เซิร์ฟเวอร์ปลอมที่ตอบตามลำดับ: ปกติ 2 ครั้งบนเส้นเดิม · 500 · ตัดกลางคำตอบ · ไม่ตอบ"""

    def test_replies(self):
        head = b"HTTP/1.1 %s\r\nX-Request-Id: abc\r\nX-Upstream: 127.0.0.1:8201, 127.0.0.1:8101\r\nContent-Length: 4\r\n\r\n"
        plan = [[head % b"200 OK" + b"dat", b"a"], [head % b"200 OK" + b"data"], [head % b"500 X" + b"oops"], [head % b"200 OK" + b"da", None], []]
        lines = []

        async def handle(r, w):
            lines.append(w)
            try:
                while True:
                    await r.readuntil(b"\r\n\r\n")
                    for part in plan.pop(0):
                        if part is None:
                            w.close()
                            return
                        w.write(part)
                        await asyncio.sleep(0.01)
            except (asyncio.IncompleteReadError, ConnectionError):
                w.close()

        async def go():
            server = await asyncio.start_server(handle, "127.0.0.1", 0)
            port = server.sockets[0].getsockname()[1]
            c = client.Client("127.0.0.1", port, 0.3)
            got = [await c.post(b"GET / HTTP/1.1\r\n\r\n") for _ in range(5)]
            c.close()
            server.close()
            return got, await client.Client("127.0.0.1", port, 0.3).post(b"x")

        (a, b, err, cut, slow), refused = client.run(go())
        self.assertEqual((a.status, a.body, a.error, a.request_id, a.x_upstream), (200, b"data", None, "abc", "127.0.0.1:8201, 127.0.0.1:8101"))
        self.assertEqual((b.status, b.error, len(lines)), (200, None, 2))  # ครั้งที่ 1-4 ใช้เส้นเดียวกัน · ครั้งที่ 5 เปิดใหม่หลังเส้นแรกขาด
        self.assertEqual((err.status, err.error), (500, "http_500"))
        self.assertEqual((cut.status, cut.request_id), (0, "abc"))
        self.assertIn("connection_lost", cut.error)
        self.assertEqual((slow.status, slow.error, slow.t_first), (0, "timeout", None))
        self.assertGreaterEqual(slow.t_end - slow.t_start, 0.29)
        self.assertEqual((refused.status, refused.request_id), (0, None))
        self.assertIn("connect", refused.error)


if __name__ == "__main__":
    unittest.main()
