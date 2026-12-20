"""HTTP client ขนาดเล็กบน asyncio ใช้ร่วมกันทั้ง eval และ loadgen (ไลบรารีมาตรฐานเท่านั้น)

1 Client = ผู้ใช้ 1 คน = การเชื่อมต่อ keep-alive 1 เส้น · ไม่ส่งคำขอซ้ำทุกกรณี:
ส่งแล้วล้มเหลว = error 1 ครั้ง · ก่อนส่งถ้า NGINX ปิดการเชื่อมต่อไปแล้ว จะเปิดเส้นใหม่
"""
from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

try:
    import uvloop
except ImportError:
    uvloop = None


@dataclass
class Reply:
    t_start: float  # time.monotonic() ก่อนส่ง (รวมเวลาเปิดการเชื่อมต่อ)
    t_first: float | None = None  # byte แรกของคำตอบ
    t_end: float = 0.0  # ได้คำตอบครบ หรือเวลาที่รู้ว่าล้มเหลว
    status: int = 0  # 0 = เชื่อมต่อไม่ได้ · timeout · คำตอบขาด
    request_id: str | None = None
    x_upstream: str | None = None
    body: bytes = b""
    error: str | None = None

    @property
    def fast_failure(self) -> bool:
        return self.error is not None and self.t_end - self.t_start < 0.05


class _Conn(asyncio.Protocol):
    def __init__(self):
        self.transport = self.future = self.reply = None
        self.closed = False

    def connection_made(self, transport):
        self.transport = transport

    def send(self, data: bytes, reply: Reply) -> asyncio.Future:
        self.reply, self.buf, self.need = reply, bytearray(), None
        self.future = asyncio.get_running_loop().create_future()
        self.transport.write(data)
        return self.future

    def data_received(self, data):
        if self.future is None or self.future.done():
            self.drop()
            return
        r = self.reply
        if r.t_first is None:
            r.t_first = time.monotonic()
        self.buf += data
        if self.need is None:
            cut = self.buf.find(b"\r\n\r\n")
            if cut < 0:
                return
            try:
                self.parse_head(bytes(self.buf[:cut]).decode("latin-1"))
            except (ValueError, KeyError, IndexError):
                self.fail("bad_http_response")
                return
            del self.buf[:cut + 4]
        if len(self.buf) >= self.need:
            r.t_end = time.monotonic()
            r.status, r.body = self.code, bytes(self.buf[:self.need])
            if r.status != 200:
                r.error = f"http_{r.status}"
            self.future.set_result(None)
            if not self.keep:
                self.drop()

    def parse_head(self, head: str) -> None:
        first, *lines = head.split("\r\n")
        self.code = int(first.split(" ")[1])
        h = {k.strip().lower(): v.strip() for k, v in (x.split(":", 1) for x in lines)}
        self.reply.request_id, self.reply.x_upstream = h.get("x-request-id"), h.get("x-upstream")
        self.need = int(h["content-length"])
        self.keep = h.get("connection", "").lower() != "close"

    def fail(self, why: str) -> None:
        if self.future and not self.future.done():
            self.reply.t_end, self.reply.error = time.monotonic(), why
            self.future.set_result(None)
        self.drop()

    def drop(self) -> None:
        self.closed = True
        if self.transport:
            self.transport.abort()

    def connection_lost(self, exc):
        self.fail("connection_lost" if exc is None else f"connection_lost: {type(exc).__name__}")


class Client:
    def __init__(self, host: str, port: int, timeout: float):
        self.host, self.port, self.timeout = host, port, timeout
        self.conn: _Conn | None = None

    async def post(self, data: bytes) -> Reply:
        """data = คำขอ HTTP ทั้งก้อน · timeout นับตั้งแต่เปิดการเชื่อมต่อจนได้ byte สุดท้าย"""
        loop = asyncio.get_running_loop()
        r = Reply(t_start=time.monotonic())
        if self.conn is None or self.conn.closed:
            try:
                _, self.conn = await asyncio.wait_for(loop.create_connection(_Conn, self.host, self.port), self.timeout)
            except (OSError, asyncio.TimeoutError) as e:
                self.conn = None
                r.t_end, r.error = time.monotonic(), f"connect: {type(e).__name__}"
                return r
        done = self.conn.send(data, r)
        timer = loop.call_at(loop.time() + self.timeout - (time.monotonic() - r.t_start), self.conn.fail, "timeout")
        await done
        timer.cancel()
        return r

    def close(self) -> None:
        if self.conn:
            self.conn.drop()


def run(coro):
    """asyncio.run ที่ใช้ uvloop เมื่อมี (ติดตั้งมากับ uvicorn[standard])"""
    loop = uvloop.new_event_loop() if uvloop else asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        return loop.run_until_complete(coro)
    finally:
        asyncio.set_event_loop(None)
        loop.close()
