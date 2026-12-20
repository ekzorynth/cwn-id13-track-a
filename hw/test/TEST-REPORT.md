# Test Report · RoadCount

รอบสุดท้าย: 2026-12-20T07:23:56.358Z (UTC) · 7.2 นาที · commit ที่ทดสอบ `bdc4a92` · เว็บโหมดจำลอง `BUG_MODE=0` · Playwright 1.66.1 บน Google Chrome · แผน [TEST-PLAN.md](TEST-PLAN.md)

## สรุป

**ผ่าน 81 จาก 81 ข้อ** · ไม่ผ่าน 0 · ไม่ได้รัน 0

| Exit Criteria | เกณฑ์ | ผล | |
|---|---|---|---|
| Test Case ที่รันแล้ว | 100% | 100.0% | ผ่าน |
| Test Case ของกติกา G และ R | 100% | 66/66 (100.0%) | ผ่าน |
| Test Case ทั้งหมด | ≥ 98% | 100.0% | ผ่าน |
| ข้อบกพร่องระดับสูงที่ยังเปิดอยู่ | 0 | 0 | ผ่าน |
| บั๊กที่ฝังไว้ที่จับได้ | 3 จาก 3 | 3 จาก 3 | ผ่าน |

## ข้อที่ไม่ผ่านระหว่างทาง

ทุกข้อจัดสาเหตุเป็น เว็บผิด / แผนผิด / สคริปต์ผิด แล้วแก้และรันใหม่

| # | พบโดย | อาการ | สาเหตุ | ความรุนแรง | การแก้ | สถานะ |
|---|---|---|---|---|---|---|
| 1 | สำรวจ CH-05 | เปิดตัวประมวลผลกลับหลังหยุดทั้ง 2 ตัว แล้วทุกรายการใหม่เป็น `ERROR` ถาวร | **เว็บผิด** | สูง | NGINX โหมดจำลองถาม DNS ของ Docker ซ้ำทุก 2 วินาที แทนการจำ IP ตอนเริ่มทำงาน | แก้แล้ว |
| 2 | สำรวจ CH-01 | ดับเบิลคลิกปุ่มส่งได้ชุดซ้ำ | **เว็บผิด** | กลาง | กันการส่งซ้ำด้วย `ref` ใน `SubmitForm.tsx` | แก้แล้ว |
| 3 | TC-G8-1 (ล้มหลัง TC-G6-5) | `POST /api/test/reset` ไม่ยกเลิกคำขอที่ค้าง งานใหม่จึงไม่มี worker ว่างเกือบ 60 วินาที | **เว็บผิด** | สูง | `reset` หยุด Dispatcher และยกเลิกคำขอที่ค้างทันที | แก้แล้ว |
| 4 | TC-G8-1 (ล้มหลัง TC-G6-5) | งานที่ตอบช้า 60 วินาทีทำให้ NGINX ตัด upstream ทั้ง 2 ตัวออก เพราะ `proxy_read_timeout` เท่ากับ timeout ของผู้เรียกพอดี | **เว็บผิด** | สูง | ตั้ง `proxy_read_timeout 75s` ทั้งโหมดจำลองและ config ที่ใช้บน GPU | แก้แล้ว |
| 5 | ตรวจไขว้ (D3) | แผนฉบับแรกปล่อยให้บั๊กของกติกาหลุดได้ 22 จุด เช่น ไม่มีไฟล์ PNG และตรวจการปฏิเสธผ่านหน้าเว็บอย่างเดียว | **แผนผิด** | สูง | แก้ครบตาม [PLAN-REVIEW.md](PLAN-REVIEW.md) จาก 65 เป็น 81 ข้อ | แก้แล้ว |
| 6 | TC-G10-4 | เตรียมข้อมูลเกิน 200 รายการแล้วชนเพดาน G6 ได้ 429 | **สคริปต์ผิด** | ต่ำ | `fill()` รอให้คิวระบายก่อนส่งต่อ | แก้แล้ว |

## ผลรายข้อ

| Test Case | เรื่อง | ผล | วินาที | GIF |
|---|---|---|---|---|
| TC-AUTH-1 | ล็อกอินครบ 4 บัญชี | ผ่าน | 2.0 | [TC-AUTH-1.gif](../evidence/gif/TC-AUTH-1.gif) |
| TC-AUTH-2 | รหัสผ่านผิด | ผ่าน | 1.6 | [TC-AUTH-2.gif](../evidence/gif/TC-AUTH-2.gif) |
| TC-AUTH-3 | ออกจากระบบ | ผ่าน | 3.6 | [TC-AUTH-3.gif](../evidence/gif/TC-AUTH-3.gif) |
| TC-G1-1 | ชุด 0 ภาพ | ผ่าน | 1.7 | [TC-G1-1.gif](../evidence/gif/TC-G1-1.gif) |
| TC-G1-2 | ชุด 1 และ 2 ภาพ | ผ่าน | 1.8 | [TC-G1-2.gif](../evidence/gif/TC-G1-2.gif) |
| TC-G1-3 | ชุด 29 และ 30 ภาพ | ผ่าน | 1.9 | [TC-G1-3.gif](../evidence/gif/TC-G1-3.gif) |
| TC-G1-4 | ชุด 31 ภาพ | ผ่าน | 1.7 | [TC-G1-4.gif](../evidence/gif/TC-G1-4.gif) |
| TC-G2-1 | ไฟล์พอดีขีดจำกัด | ผ่าน | 2.4 | [TC-G2-1.gif](../evidence/gif/TC-G2-1.gif) |
| TC-G2-2 | ไฟล์เกิน 1 ไบต์ | ผ่าน | 2.0 | [TC-G2-2.gif](../evidence/gif/TC-G2-2.gif) |
| TC-G2-3 | ไฟล์ผิดชนิด | ผ่าน | 1.9 | [TC-G2-3.gif](../evidence/gif/TC-G2-3.gif) |
| TC-G2-4 | ไฟล์ PNG | ผ่าน | 4.0 | [TC-G2-4.gif](../evidence/gif/TC-G2-4.gif) |
| TC-G3-1 | ด่วน 4 และ 5 ภาพ | ผ่าน | 3.8 | [TC-G3-1.gif](../evidence/gif/TC-G3-1.gif) |
| TC-G3-2 | ด่วน 6 ภาพ | ผ่าน | 1.7 | [TC-G3-2.gif](../evidence/gif/TC-G3-2.gif) |
| TC-G4-1 | ลำดับ 4 : 1 | ผ่าน | 3.6 | [TC-G4-1.gif](../evidence/gif/TC-G4-1.gif) |
| TC-G4-2 | ไม่มีงานปกติรอ | ผ่าน | 3.5 | [TC-G4-2.gif](../evidence/gif/TC-G4-2.gif) |
| TC-G5-1 | สำเร็จในครั้งที่ 3 | ผ่าน | 8.0 | [TC-G5-1.gif](../evidence/gif/TC-G5-1.gif) |
| TC-G5-2 | ล้มเหลวครบ 3 ครั้ง | ผ่าน | 5.5 | [TC-G5-2.gif](../evidence/gif/TC-G5-2.gif) |
| TC-G5-3 | ส่งไฟล์เดิมใหม่หลัง ERROR | ผ่าน | 11.9 | [TC-G5-3.gif](../evidence/gif/TC-G5-3.gif) |
| TC-G5-4 | timeout 60 วินาที | ผ่าน | 63.6 | [TC-G5-4.gif](../evidence/gif/TC-G5-4.gif) |
| TC-G6-1 | คิวรวม 200 | ผ่าน | 1.9 | [TC-G6-1.gif](../evidence/gif/TC-G6-1.gif) |
| TC-G6-2 | คิวรวม 201 | ผ่าน | 1.8 | [TC-G6-2.gif](../evidence/gif/TC-G6-2.gif) |
| TC-G6-3 | สูตร Retry-After | ผ่าน | 1.8 | [TC-G6-3.gif](../evidence/gif/TC-G6-3.gif) |
| TC-G6-4 | งานด่วนไม่ถูกนับ | ผ่าน | 2.0 | [TC-G6-4.gif](../evidence/gif/TC-G6-4.gif) |
| TC-G6-5 | นับ PROCESSING และทุกหน่วยงาน | ผ่าน | 2.2 | [TC-G6-5.gif](../evidence/gif/TC-G6-5.gif) |
| TC-G8-1 | เหตุผล 9 ตัวอักษร | ผ่าน | 3.7 | [TC-G8-1.gif](../evidence/gif/TC-G8-1.gif) |
| TC-G8-2 | เหตุผล 10 ตัวอักษร | ผ่าน | 3.7 | [TC-G8-2.gif](../evidence/gif/TC-G8-2.gif) |
| TC-G8-3 | เหตุผล 11 ตัวอักษร | ผ่าน | 3.7 | [TC-G8-3.gif](../evidence/gif/TC-G8-3.gif) |
| TC-G8-4 | แก้ซ้ำและดูประวัติ | ผ่าน | 3.9 | [TC-G8-4.gif](../evidence/gif/TC-G8-4.gif) |
| TC-G8-5 | ผู้ไม่มีสิทธิ์แก้ผล | ผ่าน | 3.9 | [TC-G8-5.gif](../evidence/gif/TC-G8-5.gif) |
| TC-G9-1 | การปัดครึ่งขึ้น | ผ่าน | 8.1 | [TC-G9-1.gif](../evidence/gif/TC-G9-1.gif) |
| TC-G9-2 | ไม่นับ INVALID และ ERROR | ผ่าน | 5.7 | [TC-G9-2.gif](../evidence/gif/TC-G9-2.gif) |
| TC-G9-3 | ไม่มีตัวหาร | ผ่าน | 5.6 | [TC-G9-3.gif](../evidence/gif/TC-G9-3.gif) |
| TC-G9-4 | อัตราหลังแก้ผล | ผ่าน | 3.9 | [TC-G9-4.gif](../evidence/gif/TC-G9-4.gif) |
| TC-G9-5 | วันที่ส่งตามเวลาไทย | ผ่าน | 5.7 | [TC-G9-5.gif](../evidence/gif/TC-G9-5.gif) |
| TC-G9-6 | แยกหน่วยงานและงานค้าง | ผ่าน | 5.7 | [TC-G9-6.gif](../evidence/gif/TC-G9-6.gif) |
| TC-G10-1 | อัตรา 69.9 | ผ่าน | 5.8 | [TC-G10-1.gif](../evidence/gif/TC-G10-1.gif) |
| TC-G10-2 | อัตรา 70.0 | ผ่าน | 3.7 | [TC-G10-2.gif](../evidence/gif/TC-G10-2.gif) |
| TC-G10-3 | อัตรา 70.1 | ผ่าน | 4.7 | [TC-G10-3.gif](../evidence/gif/TC-G10-3.gif) |
| TC-G10-4 | อัตรา 70.0 | ผ่าน | 8.4 | [TC-G10-4.gif](../evidence/gif/TC-G10-4.gif) |
| TC-G11-1 | ไฟล์ CSV | ผ่าน | 7.7 | [TC-G11-1.gif](../evidence/gif/TC-G11-1.gif) |
| TC-G12-1 | แยกข้อมูลตามหน่วยงาน | ผ่าน | 6.0 | [TC-G12-1.gif](../evidence/gif/TC-G12-1.gif) |
| TC-G12-2 | สิทธิ์ของทุกหน้า | ผ่าน | 2.1 | [TC-G12-2.gif](../evidence/gif/TC-G12-2.gif) |
| TC-G12-3 | สิทธิ์ของ API | ผ่าน | 4.0 | [TC-G12-3.gif](../evidence/gif/TC-G12-3.gif) |
| TC-RES-1 | 300 แถวในหน้าเดียว | ผ่าน | 11.7 | [TC-RES-1.gif](../evidence/gif/TC-RES-1.gif) |
| TC-RES-2 | สถานะอัปเดตเอง | ผ่าน | 2.9 | [TC-RES-2.gif](../evidence/gif/TC-RES-2.gif) |
| TC-SUB-1 | กดส่งซ้ำ | ผ่าน | 2.7 | [TC-SUB-1.gif](../evidence/gif/TC-SUB-1.gif) |
| TC-SUB-2 | ชื่อไฟล์พิเศษ | ผ่าน | 3.5 | [TC-SUB-2.gif](../evidence/gif/TC-SUB-2.gif) |
| TC-SYS-1 | Health | ผ่าน | 1.4 | [TC-SYS-1.gif](../evidence/gif/TC-SYS-1.gif) |
| TC-SYS-2 | build-stamp ทุกหน้า | ผ่าน | 2.0 | [TC-SYS-2.gif](../evidence/gif/TC-SYS-2.gif) |
| TC-SYS-3 | API ทดสอบ | ผ่าน | 5.7 | [TC-SYS-3.gif](../evidence/gif/TC-SYS-3.gif) |
| TC-SYS-4 | เปิดระบบจากศูนย์ | ผ่าน | 12.3 | [TC-SYS-4.gif](../evidence/gif/TC-SYS-4.gif) |
| TC-LB-1 | กระจายงานและล็อก | ผ่าน | 3.6 | [TC-LB-1.gif](../evidence/gif/TC-LB-1.gif) |
| TC-LB-2 | หยุด 1 upstream | ผ่าน | 37.9 | [TC-LB-2.gif](../evidence/gif/TC-LB-2.gif) |
| TC-LB-3 | หยุด 2 upstream แล้วเปิดกลับ | ผ่าน | 21.8 | [TC-LB-3.gif](../evidence/gif/TC-LB-3.gif) |
| TC-SEC-1 | API key ของ NGINX | ผ่าน | 1.6 | [TC-SEC-1.gif](../evidence/gif/TC-SEC-1.gif) |
| TC-R1-1 | ค่าขอบของ R1 | ผ่าน | 3.5 | [TC-R1-1.gif](../evidence/gif/TC-R1-1.gif) |
| TC-R1-2 | ค่าขอบของ R1 | ผ่าน | 3.5 | [TC-R1-2.gif](../evidence/gif/TC-R1-2.gif) |
| TC-R1-3 | ค่าขอบของ R1 | ผ่าน | 3.5 | [TC-R1-3.gif](../evidence/gif/TC-R1-3.gif) |
| TC-R1-4 | ค่าขอบของ R1 | ผ่าน | 3.5 | [TC-R1-4.gif](../evidence/gif/TC-R1-4.gif) |
| TC-R1-5 | ค่าขอบของ R1 | ผ่าน | 3.5 | [TC-R1-5.gif](../evidence/gif/TC-R1-5.gif) |
| TC-R1-6 | ค่าขอบของ R1 | ผ่าน | 3.6 | [TC-R1-6.gif](../evidence/gif/TC-R1-6.gif) |
| TC-R2-1 | ค่าขอบของ R2 | ผ่าน | 3.5 | [TC-R2-1.gif](../evidence/gif/TC-R2-1.gif) |
| TC-R2-2 | ค่าขอบของ R2 | ผ่าน | 3.6 | [TC-R2-2.gif](../evidence/gif/TC-R2-2.gif) |
| TC-R2-3 | ค่าขอบของ R2 | ผ่าน | 3.5 | [TC-R2-3.gif](../evidence/gif/TC-R2-3.gif) |
| TC-R3-1 | ค่าขอบของ R3 | ผ่าน | 3.5 | [TC-R3-1.gif](../evidence/gif/TC-R3-1.gif) |
| TC-R3-2 | ค่าขอบของ R3 | ผ่าน | 3.6 | [TC-R3-2.gif](../evidence/gif/TC-R3-2.gif) |
| TC-R3-3 | ค่าขอบของ R3 | ผ่าน | 3.5 | [TC-R3-3.gif](../evidence/gif/TC-R3-3.gif) |
| TC-R4-1 | ค่าขอบของ R4 | ผ่าน | 3.5 | [TC-R4-1.gif](../evidence/gif/TC-R4-1.gif) |
| TC-R4-2 | ค่าขอบของ R4 | ผ่าน | 3.6 | [TC-R4-2.gif](../evidence/gif/TC-R4-2.gif) |
| TC-R4-3 | ค่าขอบของ R4 | ผ่าน | 3.5 | [TC-R4-3.gif](../evidence/gif/TC-R4-3.gif) |
| TC-PRI-1 | เข้าหลายกติกา | ผ่าน | 3.6 | [TC-PRI-1.gif](../evidence/gif/TC-PRI-1.gif) |
| TC-MOCK-1 | ชื่อไฟล์ไม่ตรงรูปแบบ | ผ่าน | 3.6 | [TC-MOCK-1.gif](../evidence/gif/TC-MOCK-1.gif) |
| TC-R1-7 | ค่าขอบของ R1 | ผ่าน | 3.6 | [TC-R1-7.gif](../evidence/gif/TC-R1-7.gif) |
| TC-R1-8 | ค่าขอบของ R1 | ผ่าน | 3.6 | [TC-R1-8.gif](../evidence/gif/TC-R1-8.gif) |
| TC-R2-4 | ค่าขอบของ R2 | ผ่าน | 3.5 | [TC-R2-4.gif](../evidence/gif/TC-R2-4.gif) |
| TC-R2-5 | ค่าขอบของ R2 | ผ่าน | 3.6 | [TC-R2-5.gif](../evidence/gif/TC-R2-5.gif) |
| TC-R3-4 | ค่าขอบของ R3 | ผ่าน | 3.5 | [TC-R3-4.gif](../evidence/gif/TC-R3-4.gif) |
| TC-R4-4 | ค่าขอบของ R4 | ผ่าน | 3.5 | [TC-R4-4.gif](../evidence/gif/TC-R4-4.gif) |
| TC-R4-5 | ค่าขอบของ R4 | ผ่าน | 3.5 | [TC-R4-5.gif](../evidence/gif/TC-R4-5.gif) |
| TC-R4-6 | ค่าขอบของ R4 | ผ่าน | 3.5 | [TC-R4-6.gif](../evidence/gif/TC-R4-6.gif) |
| TC-PRI-2 | เข้าหลายกติกา | ผ่าน | 3.5 | [TC-PRI-2.gif](../evidence/gif/TC-PRI-2.gif) |

GIF ที่ยาวเกิน 20 วินาทีเร่งความเร็วทั้งคลิปให้ไม่เกินเพดานของโจทย์ · คอลัมน์วินาทีเป็นเวลาจริงของการทดสอบ
