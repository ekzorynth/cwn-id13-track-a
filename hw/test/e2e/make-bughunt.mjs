// ผลรัน BUG_MODE=1 (.out-bug.json) → test/evidence/bughunt/results.json และภาพหน้าจอของข้อที่ล้ม
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { CASES } from './cases.mjs'

const json = JSON.parse(readFileSync('./.out-bug.json', 'utf8')); const out = '../evidence/bughunt'; rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
const meta = new Map(CASES.map((c) => [c[0], c])); const rows = []
const walk = (s) => {
  for (const p of s.specs ?? []) {
    const r = p.tests[0].results.at(-1); const ok = r.status === 'passed'; const [, , , step, want] = meta.get(p.title)
    const row = { id: p.title, status: ok ? 'pass' : 'fail', seconds: +(r.duration / 1000).toFixed(1) }
    if (!ok) {
      Object.assign(row, { step, expected: want, message: (r.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter(Boolean).slice(0, 24).join('\n') })
      const shot = r.attachments.find((a) => a.name === 'screenshot')?.path; if (shot) { copyFileSync(shot, `${out}/${p.title}.png`); row.screenshot = `${p.title}.png` }
    }
    rows.push(row)
  }
  (s.suites ?? []).forEach(walk)
}
json.suites.forEach(walk)
const mode = readFileSync('./.bugmode', 'utf8').trim(); const fail = rows.filter((r) => r.status === 'fail')
writeFileSync(`${out}/results.json`, JSON.stringify({ started: json.stats.startTime, minutes: +(json.stats.duration / 60000).toFixed(1), BUG_MODE: mode, total: rows.length, failed: fail.length, rows }, null, 1) + '\n')
console.log(`BUG_MODE=${mode} · ล้ม ${fail.length}/${rows.length}: ${fail.map((r) => r.id).join(' ')}`)
