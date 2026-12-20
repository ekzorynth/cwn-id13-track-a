# CONTRACT · ข้อตกลงระหว่างบล็อก (RoadCount)

ทุกบล็อกต้องใช้ชื่อไฟล์ ฟังก์ชัน และรูปแบบข้อมูลตามนี้ · กติกาและเหตุผลอยู่ใน `docs/DESIGN.md` และ `docs/REQUIREMENTS.md` · ขัดกันเมื่อไรให้ยึดโจทย์ (`spec/README.md` และ `spec/PROBLEM.md`)

## เจ้าของไฟล์ (โฟลเดอร์ `app/`)

| บล็อก | ไฟล์ |
|---|---|
| B01 | `docker-compose.yml` `.env.example` `web/Dockerfile` `web/package.json` `web/package-lock.json` `web/tsconfig.json` `web/next.config.mjs` `web/.dockerignore` `web/app/layout.tsx` (ชั่วคราว) |
| B02 | `web/public/logo.png` |
| B03 | `web/db/schema.ts` `web/db/migrate.ts` `web/lib/db.ts` `web/lib/auth.ts` `web/instrumentation.ts` |
| B04 | `web/lib/rules.ts` `web/lib/report.ts` `web/lib/image.ts` `web/tests/rules.test.ts` |
| B05 | `mock-ai/` `nginx/` |
| B06 | `web/dispatcher/index.ts` `web/lib/ai.ts` |
| B07 | `web/app/api/**` |
| B08 | `web/app/**` ยกเว้น `api` · `web/components/**` |
| B09 | `ai/common/hw.py` `ai/train/**` |
| B10 | `ai/serve/**` |
| B11 | `ai/eval/**` `ai/loadgen/**` |
| B12 | `dashboard/**` |
| B13 | รวมและทดสอบ แก้ได้ทุกไฟล์ |

## เว็บ

- Next.js 15 App Router · TypeScript strict · React 19 · ไลบรารีฐานข้อมูล `pg` อย่างเดียว · ทดสอบด้วย `node --test` ผ่าน `tsx` · CSS เขียนเองใน `web/app/globals.css` · ห้ามโหลดฟอนต์หรือไฟล์จากอินเทอร์เน็ตตอนรัน
- **ห้ามมี `middleware.ts`** (จำกัดขนาด body และทำให้ชุดภาพ 150 MB พัง) ตรวจสิทธิ์ในแต่ละหน้าและแต่ละ route
- `next.config.mjs` ใช้ `output: 'standalone'` · image `node:22-alpine` แบบ multi-stage · ไม่มีขั้นตอนที่ต้องต่อฐานข้อมูลตอน build · หน้าและ route ที่อ่านข้อมูลใช้ `dynamic = 'force-dynamic'`
- `docker-compose.yml`: service `web` `db` `nginx` `mock-ai-0` `mock-ai-1` เท่านั้น · เผยพอร์ตเฉพาะ `127.0.0.1:3430:3000` · `postgres:17-alpine` มี healthcheck · `nginx:1.28-alpine` · mount `./logs:/logs` ให้ nginx · mount `../../.git:/repo-git:ro` ให้ web ใช้อ่าน commit แบบสั้น (ไม่มีหรืออ่านไม่ได้ → `unknown` ห้ามล้ม) · ใช้ค่าใน `.env` ได้โดยไม่แก้ไฟล์
- `.env.example`: `AI_MODE=mock` `ENABLE_TEST_API=1` `TEST_KEY=hw-test-key` `BUG_MODE=0` `MOCK_DELAY_MS=200` `STUDENT_TAG=hw-13a-4hkfa7` `AI_BASE_URL=http://nginx:8080` `AI_API_KEY=mock-only-key` `VAST_INSTANCE_ID=` `DISPATCH_CONCURRENCY=8` `POSTGRES_PASSWORD=hw-local-only` `SESSION_SECRET=hw-local-only-session` `CONF_THRESHOLD=0.25` `IMGSZ=640`

### `web/lib/db.ts`
`export const pool: Pool` · `export async function tx<T>(fn:(c:PoolClient)=>Promise<T>):Promise<T>`

### `web/db/schema.ts` และ `migrate.ts`
`export const SCHEMA_SQL: string` (CREATE TABLE IF NOT EXISTS ตาม ER) · `export async function migrate()` ใช้ advisory lock ทำซ้ำได้ seed 4 บัญชีและ `dispatcher_state` 1 แถว (`id=1, paused=false, urgent_streak=0, next_seq=1`) · ดัชนีบน `items(status, id)` และ `batches(submitted_at)`

### `web/instrumentation.ts`
`register()` เฉพาะ `NEXT_RUNTIME==='nodejs'`: รอฐานข้อมูล → `migrate()` → `startDispatcher()` (ป้องกันการเริ่มซ้ำ)

### `web/lib/auth.ts`
`type User={id:number;username:string;role:'staff'|'reviewer'|'admin';unit:'U1'|'U2'|null}` · `login(username,password):Promise<User|null>` · `setSession(user)` `clearSession()` `getUser():Promise<User|null>` · cookie `hw_session` ลงนาม HMAC ด้วย `SESSION_SECRET` `httpOnly` `sameSite=lax` ไม่ใส่ `secure` (รันบน http) · รหัสผ่านเก็บด้วย `scrypt` · `homeFor(role)`: staff → `/submit` · reviewer → `/results` · admin → `/telemetry`

### `web/lib/rules.ts` (กติกาอยู่ที่นี่ที่เดียว)
- `type Status='OK'|'WARN'|'ALERT'|'INVALID'` · `type FinalStatus=Status|'ERROR'` · `type Answer={car:number;bus:number;truck:number}`
- `evaluateStatus(answer:Answer, image:{width:number;height:number}):Status` · `worst(list:Status[]):Status`
- `checkBatch(count:number, urgent:boolean):string|null` (ข้อความไทย หรือ `null` เมื่อผ่าน) · `MAX_FILE_BYTES=5242880`
- `admitNormal(pending:number,n:number):{ok:true}|{ok:false;retryAfter:number}` · `pickUrgent(state:{urgentStreak:number;hasUrgent:boolean;hasNormal:boolean}):boolean` · `MAX_ATTEMPTS=3` · `PENDING_LIMIT=200`
- `checkReason(reason:string):string|null` นับ code point หลัง trim
- `BUG_MODE=1` ทำให้ผิด 3 ข้อตาม `docs/BUGS-SECRET.md` เท่านั้น · อ่าน env ตอนเรียก · ห้ามบอกใบ้ในหน้าเว็บหรือล็อก

### `web/lib/report.ts`
`okRateTenths(ok,warn,alert):number|null` จำนวนเต็มหน่วย 0.1 ปัดครึ่งขึ้น · `formatRate(t:number|null):string` (`90.0` หรือ `NA`) · `isRed(t:number|null):boolean` · `bangkokToday():string` · `getDailyReport(date):Promise<Row[]>` คืน U1 และ U2 เสมอ ใช้สถานะหลังแก้ · `toCsv(rows):string`

### `web/lib/image.ts`
`readImageInfo(buf:Buffer):{type:'jpeg'|'png';width:number;height:number}|null` อ่าน header เอง ไม่ใช้ไลบรารี · ไบต์เติมท้ายไฟล์ไม่ทำให้ล้ม

### `web/lib/ai.ts` และ `web/dispatcher/index.ts`
- `callModel(item,attempt):Promise<{ok:true;raw;answer:Answer;upstream:string|null;requestId:string|null}|{ok:false;error:string;upstream:string|null;requestId:string|null}>` timeout 60 วินาที · ส่ง `X-Item-Name` (encodeURIComponent) และ `X-Attempt` เฉพาะ `AI_MODE=mock`
- `startDispatcher():void` · หยิบงานตาม DESIGN หัวข้อ 6 · เสร็จแล้วบันทึก `status` และ `original_status` พร้อมกัน · อัปเดต `upstream_stats` โดยแยกที่อยู่ที่คั่นด้วยจุลภาค: ตัวสุดท้ายคือผู้ตอบ ตัวก่อนหน้าคือล้มเหลว
- reset ระหว่างที่งานค้างอยู่: ผลของงานเก่าต้องไม่ทำให้ระบบล้ม และต้องไม่เพิ่มตัวนับหลัง reset

### API ของเว็บ

| Route | ผู้ใช้ | รายละเอียด |
|---|---|---|
| `GET /api/health` | ทุกคน | 200 `{"status":"ok"}` เมื่อฐานข้อมูลพร้อมและ migrate แล้ว ไม่อย่างนั้น 503 |
| `POST /api/auth/login` `POST /api/auth/logout` | ทุกคน | JSON `username` `password` → 200 `{home}` · ผิด 401 |
| `POST /api/submit` | staff | multipart: `files` หลายไฟล์ · `urgent` = `true`/`false` → 201 `{batchId,count}` · ผิด 400 · คิวเต็ม 429 + `Retry-After` · ทุกกรณีที่ผิดมี `{error}` ภาษาไทย · **เซิร์ฟเวอร์ตรวจเสมอ** |
| `GET /api/results` | staff reviewer | `{items:[{id,name,unit,urgent,status,original_status,seq,attempts,upstream,request_id,answer,error,submitted_at,history}]}` ใหม่อยู่บน ไม่มีข้อมูลภาพ ไม่จำกัดจำนวน |
| `POST /api/results/[id]/override` | reviewer | JSON `status` `reason` · เฉพาะรายการที่สถานะเป็น OK WARN ALERT INVALID |
| `GET /api/report?date=` `GET /api/report/csv?date=` | reviewer | ตาม `report.ts` · CSV ขึ้นต้นด้วยหัวคอลัมน์ ไม่มี BOM |
| `GET /api/telemetry` | admin | `{pending,upstreams:[{upstream,state,count}]}` |
| `POST /api/test/reset` `POST /api/test/dispatcher` | header `X-Test-Key` | ปิดอยู่ → 404 · key ผิด → 403 · reset รอ/ยกเลิกงานค้างก่อนคืน 200 |

ไม่ล็อกอิน → API 401 · ไม่มีสิทธิ์ → 403 · หน้าเว็บไม่มีสิทธิ์ → `redirect('/login')` และ `/login` ต้องไม่ redirect กลับอัตโนมัติ

## โหมดจำลอง

- mock ฟังพอร์ต 8101 (`mock-ai-0`) และ 8201 (`mock-ai-1`) · `GET /health` · `POST /v1/detect` ตาม DESIGN หัวข้อ 5 · Node.js ไม่มี dependency
- NGINX ฟัง 8080 · API key จาก env ผ่าน template ของ image พร้อม `NGINX_ENVSUBST_FILTER` เพื่อไม่แทนค่าตัวแปร `$request_id` · log format `hw` ตามโจทย์ป้าย `hw-13a-4hkfa7` · เขียน `/logs/nginx_access.log` และ `/logs/nginx_error.log`

## AI (Python 3.10+ บนเครื่องที่เช่า)

- `ai/common/hw.py`: `NONCE="4hkfa772r3rn"` `TAG="hw-13a-4hkfa7"` `SEED=2629788080` (คำนวณจาก nonce และ assert) · `RESULTS` = env `HW_RESULTS` หรือ `~/hw/results` · `PHASE_FILE` = env `HW_PHASE` หรือ `~/hw/PHASE` · `HIDDEN` = env `HW_HIDDEN` หรือ `~/hw/hidden_eval` · `order(ids)` · `utc_ms()` · `set_phase(name)` · กติกาและตัวชี้วัดฉบับ Python · `append_jsonl(path,row)` flush ทุกบรรทัด
- เขียนไฟล์ผลลง `RESULTS` ขณะรันเท่านั้น รูปแบบไฟล์ตาม `spec/README.md` หัวข้อ "รูปแบบของไฟล์ผล" ทุกช่อง
- `ai/train/prepare_data.py`: โหลดเฉพาะ split `train` และ `validation` (ห้ามโหลด `test`) แปลง 12 → 3 คลาสตามโจทย์ · `DATA-CARD.md` `split.json` `class-map.json` · sha256 ของไฟล์ภาพที่ใช้จริง · ยืนยันจำนวน 2,634 และ 458
- `ai/train/train.py`: YOLO11s `imgsz=640` seed จาก `hw.py` · 1 batch = 1 optimizer step (`nbs=batch`) · `train-log.csv` ทุก step · `val-log.csv` ทุก epoch (`val_metric` = mAP50) · หยุดเองเมื่อครบ `TRAIN_MAX_MINUTES` (ค่าเริ่มต้น 40) โดยจบ epoch ปัจจุบันและยังได้ `best.pt` · จบแล้วเลือก `conf_threshold` จาก validation ด้วย `status_agreement` ในช่วง `train` เดียวกัน · เขียน `train-config.json` `curves.png` `model-card.json` `weights/best.pt` · ทั้งช่วง `train` ไม่เกิน 55 นาที
- `ai/serve/server.py`: FastAPI `POST /v1/detect` `GET /health` · env `MODEL=baseline|trained` `MAX_BATCH` `WAIT_MS` `PORT` `FAKE=1` (ไม่ใช้ torch สำหรับซ้อม) · Baseline แปลงคลาส COCO 2 · 5 · 7
- `ai/serve/cluster.sh start <c1|c2|c3> <baseline|trained>` `stop` `stop-gpu1` `status` · c1: 8101 `MAX_BATCH=1` · c2: 8101 `MAX_BATCH=32` · c3: 8101–8104 และ 8201–8204 · ตั้ง `CUDA_VISIBLE_DEVICES` · รอ `/health` ครบก่อนคืน · สลับ nginx config ด้วย reload โดยไม่ตัดล็อก
- NGINX บนเครื่องเช่า: `ai/serve/nginx.conf` (c3) `nginx_c1.conf` `nginx_c2.conf` · API key `include /root/hw/secret/api_key.conf` ห้ามมีค่าจริงในไฟล์ · access log ไฟล์เดียวต่อเนื่อง ห้ามตัด
- `ai/eval/run_eval.py --set val|hidden --model baseline|trained`: ผ่าน NGINX 1 คำขอต่อรายการ พร้อมกัน 4 · hidden เรียงตาม `ORDER` · ห้ามส่งซ้ำ · `val_predictions.jsonl` เก็บทั้ง 2 โมเดลและมี `truth` · `ai/eval/compare.py` คำนวณตัวชี้วัดบน validation
- `ai/loadgen/loadgen.py --config c1|c2|c3`: ตาม protocol วัด Serving ทุกข้อ · `ai/loadgen/failover.py` · `ai/loadgen/summarize.py` สร้าง `summary.json` จาก `loadgen_raw.jsonl` เท่านั้น · มีเทสต์ percentile ตามตัวอย่างในโจทย์ · โหมดสั้นสำหรับซ้อม `--rehearsal` เขียนคนละโฟลเดอร์
- `dashboard/agent.py` (บนเครื่องเช่า 127.0.0.1:9100 ส่งสถานะเป็น JSON) · `dashboard/server.mjs` + `index.html` (เครื่องเรา 1280 × 720 · 4 ช่องตามโจทย์) · `dashboard/capture.mjs` จับทุก 20 วินาทีตามเวลาจริงไม่สะสมความคลาด · ชื่อ `train_0001.jpg` `eval_0001.jpg` · JPEG quality 70 ≤ 150 KB · ส่งขึ้นเครื่องเช่าทันทีด้วย `scp` · หน้า Vast.ai ใช้ storage state จาก path ที่ส่งเข้ามา และเบลออีเมล ยอดเงิน และ key ก่อนจับทุกภาพ ถ้าเบลอไม่สำเร็จห้ามบันทึกภาพ
