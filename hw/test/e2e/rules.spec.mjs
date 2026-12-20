import { T, expect, img, tc } from './helpers.mjs'

// Test Case ขั้นต่ำของไฟล์โจทย์ หัวข้อ 9 และข้อที่เพิ่มจาก PLAN-REVIEW.md · ส่งผ่านหน้าเว็บด้วยไฟล์จริง
for (const [id, name, h, want, answer] of [...T.fixtures, ...T.extra]) tc(id, async (a) => {
  await a.login('staff1'); await a.say(`${name}.jpg (${String(h).startsWith('w') ? `${h.slice(1)} × 640` : `640 × ${h}`}) → ${want}`)
  expect(await a.submit([img(name, { h })])).toEqual({ ok: true, error: '' })
  const [row] = await a.results(1); expect(row).toMatchObject({ item: `${name}.jpg`, status: want, originalStatus: want })
  if (answer) expect((await a.items())[0].answer).toMatchObject(answer)
})
