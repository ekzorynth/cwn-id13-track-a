import { defineConfig } from '@playwright/test'

// ทุกข้อใช้ฐานข้อมูลเดียวกันและ reset ก่อนเริ่ม จึงต้องรันทีละข้อ
export default defineConfig({
  testDir: '.',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: process.env.OUT_DIR || './.out',
  reporter: [['list'], ['json', { outputFile: process.env.RESULT_JSON || './.out-results.json' }]],
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:3430',
    channel: process.env.PW_CHANNEL || undefined,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    viewport: { width: 1280, height: 720 },
    screenshot: process.env.NO_VIDEO ? 'only-on-failure' : 'off',
    video: process.env.NO_VIDEO ? 'off' : { mode: 'on', size: { width: 1280, height: 720 } },
  },
})
