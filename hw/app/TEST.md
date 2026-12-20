# TEST · RoadCount (บล็อก B13 · รวมระบบและ Smoke test)

แทร็ก A · ป้ายเครื่อง `hw-13a-4hkfa7` · รันเมื่อ 2026-12-20 (UTC 03:05–03:16) บนเครื่อง dev (Docker 29.8.1 · Compose v5.5.1 · Node 22.23)

## สรุป

| เกณฑ์ | ผล |
|---|---|
| `docker compose up -d --build` แล้ว `GET /api/health` ตอบ 200 `{"status":"ok"}` | **ผ่าน** · จากศูนย์ (`down -v` + ลบ image) build 86 วินาที health 200 ที่ 89 วินาที (< 600) |
| Unit test เว็บ `cd web && npm test` (node --test + tsx) | **ผ่าน** 77/77 · `npx tsc --noEmit` ไม่มี error |
| Unit test Python `ai/train/test_common.py` · `ai/loadgen/test_loadgen.py` (`python3 -m unittest`) | **ผ่าน** 16/16 · 10/10 |
| Smoke test `node smoke/smoke.mjs` ครอบคลุม V1–V17 | **ผ่านทุกข้อ** 18/18 (V1–V17 + ตรวจชื่อ data-testid) · ไม่มีข้อที่ไม่ผ่าน |
| ตรวจด้วยเบราว์เซอร์จริง (Playwright) | ล็อกอิน `reviewer1` ผ่านฟอร์ม → `/results` มี `result-row` พร้อม data-* ครบ · `override-open` · `build-stamp` = `hw-13a-4hkfa7 · mock · unknown · <UTC>` |
| ทำความสะอาด | `docker compose down -v` แล้ว (ลบเฉพาะ container/network/volume `app_*` ของโปรเจกต์นี้) |

## วิธีรัน

```bash
cd app
cp .env.example .env
docker compose up -d --build          # เครื่องนี้ต้องใช้ DOCKER_BUILDKIT=0 ดูหัวข้อ "ปัญหาที่พบ"
node smoke/smoke.mjs                  # ครบ V1–V17 · ผลอยู่ที่ smoke/last-run.json · exit 0 = ผ่านทุกข้อ
node smoke/smoke.mjs --only V9,V11    # เฉพาะบางข้อ
node smoke/smoke.mjs --skip-docker    # ข้าม V16 V17 ที่ต้องสั่ง docker compose
docker compose down -v
```

smoke เรียกเว็บผ่าน HTTP จริงที่ `http://127.0.0.1:3430` (เปลี่ยนด้วย `BASE_URL`) ใช้ API ทดสอบ (`X-Test-Key`) reset ก่อนแต่ละข้อ · V15 อ่าน `app/logs/nginx_access.log` · V16 สั่ง `docker compose stop/start mock-ai-1` · V17 สั่ง `BUG_MODE=1 docker compose up -d web` แล้วเปิดกลับเป็น `BUG_MODE=0` เอง
หน้า `/results` `/report` `/telemetry` วาดแถวฝั่ง client จาก API จึงตรวจค่าของ data-* จาก `/api/results` `/api/report` `/api/telemetry` และตรวจแยก (ข้อ TESTIDS) ว่าชื่อ data-testid และแอตทริบิวต์ทุกตัวของส่วนที่ 4 อยู่ใน HTML/JS ของหน้านั้นจริง

## ผล smoke test (รอบเต็มหลัง build ใหม่จากศูนย์ · 2026-12-20T03:14:27Z)

| รหัส | สิ่งที่ตรวจ | ผล | เวลา |
|---|---|---|---|
| V1 | health 200 · ล็อกอิน 4 บัญชีได้ `home` ถูก (`/submit` `/submit` `/results` `/telemetry`) และเปิดหน้าได้ · `build-stamp` มีป้ายและ `mock` · รหัสผิด/ผู้ใช้ไม่มี/รหัสว่าง → 401 ไม่ได้ cookie · `/login` มี testid · รายการปกติได้ `OK` `seq=1` `attempts=1` มี upstream/request id | PASS | 1.0 s |
| V2 | R1: TC-R1-1…6 (15 OK · 16 17 30 WARN · 31 32 ALERT) | PASS | 0.8 s |
| V3 | R2: TC-R2-1…3 (30% OK · 40% OK · 50% WARN) | PASS | 0.7 s |
| V4 | R3: TC-R3-1…3 (truck 7 WARN · 8 9 ALERT) | PASS | 0.4 s |
| V5 | R4: TC-R4-1…3 (ด้านสั้น 319 INVALID · 320 OK · 321 OK (PNG)) | PASS | 0.7 s |
| V6 | G7: TC-PRI-1 → INVALID · TC-MOCK-1 `photo.jpg` → OK | PASS | 0.4 s |
| V7 | G1 0/31 → 400 · 1 2 29 30 → 201 · G2 5,242,879/5,242,880 รับ · 5,242,881 → 400 · ไฟล์ข้อความ `.jpg` ปนภาพ 2 ไฟล์ → 400 ไม่มีแถวใหม่ · ชุด 30 เสร็จใน 1.3 s (< 60) · หน้า `/submit` มี input file multiple | PASS | 1.9 s |
| V8 | G3 ด่วน 4 5 รับ · 6 → 400 · `urgent=true` ทุกรายการด่วน · ชุดปกติ `false` | PASS | 1.6 s |
| V9 | G4 หยุด → ปกติ 10 · ด่วน 5 · ด่วน 5 → เปิด · seq 1..20 ต่อเนื่อง · ลำดับ `UUUUNUUUUNUUNNNNNNNN` ตรงตาราง TEST-DATA · ด่วนติดกันสูงสุด 4 · ด่วนสุดท้ายก่อนปกติรายการที่ 3 | PASS | 1.0 s |
| V10 | G5 `fail2` → OK `attempts=3` · `poison` → ERROR `attempts=3` · รายการอื่นในชุดได้ผลครบ `attempts=1` | PASS | 2.6 s |
| V11 | G6 หยุด → ค้าง 199 (`telemetry-pending`=199) · รายการที่ 200 รับ · 201 → 429 `Retry-After: 60` + error · P=200 ส่ง 8/9/30 → 60/120/240 · ชุดด่วนยังรับ · ไม่มีแถวของชุดที่ถูกปฏิเสธ | PASS | 0.2 s |
| V12 | G8 ไม่ล็อกอิน 401 · staff1/admin1 403 · เหตุผลไทย 9 code point → 400 สถานะไม่เปลี่ยน · 10 · 11 · 10 มีช่องว่างหัวท้าย → 200 · `original_status` คง `WARN` · ประวัติ 3 ครั้งพร้อมผู้แก้ · แก้ ERROR → 409 · เปลี่ยนเป็น ERROR → 400 | PASS | 2.5 s |
| V13 | G9/G10 51/73 → `69.9` แดง · 7/10 (+INVALID 3 ไม่นับ) → `70.0` ไม่แดง · 47/67 → `70.1` ไม่แดง · 1/27 `3.7` · 1/16 `6.3` · 2/3 `66.7` · เฉพาะ INVALID+ERROR → `NA` · แก้ผล WARN→OK แล้วเปลี่ยนเป็น `71.2` · `/report` เปิดเป็นวันนี้ (Asia/Bangkok) · G11 CSV หัว `date,unit,total,ok,warn,alert,invalid,error,ok_rate` ไม่มี BOM ตัวเลขตรงกับ report-row · วันที่ผิด 400 | PASS | 9.8 s |
| V14 | G12 staff2 เห็นเฉพาะ U2 · staff1 เฉพาะ U1 · reviewer ทุกหน่วย · admin1 ส่งงาน/แก้ผล/อ่านผล 403 · staff1 `/api/telemetry` 403 · ตารางสิทธิ์ 5 ผู้ใช้ × 4 หน้า (ไม่มีสิทธิ์ → 307 `/login`) และ × 4 API (401/403) · reviewer ส่งงาน 403 · test API key ผิด/ไม่มี 403 · `/login` ไม่ redirect · logout แล้ว 401 | PASS | 1.0 s |
| V15 | ส่ง 30 → `upstream-row` 2 แถว `data-count` > 0 ทั้งคู่ รวม 30 `state=up` · ตรงกับ `X-Upstream` ของรายการ · `nginx_access.log` มี 2 ที่อยู่ (`…:8101` `…:8201`) รูปแบบ `hw` 9 ช่องลงท้าย `hw-13a-4hkfa7` · request id ทุกรายการอยู่ในล็อก | PASS | 1.3 s |
| V16 | `docker compose stop mock-ai-1` → รอ 10 s → ส่ง 20 → OK ครบ 20 ใน 1.9 s · telemetry: `8201` `down` count 0 · `8101` `up` count 20 | PASS | 23.5 s |
| V17 | `BUG_MODE=1`: R2 (TC-R2-2 ได้ WARN) · R3 (TC-R3-2 ได้ WARN) · R4 (TC-R4-2 ได้ INVALID) ผิด 3 กติกา ตรง `docs/BUGS-SECRET.md` · R1 G7 ยังถูก · กลับ `BUG_MODE=0` แล้วถูกทุกกติกา | PASS | 10.6 s |
| TESTIDS | ทุก data-testid และแอตทริบิวต์ของส่วนที่ 4 อยู่ใน HTML/JS ของ `/login` `/submit` `/results` `/report` `/telemetry` | PASS | 0.2 s |

สรุป: ผ่าน 18 · ไม่ผ่าน 0 · ข้าม 0 (รอบก่อนหน้า `--skip-docker` ผ่าน 16/16 และ `--only V16,V17` ผ่าน 2/2 ก่อน build ใหม่)

## สิ่งที่ B13 แก้

| ไฟล์ | การแก้ | เหตุผล |
|---|---|---|
| `docker-compose.yml` | เพิ่ม `BUG_MODE: ${BUG_MODE:-0}` ใน `environment` ของ `web` | ค่าใน `env_file` ไม่ถูกแทนด้วยตัวแปรของ shell จึงสลับ `BUG_MODE=1` เพื่อตรวจ V17 ไม่ได้ · ค่าเริ่มต้นยังมาจาก `.env` (`BUG_MODE=0`) ไม่ต้องแก้ไฟล์ใด |
| `smoke/smoke.mjs` | ใหม่ | smoke test V1–V17 |
| `TEST.md` | ใหม่ | ไฟล์นี้ |

ไม่พบบั๊กในโค้ดของบล็อกอื่นที่ทำให้ V ข้อใดไม่ผ่าน จึงไม่ได้แก้ไฟล์อื่น

## ปัญหาที่พบ (ไม่ใช่บั๊กของโปรเจกต์)

1. **BuildKit บนเครื่อง dev นี้รันขั้น `RUN` ไม่ได้** (`rosetta error: failed to open elf` จาก prestart hook · ลองกับ Dockerfile 2 บรรทัด `FROM node:22-alpine` + `RUN echo hi` ก็ล้มเหมือนกัน) จึงรัน `DOCKER_BUILDKIT=0 docker compose up -d --build` ซึ่งใช้ builder แบบเดิมและผ่าน · บนเครื่องที่ BuildKit ปกติ (เช่น GitHub Actions) คำสั่งตามโจทย์ใช้ได้ตรง ๆ เพราะ Dockerfile ไม่ใช้ฟีเจอร์เฉพาะ BuildKit
2. **mount `../../.git:/repo-git:ro`**: ในโฟลเดอร์ซ้อม `/workspace/plans/roadcount/app` ไม่มี `../../.git` และ Docker จะสร้างโฟลเดอร์ว่างให้นอก `app/` จึงใช้ `docker-compose.override.yml` ชั่วคราวชี้ไปโฟลเดอร์ว่างใน `app/` ระหว่างทดสอบ (ลบแล้ว) · `build-stamp` จึงแสดง commit `unknown` ตามที่ CONTRACT กำหนด · ใน repository ที่ส่ง (`hw/app`) path นี้ชี้ `.git` ของ repository จริง
3. `app/logs/` ถูกสร้างโดย nginx และเก็บล็อกจากการทดสอบรอบสุดท้ายไว้ (ไม่ได้อยู่ใน volume จึงไม่ถูกลบโดย `down -v`)
