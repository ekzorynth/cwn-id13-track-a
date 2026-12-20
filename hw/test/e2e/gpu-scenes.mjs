// ฉาก GPU 3 ไฟล์ของขั้นที่ 6 · เว็บเครื่องเราโหมด AI_MODE=gpu ต่อเครื่องที่เช่า
//   node gpu-scenes.mjs e2e      <โฟลเดอร์ hidden_eval> <โฟลเดอร์ทำงาน>    ส่ง 10 รายการแรกของ ORDER → gpu-e2e.gif · E2E.md
//   node gpu-scenes.mjs load     <hidden_eval> <ทำงาน> <วินาที>            หน้า /telemetry ระหว่างยิงโหลด → gpu-load.gif
//   node gpu-scenes.mjs failover <hidden_eval> <ทำงาน> <ไฟล์ t0>           อัดวินาทีที่ 25–45 · ไฟล์ t0 = เวลา UTC ที่เริ่มยิง (เขียนโดยผู้เรียก)
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { T } from './track.mjs'

const [scene, hidden, work, arg] = process.argv.slice(2); const BASE = process.env.BASE_URL || 'http://127.0.0.1:3430'
const NONCE = process.env.NONCE; if (!NONCE || !NONCE.startsWith(T.tag.slice(-6))) throw new Error('ตั้ง NONCE ของข้อนี้ก่อน')
const ids = readFileSync(`${hidden}/manifest.csv`, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(',')[0].trim())
const sha = (s) => createHash('sha256').update(s).digest('hex'); const ORDER = ids.sort((a, b) => (sha(`${NONCE}:${a}`) < sha(`${NONCE}:${b}`) ? -1 : 1))
const files = readdirSync(hidden); const path = (id) => `${hidden}/${files.find((f) => f === id || f.replace(/\.[^.]+$/, '') === id)}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); mkdirSync(work, { recursive: true })

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined })
async function login(user, video) {
  const c = await browser.newContext({ baseURL: BASE, locale: 'th-TH', timezoneId: 'Asia/Bangkok', viewport: { width: 1280, height: 800 }, ...(video ? { recordVideo: { dir: work, size: { width: 1280, height: 800 } } } : {}) })
  const p = await c.newPage(); p.t0 = Date.now(); await p.goto('/login'); await p.getByTestId('login-username').fill(user); await p.getByTestId('login-password').fill('Hw-test-pass'); await p.getByTestId('login-submit').click(); await p.waitForURL((u) => !u.pathname.startsWith('/login')); return p
}
const note = (p, text) => p.evaluate((s) => {
  let e = document.getElementById('scene-note'); if (!e) { e = document.createElement('div'); e.id = 'scene-note'; e.style.cssText = 'position:fixed;right:16px;top:74px;z-index:99999;background:#111827;color:#fff;font:600 16px/1.5 system-ui;padding:8px 14px;border-radius:8px'; document.body.append(e) } e.textContent = s
}, text).catch(() => {})
async function gif(page, name, from, sec) {
  const v = page.video(); await page.context().close(); const src = await v.path(); const speed = Math.min(1, 19.5 / sec)
  for (const colors of [96, 48, 24]) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(Math.max(0, from)), '-t', String(sec), '-i', src, '-vf', `setpts=${speed}*PTS,fps=10,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, `${work}/${name}`])
    if (readFileSync(`${work}/${name}`).length <= 3e6) break
  }
  console.log(name, (readFileSync(`${work}/${name}`).length / 1e6).toFixed(2), 'MB')
}
/** ส่งงานปกติผ่านเว็บต่อเนื่องจนกว่า stop() · gentle = 5 รายการทุก 0.6 วินาที ไม่ให้รบกวนผลวัดความจุ */
async function feeder(gentle) {
  const p = await login('staff1'); let on = true; let sent = 0
  const body = files.filter((f) => /\.(jpe?g|png)$/i.test(f)).slice(0, 10).map((f) => ({ name: f, type: 'image/jpeg', b64: readFileSync(`${hidden}/${f}`).toString('base64') }))
  await p.evaluate((b) => { window.__f = b.map((x) => new File([Uint8Array.from(atob(x.b64), (c) => c.charCodeAt(0))], x.name, { type: x.type })) }, body)
  const loop = async () => { while (on) { const s = await p.evaluate(async (n) => { const fd = new FormData(); for (let i = 0; i < n; i++) fd.append('files', window.__f[i % window.__f.length]); fd.append('urgent', 'false'); return (await fetch('/api/submit', { method: 'POST', body: fd })).status }, gentle ? 5 : 20).catch(() => 0); if (s === 201) sent += gentle ? 5 : 20; else await sleep(150); if (gentle) await sleep(600) } }
  const jobs = gentle ? [loop()] : [loop(), loop()]; return { stop: async () => { on = false; await Promise.all(jobs); await p.context().close(); return sent } }
}
const upstreams = (p) => p.getByTestId('upstream-row').evaluateAll((a) => a.map((e) => ({ ...e.dataset }))); const group = (u) => (/:(81\d\d|8001)$/.test(u) ? 'GPU 0' : 'GPU 1')
const reset = async () => { const r = await fetch(`${BASE}/api/test/reset`, { method: 'POST', headers: { 'X-Test-Key': 'hw-test-key' } }); if (r.status !== 200) throw new Error(`reset ${r.status}`) }

if (scene === 'e2e') {
  await reset(); const p = await login('staff1', true); await p.goto('/submit'); await note(p, 'ส่ง 10 รายการแรกของ ORDER ไปเครื่องที่เช่า'); await p.getByTestId('submit-files').setInputFiles(ORDER.slice(0, 10).map(path)); await sleep(1200); await p.getByTestId('submit-send').click(); await sleep(800)
  await p.goto('/results'); await note(p, 'ผลจากโมเดลที่เทรนเองบน GPU'); const end = Date.now() + 90_000; let items
  for (;;) { items = (await (await p.request.get('/api/results')).json()).items; if (items.length === 10 && items.every((i) => !['QUEUED', 'PROCESSING'].includes(i.status))) break; if (Date.now() > end) throw new Error('ไม่เสร็จใน 90 วินาที'); await sleep(300) }
  await sleep(1500); for (let y = 0; y < 5; y++) { await p.mouse.wheel(0, 260); await sleep(700) }
  await p.context().clearCookies(); await p.goto('/login'); await p.getByTestId('login-username').fill('admin1'); await p.getByTestId('login-password').fill('Hw-test-pass'); await p.getByTestId('login-submit').click(); await p.waitForURL(/telemetry/); await p.getByTestId('upstream-row').first().waitFor(); const up = await upstreams(p); await note(p, 'upstream ของ GPU 0 และ GPU 1'); await sleep(2500)
  const stamp = await p.getByTestId('build-stamp').innerText(); await gif(p, 'gpu-e2e.gif', 0.4, (Date.now() - p.t0) / 1000 - 0.4)
  const rows = ORDER.slice(0, 10).map((id, i) => { const x = items.find((r) => r.name === path(id).split('/').pop()); return `| ${i + 1} | \`${id}\` | \`${x.request_id}\` | \`${x.upstream}\` | ${group(x.upstream)} | ${x.status} | \`${JSON.stringify(x.answer)}\` |` })
  writeFileSync(`${work}/E2E.md`, `# E2E · ${T.name} บน GPU ที่เช่า

เว็บเครื่องเรา (\`AI_MODE=gpu\`) → NGINX \`least_conn\` แบบที่ 3 บนเครื่องที่เช่า → โมเดลที่เทรนเอง · ส่ง 10 รายการแรกของ \`ORDER\` ผ่านหน้า \`/submit\`

- build-stamp: \`${stamp.replace(/\s+/g, ' ').trim()}\`
- ได้ผลครบ ${items.filter((i) => i.status !== 'ERROR').length}/10 · GPU 0 ${items.filter((i) => group(i.upstream) === 'GPU 0').length} รายการ · GPU 1 ${items.filter((i) => group(i.upstream) === 'GPU 1').length} รายการ
- หน้า \`/telemetry\`: ${up.map((u) => `\`${u.upstream}\` ${u.state}`).join(' · ')}
- ภาพเคลื่อนไหว: [gpu-e2e.gif](../../evidence/gif/gpu-e2e.gif)

| # | id | request_id | x_upstream | กลุ่ม | สถานะ | answer |
|---|---|---|---|---|---|---|
${rows.join('\n')}
`)
  console.log(JSON.stringify({ stamp, status: items.map((i) => i.status).join(), groups: [...new Set(up.map((u) => `${group(u.upstream)} ${u.state}`))] }))
} else {
  await reset(); const f = await feeder(scene === 'load'); await sleep(3000); const p = await login('admin1', true); await p.getByTestId('upstream-row').first().waitFor(); const log = []
  const tick = async (label) => { const u = await upstreams(p); log.push([label, u.filter((x) => group(x.upstream) === 'GPU 0').map((x) => x.state).join(), u.filter((x) => group(x.upstream) === 'GPU 1').map((x) => x.state).join(), u.reduce((s, x) => s + +x.count, 0)]) }
  let from = (Date.now() - p.t0) / 1000; let sec = Number(arg) || 18
  if (scene === 'load') { const s = Date.now(); while (Date.now() - s < sec * 1000) { await note(p, `ระหว่างยิงโหลดแบบที่ 3 · ${new Date().toISOString().slice(11, 19)} UTC`); await tick(((Date.now() - s) / 1000).toFixed(0)); await sleep(1000) } } else {
    let t0; while (!t0) { if (existsSync(arg)) t0 = Date.parse(readFileSync(arg, 'utf8').trim()); await note(p, 'รอเริ่มทดสอบ Failover'); await sleep(200) }
    while (Date.now() < t0 + 47_000) { const s = (Date.now() - t0) / 1000; await note(p, `Failover วินาทีที่ ${s.toFixed(0)}${s >= 30 ? ' · หยุด GPU 1 แล้ว' : ''}`); await tick(s.toFixed(0)); await sleep(500) }
    from = (t0 + 25_000 - p.t0) / 1000; sec = 20
  }
  await gif(p, `gpu-${scene}.gif`, from, sec); console.log('ส่งผ่านเว็บ', await f.stop(), 'รายการ'); writeFileSync(`${work}/gpu-${scene}.json`, JSON.stringify(log)); for (const l of log.filter((_, i) => i % 4 === 0)) console.log(l.join(' | '))
}
await browser.close()
