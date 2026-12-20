// จับภาพ Live Training Dashboard ตรงเวลาทุก 20 วินาที แล้ว scp ขึ้นเครื่องเช่า (ไม่บล็อกการจับ)
//   node dashboard/capture.mjs --phase train --out ./frames --dash http://127.0.0.1:3431 \
//        --storage-state vast-state.json --scp root@HOST:~/evidence/evidence/live/timelapse/frames/ --scp-port 22 [--channel chrome]
//   ซ้อม: node dashboard/capture.mjs --mock --phase train --count 4 --out /tmp/f   (เปิด server mock + หน้า Vast จำลองเอง)
//         เพิ่ม --mock-flaky ให้หน้า Vast จำลองล่ม/เบลอไม่ผ่านเป็นบางรอบ เพื่อทดสอบการใช้ภาพเก่า
//
// โครงสร้าง 2 วงจร (browser เดียว คนละแท็บ):
//   A) วงจร Vast: รีเฟรชหน้า Vast.ai ต่อเนื่องทีละรอบ (ไม่ทับซ้อน) → เบลอ → ตรวจซ้ำ → เขียน out/vast.jpg แบบ atomic
//      ล้มเหลว (โหลดไม่ได้/เบลอไม่ผ่าน) = ไม่เขียนทับ ภาพล่าสุดที่ผ่านการตรวจยังใช้ต่อ
//   B) วงจรจับ: เปิดหน้า dashboard ค้างไว้ จับตรงเวลา T0 + k·20s (ไม่โหลดหน้าใหม่) · เริ่มหลังมีภาพ Vast ที่ผ่านการตรวจภาพแรกเท่านั้น
//      ช่องที่ 1 แสดงเวลา UTC ของภาพ Vast และอายุภาพ (ประทับลงในภาพด้วย)
//   C) scp ทำงานเบื้องหลัง ลองซ้ำจนถึง 60 วินาทีหลังจับ
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(import.meta.url);
function npmGlobalRoot() {
  try { const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], { encoding: 'utf8', timeout: 15000 }); return (r.stdout || '').trim(); } catch { return ''; }
}
function loadPlaywright() {
  const cands = ['playwright', 'playwright-core', '/root/ai-accounts/.Claude/shared/mcp/playwright/node_modules/playwright'];
  const g = npmGlobalRoot();
  // macOS (Homebrew) มักอยู่ /opt/homebrew/lib/node_modules หรือ /usr/local/lib/node_modules
  for (const root of [g, '/usr/lib/node_modules', '/usr/local/lib/node_modules', '/opt/homebrew/lib/node_modules'].filter(Boolean))
    cands.push(path.join(root, '@playwright/cli/node_modules/playwright'), path.join(root, 'playwright'));
  for (const p of cands) { try { return req(p); } catch {} }
  throw new Error('ไม่พบ playwright (ลองแล้ว: ' + cands.join(', ') + ')');
}
const { chromium } = loadPlaywright();

const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? (a[i + 1]?.startsWith('--') || a[i + 1] === undefined ? true : a[i + 1]) : d; };
const MOCK = a.includes('--mock');
const MOCK_FLAKY = a.includes('--mock-flaky');
const PHASE = String(opt('phase', 'train'));
const OUT = path.resolve(String(opt('out', path.join(here, 'frames'))));
const INTERVAL = Number(opt('interval', 20)) * 1000;
const COUNT = Number(opt('count', 0)); // 0 = ไม่จำกัด
const START_N = Number(opt('start', 1));
const DASH = String(opt('dash', 'http://127.0.0.1:3431'));
const VAST_URL = String(opt('vast-url', 'https://cloud.vast.ai/instances/'));
const VAST_GAP = Number(opt('vast-gap', 3)) * 1000; // พักระหว่างรอบรีเฟรช Vast
const VAST_SETTLE = Number(opt('vast-settle', MOCK ? 0.3 : 3)) * 1000; // รอ SPA วาดหลังโหลด
const STATE = opt('storage-state', process.env.VAST_STORAGE_STATE);
const CHANNEL = opt('channel', process.env.PW_CHANNEL); // เช่น chrome (macOS ที่ไม่มี Chromium ของ Playwright)
const REQUIRE_ACCOUNT = !a.includes('--no-require-account'); // หน้า Vast จริงต้องเจอกล่องบัญชี + Credit ถึงจะผ่าน
const SCP = opt('scp', process.env.SCP_TARGET); // user@host:/dir/
const SCP_PORT = String(opt('scp-port', process.env.SCP_PORT || '22'));
const SCP_KEY = opt('scp-key', process.env.SCP_KEY);
const SCP_WINDOW = 60000;
const MAX_BYTES = 150 * 1024;
const VAST_JPG = path.join(here, 'out', 'vast.jpg');
const PREP_MS = 1500; // เตรียมภาพช่อง 1 ก่อนถึงเวลาจับ

const iso = (t = Date.now()) => new Date(t).toISOString();
const log = o => console.log(JSON.stringify({ t: iso(), ...o }));
const warn = o => console.error(JSON.stringify({ t: iso(), ...o }));
const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
async function sleepUntil(t) { // setTimeout หยาบ + ปิดท้ายละเอียด
  while (true) { const d = t - Date.now(); if (d <= 0) return; await sleep(d > 30 ? d - 15 : d); }
}
function writeAtomic(file, buf) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file);
}

// ---- เบลอ: ฉีด CSS + ห่อข้อความที่ตรงรูปแบบ แล้วตรวจซ้ำว่าไม่มีอะไรหลุด
const BLUR_CSS = `
.osano-cm-window{display:none!important}
[class*="email" i],[class*="balance" i],[class*="credit" i],[class*="api-key" i],[class*="apikey" i],[data-testid*="email" i],[data-testid*="balance" i],
[data-testid*="credit" i],[class*="user-menu" i],[class*="avatar" i],[class*="secret" i],[class*="token" i],.rc-blur
{filter:blur(9px)!important;-webkit-filter:blur(9px)!important}`;
// ฟังก์ชันช่วยที่ใช้ร่วมกันทั้งตอนเบลอและตอนตรวจ (ฉีดเป็น window.__rc)
const HELPERS_JS = () => {
  if (window.__rc) return;
  const ownText = el => Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.nodeValue).join('').trim();
  const box = el => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; };
  // ราคาต่อชั่วโมง ($0.79/hr) ต้องอ่านได้ แม้ "$0.79" กับ "/hr" แยก node กัน
  const PER_HOUR = /[$€£฿]\s?\d[\d,]*(\.\d+)?\s*\/\s*h/i;
  const isPerHour = el => { for (let e = el, i = 0; e && i < 2; e = e.parentElement, i++) if (PER_HOUR.test((e.textContent || '').replace(/\s+/g, ' ').slice(0, 80))) return true; return false; };
  // กล่องบัญชี: element ที่ข้อความของตัวเองคือ Individual/Team → ไต่ขึ้นหา container ที่มีข้อความอื่น (ชื่อบัญชี) ด้วย แต่ไม่ใหญ่เกินกล่อง
  const accountBoxes = () => {
    const out = new Set();
    document.querySelectorAll('body *').forEach(el => {
      if (!/^(Individual|Team)$/i.test(ownText(el))) return;
      // เอา ancestor ที่สูงที่สุดที่ยังเป็น "กล่องเล็ก" (≤320x140 px, ข้อความ ≤80 ตัว) → รวม avatar + ชื่อ + Individual ทั้งกล่อง
      let c = el;
      for (let e = el.parentElement, i = 0; e && e !== document.body && i < 6; e = e.parentElement, i++) {
        const b = box(e), t = (e.textContent || '').replace(/\s+/g, ' ').trim();
        if (b.w > 320 || b.h > 140 || t.length > 80) break;
        c = e;
      }
      out.add(c);
    });
    return [...out];
  };
  // ชื่อบัญชีที่ตัดจากอีเมล เช่น abcdef12... หรือ abcdef12…
  const truncatedNames = () => {
    const out = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) if (/^[\w.+-]{3,}(\.\.\.|…)$/.test((n.nodeValue || '').trim()) && n.parentElement) out.push(n.parentElement);
    return out;
  };
  // กล่อง Credit: element ที่ข้อความของตัวเองขึ้นต้นด้วย Credit → ไต่ขึ้นหา container ที่มียอดเงินอยู่ด้วย
  const creditBoxes = () => {
    const out = new Set();
    document.querySelectorAll('body *').forEach(el => {
      if (!/^credits?\b\s*:?/i.test(ownText(el))) return;
      let c = el;
      for (let e = el, i = 0; e && e !== document.body && i < 5; e = e.parentElement, i++) {
        const b = box(e); if (b.w > 420 || b.h > 160) break;
        c = e;
        if (/credits?\s*:?\s*[$€£฿]?\s?-?\d/i.test((e.textContent || '').replace(/\s+/g, ' '))) break;
      }
      out.add(c);
    });
    return [...out];
  };
  const blurred = el => { for (let e = el; e; e = e.parentElement) { const m = /blur\(([\d.]+)px\)/.exec(getComputedStyle(e).filter); if (m && parseFloat(m[1]) >= 5) return true; } return false; };
  const visible = el => { const st = getComputedStyle(el); const r = el.getBoundingClientRect(); return st.visibility !== 'hidden' && st.display !== 'none' && r.width > 0 && r.height > 0; };
  window.__rc = { ownText, isPerHour, accountBoxes, truncatedNames, creditBoxes, blurred, visible };
};
const BLUR_JS = () => {
  const re = [/[\w.+-]+@[\w-]+\.[\w.-]+/, /[$€£฿]\s?(?![\d.,]*\s*\/\s*h)-?\d[\d,]*(\.\d+)?|\bcredits?\b|\bbalance\b/i, /\b[a-f0-9]{32,}\b|\b(sk|pk|api)[-_][A-Za-z0-9_-]{16,}\b/i];
  const hit = t => re.some(r => r.test(t));
  const R = window.__rc;
  const mark = () => {
    const els = new Set();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const el = n.parentElement; if (el && hit(n.nodeValue || '') && !R.isPerHour(el)) els.add(el); }
    document.querySelectorAll('input').forEach(i => { if (hit(i.value || '') || /key|token|email/i.test(i.name + i.type)) els.add(i); });
    R.accountBoxes().forEach(e => els.add(e));
    R.truncatedNames().forEach(e => els.add(e));
    R.creditBoxes().forEach(e => els.add(e));
    els.forEach(e => e.classList.add('rc-blur'));
  };
  mark();
  if (!window.__rcObs) { window.__rcObs = new MutationObserver(mark); window.__rcObs.observe(document.body, { subtree: true, childList: true, characterData: true }); }
};
const VERIFY_JS = requireAccount => {
  const R = window.__rc;
  const re = [/[\w.+-]+@[\w-]+\.[\w.-]+/, /[$€£฿]\s?(?![\d.,]*\s*\/\s*h)-?\d[\d,]*(\.\d+)?/, /\b[a-f0-9]{32,}\b|\b(sk|pk|api)[-_][A-Za-z0-9_-]{16,}\b/i];
  const bad = [], overblur = [];
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) {
    const el = n.parentElement, t = n.nodeValue || ''; if (!el || !R.visible(el)) continue;
    if (re.some(r => r.test(t)) && !R.isPerHour(el) && !R.blurred(el)) bad.push('text:' + t.trim().slice(0, 3) + '…');
    // สิ่งที่ต้องอ่านได้: ราคาต่อชั่วโมง, จำนวน GPU (2x RTX 4090), uptime (00:42:10 / 3h 12m)
    if ((/\/\s*h(r|our)?\b/i.test(t) && R.isPerHour(el)) || /\b\d+\s*[x×]\s*(RTX|GTX|A\d{2,4}|H\d{2,3}|L\d{1,2}|V100|T4|Tesla|Quadro)/i.test(t) || /^\s*\d{1,3}:\d{2}:\d{2}\s*$/.test(t))
      if (R.blurred(el)) overblur.push(t.trim().slice(0, 12));
  }
  document.querySelectorAll('input').forEach(i => { if (i.value && re.some(r => r.test(i.value)) && !R.blurred(i)) bad.push('input'); });
  const acc = R.accountBoxes().filter(R.visible), cred = R.creditBoxes().filter(R.visible);
  acc.forEach(e => { if (!R.blurred(e)) bad.push('account-box'); });
  R.truncatedNames().filter(R.visible).forEach(e => { if (!R.blurred(e)) bad.push('account-name'); });
  cred.forEach(e => { if (!R.blurred(e)) bad.push('credit-box'); });
  if (requireAccount && !acc.length) bad.push('ไม่พบกล่องบัญชี (Individual/Team)');
  if (requireAccount && !cred.length) bad.push('ไม่พบกล่อง Credit');
  return { bad, overblur, acc: acc.length, cred: cred.length };
};
async function blurPage(page, requireAccount) {
  await page.addStyleTag({ content: BLUR_CSS });
  await page.evaluate(HELPERS_JS);
  await page.evaluate(BLUR_JS);
  await page.waitForTimeout(150);
  const v = await page.evaluate(VERIFY_JS, requireAccount);
  if (v.bad.length) throw new Error('เบลอไม่สำเร็จ: ' + v.bad.join(', '));
  if (v.overblur.length) throw new Error('เบลอเกิน (ป้าย/GPU/uptime/ราคาอ่านไม่ได้): ' + v.overblur.join(', '));
  return v;
}

// ---- โหมดซ้อม: หน้า Vast.ai จำลอง (มีกล่องบัญชี + Credit แบบหน้าจริง) + dashboard mock
async function startMock() {
  let hits = 0;
  const vastHtml = () => `<html><body style="margin:0;background:#14181f;color:#ddd;font:15px sans-serif;display:flex;height:100vh">
  <nav style="width:210px;background:#0f1218;padding:14px;box-sizing:border-box">
    <div class="sb-profile" style="display:flex;gap:8px;align-items:center;padding:8px;border:1px solid #333;border-radius:6px">
      <div style="width:30px;height:30px;border-radius:50%;background:#3b6"></div>
      <div><div style="font-weight:600">abcdef12...</div><div style="font-size:12px;color:#999">Individual</div></div>
    </div>
    <div style="margin-top:18px;line-height:2">Instances<br>Templates<br>Billing</div>
  </nav>
  <div style="flex:1;padding:16px">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h2 style="margin:0">Instances</h2>
      <div class="hdr-right" style="display:flex;gap:6px;padding:6px 10px;border:1px solid #444;border-radius:6px"><span>Credit:</span><span>$10.00</span></div>
    </div>
    <table border=1 cellpadding=8 style="margin-top:14px;border-collapse:collapse"><tr><th>Label</th><th>GPUs</th><th>Uptime</th><th>$/hr</th></tr>
    <tr><td>hw-13a-4hkfa7</td><td>2x RTX 4090</td><td>${new Date(Date.now() - 2530e3).toISOString().slice(11, 19)}</td><td><span>$0.79</span><span>/hr</span></td></tr></table>
    <p>user: student@example.com</p>
    <p>API key: <span>sk-abcdef0123456789abcdef0123456789</span></p>
  </div></body></html>`;
  const vs = http.createServer((q, r) => {
    hits++;
    if (MOCK_FLAKY && hits % 3 === 0) { r.writeHead(500); r.end('down'); return; } // หน้า Vast ล่ม
    let h = vastHtml();
    if (MOCK_FLAKY && hits % 3 === 1 && hits > 1) h = h.replace('</body>', '<div style="position:fixed;bottom:4px;left:240px;filter:none!important" id="leak">leak@example.com</div></body>'); // ทำให้เบลอไม่ผ่าน
    r.writeHead(200, { 'content-type': 'text/html' }); r.end(h);
  }).listen(0, '127.0.0.1');
  await new Promise(r => vs.once('listening', r));
  const ag = spawn('python3', [path.join(here, 'agent.py')], { env: { ...process.env, AGENT_FAKE: '1', AGENT_PORT: '9139' }, stdio: 'ignore' });
  const ds = spawn(process.execPath, [path.join(here, 'server.mjs')], { env: { ...process.env, AGENT_URL: 'http://127.0.0.1:9139', DASH_PORT: '3439' }, stdio: 'ignore' });
  return { vastUrl: `http://127.0.0.1:${vs.address().port}/`, dash: 'http://127.0.0.1:3439', stop: () => { vs.close(); ds.kill(); ag.kill(); } };
}

// ---- วงจร A: Vast.ai
let lastVast = null; // { t: ms ของภาพที่ผ่านการตรวจล่าสุด }
let running = true;
async function vastLoop(vpage, vastUrl) {
  let loaded = false;
  while (running) {
    const t0 = Date.now();
    try {
      const resp = loaded ? await vpage.reload({ waitUntil: 'domcontentloaded', timeout: 20000 })
                          : await vpage.goto(vastUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
      loaded = true;
      if (resp && resp.status() >= 400) throw new Error('หน้า Vast โหลดไม่ได้ HTTP ' + resp.status());
      await vpage.waitForTimeout(VAST_SETTLE);
      await blurPage(vpage, REQUIRE_ACCOUNT);
      const tShot = Date.now();
      // ประทับเวลา UTC ลงภาพ (มุมล่างขวา) ให้รู้ว่าภาพเก่าแค่ไหน
      await vpage.evaluate(ts => {
        let d = document.getElementById('__rc_stamp');
        if (!d) { d = document.createElement('div'); d.id = '__rc_stamp'; d.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483647;background:rgba(0,0,0,.75);color:#ffd866;font:600 22px monospace;padding:4px 10px;border-radius:4px;filter:none'; document.body.appendChild(d); }
        d.textContent = 'Vast.ai ' + ts + ' UTC';
      }, iso(tShot).slice(0, 19).replace('T', ' '));
      // ตรวจซ้ำอีกรอบหลังประทับ (กัน SPA วาดของใหม่ระหว่างทาง) แล้วจับทันที
      const v2 = await vpage.evaluate(VERIFY_JS, REQUIRE_ACCOUNT);
      if (v2.bad.length) throw new Error('ตรวจซ้ำไม่ผ่าน: ' + v2.bad.join(', '));
      const buf = await vpage.screenshot({ type: 'jpeg', quality: 80 });
      writeAtomic(VAST_JPG, buf);
      const first = !lastVast;
      lastVast = { t: tShot };
      if (first) log({ vast: 'ok-first', vast_utc: iso(tShot) });
    } catch (e) {
      if (/closed|crash/i.test(String(e))) loaded = false;
      warn({ vast: 'fail', reason: String(e.message || e).slice(0, 200), using: lastVast ? iso(lastVast.t) : null });
    }
    await sleep(Math.max(VAST_GAP, 1000 - (Date.now() - t0)));
  }
}

// ---- C: scp เบื้องหลัง ลองซ้ำภายใน 60 วินาทีหลังจับ
const pendingScp = new Set();
function scpOnce(file, timeoutMs) {
  return new Promise(res => {
    const args = ['-P', SCP_PORT, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', ...(SCP_KEY ? ['-i', String(SCP_KEY)] : []), file, String(SCP)];
    const p = spawn('scp', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', d => { err += d; });
    const k = setTimeout(() => p.kill('SIGKILL'), Math.max(1000, timeoutMs));
    p.on('error', e => { clearTimeout(k); res('fail:' + e.message); });
    p.on('close', c => { clearTimeout(k); res(c === 0 ? 'ok' : 'fail:' + (err.trim().slice(0, 120) || 'code ' + c)); });
  });
}
function scpQueue(file, tCap) {
  if (!SCP) return 'skip';
  const deadline = tCap + SCP_WINDOW;
  const job = (async () => {
    let tries = 0, r = '';
    while (Date.now() < deadline - 1000) {
      tries++;
      r = await scpOnce(file, Math.min(30000, deadline - Date.now()));
      if (r === 'ok') break;
      await sleep(Math.min(5000, deadline - Date.now() - 1000));
    }
    log({ scp: r === 'ok' ? 'ok' : 'gave-up', file: path.basename(file), tries, last: r === 'ok' ? undefined : r });
  })();
  pendingScp.add(job); job.finally(() => pendingScp.delete(job));
  return 'queued';
}

// ---- วงจร B: จับ dashboard ตรงเวลา
async function openDash(dpage, dash) {
  await dpage.goto(dash, { waitUntil: 'load', timeout: 15000 });
  await dpage.waitForTimeout(800);
  // ให้ capture คุมภาพช่อง 1 เอง: ย้าย id ของ <img> จริงออก แล้วใส่ img ซ่อนรับ setInterval ของหน้าแทน (กันภาพกระพริบตอนจับ)
  await dpage.evaluate(() => {
    const im = document.getElementById('vimg'); if (!im || im.dataset.rc) return;
    im.id = 'vimg-rc'; im.dataset.rc = '1';
    const dummy = document.createElement('img'); dummy.id = 'vimg'; dummy.style.display = 'none'; document.body.appendChild(dummy);
  });
}
async function prepDash(dpage, tCap) {
  // โหลดภาพ Vast ล่าสุด (blob + decode ก่อนสลับ) และเขียนเวลา UTC/อายุภาพในหัวช่อง 1
  return dpage.evaluate(async ({ vt, tc }) => {
    const im = document.getElementById('vimg-rc'); if (!im) return 'no-img';
    try {
      const b = await (await fetch('/vast.jpg?' + Date.now(), { cache: 'no-store' })).blob();
      const u = URL.createObjectURL(b); const n = new Image(); n.src = u; await n.decode();
      const old = im.src; im.src = u; if (old.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(old), 5000);
    } catch (e) { /* ใช้ภาพเดิมบนหน้า */ }
    const h = im.parentElement.querySelector('h2');
    const age = Math.max(0, Math.round((tc - vt) / 1000));
    if (h) { h.textContent = `1 · Vast.ai Instances · ภาพ ${new Date(vt).toISOString().slice(11, 19)} UTC (อายุ ${age}s)`; h.style.color = age > 60 ? '#f85149' : '#8b949e'; }
    return 'ok';
  }, { vt: lastVast.t, tc: tCap });
}
async function jpeg(page, file) {
  // quality 70 · 1280x720 · ถ้าเกิน 150 KB ลด quality ลงทีละน้อย (ไม่ต่ำกว่า 40)
  for (let q = 70; q >= 40; q -= 5) {
    const buf = await page.screenshot({ type: 'jpeg', quality: q, clip: { x: 0, y: 0, width: 1280, height: 720 }, animations: 'disabled', caret: 'hide' });
    if (buf.length <= MAX_BYTES) { writeAtomic(file, buf); return { bytes: buf.length, q }; }
  }
  throw new Error('ภาพเกิน 150 KB');
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(path.dirname(VAST_JPG), { recursive: true });
  if (!MOCK && !STATE) throw new Error('ต้องระบุ --storage-state (หน้า Vast.ai)');
  const mock = MOCK ? await startMock() : null;
  const dash = mock ? mock.dash : DASH, vastUrl = mock ? mock.vastUrl : VAST_URL;
  if (mock) await sleep(1200);
  const browser = await chromium.launch({ ...(CHANNEL && CHANNEL !== true ? { channel: String(CHANNEL) } : {}) });
  const vctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...(STATE && !mock ? { storageState: String(STATE) } : {}) });
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const vpage = await vctx.newPage(), dpage = await dctx.newPage();
  const stop = async () => { running = false; mock?.stop(); await browser.close().catch(() => {}); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);

  const vastDone = vastLoop(vpage, vastUrl);
  let dashOk = false;
  try { await openDash(dpage, dash); dashOk = true; } catch (e) { warn({ dash: 'open-fail', reason: String(e.message || e) }); }

  // ห้ามเริ่มจับจนกว่าจะมีภาพ Vast ที่ผ่านการตรวจ
  let waited = 0;
  while (!lastVast) { await sleep(250); if ((waited += 250) % 15000 === 0) warn({ wait: 'ยังไม่มีภาพ Vast.ai ที่ผ่านการตรวจ — ยังไม่เริ่มจับ' }); }

  let n = START_N, done = 0;
  const T0 = Math.ceil((Date.now() + PREP_MS + 500) / 1000) * 1000; // ตรงวินาทีเต็ม
  for (let k = 0; !COUNT || done < COUNT; k++) {
    const tCap = T0 + k * INTERVAL;
    if (Date.now() > tCap + 1000) { warn({ missed: iso(tCap) }); done++; continue; } // รอบที่หลุดเกิน 1 วิ ไม่จับย้อนหลัง
    await sleepUntil(tCap - PREP_MS);
    const name = `${PHASE}_${String(n).padStart(4, '0')}.jpg`;
    try {
      if (!dashOk) { await openDash(dpage, dash); dashOk = true; } // เปิดใหม่เฉพาะกรณีหน้าเสีย
      await Promise.race([prepDash(dpage, tCap), sleep(PREP_MS - 200)]);
      await sleepUntil(tCap);
      const tStart = Date.now();
      const file = path.join(OUT, name);
      const r = await jpeg(dpage, file);
      console.log(JSON.stringify({ t: iso(tStart), file: name, bytes: r.bytes, q: r.q, drift_ms: tStart - tCap, vast_utc: iso(lastVast.t), vast_age_s: Math.round((tCap - lastVast.t) / 1000), scp: scpQueue(file, tStart) }));
      n++;
    } catch (e) {
      dashOk = false;
      warn({ file: name, skipped: String(e.message || e) });
    }
    done++;
  }
  running = false;
  await vastDone.catch(() => {});
  if (pendingScp.size) { log({ wait: `รอ scp ค้าง ${pendingScp.size} ไฟล์ (≤60s)` }); await Promise.allSettled([...pendingScp]); }
  await browser.close(); mock?.stop();
}
main().then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });
