// ข้อมูลแสดงผลของสถานะ ใช้ได้ทั้งฝั่งเซิร์ฟเวอร์และเบราว์เซอร์ (ไม่ import ค่าจาก lib/rules.ts)
export type ItemStatus = 'QUEUED' | 'PROCESSING' | 'OK' | 'WARN' | 'ALERT' | 'INVALID' | 'ERROR';

export const STATUS_ORDER: readonly ItemStatus[] = [
  'QUEUED',
  'PROCESSING',
  'OK',
  'WARN',
  'ALERT',
  'INVALID',
  'ERROR',
];

export const STATUS_LABEL: Record<ItemStatus, string> = {
  QUEUED: 'รอคิว',
  PROCESSING: 'กำลังประมวลผล',
  OK: 'ปกติ',
  WARN: 'เฝ้าระวัง',
  ALERT: 'แจ้งเตือน',
  INVALID: 'ภาพใช้ไม่ได้',
  ERROR: 'ประมวลผลไม่สำเร็จ',
};

export const STATUS_HINT: Record<ItemStatus, string> = {
  QUEUED: 'รับเข้าระบบแล้ว รอส่งให้โมเดล',
  PROCESSING: 'กำลังส่งให้โมเดลนับรถ',
  OK: 'รถไม่หนาแน่น',
  WARN: 'รถเริ่มหนาแน่นหรือมีรถใหญ่มาก',
  ALERT: 'รถหนาแน่นมากหรือมีรถบรรทุกกีดขวาง',
  INVALID: 'ภาพเล็กเกินไป ใช้ตัดสินไม่ได้',
  ERROR: 'ลองครบ 3 ครั้งแล้วไม่สำเร็จ ให้ส่งใหม่',
};

/** สถานะที่ผู้ตรวจทานแก้ได้ (G8) */
export const OVERRIDABLE: readonly ItemStatus[] = ['OK', 'WARN', 'ALERT', 'INVALID'];

export function isStatus(s: unknown): s is ItemStatus {
  return typeof s === 'string' && (STATUS_ORDER as readonly string[]).includes(s);
}

export function statusText(s: string | null | undefined): string {
  if (!s) return '-';
  return isStatus(s) ? `${s} · ${STATUS_LABEL[s]}` : s;
}
