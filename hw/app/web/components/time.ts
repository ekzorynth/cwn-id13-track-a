// จัดรูปแบบเวลาเป็น Asia/Bangkok (UTC+7 ไม่มีเวลาออมแสง) เองโดยไม่พึ่ง Intl/timezone ของเครื่อง
// เพื่อให้ HTML จากเซิร์ฟเวอร์และเบราว์เซอร์ตรงกันเสมอ (ไม่มี hydration error)
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const pad = (n: number) => String(n).padStart(2, '0');

function bkk(ms: number): Date {
  return new Date(ms + 7 * 3_600_000);
}

/** เช่น `09:05:03` */
export function bangkokClock(ms: number): string {
  const d = bkk(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** เช่น `20 ธ.ค. 09:05:03` · ค่าว่าง → `-` · อ่านไม่ได้ → คืนค่าเดิม */
export function bangkokDateTime(s: string | null | undefined): string {
  if (!s) return '-';
  const ms = new Date(s).getTime();
  if (Number.isNaN(ms)) return s;
  const d = bkk(ms);
  return `${pad(d.getUTCDate())} ${TH_MONTHS[d.getUTCMonth()]} ${bangkokClock(ms)}`;
}
