# System Design · RoadCount

แทร็ก A · ข้อ 1 · เลขผู้สอบ 13 · ป้ายเครื่อง `hw-13a-4hkfa7` · ที่มา: `05_Final_Homework/problems/01_roadcount.md`

## 1. Architecture (Mermaid 1/4)

```mermaid
flowchart LR
    subgraph local["เครื่องเรา · docker compose"]
        B["เบราว์เซอร์"] --> W["web · Next.js<br>พอร์ต 3430"]
        W <--> P[("db · PostgreSQL<br>Outbox")]
        DP["Dispatcher<br>(process ใน web)"] <--> P
    end
    subgraph gpu["เครื่องที่เช่า · 1 โหนด 2 GPU"]
        N["NGINX 8080<br>API key · least_conn · Failover"]
        N --> G0["GPU 0 · FastAPI 4 process<br>127.0.0.1:8101–8104"]
        N --> G1["GPU 1 · FastAPI 4 process<br>127.0.0.1:8201–8204"]
    end
    DP -- "HTTP + Bearer AI_API_KEY" --> N
```

- โมเดล: YOLO11s Fine-tune 3 คลาส (`car` · `bus` · `truck`)
- โหมดจำลอง: แทน NGINX และ upstream ด้วย container `nginx` · `mock-ai-0` · `mock-ai-1` บนเครื่องเรา ใช้ API contract เดียวกัน
- เครื่องที่เช่าเรียกกลับมาไม่ได้ Dispatcher จึงเป็นฝ่ายเรียกเสมอ
- ฝั่ง GPU ส่งเฉพาะผลของโมเดล กติกา R1–R4 และ G7 อยู่ใน `web/lib/rules.ts` ไฟล์เดียว

## 2. ER Diagram (Mermaid 2/4)

```mermaid
erDiagram
    users ||--o{ batches : submits
    batches ||--|{ items : contains
    items ||--o{ overrides : has
    users ||--o{ overrides : makes
    users {
        int id PK
        text username UK
        text password_hash
        text role "staff reviewer admin"
        text unit "U1 U2 or null"
    }
    batches {
        bigint id PK
        int user_id FK
        text unit
        boolean urgent
        timestamptz submitted_at
    }
    items {
        bigint id PK
        bigint batch_id FK
        text name
        bytea image
        int width
        int height
        text status
        text original_status
        bigint seq UK
        int attempts
        text upstream
        text request_id
        jsonb raw
        jsonb answer
        text error
        timestamptz finished_at
    }
    overrides {
        bigint id PK
        bigint item_id FK
        int user_id FK
        text from_status
        text to_status
        text reason
        timestamptz created_at
    }
    dispatcher_state {
        int id PK
        boolean paused
        int urgent_streak
        bigint next_seq
    }
    upstream_stats {
        text upstream PK
        bigint answer_count
        boolean last_ok
        timestamptz last_answer_at
    }
```

`dispatcher_state` มี 1 แถว ใช้ล็อกตอนหยิบงาน · `original_status` เก็บสถานะที่ระบบตัดสินครั้งแรกและไม่เปลี่ยนเมื่อแก้ผล

## 3. Sequence (Mermaid 3/4)

```mermaid
sequenceDiagram
    actor U as ผู้ส่งงาน
    participant W as เว็บ
    participant P as PostgreSQL
    participant D as Dispatcher
    participant N as NGINX
    participant M as โมเดล GPU 0 / GPU 1
    U->>W: ส่งชุด (ไฟล์ + ด่วน)
    W->>W: ตรวจสิทธิ์ G1 G2 G3
    W->>P: ล็อก นับ P ตรวจ G6 แล้ว INSERT ทั้งชุด
    alt ผิดกติกา
        W-->>U: 400 หรือ 429 + Retry-After ไม่บันทึก
    else ผ่าน
        W-->>U: 201 รับแล้ว
    end
    loop จนคิวว่าง
        D->>P: หยิบ 1 รายการตาม G4 (SKIP LOCKED) ออก seq
        loop ไม่เกิน 3 ครั้ง (G5)
            D->>N: POST /v1/detect + API key
            N->>M: least_conn
            M-->>N: ผลของโมเดล
            N-->>D: ผล + X-Upstream + X-Request-Id
        end
        D->>P: บันทึกผล และสถานะจาก R1–R4 + G7
    end
    U->>W: เปิด /results
    W->>P: อ่านตามสิทธิ์
    W-->>U: สถานะทุกรายการ
```

## 4. State ของรายการ (Mermaid 4/4)

```mermaid
stateDiagram-v2
    [*] --> QUEUED: รับทั้งชุด
    QUEUED --> PROCESSING: Dispatcher หยิบ
    PROCESSING --> PROCESSING: ล้มเหลวครั้งที่ 1 หรือ 2
    PROCESSING --> OK
    PROCESSING --> WARN
    PROCESSING --> ALERT
    PROCESSING --> INVALID
    PROCESSING --> ERROR: ล้มเหลวครบ 3 ครั้ง
    state "สถานะหลังแก้ผล" as OV
    OK --> OV: ผู้ตรวจทานแก้
    WARN --> OV: ผู้ตรวจทานแก้
    ALERT --> OV: ผู้ตรวจทานแก้
    INVALID --> OV: ผู้ตรวจทานแก้
    OV --> OV: แก้ซ้ำ
    ERROR --> [*]: ส่งใหม่เป็นรายการใหม่
```

## 5. API contract · Dispatcher ↔ NGINX

`POST /v1/detect` · 1 คำขอต่อ 1 รายการ · timeout 60 วินาที · ที่อยู่และ key มาจาก `AI_BASE_URL` และ `AI_API_KEY`

| Header ของคำขอ | ค่า | ใช้เมื่อ |
|---|---|---|
| `Authorization` | `Bearer <AI_API_KEY>` | ทุกคำขอ · ไม่ถูกต้อง → 401 จาก NGINX |
| `Content-Type` | `application/json` | ทุกคำขอ |
| `X-Item-Name` | ชื่อไฟล์แบบ URL-encoded | โหมดจำลองเท่านั้น ไม่ส่งชื่อไฟล์ลูกค้าไปเครื่องที่เช่า |
| `X-Attempt` | 1 · 2 · 3 | โหมดจำลอง ให้ `fail2` ถูกต้องแม้แต่ละครั้งไปคนละ mock |

```json
{"image_b64": "<ภาพ base64>", "imgsz": 640, "conf_threshold": 0.25}
```

`imgsz` และ `conf_threshold` เป็นตัวอย่าง ค่าจริงเลือกจาก validation แล้วใช้ค่าเดียวตลอด

คำตอบ 200:

```json
{"boxes": [{"cls": "car", "conf": 0.9134, "xyxy": [12, 40, 118, 96]}], "conf_threshold": 0.25, "imgsz": 640}
```

`boxes` มีทุกกรอบที่ `conf` ≥ 0.10 · เว็บนับเฉพาะกรอบที่ `conf` ≥ `conf_threshold` เป็น `answer` = `{"car", "bus", "truck"}`

| คำตอบ | ความหมาย | Dispatcher ทำอะไร |
|---|---|---|
| 200 | สำเร็จ | บันทึก `X-Upstream` และ `X-Request-Id` ตามที่ได้รับ แล้วคิดสถานะ |
| 401 | key ผิด | นับเป็นล้มเหลว 1 ครั้ง |
| 5xx · timeout · เชื่อมต่อไม่ได้ | ล้มเหลว | ลองใหม่จนครบ 3 ครั้ง |

**NGINX:** `least_conn` · `proxy_next_upstream error timeout non_idempotent` · `proxy_connect_timeout 1s` · `max_fails=1` · `client_max_body_size 32m` · HTTP 500 ไม่อยู่ใน `proxy_next_upstream` จึงไม่ถูกลองซ้ำที่ NGINX และ `data-attempts` นับตรง

```nginx
log_format hw '$request_id|$msec|$upstream_addr|$upstream_response_time|$request_time|$status|$request_method|$uri|hw-13a-4hkfa7';
add_header X-Request-Id $request_id always;
add_header X-Upstream   $upstream_addr always;
```

## 6. Outbox และ Dispatcher

### G3 · งานด่วน

เว็บเซิร์ฟเวอร์ปฏิเสธชุดด่วนที่เกิน 5 รายการก่อนเปิด transaction · ค่าด่วนเก็บที่ `batches.urgent` ใช้กับทุกรายการในชุด

### G4 · ลำดับ 4 : 1

หยิบงานใน 1 transaction:

1. `SELECT … FROM dispatcher_state FOR UPDATE` ทำให้หยิบได้ทีละ 1 รายการทั้งระบบ · `paused` → หยุด
2. หารายการด่วนและรายการปกติที่เก่าที่สุดที่เป็น `QUEUED` ด้วย `ORDER BY submitted_at, id FOR UPDATE SKIP LOCKED LIMIT 1`
3. มีด่วน และ (`urgent_streak` < 4 หรือไม่มีปกติรอ) → หยิบด่วน แล้ว `urgent_streak` + 1 · ไม่อย่างนั้นหยิบปกติ แล้วตั้ง `urgent_streak` = 0
4. ออก `seq` จาก `next_seq` · ตั้ง `PROCESSING` · commit ก่อนเรียกโมเดล

เรียกโมเดลพร้อมกันได้หลายรายการ (`DISPATCH_CONCURRENCY` ค่าเริ่มต้น 8) แต่ลำดับการหยิบเรียงทีละ 1 เสมอ

### G5 · ลองซ้ำ

- ลองซ้ำใน worker เดิม รายการคงเป็น `PROCESSING` และใช้ `seq` เดิม จึงไม่กระทบลำดับ G4
- `attempts` บันทึกก่อนส่งทุกครั้ง · รอ 0.5 และ 1 วินาทีระหว่างครั้ง · ครบ 3 → `ERROR`
- เว็บรีสตาร์ทระหว่างทำงาน: รายการ `PROCESSING` ที่ค้างทำต่อจาก `attempts` และ `seq` เดิม ไม่เกิน 3 ครั้งรวม
- ส่งใหม่ = สร้างรายการใหม่ `attempts` เริ่มที่ 0

### G6 · เพดาน 200

ใน transaction ที่บันทึกชุดปกติ: `pg_advisory_xact_lock` → นับ P → P + n > 200 ตอบ 429 โดยไม่บันทึก · ล็อกทำให้ 2 ชุดที่ส่งพร้อมกันไม่เกินเพดาน · ชุดด่วนข้ามขั้นนี้

## 7. ข้อกำหนดของเว็บเพื่อการตรวจ

### ส่วนที่ 1 · การเปิดระบบ

- `cd hw/app` → `cp .env.example .env` → `docker compose up -d --build` แล้ว `GET http://127.0.0.1:3430/api/health` ตอบ 200 `{"status":"ok"}` ภายใน 600 วินาที
- `.env.example`: `AI_MODE=mock` · `ENABLE_TEST_API=1` · `TEST_KEY=hw-test-key` · `BUG_MODE=0` · `MOCK_DELAY_MS=200` · `STUDENT_TAG=hw-13a-4hkfa7`
- service: `web` · `db` · `nginx` · `mock-ai-0` · `mock-ai-1`
- NGINX เขียนล็อกที่ `hw/app/logs/nginx_access.log` · ชุด 30 รายการเสร็จภายใน 60 วินาที

### ส่วนที่ 2 · บัญชีทดสอบ

รหัสผ่านทุกบัญชี `Hw-test-pass` เฉพาะโหมดจำลอง

| บัญชี | บทบาท | หน่วยงาน | หน้าที่เปิดได้ |
|---|---|---|---|
| `staff1` · `staff2` | ผู้ส่งงาน | `U1` · `U2` | `/submit` · `/results` |
| `reviewer1` | ผู้ตรวจทาน | ทุกหน่วยงาน | `/results` · `/report` |
| `admin1` | ผู้ดูแลระบบ | — | `/telemetry` |

### ส่วนที่ 3 · ตัวประมวลผลจำลองและ API ทดสอบ

- ผลมาจากชื่อไฟล์ ใช้เวลา `MOCK_DELAY_MS` ต่อรายการ · `poison` → 500 ทุกครั้ง · `fail2` → 500 เมื่อ `X-Attempt` ≤ 2
- API ทดสอบเปิดเมื่อ `ENABLE_TEST_API=1` และต้องมี `X-Test-Key: hw-test-key`

| API | ผล |
|---|---|
| `POST /api/test/reset` | ล้างรายการ ผล รายงาน และตัวนับ upstream · คงบัญชี · Dispatcher ทำงาน · `data-seq` เริ่มใหม่ (รายการแรกได้ 1) |
| `POST /api/test/dispatcher` | `{"paused": true}` หยุด · `{"paused": false}` เปิด |

### ส่วนที่ 4 · หน้าเว็บและ data-testid

| หน้า | `data-testid` |
|---|---|
| `/login` | `login-username` · `login-password` · `login-submit` · `login-error` |
| `/submit` | `submit-files` · `submit-urgent` · `submit-send` · `submit-error` |
| `/results` | `result-row` · `override-open` (เฉพาะผู้ตรวจทาน) |
| กล่องแก้ผล | `override-status` · `override-reason` · `override-submit` · `override-error` |
| `/report` | `report-date` · `report-row` · `report-export-csv` |
| `/telemetry` | `telemetry-pending` · `upstream-row` |
| ทุกหน้า | `build-stamp`: `STUDENT_TAG` · `AI_MODE` · commit แบบสั้น · เวลา UTC ของเซิร์ฟเวอร์ · โหมด GPU เพิ่ม instance id |

| แถว | แอตทริบิวต์ |
|---|---|
| `result-row` | `data-item` · `data-unit` · `data-urgent` · `data-status` · `data-original-status` · `data-seq` · `data-attempts` · `data-upstream` · `data-request-id` |
| `report-row` | `data-unit` · `data-ok-rate` · `data-alert` (`red`/`none`) · `data-total` · `data-n-ok` · `data-n-warn` · `data-n-alert` · `data-n-invalid` · `data-n-error` |
| `upstream-row` | `data-upstream` · `data-state` (`up`/`down`) · `data-count` |

- `data-state` = `down` เมื่อคำขอล่าสุดที่ส่งไป upstream นั้นล้มเหลว หรือไม่มีคำตอบใน 30 วินาทีขณะที่ upstream อื่นมี
- `X-Upstream` ที่มีหลายที่อยู่ (NGINX ลองตัวถัดไป): ตัวสุดท้ายคือผู้ตอบ ตัวก่อนหน้านับเป็นล้มเหลว
- `/results` ไม่แบ่งหน้า ≥ 300 แถว รายการใหม่อยู่บน · `/report` เปิดเป็นวันนี้ตาม Asia/Bangkok · `total` นับเฉพาะรายการที่ได้สถานะสุดท้าย
- commit ใน `build-stamp` อ่านจาก `.git` ที่ mount แบบอ่านอย่างเดียว จึงไม่ต้องแก้ไฟล์ใดหลัง clone

### ส่วนที่ 5 · สิ่งที่ชุดทดสอบของผู้สอนตรวจ

| รหัส | ตรวจ | ส่วนที่รองรับ |
|---|---|---|
| V1 | เปิดระบบ · ล็อกอิน 4 บัญชี · รายการปกติได้ `OK` | ส่วนที่ 1 · 2 |
| V2–V5 | R1 · R2 · R3 · R4 ที่ค่าขอบ | `web/lib/rules.ts` |
| V6 | ลำดับ G7 | `web/lib/rules.ts` |
| V7 · V8 | G1 · G2 · G3 | การตรวจชุดที่เซิร์ฟเวอร์ |
| V9 · V10 · V11 | G4 · G5 · G6 | หัวข้อ 6 |
| V12 | G8 | `overrides` |
| V13 | G9 · G10 · G11 | คำนวณด้วยจำนวนเต็ม เป็นหน่วย 0.1 |
| V14 | G12 | ตรวจสิทธิ์ที่เซิร์ฟเวอร์ทุกหน้าและทุก API |
| V15 · V16 | กระจายงาน 2 upstream · หยุด 1 ตัวแล้วไม่มี `ERROR` | NGINX `least_conn` + Failover |
| V17 | `BUG_MODE=1` ผิดอย่างน้อย 3 กติกา | `web/lib/rules.ts` |
