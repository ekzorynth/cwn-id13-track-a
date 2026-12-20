import { readFileSync } from 'node:fs'
import { test as base, expect } from '@playwright/test'
import { T } from './track.mjs'

export { expect, T }
const KEY = { 'X-Test-Key': 'hw-test-key' }
const read = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url)).toString('base64')
const b64 = { ...Object.fromEntries([319, 320, 321, 640].map((h) => [h, read(`${h}.jpg`)])), ...Object.fromEntries([319, 320, 321].map((w) => [`w${w}`, read(`w${w}.jpg`)])), png: read('640.png') }
export const FINAL = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR']

/** ไฟล์สำหรับ input · h = ความสูง (กว้าง 640) หรือ 'w319' (กว้าง 319 สูง 640) หรือ 'png' · size = เติมไบต์ท้ายไฟล์ให้ได้ขนาดพอดี */
export function img(name, { h = 640, size } = {}) {
  let buffer = Buffer.from(b64[h], 'base64')
  if (size) buffer = Buffer.concat([buffer, Buffer.alloc(size - buffer.length)])
  return h === 'png' ? { name: `${name}.png`, mimeType: 'image/png', buffer } : { name: `${name}.jpg`, mimeType: 'image/jpeg', buffer }
}
export const many = (n, tag = '', base = T.ok) => Array.from({ length: n }, (_, i) => `${base}_${tag}${i}`)

export class App {
  constructor(page, id) { this.page = page; this.id = id; this.text = '' }
  t(id) { return this.page.getByTestId(id) }
  /** แถบอธิบายในวิดีโอ: รหัส Test Case และสิ่งที่กำลังตรวจ */
  async say(text) {
    this.text = text
    await this.page.evaluate(([id, s]) => {
      let e = document.getElementById('tc-note')
      if (!e) {
        e = document.createElement('div'); e.id = 'tc-note'
        e.style.cssText = 'position:fixed;left:16px;bottom:44px;max-width:760px;z-index:99999;pointer-events:none;background:#111827;color:#fff;font:600 15px/1.5 system-ui;padding:8px 14px;border-radius:8px'
        document.body.append(e)
      }
      e.textContent = `${id} · ${s}`
    }, [this.id, text]).catch(() => {})
  }
  async open(path) { const r = await this.page.goto(path); if (this.text) await this.say(this.text); return r }
  async api(method, path, opt = {}) { return this.page.request.fetch(path, { method, ...opt }) }
  async reset() { expect((await this.api('POST', '/api/test/reset', { headers: KEY })).status()).toBe(200) }
  async dispatcher(paused) { expect((await this.api('POST', '/api/test/dispatcher', { headers: KEY, data: { paused } })).status()).toBe(200) }
  async login(user, pass = 'Hw-test-pass') {
    await this.page.context().clearCookies()
    await this.open('/login')
    await this.t('login-username').fill(user)
    await this.t('login-password').fill(pass)
    await this.t('login-submit').click()
    if (pass === 'Hw-test-pass') await this.page.waitForURL((u) => !u.pathname.startsWith('/login'))
    if (this.text) await this.say(this.text)
  }
  /** ส่งผ่านหน้าเว็บ คืน { ok, error } */
  async submit(files, { urgent = false } = {}) {
    await this.open('/submit')
    await this.t('submit-files').setInputFiles(files)
    if (urgent) await this.t('submit-urgent').check()
    const sent = this.page.waitForResponse((r) => r.url().endsWith('/api/submit')).catch(() => null)
    await this.t('submit-send').click()
    const r = await Promise.race([sent, this.t('submit-error').waitFor().then(() => null).catch(() => null)])
    if (r?.status() === 201) return { ok: true, error: '' }
    await expect(this.t('submit-error')).not.toBeEmpty()
    return { ok: false, error: await this.t('submit-error').innerText() }
  }
  /** ส่งผ่าน API ด้วยเซสชันของหน้า ใช้เตรียมข้อมูลจำนวนมากหรือดูรหัส HTTP · items = ชื่อ · [ชื่อ, ความสูง] · { name, text } · { name, size } */
  async post(items, { urgent = false } = {}) {
    return this.page.evaluate(async ([items, urgent, b64]) => {
      const fd = new FormData()
      for (const it of items) {
        if (it.text !== undefined) { fd.append('files', new Blob([it.text]), it.name); continue }
        if (it.size) { const j = Uint8Array.from(atob(b64[640]), (c) => c.charCodeAt(0)); fd.append('files', new Blob([j, new Uint8Array(it.size - j.length)]), it.name); continue }
        const [name, h] = Array.isArray(it) ? it : [it, 640]
        fd.append('files', new Blob([Uint8Array.from(atob(b64[h]), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }), `${name}.jpg`)
      }
      fd.append('urgent', String(urgent))
      const r = await fetch('/api/submit', { method: 'POST', body: fd })
      return { status: r.status, retryAfter: r.headers.get('retry-after'), error: (await r.json()).error ?? '' }
    }, [items, urgent, b64])
  }
/** เตรียม n รายการ ครั้งละไม่เกิน 30 · คิวเต็ม (429) ให้รอคิวระบายแล้วส่งใหม่ ใช้เมื่อข้อมูลเกิน 200 รายการ */
  async fill(n, base = T.ok, tag = 'f') {
    for (let i = 0; i < n; i += 30) {
      const names = many(Math.min(30, n - i), `${tag}${i}_`, base)
      await expect.poll(async () => (await this.post(names)).status, { timeout: 40_000, intervals: [500] }).toBe(201)
    }
  }
  async items() { return (await (await this.api('GET', '/api/results')).json()).items }
  async rows() { return this.t('result-row').evaluateAll((a) => a.map((e) => ({ ...e.dataset }))) }
  /** เปิด /results แล้วรอจนครบ n แถวและทุกแถวได้สถานะสุดท้าย โดยไม่โหลดหน้าใหม่ */
  async results(n, { final = true, timeout = 60_000 } = {}) {
    await this.open('/results')
    await expect.poll(async () => {
      const r = await this.rows()
      return r.length === n && (!final || r.every((x) => FINAL.includes(x.status)))
    }, { timeout, message: `ต้องมี ${n} แถวที่ได้สถานะสุดท้าย` }).toBe(true)
    return this.rows()
  }
  async report() {
    await this.open('/report')
    await expect(this.t('report-row')).toHaveCount(2)
    return Object.fromEntries((await this.t('report-row').evaluateAll((a) => a.map((e) => ({ ...e.dataset })))).map((r) => [r.unit, r]))
  }
  async upstreams() { return this.t('upstream-row').evaluateAll((a) => a.map((e) => ({ ...e.dataset }))) }
  async override(row, status, reason) {
    await row.getByTestId('override-open').click()
    await this.t('override-status').selectOption(status)
    await this.t('override-reason').fill(reason)
    await this.t('override-submit').click()
  }
}

/** tc('TC-…', async (app) => …) · ชื่อและผลที่คาดมาจาก cases.mjs */
export function tc(id, fn, { timeout } = {}) {
  base(id, async ({ page }) => {
    if (timeout) base.setTimeout(timeout)
    const app = new App(page, id)
    await app.reset()
    await fn(app)
    await page.waitForTimeout(1200) // ให้วิดีโอเห็นผลสุดท้าย
  })
}
