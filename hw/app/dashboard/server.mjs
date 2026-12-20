// เครื่องเรา: เสิร์ฟ index.html + /api/state (proxy ไป agent ผ่าน tunnel) + /vast.png (ภาพ Instances ที่เบลอแล้ว)
//   node dashboard/server.mjs            env: DASH_PORT=3431  AGENT_URL=http://127.0.0.1:9100  VAST_PNG=./out/vast.png   (ซ้อม: เปิด agent.py ด้วย AGENT_FAKE=1)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.DASH_PORT || 3431);
const AGENT = process.env.AGENT_URL || 'http://127.0.0.1:9100';
const VAST = process.env.VAST_PNG || path.join(here, 'out', 'vast.jpg');

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/state') {
      const r = await fetch(AGENT + '/state', { signal: AbortSignal.timeout(4000) });
      const body = await r.text();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(body);
    } else if (u.pathname === '/vast.jpg') {
      const b = fs.readFileSync(VAST);
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' }); res.end(b);
    } else if (u.pathname === '/' || u.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(path.join(here, 'index.html')));
    } else { res.writeHead(404); res.end('not found'); }
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message || e) }));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`dashboard http://127.0.0.1:${PORT}`));
