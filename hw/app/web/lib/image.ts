export type ImageInfo = { type: 'jpeg' | 'png'; width: number; height: number }

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** อ่านชนิดและขนาดจากเนื้อไฟล์จริง ไม่ดูนามสกุล · ไม่ใช่ JPG/PNG หรือ header เสีย → null */
export function readImageInfo(buf: Buffer): ImageInfo | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return readPng(buf)
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return readJpeg(buf)
  return null
}

function info(type: ImageInfo['type'], width: number, height: number): ImageInfo | null {
  return width > 0 && height > 0 ? { type, width, height } : null
}

function readPng(buf: Buffer): ImageInfo | null {
  // signature 8 + ความยาว 4 + "IHDR" 4 + ข้อมูล 13
  if (buf.length < 29) return null
  if (buf.readUInt32BE(8) !== 13 || buf.toString('latin1', 12, 16) !== 'IHDR') return null
  return info('png', buf.readUInt32BE(16), buf.readUInt32BE(20))
}

function readJpeg(buf: Buffer): ImageInfo | null {
  let pos = 2
  while (pos < buf.length) {
    if (buf[pos] !== 0xff) return null
    while (pos < buf.length && buf[pos] === 0xff) pos++ // ข้ามไบต์เติมหน้า marker
    if (pos >= buf.length) return null
    const marker = buf[pos++]

    // marker ที่ไม่มีความยาวตามหลัง
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    // เจอข้อมูลภาพหรือจบไฟล์ก่อนพบขนาด
    if (marker === 0x00 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) return null

    if (pos + 2 > buf.length) return null
    const length = buf.readUInt16BE(pos)
    if (length < 2) return null

    // SOF0–SOF15 ยกเว้น DHT (C4) JPG (C8) DAC (CC)
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) {
      if (length < 8 || pos + length > buf.length) return null
      return info('jpeg', buf.readUInt16BE(pos + 5), buf.readUInt16BE(pos + 3))
    }
    pos += length
  }
  return null
}
