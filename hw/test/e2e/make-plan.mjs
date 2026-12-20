import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { CASES } from './cases.mjs'
import { T } from './track.mjs'

const listed = [...execFileSync('npx', ['playwright', 'test', '--list'], { encoding: 'utf8' }).matchAll(/› (TC-[\w-]+)/g)].map((m) => m[1]).sort()
const ids = CASES.map((c) => c[0]).sort()
if (JSON.stringify(listed) !== JSON.stringify(ids)) throw new Error(`แผนกับสคริปต์ไม่ตรงกัน: ${ids.filter((i) => !listed.includes(i))} / ${listed.filter((i) => !ids.includes(i))}`)
const req = readFileSync('../../docs/REQUIREMENTS.md', 'utf8')
const need = [...req.matchAll(/^\| (FR-\d\d|G\d+|R\d) \| ([^|]+)/gm)].map((m) => [m[1], m[2].trim()])
const trace = need.map(([r, d]) => [r, d, CASES.filter((c) => c[2].split(' ').includes(r)).map((c) => c[0])])
const missing = trace.filter((t) => !t[2].length); if (missing.length) throw new Error('ไม่มี Test Case: ' + missing.map((m) => m[0]))
const t = (h, rows) => `| ${h.join(' | ')} |\n|${'---|'.repeat(h.length)}\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`
writeFileSync('../TEST-PLAN.md', `# Test Plan · ${T.name}

ผู้เขียน: Claude Code (Claude Opus 5.5) · ผู้ตรวจไขว้: Codex \`cyolo1\` ([PLAN-REVIEW.md](PLAN-REVIEW.md)) · ป้ายเครื่อง \`${T.tag}\`

## 1. ขอบเขต

- **ทดสอบ:** เว็บโหมดจำลองทั้งระบบ (เว็บ · PostgreSQL · Dispatcher · NGINX · mock 2 ตัว) ผ่านเบราว์เซอร์จริงด้วย Playwright
- **ไม่ทดสอบที่นี่:** ความแม่นของโมเดล ความจุ และ Failover บน GPU (อยู่ใน \`results/train/COMPARE.md\` และ \`results/serving/SERVING.md\`)

## 2. วิธีทดสอบ

- ทุกข้อเริ่มด้วย \`POST /api/test/reset\` และรันทีละข้อ เพราะใช้ฐานข้อมูลเดียวกัน
- ข้อที่ตรวจกติกา R1–R4 ส่งผ่านหน้าเว็บจริง · ข้อที่ต้องเตรียมข้อมูลมากส่งผ่าน API ด้วยเซสชันของผู้ใช้คนนั้น
- ข้อมูลทดสอบอยู่ใน [docs/TEST-DATA.md](../docs/TEST-DATA.md) · ทุกข้อมีวิดีโอแปลงเป็น GIF ใน \`evidence/gif/\`
- ชุดที่ต้องมีมากกว่า 30 รายการแบ่งส่งครั้งละไม่เกิน 30 · ข้อของ G4 และ G6 หยุด Dispatcher ก่อนส่ง · ข้อที่เกิน 200 รายการรอให้คิวว่างก่อนส่งต่อ
- คำสั่งรัน: เปิดเว็บโหมดจำลอง แล้ว \`cd hw/test/e2e && npm ci && npx playwright install chromium && npx playwright test\` (ตั้ง \`workers: 1\` ใน config) · \`node make-gifs.mjs\`
- คำในชื่อไฟล์ที่ mock รองรับเพิ่มเพื่อการทดสอบ: \`slow1\` = ครั้งแรกตอบช้า 70 วินาที${T.name === 'InvoiceFlow' ? ' · \`badjson\` = คำตอบไม่เป็น JSON' : ''}
- ข้อที่ไม่ผ่านจัดเป็น **เว็บผิด** · **แผนผิด** · **สคริปต์ผิด** แล้วแก้และรันใหม่ทั้งชุด

## 3. Exit Criteria

| # | เงื่อนไข | เกณฑ์ |
|---|---|---|
| 1 | Test Case ที่รันแล้ว | 100% ของ ${CASES.length} ข้อ |
| 2 | Test Case ของกติกา G1–G12 และ R1–R4 ที่ผ่าน | 100% |
| 3 | Test Case ทั้งหมดที่ผ่าน | ≥ 98% |
| 4 | ข้อบกพร่องระดับสูงที่ยังเปิดอยู่ | 0 ข้อ |
| 5 | บั๊กที่ฝังไว้ใน \`BUG_MODE=1\` ที่จับได้ | 3 จาก 3 |

**ความรุนแรง:** สูง = กติกา G หรือ R ผิด ข้อมูลหาย หรือเห็นข้อมูลที่ไม่มีสิทธิ์ · กลาง = ใช้งานได้แต่ต้องทำซ้ำหรือสับสน · ต่ำ = การแสดงผล
**การนับ:** เกณฑ์ 1–4 ใช้ผลของ \`BUG_MODE=0\` รอบสุดท้ายเท่านั้น · เกณฑ์ 5 ใช้รอบ \`BUG_MODE=1\` แยกกัน และนับตามกติกาที่ผิด ไม่นับตามจำนวน Test Case ที่ล้ม · ทะเบียนข้อบกพร่องอยู่ใน TEST-REPORT.md

## 4. Test Case (${CASES.length} ข้อ)

${t(['รหัส', 'เรื่อง', 'Requirement', 'ขั้นตอน', 'ผลที่คาด'], CASES.map((c) => [c[0], c[1], c[2].replaceAll(' ', ' · '), c[3], c[4]]))}
## 5. Traceability: Requirement → Test Case

${t(['Requirement', 'เรื่อง', 'Test Case'], trace.map(([r, d, c]) => [r, d, c.join(' · ')]))}
## 6. ความเสี่ยงที่ยอมรับ

- การข้ามวันทดสอบโดยปรับเวลาส่งในฐานข้อมูล ไม่ได้ปรับนาฬิกาของเซิร์ฟเวอร์
`)
console.log(`TEST-PLAN.md · ${CASES.length} ข้อ · ${need.length} Requirement`)
