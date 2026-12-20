'use strict';
// RoadCount mock-ai: ผลมาจากชื่อไฟล์ (X-Item-Name) · ไม่มี dependency
const http = require('http');

const PORT = Number(process.env.PORT || 8101);
const DELAY = Number(process.env.MOCK_DELAY_MS || 200);
const seen = new Map(); // ตัวนับ fail2 เมื่อไม่มี X-Attempt

function decodeName(h) {
  if (!h) return '';
  try { return decodeURIComponent(String(h)); } catch { return String(h); }
}

function counts(name) {
  const m = /c(\d+)_b(\d+)_t(\d+)/i.exec(name);
  if (!m) return { car: 5, bus: 0, truck: 0 };
  return { car: +m[1], bus: +m[2], truck: +m[3] };
}

function boxes(c) {
  const out = [];
  let i = 0;
  for (const cls of ['car', 'bus', 'truck']) {
    for (let k = 0; k < c[cls]; k++, i++) {
      const x = 8 + (i % 20) * 30, y = 8 + Math.floor(i / 20) * 30;
      out.push({ cls, conf: Math.round((0.95 - (i % 10) * 0.02) * 10000) / 10000, xyxy: [x, y, x + 24, y + 24] });
    }
  }
  return out;
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

http.createServer((req, res) => {
  const path = (req.url || '').split('?')[0];
  if (req.method === 'GET' && path === '/health') return send(res, 200, { status: 'ok' });
  if (req.method !== 'POST' || path !== '/v1/detect') return send(res, 404, { error: 'not found' });
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { /* ignore */ }
    const name = decodeName(req.headers['x-item-name']);
    const lower = name.toLowerCase();
    // slow1 = ครั้งแรกตอบช้ากว่า timeout 60 วินาทีของ Dispatcher ใช้ทดสอบ G5
    const delay = lower.includes('slow1') && Number(req.headers['x-attempt'] || 1) === 1 ? 70_000 : DELAY;
    setTimeout(() => {
      if (lower.includes('poison')) return send(res, 500, { error: 'poison' });
      if (lower.includes('fail2')) {
        let attempt = parseInt(req.headers['x-attempt'], 10);
        if (!Number.isFinite(attempt)) { attempt = (seen.get(name) || 0) + 1; seen.set(name, attempt); }
        if (attempt <= 2) return send(res, 500, { error: 'fail2', attempt });
      }
      send(res, 200, {
        boxes: boxes(counts(name)),
        conf_threshold: body.conf_threshold ?? 0.25,
        imgsz: body.imgsz ?? 640,
      });
    }, delay);
  });
}).listen(PORT, '0.0.0.0', () => console.log(`mock-ai listening on ${PORT}`));
