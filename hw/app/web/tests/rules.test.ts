// ครอบคลุมทุกแถวใน docs/TEST-DATA.md ที่ตรวจได้โดยไม่ใช้ฐานข้อมูล · รันด้วย `npm test`
// ไม่ตั้ง BUG_MODE ให้เอง: ชุดนี้ตัดสินตามกติกาที่ถูกต้องเสมอ ถ้ารันด้วย BUG_MODE=1 ต้องมีข้อที่ไม่ผ่าน
import assert from 'node:assert/strict'
import { afterEach, describe, it, mock } from 'node:test'
import { readImageInfo } from '../lib/image'
import {
  bangkokToday,
  buildRows,
  formatRate,
  isRed,
  isValidDate,
  okRateTenths,
  toCsv,
  type StatusCount,
} from '../lib/report'
import {
  admitNormal,
  checkBatch,
  checkReason,
  evaluateStatus,
  MAX_ATTEMPTS,
  MAX_FILE_BYTES,
  PENDING_LIMIT,
  pickUrgent,
  worst,
  type Answer,
  type FinalStatus,
  type Status,
} from '../lib/rules'

// ---------- ตัวช่วย ----------

function answerFromName(name: string): Answer {
  const m = /^c(\d+)_b(\d+)_t(\d+)/.exec(name)
  return m ? { car: +m[1], bus: +m[2], truck: +m[3] } : { car: 5, bus: 0, truck: 0 }
}

function jpeg(width: number, height: number, opts: { sof?: number; before?: Buffer[] } = {}): Buffer {
  const frame = Buffer.from([0xff, opts.sof ?? 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0])
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    ...(opts.before ?? []),
    frame,
    Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x00, 0xff, 0xd9]),
  ])
}

function segment(marker: number, data: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(data.length + 2, 2)
  return Buffer.concat([head, data])
}

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'latin1')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

const padTo = (buf: Buffer, size: number) => Buffer.concat([buf, Buffer.alloc(size - buf.length)])

// ---------- R1–R4 และ G7 ----------

describe('R1–R4 และ G7', () => {
  const cases: [string, string, number, number, Status][] = [
    ['TC-R1-1', 'c15_b0_t0.jpg', 640, 640, 'OK'],
    ['TC-R1-2', 'c16_b0_t0.jpg', 640, 640, 'WARN'],
    ['TC-R1-3', 'c17_b0_t0.jpg', 640, 640, 'WARN'],
    ['TC-R1-4', 'c30_b0_t0.jpg', 640, 640, 'WARN'],
    ['TC-R1-5', 'c31_b0_t0.jpg', 640, 640, 'ALERT'],
    ['TC-R1-6', 'c32_b0_t0.jpg', 640, 640, 'ALERT'],
    ['TC-R2-1', 'c7_b3_t0.jpg', 640, 640, 'OK'],
    ['TC-R2-2', 'c6_b4_t0.jpg', 640, 640, 'OK'],
    ['TC-R2-3', 'c5_b5_t0.jpg', 640, 640, 'WARN'],
    ['TC-R3-1', 'c9_b0_t7.jpg', 640, 640, 'WARN'],
    ['TC-R3-2', 'c8_b0_t8.jpg', 640, 640, 'ALERT'],
    ['TC-R3-3', 'c7_b0_t9.jpg', 640, 640, 'ALERT'],
    ['TC-R4-1', 'c5_b0_t0.jpg', 640, 319, 'INVALID'],
    ['TC-R4-2', 'c5_b0_t0.jpg', 640, 320, 'OK'],
    ['TC-R4-3', 'c5_b0_t0.jpg', 640, 321, 'OK'],
    ['TC-PRI-1', 'c2_b0_t8.jpg', 640, 319, 'INVALID'],
    ['TC-MOCK-1', 'photo.jpg', 640, 640, 'OK'],
  ]
  for (const [id, name, width, height, expected] of cases) {
    it(`${id} ${name} ${width}×${height} → ${expected}`, () => {
      const image = readImageInfo(jpeg(width, height))
      assert.ok(image)
      assert.equal(evaluateStatus(answerFromName(name), image), expected)
    })
  }

  it('ไม่มีรถเลย → OK', () => {
    assert.equal(evaluateStatus({ car: 0, bus: 0, truck: 0 }, { width: 640, height: 640 }), 'OK')
  })

  it('R4 ดูด้านสั้น ไม่ว่าภาพแนวตั้งหรือแนวนอน', () => {
    assert.equal(evaluateStatus({ car: 5, bus: 0, truck: 0 }, { width: 319, height: 640 }), 'INVALID')
  })

  it('G7 INVALID > ALERT > WARN > OK', () => {
    assert.equal(worst(['OK', 'WARN', 'ALERT', 'INVALID']), 'INVALID')
    assert.equal(worst(['WARN', 'ALERT', 'OK']), 'ALERT')
    assert.equal(worst(['OK', 'WARN']), 'WARN')
    assert.equal(worst(['OK']), 'OK')
    assert.equal(worst([]), 'OK')
  })
})

// ---------- กติกากลาง ----------

describe('G1 และ G3 ขนาดชุด', () => {
  const cases: [number, boolean, boolean][] = [
    [0, false, false], [1, false, true], [2, false, true],
    [29, false, true], [30, false, true], [31, false, false],
    [0, true, false], [1, true, true], [4, true, true], [5, true, true], [6, true, false], [31, true, false],
  ]
  for (const [count, urgent, accepted] of cases) {
    it(`${urgent ? 'ด่วน' : 'ปกติ'} ${count} ภาพ → ${accepted ? 'รับ' : 'ปฏิเสธ'}`, () => {
      const error = checkBatch(count, urgent)
      if (accepted) assert.equal(error, null)
      else assert.match(error ?? '', /[ก-๙]/)
    })
  }
})

describe('G2 ไฟล์ภาพ', () => {
  for (const [size, accepted] of [[5_242_879, true], [5_242_880, true], [5_242_881, false]] as const) {
    it(`JPG เติมท้ายเป็น ${size} ไบต์ → ${accepted ? 'รับ' : 'ปฏิเสธ'}`, () => {
      const file = padTo(jpeg(640, 480), size)
      assert.deepEqual(readImageInfo(file), { type: 'jpeg', width: 640, height: 480 })
      assert.equal(file.length <= MAX_FILE_BYTES, accepted)
    })
  }

  it('ไฟล์ข้อความเปลี่ยนนามสกุลเป็น .jpg → ไม่ใช่ภาพ', () => {
    assert.equal(readImageInfo(Buffer.from('นี่คือไฟล์ข้อความ ไม่ใช่ภาพ\n'.repeat(20))), null)
  })

  it('PNG และ PNG ที่เติมไบต์ท้ายไฟล์', () => {
    assert.deepEqual(readImageInfo(png(640, 319)), { type: 'png', width: 640, height: 319 })
    assert.deepEqual(readImageInfo(padTo(png(800, 600), 9000)), { type: 'png', width: 800, height: 600 })
  })

  it('JPG แบบ progressive และมี DHT นำหน้า อ่านกว้างกับสูงไม่สลับ', () => {
    const file = jpeg(1280, 720, { sof: 0xc2, before: [segment(0xc4, Buffer.alloc(20))] })
    assert.deepEqual(readImageInfo(file), { type: 'jpeg', width: 1280, height: 720 })
  })

  it('ไม่อ่านขนาดจากภาพย่อที่ฝังใน EXIF และข้ามไบต์เติมหน้า marker', () => {
    const file = jpeg(640, 480, { before: [segment(0xe1, jpeg(160, 120)), Buffer.from([0xff, 0xff])] })
    assert.deepEqual(readImageInfo(file), { type: 'jpeg', width: 640, height: 480 })
  })

  it('ไฟล์ว่าง ขาดกลางคัน หรือขนาด 0 → null โดยไม่ล้ม', () => {
    const j = jpeg(640, 480)
    const frameEnd = j.length - 13
    for (let n = 0; n < frameEnd; n++) assert.equal(readImageInfo(j.subarray(0, n)), null)
    const p = png(640, 480)
    for (let n = 0; n < 29; n++) assert.equal(readImageInfo(p.subarray(0, n)), null)
    assert.equal(readImageInfo(jpeg(0, 480)), null)
    assert.equal(readImageInfo(png(640, 0)), null)
  })
})

describe('G4 ลำดับ 4 : 1', () => {
  it('ด่วนติดกัน 3 → ด่วนต่อได้ · 4 → ต้องเป็นปกติ · 5 → เฉพาะเมื่อไม่มีปกติรอ', () => {
    assert.equal(pickUrgent({ urgentStreak: 3, hasUrgent: true, hasNormal: true }), true)
    assert.equal(pickUrgent({ urgentStreak: 4, hasUrgent: true, hasNormal: true }), false)
    assert.equal(pickUrgent({ urgentStreak: 5, hasUrgent: true, hasNormal: true }), false)
    assert.equal(pickUrgent({ urgentStreak: 4, hasUrgent: true, hasNormal: false }), true)
    assert.equal(pickUrgent({ urgentStreak: 5, hasUrgent: true, hasNormal: false }), true)
    assert.equal(pickUrgent({ urgentStreak: 0, hasUrgent: false, hasNormal: true }), false)
  })

  it('ปกติ 10 · ด่วน 5 · ด่วน 5 → ด่วน 4 ปกติ 1 ด่วน 4 ปกติ 1 ด่วน 2 ปกติ 8', () => {
    let urgent = 10
    let normal = 10
    let streak = 0
    let order = ''
    while (urgent + normal > 0) {
      if (pickUrgent({ urgentStreak: streak, hasUrgent: urgent > 0, hasNormal: normal > 0 })) {
        urgent--
        streak++
        order += 'U'
      } else {
        normal--
        streak = 0
        order += 'N'
      }
    }
    assert.equal(order, 'UUUUNUUUUNUUNNNNNNNN')
  })
})

describe('G5 ลองซ้ำ', () => {
  it('ส่งรวมไม่เกิน 3 ครั้ง', () => assert.equal(MAX_ATTEMPTS, 3))
})

describe('G6 เพดาน 200', () => {
  const cases: [number, number, number | null][] = [
    [0, 30, null],
    [169, 30, null], // รวม 199
    [199, 1, null], // รวม 200
    [200, 1, 60], // รวม 201
    [199, 2, 60],
    [200, 8, 60],
    [200, 9, 120],
    [200, 30, 240],
  ]
  for (const [pending, n, retryAfter] of cases) {
    it(`P ${pending} + ${n} → ${retryAfter === null ? 'รับ' : `429 Retry-After ${retryAfter}`}`, () => {
      assert.deepEqual(admitNormal(pending, n), retryAfter === null ? { ok: true } : { ok: false, retryAfter })
    })
  }
  it('เพดานคือ 200', () => assert.equal(PENDING_LIMIT, 200))
})

describe('G8 เหตุผล', () => {
  const nine = 'ที่นี่มีร' // 9 code point รวมสระและวรรณยุกต์
  const cases: [string, string, boolean][] = [
    ['ไทย 9 ตัว', nine, false],
    ['ไทย 10 ตัว', nine + 'ถ', true],
    ['ไทย 11 ตัว', nine + 'ถ้', true],
    ['10 ตัวมีช่องว่างหัวท้าย', `  ${nine}ถ \n`, true],
    ['9 ตัวมีช่องว่างหัวท้าย', `   ${nine}   `, false],
    ['อีโมจิ 9 ตัว', '🚗'.repeat(9), false],
    ['อีโมจิ 10 ตัว', '🚗'.repeat(10), true],
    ['ว่าง', '', false],
  ]
  it('ข้อมูลทดสอบยาว 9 code point จริง', () => assert.equal(Array.from(nine).length, 9))
  for (const [label, reason, accepted] of cases) {
    it(`${label} → ${accepted ? 'รับ' : 'ปฏิเสธ'}`, () => {
      const error = checkReason(reason)
      if (accepted) assert.equal(error, null)
      else assert.match(error ?? '', /[ก-๙]/)
    })
  }
})

// ---------- รายงาน ----------

describe('G9 และ G10 อัตราปกติและสีแดง', () => {
  const cases: [number, number, string, boolean][] = [
    [1, 27, '3.7', true],
    [1, 16, '6.3', true],
    [2, 3, '66.7', true],
    [51, 73, '69.9', true],
    [7, 10, '70.0', false],
    [47, 67, '70.1', false],
    [0, 5, '0.0', true],
    [5, 5, '100.0', false],
  ]
  for (const [ok, total, text, red] of cases) {
    it(`OK ${ok} จาก ${total} → ${text} ${red ? 'แดง' : 'ไม่แดง'}`, () => {
      const rest = total - ok
      const warn = Math.floor(rest / 2)
      const rate = okRateTenths(ok, warn, rest - warn)
      assert.equal(formatRate(rate), text)
      assert.equal(isRed(rate), red)
    })
  }

  it('ปัดก่อนแล้วจึงเทียบสี: 1399 จาก 2000 = 69.95 → 70.0 ไม่แดง', () => {
    const rate = okRateTenths(1399, 601, 0)
    assert.equal(formatRate(rate), '70.0')
    assert.equal(isRed(rate), false)
  })

  it('มีเฉพาะ INVALID และ ERROR → NA ไม่แดง', () => {
    const [u1] = buildRows('2026-12-20', [
      { unit: 'U1', status: 'INVALID', n: 2 },
      { unit: 'U1', status: 'ERROR', n: 1 },
    ])
    assert.deepEqual(
      [u1.total, u1.okRateTenths, u1.okRate, u1.red],
      [3, null, 'NA', false],
    )
  })
})

describe('G11 รายงานและ CSV', () => {
  const counts: StatusCount[] = (
    [['OK', 7], ['WARN', 2], ['ALERT', 1], ['INVALID', 4], ['ERROR', 3]] as [FinalStatus, number][]
  ).map(([status, n]) => ({ unit: 'U1', status, n }))

  it('มี U1 และ U2 เสมอ หัวคอลัมน์ตรงลำดับ ไม่มี BOM', () => {
    const rows = buildRows('2026-12-20', counts)
    assert.deepEqual(rows.map((r) => r.unit), ['U1', 'U2'])
    assert.equal(
      toCsv(rows),
      'date,unit,total,ok,warn,alert,invalid,error,ok_rate\n' +
        '2026-12-20,U1,17,7,2,1,4,3,70.0\n' +
        '2026-12-20,U2,0,0,0,0,0,0,NA\n',
    )
  })
})

describe('วันที่ของรายงาน', () => {
  afterEach(() => mock.timers.reset())

  for (const [now, expected] of [
    ['2026-12-20T16:59:59.999Z', '2026-12-20'],
    ['2026-12-20T17:00:00.000Z', '2026-12-21'],
  ]) {
    it(`${now} → ${expected} ตามเวลาไทย`, () => {
      mock.timers.enable({ apis: ['Date'], now: new Date(now) })
      assert.equal(bangkokToday(), expected)
    })
  }

  it('รับเฉพาะวันที่ที่มีจริง', () => {
    assert.equal(isValidDate('2028-02-29'), true)
    for (const bad of ['', '2026-02-29', '2026-13-01', '2026-1-1', '20/12/2026', '0000-01-01', "2026-12-20'"]) {
      assert.equal(isValidDate(bad), false, bad)
    }
  })
})

// ---------- BUG_MODE ----------

describe('BUG_MODE', () => {
  const original = process.env.BUG_MODE
  afterEach(() => {
    if (original === undefined) delete process.env.BUG_MODE
    else process.env.BUG_MODE = original
  })

  const withMode = <T>(mode: string, fn: () => T): T => {
    process.env.BUG_MODE = mode
    return fn()
  }

  it('อ่าน env ตอนเรียก และต่างจากปกติเฉพาะค่าขอบใน docs/BUGS-SECRET.md', () => {
    let differences = 0
    for (const short of [1, 319, 320, 321, 640]) {
      const image = { width: 640, height: short }
      for (let car = 0; car <= 33; car++) {
        for (let bus = 0; bus <= 16; bus++) {
          for (let truck = 0; truck <= 11; truck++) {
            const answer = { car, bus, truck }
            const good = withMode('0', () => evaluateStatus(answer, image))
            const bad = withMode('1', () => evaluateStatus(answer, image))
            if (good === bad) continue
            differences++
            const total = car + bus + truck
            const atEdge =
              short === 320 || truck === 8 || (total > 0 && (bus + truck) * 100 === 40 * total)
            assert.ok(atEdge, `${JSON.stringify(answer)} ด้านสั้น ${short}: ${good} → ${bad}`)
          }
        }
      }
    }
    assert.ok(differences > 0)
  })

  it('ค่าขอบทั้ง 3 ข้อให้ผลผิดตามที่กำหนด', () => {
    const run = (name: string, height: number) =>
      (['0', '1'] as const).map((m) =>
        withMode(m, () => evaluateStatus(answerFromName(name), { width: 640, height })),
      )
    assert.deepEqual(run('c6_b4_t0.jpg', 640), ['OK', 'WARN'])
    assert.deepEqual(run('c8_b0_t8.jpg', 640), ['ALERT', 'WARN'])
    assert.deepEqual(run('c5_b0_t0.jpg', 320), ['OK', 'INVALID'])
  })
})
