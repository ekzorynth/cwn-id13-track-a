import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FINAL, T, expect, img, many, tc } from './helpers.mjs'

const APP = fileURLToPath(new URL('../../app', import.meta.url))
const compose = (cmd) => execSync(`docker compose ${cmd}`, { cwd: APP, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const MB5 = 5 * 1024 * 1024
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())

tc('TC-AUTH-1', async (a) => {
  for (const [u, home] of [['staff1', '/submit'], ['staff2', '/submit'], ['reviewer1', '/results'], ['admin1', '/telemetry']]) {
    await a.say(`${u} ต้องไปที่ ${home}`); await a.login(u)
    expect(new URL(a.page.url()).pathname).toBe(home)
  }
})
tc('TC-AUTH-2', async (a) => {
  await a.say('รหัสผ่านผิดต้องเข้าไม่ได้'); const r = a.page.waitForResponse((x) => x.url().endsWith('/api/auth/login')); await a.login('staff1', 'wrong-pass')
  expect((await r).status()).toBe(401); await expect(a.t('login-error')).not.toBeEmpty(); expect((await a.api('GET', '/api/results')).status()).toBe(401)
})
tc('TC-AUTH-3', async (a) => {
  await a.login('staff1'); await a.post([T.ok]); await a.results(1); await a.say('ออกจากระบบแล้วเซสชันเดิมต้องใช้ไม่ได้')
  await a.page.getByRole('button', { name: 'ออกจากระบบ' }).click(); await a.page.waitForURL(/login/); expect((await a.api('GET', '/api/results')).status()).toBe(401)
  await a.open('/results'); expect(new URL(a.page.url()).pathname).toBe('/login')
})
async function accept(a, files, label, opt) {
  const had = new Set((await a.items()).map((i) => i.id))
  await a.say(`${label} → ต้องรับ`); const r = await a.submit(files, opt); expect(r, label).toEqual({ ok: true, error: '' })
  expect((await a.items()).filter((i) => !had.has(i.id)).map((i) => i.name).sort(), 'ต้องบันทึกครบทุกไฟล์').toEqual(files.map((f) => f.name).sort())
}
/** ต้องถูกปฏิเสธและไม่มีรายการใดถูกบันทึก */
async function unchanged(a, fn) { const ids = async () => (await a.items()).map((i) => i.id); const before = await ids(); const r = await fn(); expect(await ids(), 'ห้ามบันทึกรายการใด').toEqual(before); return r }
async function reject(a, files, label, opt) {
  await a.say(`${label} → ต้องปฏิเสธทั้งชุด`); expect((await unchanged(a, () => a.submit(files, opt))).ok, label).toBe(false)
}
/** ยิง API ตรงข้ามการตรวจของหน้าเว็บ */
async function rejectApi(a, items, label, opt, status = 400) {
  await a.say(`API: ${label} → ${status}`); const r = await unchanged(a, () => a.post(items, opt)); expect(r.status, label).toBe(status); expect(r.error).not.toBe(''); return r
}
const imgs = (n) => many(n).map((x) => img(x))

tc('TC-G1-1', async (a) => { await a.login('staff1'); await reject(a, [], '0 ภาพ'); await rejectApi(a, [], '0 ภาพ') })
tc('TC-G1-2', async (a) => { await a.login('staff1'); await accept(a, imgs(1), '1 ภาพ'); await accept(a, imgs(2), '2 ภาพ') })
tc('TC-G1-3', async (a) => { await a.login('staff1'); await accept(a, imgs(29), '29 ภาพ'); await accept(a, imgs(30), '30 ภาพ') })
tc('TC-G1-4', async (a) => { await a.login('staff1'); await reject(a, imgs(31), '31 ภาพ'); await rejectApi(a, many(31), '31 ภาพ') })
tc('TC-G2-1', async (a) => {
  await a.login('staff1')
  await accept(a, [img(T.ok, { size: MB5 - 1 })], '5,242,879 ไบต์'); await accept(a, [img(T.ok, { size: MB5 })], '5,242,880 ไบต์')
})
tc('TC-G2-2', async (a) => {
  await a.login('staff1'); await reject(a, [img(T.ok), img(`${T.ok}_big`, { size: MB5 + 1 })], '5,242,881 ไบต์ ปนกับภาพปกติ'); await rejectApi(a, [T.ok, { name: 'big.jpg', size: MB5 + 1 }], '5,242,881 ไบต์')
})
tc('TC-G2-3', async (a) => {
  await a.login('staff1')
  const bad = (name, mimeType, text) => ({ name, mimeType, buffer: Buffer.from(text) })
  await reject(a, [img(T.ok), bad('note.jpg', 'image/jpeg', 'hello')], 'ไฟล์ข้อความเปลี่ยนนามสกุลเป็น .jpg')
  await reject(a, [img(T.ok), bad('doc.pdf', 'application/pdf', '%PDF-1.4')], 'ไฟล์ PDF')
  await rejectApi(a, [T.ok, { name: 'note.jpg', text: 'hello' }], 'ไฟล์ข้อความชื่อ .jpg'); await rejectApi(a, [T.ok, { name: 'empty.jpg', text: '' }], 'ไฟล์ 0 ไบต์')
})
tc('TC-G2-4', async (a) => {
  await a.login('staff1'); await accept(a, [img(T.ok, { h: 'png' }), img(`${T.ok}_j`)], 'PNG ปนกับ JPG'); await accept(a, [img(`${T.ok}_5mb`, { h: 'png', size: MB5 })], 'PNG 5,242,880 ไบต์')
  expect((await a.results(3)).every((r) => r.status === 'OK')).toBe(true)
})
tc('TC-G3-1', async (a) => {
  await a.login('staff1'); await accept(a, imgs(4), 'ด่วน 4 ภาพ', { urgent: true }); await accept(a, imgs(5), 'ด่วน 5 ภาพ', { urgent: true })
  expect((await a.results(9)).every((r) => r.urgent === 'true')).toBe(true)
})
tc('TC-G3-2', async (a) => { await a.login('staff1'); await reject(a, imgs(6), 'ด่วน 6 ภาพ', { urgent: true }); await rejectApi(a, many(6), 'ด่วน 6 ภาพ', { urgent: true }) })
const sequence = (rows) => [...rows].sort((x, y) => x.seq - y.seq).map((r) => (r.urgent === 'true' ? 'U' : 'N')).join('')
tc('TC-G4-1', async (a) => {
  await a.login('staff1'); await a.dispatcher(true); await a.say('หยุด Dispatcher · ปกติ 5 + 5 · ด่วน 5 + 5')
  for (const [tag, urgent] of [['n', false], ['u', true], ['m', false], ['w', true]]) expect((await a.post(many(5, tag), { urgent })).status).toBe(201)
  expect((await a.results(20, { final: false })).every((r) => r.status === 'QUEUED' && r.seq === '')).toBe(true)
  await a.dispatcher(false); const rows = [...(await a.results(20))].sort((x, y) => x.seq - y.seq)
  await a.say(`ลำดับการหยิบ ${sequence(rows)}`); expect(sequence(rows)).toBe('UUUUNUUUUNUUNNNNNNNN')
  expect(rows.map((r) => +r.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  const names = (u) => rows.filter((r) => (r.urgent === 'true') === u).map((r) => r.item); const jpg = (l) => l.map((n) => `${n}.jpg`)
  expect(names(true), 'ด่วนเรียงตามเวลาที่รับ').toEqual(jpg([...many(5, 'u'), ...many(5, 'w')])); expect(names(false), 'ปกติเรียงตามเวลาที่รับ').toEqual(jpg([...many(5, 'n'), ...many(5, 'm')]))
})
tc('TC-G4-2', async (a) => {
  await a.login('staff1'); await a.dispatcher(true); await a.say('มีแต่งานด่วน 10 รายการ ไม่มีงานปกติรอ')
  await a.post(many(5, 'u'), { urgent: true }); await a.post(many(5, 'w'), { urgent: true }); await a.dispatcher(false)
  const rows = [...(await a.results(10))].sort((x, y) => x.seq - y.seq)
  expect(rows.map((r) => r.item)).toEqual([...many(5, 'u'), ...many(5, 'w')].map((n) => `${n}.jpg`))
})
const nginxLog = () => readFileSync(`${APP}/logs/nginx_access.log`, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split('|'))
/** รหัส HTTP ที่ NGINX เห็นจริงของรายการเดียว ยืนยันว่าไม่มีครั้งที่ 4 */
async function calls(a, name) { const n = nginxLog().length; await a.post([name]); const [row] = await a.results(1); await a.page.waitForTimeout(2500); return [row, nginxLog().slice(n).map((l) => l[5])] }
tc('TC-G5-1', async (a) => {
  await a.login('staff1'); await a.say('ล้มเหลว 2 ครั้ง ครั้งที่ 3 สำเร็จ'); const [row, st] = await calls(a, `${T.ok}_fail2`)
  await a.say(`NGINX เห็น ${st.join(' → ')}`); expect(row).toMatchObject({ status: 'OK', attempts: '3' }); expect(st).toEqual(['500', '500', '200'])
})
tc('TC-G5-2', async (a) => {
  await a.login('staff1'); await a.say('ล้มเหลวทุกครั้ง → ERROR หลังครบ 3 ครั้ง รายการอื่นไม่กระทบ'); await a.post([`${T.ok}_poison`, `${T.ok}_a`, `${T.warn}_a`])
  const by = Object.fromEntries((await a.results(3)).map((r) => [r.item, r]))
  expect(by[`${T.ok}_poison.jpg`]).toMatchObject({ status: 'ERROR', attempts: '3' })
  expect(by[`${T.ok}_a.jpg`]).toMatchObject({ status: 'OK', attempts: '1' })
  expect(by[`${T.warn}_a.jpg`]).toMatchObject({ status: 'WARN', attempts: '1' })
})
tc('TC-G5-3', async (a) => {
  await a.login('staff1'); const name = `${T.ok}_poison`; const [, st] = await calls(a, name); await a.say(`ERROR หลังส่งจริง ${st.length} ครั้ง แล้วส่งไฟล์ชื่อเดิมใหม่`); expect(st).toEqual(['500', '500', '500'])
  expect((await a.post([name])).status).toBe(201); const rows = await a.results(2)
  expect(rows[0].id).not.toBe(rows[1].id); expect(rows.map((r) => [r.item, r.status, r.attempts])).toEqual(Array(2).fill([`${name}.jpg`, 'ERROR', '3']))
})
tc('TC-G5-4', async (a) => {
  await a.login('staff1'); await a.say('ครั้งแรกไม่ตอบใน 60 วินาที ต้องตัดแล้วลองใหม่'); const t = Date.now(); await a.post([`${T.ok}_slow1`]); const [row] = await a.results(1, { timeout: 80_000 }); const s = (Date.now() - t) / 1000
  await a.say(`ได้ผลหลัง ${s.toFixed(1)} วินาที ในครั้งที่ ${row.attempts}`); expect(row).toMatchObject({ status: 'OK', attempts: '2' }); expect(s).toBeGreaterThanOrEqual(59); expect(s).toBeLessThan(66)
}, { timeout: 110_000 })
async function pending(a, n) { await a.login('staff1'); await a.dispatcher(true); await a.fill(n) }
tc('TC-G6-1', async (a) => {
  await pending(a, 199); await accept(a, imgs(1), 'ค้าง 199 ส่งเพิ่ม 1 (รวม 200)')
  await a.login('admin1'); await expect(a.t('telemetry-pending')).toContainText('200')
})
tc('TC-G6-2', async (a) => { await pending(a, 200); await reject(a, imgs(1), 'ค้าง 200 ส่งเพิ่ม 1 (รวม 201)'); expect((await rejectApi(a, many(1), 'รวม 201', {}, 429)).retryAfter).toBe('60') })
tc('TC-G6-3', async (a) => {
  await pending(a, 192); for (const [n, want] of [[9, '60'], [16, '60'], [17, '120']]) expect((await rejectApi(a, many(n), `ค้าง 192 ส่ง ${n}`, {}, 429)).retryAfter, `192 + ${n}`).toBe(want)
  await a.fill(7, T.ok, 'g'); expect((await rejectApi(a, many(2), 'ค้าง 199 ส่ง 2', {}, 429)).retryAfter).toBe('60')
  await a.fill(1, T.ok, 'h'); const got = []; for (const n of [8, 9, 30]) got.push((await rejectApi(a, many(n), `ค้าง 200 ส่ง ${n}`, {}, 429)).retryAfter)
  await a.say(`ค้าง 200 ส่ง 8 · 9 · 30 → Retry-After ${got.join(' · ')}`); expect(got).toEqual(['60', '120', '240'])
})
tc('TC-G6-4', async (a) => {
  await pending(a, 195); await accept(a, imgs(5), 'ค้างปกติ 195 ส่งด่วน 5 ภาพ', { urgent: true }); await accept(a, many(5, 'k').map((n) => img(n)), 'ส่งปกติอีก 5 (ปกติรวม 200 ด่วนไม่ถูกนับ)')
  expect((await a.post(many(5, 'z'), { urgent: true })).status, 'คิวเต็มแล้วชุดด่วนยังรับ').toBe(201); await a.login('admin1'); await expect(a.t('telemetry-pending')).toContainText('200')
})
tc('TC-G6-5', async (a) => {
  await a.login('staff1'); await a.say('นับ PROCESSING และรวมทั้ง 2 หน่วยงาน'); await a.post(many(8, 'slow1_')); await expect.poll(async () => (await a.items()).filter((i) => i.status === 'PROCESSING').length).toBe(8)
  await a.dispatcher(true); await a.fill(92); await a.login('staff2'); await a.fill(100); expect((await rejectApi(a, many(1), 'U2 ส่งเพิ่ม 1', {}, 429)).retryAfter).toBe('60')
  await a.login('staff1'); await rejectApi(a, many(1), 'U1 ส่งเพิ่ม 1', {}, 429); await a.login('admin1'); await expect(a.t('telemetry-pending')).toContainText('200')
})
const overrideSetup = async (a) => { await a.login('staff1'); await a.post([T.warn]); await a.results(1); await a.login('reviewer1'); await a.results(1); return a.t('result-row').first() }
tc('TC-G8-1', async (a) => {
  const row = await overrideSetup(a); await a.say('เหตุผล 9 ตัวอักษร → ต้องปฏิเสธ'); await a.override(row, 'OK', `  ${'ก'.repeat(9)}  `)
  await expect(a.t('override-error')).not.toBeEmpty(); expect((await a.rows())[0].status).toBe('WARN')
  const id = (await a.items())[0].id; await a.say('API: 8 ตัวอักษรไทย + อีโมจิ 1 ตัว = 9 code point → 400')
  for (const reason of [' กกกกกกกกก ', `${'ก'.repeat(8)}😀`]) expect((await a.api('POST', `/api/results/${id}/override`, { data: { status: 'OK', reason } })).status()).toBe(400)
  expect((await a.items())[0]).toMatchObject({ status: 'WARN', history: [] })
})
for (const [id, n, s] of [['TC-G8-2', 10, 'ก่'.repeat(5)], ['TC-G8-3', 11, 'ก'.repeat(11)]]) tc(id, async (a) => {
  const row = await overrideSetup(a); await a.say(`เหตุผล ${n} ตัวอักษร → ต้องรับ`); expect([...s]).toHaveLength(n); await a.override(row, 'OK', `  ${s}  `)
  await expect(row).toHaveAttribute('data-status', 'OK'); await expect(row).toHaveAttribute('data-original-status', 'WARN')
})
tc('TC-G8-4', async (a) => {
  const row = await overrideSetup(a); await a.say('แก้ 2 ครั้ง สถานะเดิมต้องยังเป็น WARN'); await a.override(row, 'ALERT', 'แก้ครั้งที่หนึ่งเพื่อทดสอบ'); await expect(row).toHaveAttribute('data-status', 'ALERT')
  await a.override(row, 'OK', 'แก้ครั้งที่สองเพื่อทดสอบ'); await expect(row).toHaveAttribute('data-status', 'OK'); await expect(row).toHaveAttribute('data-original-status', 'WARN')
  const h = (await a.items())[0].history
  expect(h.map(({ at, ...x }) => x)).toEqual([{ from_status: 'WARN', to_status: 'ALERT', reason: 'แก้ครั้งที่หนึ่งเพื่อทดสอบ', by: 'reviewer1' }, { from_status: 'ALERT', to_status: 'OK', reason: 'แก้ครั้งที่สองเพื่อทดสอบ', by: 'reviewer1' }])
  expect(h.every((x) => Math.abs(Date.now() - Date.parse(x.at)) < 60_000)).toBe(true); await a.results(1); await expect(row).toContainText('reviewer1'); await expect(row).toContainText('แก้ครั้งที่สองเพื่อทดสอบ')
})
tc('TC-G8-5', async (a) => {
  await overrideSetup(a); const id = (await (await a.api('GET', '/api/results')).json()).items[0].id
  for (const u of ['staff1', 'admin1']) {
    await a.login(u); await a.say(`${u} แก้ผลไม่ได้`); if (u === 'staff1') { await a.results(1); await expect(a.t('override-open')).toHaveCount(0) }
    expect((await a.api('POST', `/api/results/${id}/override`, { data: { status: 'OK', reason: 'ทดสอบสิทธิ์การแก้ผล' } })).status()).toBe(403)
  }
})
async function rate(a, ok, warn) { await a.reset(); await a.login('staff1'); if (ok) await a.fill(ok); if (warn) await a.fill(warn, T.warn, 'w'); await a.results(ok + warn); await a.login('reviewer1'); return (await a.report()).U1 }
tc('TC-G9-1', async (a) => {
  for (const [ok, warn, want] of [[1, 26, '3.7'], [1, 15, '6.3'], [2, 1, '66.7']]) { await a.say(`OK ${ok} จาก ${ok + warn} → ${want}`); expect((await rate(a, ok, warn)).okRate).toBe(want) }
})
tc('TC-G9-2', async (a) => {
  await a.say('INVALID และ ERROR ไม่อยู่ในตัวหาร'); await a.login('staff1'); await a.post([T.ok, T.warn, T.invalid, `${T.ok}_poison`]); await a.results(4); await a.login('reviewer1')
  expect((await a.report()).U1).toMatchObject({ okRate: '50.0', total: '4', nOk: '1', nWarn: '1', nInvalid: '1', nError: '1' })
})
tc('TC-G9-3', async (a) => {
  await a.say('มีเฉพาะ INVALID และ ERROR → NA'); await a.login('staff1'); await a.post([T.invalid, `${T.ok}_poison`]); await a.results(2); await a.login('reviewer1')
  const r = await a.report(); expect(r.U1).toMatchObject({ okRate: 'NA', alert: 'none', total: '2' }); expect(r.U2.okRate).toBe('NA')
})
tc('TC-G9-4', async (a) => {
  const row = await overrideSetup(a); expect((await a.report()).U1.okRate).toBe('0.0'); await a.results(1); await a.say('แก้ WARN เป็น OK แล้วอัตราต้องเปลี่ยน')
  await a.override(row, 'OK', 'ตรวจภาพจริงแล้วปกติ'); await expect(row).toHaveAttribute('data-status', 'OK'); expect((await a.report()).U1.okRate).toBe('100.0')
})
const yesterday = () => new Date(Date.parse(today()) - 864e5).toISOString().slice(0, 10)
const unitRow = (a, u) => a.page.locator(`[data-testid=report-row][data-unit=${u}]`)
tc('TC-G9-5', async (a) => {
  await a.login('staff1'); await a.post([T.ok, T.warn]); await a.results(2); await a.say('งานที่ส่งก่อนเที่ยงคืนไทยแต่เสร็จหลังเที่ยงคืน ต้องอยู่วันที่ส่ง')
  compose(`exec -T db psql -q -U ${T.db} -d ${T.db} -c "UPDATE batches SET submitted_at = (date '${today()}' - interval '1 minute') AT TIME ZONE 'Asia/Bangkok'"`); await a.post([T.ok]); await a.results(3)
  await a.login('reviewer1'); await a.report(); await expect(a.t('report-date')).toHaveValue(today()); await expect(unitRow(a, 'U1')).toHaveAttribute('data-total', '1')
  await a.t('report-date').fill(yesterday()); await expect(unitRow(a, 'U1')).toHaveAttribute('data-total', '2'); await expect(unitRow(a, 'U1')).toHaveAttribute('data-ok-rate', '50.0'); await expect(unitRow(a, 'U2')).toHaveAttribute('data-total', '0')
})
tc('TC-G9-6', async (a) => {
  await a.login('staff1'); await a.post([T.ok, `${T.ok}_2`, T.warn]); await a.results(3); await a.login('staff2'); await a.post([T.ok, T.alert, T.alert, T.alert]); await a.results(4); await a.dispatcher(true); await a.post(many(6, 'wait'))
  await a.login('reviewer1'); await a.say('แยกยอด 2 หน่วยงาน และไม่นับงานที่ยังค้าง'); const r = await a.report()
  expect(r.U1).toMatchObject({ total: '3', nOk: '2', nWarn: '1', nAlert: '0', okRate: '66.7' }); expect(r.U2).toMatchObject({ total: '4', nOk: '1', nWarn: '0', nAlert: '3', okRate: '25.0', alert: 'red' })
})
T.red.forEach(([ok, warn, want, alert], i) => tc(`TC-G10-${i + 1}`, async (a) => {
  await a.say(`OK ${ok} จาก ${ok + warn} = ${want} → ${alert === 'red' ? 'แดง' : 'ไม่แดง'}`); expect(await rate(a, ok, warn)).toMatchObject({ okRate: want, alert })
}))
tc('TC-G11-1', async (a) => {
  await a.login('staff1'); await a.post([T.ok, `${T.ok}_2`, T.warn, T.alert, T.invalid, `${T.ok}_poison`]); await a.results(6); await a.login('staff2'); await a.post([T.warn, T.ok, T.ok]); await a.results(3); await a.login('reviewer1'); const r = await a.report()
  await a.say('ทุกแถวใน CSV ต้องตรงกับตาราง'); const [d] = await Promise.all([a.page.waitForEvent('download'), a.t('report-export-csv').click()])
  const csv = readFileSync(await d.path(), 'utf8').trim().split(/\r?\n/); await a.say(csv.slice(1).join('  |  '))
  expect(csv).toEqual(['date,unit,total,ok,warn,alert,invalid,error,ok_rate', ...['U1', 'U2'].map((u) => [today(), u, r[u].total, r[u].nOk, r[u].nWarn, r[u].nAlert, r[u].nInvalid, r[u].nError, r[u].okRate].join(','))])
  expect(csv[1]).toContain('U1,6,2,1,1,1,1,50.0'); expect(csv[2]).toContain('U2,3,2,1,0,0,0,66.7')
})
tc('TC-G12-1', async (a) => {
  await a.login('staff1'); await a.post([`${T.ok}_u1`]); await a.results(1); await a.login('staff2'); await a.results(0); await a.post([`${T.warn}_u2`]); await a.results(1)
  for (const [u, want] of [['staff1', ['U1']], ['staff2', ['U2']], ['reviewer1', ['U1', 'U2']]]) {
    await a.login(u); await a.say(`${u} ต้องเห็นเฉพาะ ${want.join(' และ ')}`); expect((await a.results(want.length)).map((r) => r.unit).sort()).toEqual(want); expect((await a.items()).map((i) => i.unit).sort()).toEqual(want)
  }
})
const LANDMARK = { '/submit': '[data-testid=submit-send]', '/results': 'main h1', '/report': '[data-testid=report-row]', '/telemetry': '[data-testid=telemetry-pending]' }
tc('TC-G12-2', async (a) => {
  const allow = { staff1: ['/submit', '/results'], reviewer1: ['/results', '/report'], admin1: ['/telemetry'] }
  for (const [u, ok] of Object.entries(allow)) for (const p of ['/submit', '/results', '/report', '/telemetry']) {
    if (p === '/submit') await a.login(u)
    const r = await a.open(p); const at = new URL(a.page.url()).pathname; const want = ok.includes(p)
    await a.say(`${u} เปิด ${p} → ${want ? 'อนุญาต' : 'ไม่อนุญาต'}`)
    if (want) { expect([r.status(), at], `${u} ${p}`).toEqual([200, p]); await expect(a.page.locator(LANDMARK[p]).first()).toBeVisible() } else expect(r.status() === 403 || at === '/login', `${u} ${p}`).toBe(true)
  }
})
tc('TC-G12-3', async (a) => {
  await a.login('staff1'); await a.post([T.warn]); await a.results(1); const id = (await a.items())[0].id; const table = { none: [401, 401, 401, 401, 401, 401], staff1: [200, 403, 403, 403, 403, 201], reviewer1: [200, 200, 200, 403, 400, 403], admin1: [403, 403, 403, 200, 403, 403] }
  for (const [u, want] of Object.entries(table)) {
    if (u === 'none') { await a.page.context().clearCookies(); await a.open('/login') } else await a.login(u)
    const got = []; for (const p of ['/api/results', '/api/report', '/api/report/csv', '/api/telemetry']) got.push((await a.api('GET', p)).status())
    got.push((await a.api('POST', `/api/results/${id}/override`, { data: { status: 'OK', reason: 'สั้น' } })).status()); got.push((await a.post([T.ok])).status)
    await a.say(`${u}: ${got.join(' ')}`); expect(got, u).toEqual(want)
  }
  await a.login('reviewer1'); await a.results(2); expect((await a.items()).find((i) => i.id === id).history).toEqual([])
})
tc('TC-RES-1', async (a) => {
  await a.login('staff1'); await a.say('ส่ง 300 รายการ ต้องเห็นครบในหน้าเดียว')
  for (let i = 0; i < 2; i++) { await a.fill(150, T.ok, `r${i}_`); await expect.poll(async () => (await (await a.api('GET', '/api/results')).json()).items.every((x) => x.status === 'OK'), { timeout: 40_000 }).toBe(true) }
  const rows = await a.results(300); expect(rows.slice(0, 150).every((r) => r.item.includes('_r1_')), 'ชุดหลังต้องอยู่บน').toBe(true); expect(rows.slice(150).every((r) => r.item.includes('_r0_'))).toBe(true)
})
tc('TC-RES-2', async (a) => {
  await a.login('staff1'); await a.dispatcher(true); await a.post([T.ok]); expect((await a.results(1, { final: false }))[0].status).toBe('QUEUED'); await a.say('สถานะต้องเปลี่ยนเองโดยไม่โหลดหน้าใหม่')
  await a.page.evaluate(() => { window.__same = true }); await a.dispatcher(false); await expect(a.t('result-row').first()).toHaveAttribute('data-status', 'OK'); expect(await a.page.evaluate(() => window.__same)).toBe(true)
})
tc('TC-SUB-1', async (a) => {
  await a.login('staff1'); await a.open('/submit'); await a.say('กดส่ง 2 ครั้งติดกัน ต้องได้ชุดเดียว'); await a.t('submit-files').setInputFiles(imgs(2)); await a.t('submit-send').dblclick(); await a.page.waitForTimeout(1000); await a.results(2)
})
tc('TC-SUB-2', async (a) => {
  await a.login('staff1'); await a.say('ชื่อไฟล์ภาษาไทยและมี <b> ต้องแสดงเป็นข้อความ'); await a.submit([img('ใบ ทดสอบ 1'), img('a<b>x')])
  expect((await a.results(2)).map((r) => r.item).sort()).toEqual(['a<b>x.jpg', 'ใบ ทดสอบ 1.jpg']); await expect(a.page.locator('[data-testid=result-row] b')).toHaveCount(0)
})
tc('TC-SYS-1', async (a) => {
  await a.open('/login'); const r = await a.api('GET', '/api/health'); await a.say(`/api/health → ${r.status()} ${await r.text()}`); expect(r.status()).toBe(200); expect(await r.json()).toEqual({ status: 'ok' })
})
tc('TC-SYS-2', async (a) => {
  const sha = execSync('git rev-parse HEAD', { cwd: APP, encoding: 'utf8' }).trim()
  const check = async () => {
    const s = await a.t('build-stamp').innerText(); expect(s).toContain(T.tag); expect(s).toContain('mock'); const utc = /\d{4}-\d\d-\d\dT[\d:.]+Z/.exec(s)?.[0]; expect(Math.abs(Date.now() - Date.parse(utc))).toBeLessThan(60_000)
    expect(sha.startsWith(/\b[0-9a-f]{7,12}\b/.exec(s.replace(T.tag, '').replace(utc, ''))?.[0] ?? 'ไม่มี commit'), s).toBe(true)
  }
  await a.open('/login'); await a.say('build-stamp ทุกหน้า: ป้าย · mock · commit · เวลา UTC'); await check()
  for (const [u, ps] of [['staff1', ['/submit']], ['reviewer1', ['/results', '/report']], ['admin1', ['/telemetry']]]) { await a.login(u); for (const p of ps) { await a.open(p); await check() } }
})
tc('TC-SYS-3', async (a) => {
  await a.login('staff1'); await a.post(many(3)); await a.results(3); const st = []
  for (const p of ['reset', 'dispatcher']) for (const headers of [{}, { 'X-Test-Key': 'x' }]) st.push((await a.api('POST', `/api/test/${p}`, { headers, data: { paused: true } })).status())
  await a.say(`ไม่มี key และ key ผิด → ${st.join(' ')}`); expect(st).toEqual([403, 403, 403, 403]); expect(await a.items()).toHaveLength(3)
  await a.dispatcher(true); await a.reset(); await a.say('reset ต้องล้างรายการ ตัวนับ และเปิด Dispatcher'); await a.results(0); await a.login('admin1'); await expect(a.t('telemetry-pending')).toContainText('0'); expect((await a.upstreams()).reduce((s, u) => s + +u.count, 0)).toBe(0)
  await a.login('staff1'); await a.post([T.ok]); expect((await a.results(1))[0]).toMatchObject({ status: 'OK', seq: '1' })
})
tc('TC-SYS-4', async (a) => {
  await a.open('/login'); await a.say('เปิดระบบใหม่จากฐานข้อมูลว่าง จับเวลาจน /api/health ตอบ 200'); compose('down -v'); compose('up -d --build'); const t = Date.now()
  await expect.poll(async () => a.api('GET', '/api/health').then((r) => r.status(), () => 0), { timeout: 600_000 }).toBe(200); const s = ((Date.now() - t) / 1000).toFixed(1)
  await a.login('staff1'); await a.say(`พร้อมใช้ใน ${s} วินาทีหลัง compose จบ (เกณฑ์ 600)`); await a.post([T.ok]); expect((await a.results(1))[0].status).toBe('OK')
}, { timeout: 900_000 })
tc('TC-LB-1', async (a) => {
  await a.login('staff1'); await a.say('ส่ง 30 รายการ ต้องเสร็จใน 60 วินาที และกระจายไป 2 upstream'); const t = Date.now(); expect((await a.post(many(30))).status).toBe(201); const rows = await a.results(30)
  expect(Date.now() - t).toBeLessThanOrEqual(60_000); expect(rows.every((r) => r.status === 'OK')).toBe(true); await a.login('admin1'); await expect(a.t('upstream-row')).toHaveCount(2); const up = await a.upstreams(); expect(up.every((u) => u.state === 'up')).toBe(true)
  const log = new Map(nginxLog().map((l) => [l[0], l])); expect(new Set(rows.map((r) => r.requestId)).size).toBe(30); const count = {}
  for (const r of rows) { const l = log.get(r.requestId); expect(l?.[2]).toBe(r.upstream); expect(l[8]).toBe(T.tag); count[l[2]] = (count[l[2]] ?? 0) + 1 }
  expect(Object.fromEntries(up.map((u) => [u.upstream, +u.count]))).toEqual(count); expect(Object.keys(count)).toHaveLength(2)
})
tc('TC-LB-2', async (a) => {
  try {
    await a.login('staff1'); await a.post(many(10, 'p')); await a.results(10); await a.say('หยุด mock-ai-1 แล้วส่ง 20 รายการ ต้องไม่มี ERROR'); compose('stop -t 1 mock-ai-1'); await a.page.waitForTimeout(10_000)
    await a.post(many(20, 'q')); const rows = await a.results(30); expect(rows.every((r) => r.status === 'OK')).toBe(true)
    await a.say('ตัวที่หยุดต้องขึ้น down ภายใน 30 วินาทีขณะที่อีกตัวยังตอบ'); await a.page.waitForTimeout(16_000); await a.post(many(1, 'r')); await a.login('admin1')
    await expect.poll(async () => (await a.upstreams()).map((u) => u.state).sort(), { timeout: 20_000 }).toEqual(['down', 'up'])
  } finally { compose('start mock-ai-1'); await a.page.waitForTimeout(3000) }
  await a.login('staff1'); await a.post(many(20, 's')); await a.login('admin1'); await a.say('เปิดกลับแล้วต้องมี 2 ตัวที่ up'); await expect.poll(async () => (await a.upstreams()).filter((u) => u.state === 'up').length).toBe(2)
}, { timeout: 120_000 })
tc('TC-LB-3', async (a) => {
  try {
    await a.login('staff1'); await a.say('หยุด mock ทั้ง 2 ตัว → ERROR หลังครบ 3 ครั้ง ไม่ค้าง'); compose('stop -t 1 mock-ai-0 mock-ai-1'); await a.post(many(3, 'x')); expect((await a.results(3)).every((r) => r.status === 'ERROR' && r.attempts === '3')).toBe(true)
  } finally { compose('start mock-ai-1 mock-ai-0'); await a.page.waitForTimeout(12_000) }
  await a.say('เปิดกลับแล้วส่งใหม่ ต้องได้ผลปกติ'); await a.post(many(4, 'y')); expect((await a.results(7)).slice(0, 4).every((r) => r.status === 'OK')).toBe(true)
})
tc('TC-SEC-1', async (a) => {
  await a.open('/login'); await a.say('เรียก NGINX โดยไม่มี API key และ key ผิด → 401')
  const js = `Promise.all([{}, {Authorization:'Bearer wrong'}].map(h => fetch('http://nginx:8080${T.endpoint}', {method:'POST', headers:h, body:'{}'}).then(r => r.status))).then(x => console.log(JSON.stringify(x)))`
  expect(JSON.parse(compose(`exec -T web node -e "${js}"`))).toEqual([401, 401])
})
