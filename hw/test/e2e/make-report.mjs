// TEST-REPORT.md จากผลรันจริง (.out-results.json) · ประวัติและข้อบกพร่องอยู่ใน defects.json
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { CASES } from './cases.mjs'
import { T } from './track.mjs'

const json = JSON.parse(readFileSync('./.out-results.json', 'utf8')); const res = new Map()
const walk = (s) => { for (const p of s.specs ?? []) res.set(p.title, p.tests[0].results.at(-1)); (s.suites ?? []).forEach(walk) }
json.suites.forEach(walk)
const d = JSON.parse(readFileSync('./defects.json', 'utf8'))
const rows = CASES.map(([id, title, req]) => {
  const r = res.get(id); const gif = `../evidence/gif/${id}.gif`; const size = existsSync(`../${gif}`) ? statSync(`../${gif}`).size : 0
  return { id, title, rule: /\b[GR]\d/.test(req), ok: r?.status === 'passed', ran: !!r, sec: r ? (r.duration / 1000).toFixed(1) : '—', gif, size }
})
const n = rows.length, pass = rows.filter((r) => r.ok).length, rules = rows.filter((r) => r.rule), rp = rules.filter((r) => r.ok).length
const open = d.defects.filter((x) => x.severity === 'สูง' && x.state !== 'แก้แล้ว').length; const pct = (a, b) => `${((a / b) * 100).toFixed(1)}%`
const big = rows.filter((r) => r.size > 3e6 || !r.size); if (big.length) console.log('GIF ขาดหรือเกิน 3 MB:', big.map((b) => b.id).join(' '))
const mark = (c) => (c ? 'ผ่าน' : '**ไม่ผ่าน**')
writeFileSync('../TEST-REPORT.md', `# Test Report · ${T.name}

รอบสุดท้าย: ${json.stats.startTime} (UTC) · ${(json.stats.duration / 60000).toFixed(1)} นาที · commit ที่ทดสอบ \`${d.commit}\` · เว็บโหมดจำลอง \`BUG_MODE=0\` · Playwright ${json.config.version} บน Google Chrome · แผน [TEST-PLAN.md](TEST-PLAN.md)

## สรุป

**ผ่าน ${pass} จาก ${n} ข้อ** · ไม่ผ่าน ${n - pass} · ไม่ได้รัน ${rows.filter((r) => !r.ran).length}

| Exit Criteria | เกณฑ์ | ผล | |
|---|---|---|---|
| Test Case ที่รันแล้ว | 100% | ${pct(rows.filter((r) => r.ran).length, n)} | ${mark(rows.every((r) => r.ran))} |
| Test Case ของกติกา G และ R | 100% | ${rp}/${rules.length} (${pct(rp, rules.length)}) | ${mark(rp === rules.length)} |
| Test Case ทั้งหมด | ≥ 98% | ${pct(pass, n)} | ${mark(pass / n >= 0.98)} |
| ข้อบกพร่องระดับสูงที่ยังเปิดอยู่ | 0 | ${open} | ${mark(open === 0)} |
| บั๊กที่ฝังไว้ที่จับได้ | 3 จาก 3 | ${d.bughunt} | ${mark(d.bughunt === '3 จาก 3')} |

## ข้อที่ไม่ผ่านระหว่างทาง

ทุกข้อจัดสาเหตุเป็น เว็บผิด / แผนผิด / สคริปต์ผิด แล้วแก้และรันใหม่

| # | พบโดย | อาการ | สาเหตุ | ความรุนแรง | การแก้ | สถานะ |
|---|---|---|---|---|---|---|
${d.defects.map((x, i) => `| ${i + 1} | ${x.by} | ${x.what} | **${x.cause}** | ${x.severity} | ${x.fix} | ${x.state} |`).join('\n')}

## ผลรายข้อ

| Test Case | เรื่อง | ผล | วินาที | GIF |
|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.title} | ${r.ran ? mark(r.ok) : 'ไม่ได้รัน'} | ${r.sec} | [${r.id}.gif](${r.gif}) |`).join('\n')}

GIF ที่ยาวเกิน 20 วินาทีเร่งความเร็วทั้งคลิปให้ไม่เกินเพดานของโจทย์ · คอลัมน์วินาทีเป็นเวลาจริงของการทดสอบ
`)
console.log(`TEST-REPORT.md · ผ่าน ${pass}/${n}`)
