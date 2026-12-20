// วิดีโอของแต่ละ Test Case → GIF 960 px 10 fps ยาวไม่เกิน 20 วินาที ไม่เกิน 3 MB (ยาวกว่านั้นเร่งความเร็วทั้งคลิป)
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync } from 'node:fs'

const [json = './.out-results.json', dir = '../../evidence/gif'] = process.argv.slice(2)
mkdirSync(dir, { recursive: true })
const specs = []
const walk = (s) => { specs.push(...(s.specs ?? [])); (s.suites ?? []).forEach(walk) }
JSON.parse(readFileSync(json, 'utf8')).suites.forEach(walk)
let total = 0
for (const s of specs) {
  const video = s.tests[0].results.at(-1).attachments.find((a) => a.name === 'video')?.path
  if (!video) { console.log('ไม่มีวิดีโอ', s.title); continue }
  const sec = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]).toString())
  const out = `${dir}/${s.title}.gif`
  for (const colors of [96, 48, 24]) {
    const speed = Math.min(1, 19.5 / sec)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `setpts=${speed}*PTS,fps=10,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, out])
    if (statSync(out).size <= 3e6) break
  }
  total += statSync(out).size
  if (statSync(out).size > 3e6) console.log('เกิน 3 MB', out)
}
console.log(`${specs.length} GIF · รวม ${(total / 1e6).toFixed(1)} MB`)
