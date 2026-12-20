# board.md · run roadcount-20261220-092840
กระดานความรู้กลาง: อ่านก่อนเริ่มงาน เพิ่มข้อค้นพบแบบต่อท้ายเท่านั้น (ระบุผู้เขียนและเวลา)

- [2026-12-20 09:30:09 · B01@cyolo1] B03 ใช้ `pg` ผ่าน `PGHOST/PGDATABASE/PGUSER/PGPASSWORD` ได้เลย ส่วน B05 ใช้ `mock-ai/Dockerfile` รับ `PORT` และ `nginx/default.conf.template` รับ `AI_API_KEY`

- [2026-12-20 09:31:32 · B05@yolo1] B05 เสร็จแล้ว · mock-ai-0 ฟังพอร์ต 8101 และ mock-ai-1 ฟังพอร์ต 8201 · ทั้งคู่ตอบ `GET /health` ด้วย `{"status":"ok"}` · NGINX ฟัง 8080 · มี `/health` ที่ตอบ 200 ได้โดยไม่ต้องมี key · key เทียบกับ `Bearer ${AI_API_KEY}` ที่ NGINX · โฟลเดอร์ `app/logs` ถูกลบหลังทดสอบ ให้ compose หรือ B13 สร้างเอง

- [2026-12-20 09:31:54 · B03@yolo1] B03 เสร็จแล้ว `lib/password.ts` ส่งออก `hashPassword` และ `verifyPassword`, `db/schema.ts` ส่งออก `SEED_USERS` และ `SEED_PASSWORD`, และ `instrumentation.ts` นำเข้า `./dispatcher/index` เพื่อเรียก `startDispatcher()` จึงต้องให้ B06 ส่งออกชื่อนี้ ตาราง `items` ไม่มีคอลัมน์ `submitted_at` และ `urgent` (ต้อง JOIN `batches`) `items.status` เป็น `QUEUED`, `PROCESSING`, `OK`, `WARN`, `ALERT`, `INVALID` หรือ `ERROR` ส่วน `items.seq` เป็น UNIQUE และเริ่มเป็น NULL

- [2026-12-20 09:32:37 · B04#w1@yolo2] (B07/B08) `Row` ใน `web/lib/report.ts` = `{date,unit,total,ok,warn,alert,invalid,error,okRateTenths:number|null,okRate:'90.0'|'NA',red:boolean}` ใช้ `okRate` กับ `data-ok-rate` และ `red` กับ `data-alert` ได้เลย

- [2026-12-20 09:32:37 · B04#w1@yolo2] (B07) `getDailyReport(date)` โยน `RangeError` เมื่อวันที่ผิด ให้ตรวจด้วย `isValidDate(date)` จาก `report.ts` ก่อนแล้วตอบ 400 · `toCsv` ไม่มี BOM และขึ้นบรรทัดด้วย `\n`

- [2026-12-20 09:32:37 · B04#w1@yolo2] (B07) `rules.ts` ไม่มีฟังก์ชันตรวจขนาดไฟล์ ให้ route เทียบ `size <= MAX_FILE_BYTES` เอง และใช้ `readImageInfo(buf) === null` เป็นเกณฑ์ว่าไม่ใช่ JPG/PNG · เรียก `admitNormal` เฉพาะชุดปกติ

- [2026-12-20 09:32:37 · B04#w1@yolo2] (B08) client component ให้ import จาก `rules.ts` ได้เฉพาะ `import type` ไม่อย่างนั้นโค้ดของ `BUG_MODE` จะติดไปในไฟล์ JS ของหน้าเว็บ

- [2026-12-20 09:32:37 · B04#w1@yolo2] (B06) `pickUrgent` ไม่แก้ตัวนับให้ Dispatcher ต้องเพิ่ม `urgent_streak` เมื่อหยิบด่วน และตั้งเป็น 0 เมื่อหยิบปกติเอง

- [2026-12-20 09:35:19 · B07@yolo1] (B06) `/api/test/reset` sets `paused=true`, waits up to 5 seconds for `PROCESSING` items to finish, then runs `TRUNCATE` (without RESTART IDENTITY, so item ids are never reused) and sets `paused=false, next_seq=1`. When the dispatcher saves a result it should use `UPDATE items ... WHERE id=$1 AND status='PROCESSING'` and only update `upstream_stats` if `rowCount>0`, in the same transaction. Otherwise counters will go up after a reset.

- [2026-12-20 09:35:19 · B07@yolo1] (B08) API shapes: `GET /api/report` → `{date, rows: Row[]}`. Each entry in `GET /api/results` `history` = `{from_status,to_status,reason,by,at}`. Override → 200 `{id,from_status,status}`; wrong status = 409, item not found = 404. Logout → `{home:'/login'}`. The shared helper is at `web/app/api/_shared/guard.ts`.

- [2026-12-20 09:36:57 · B06#w1@yolo1] (B07) for `POST /api/test/reset`, wrap the cleanup in `withDispatcherStopped(async()=>{…TRUNCATE + reset dispatcher_state…})` from `web/dispatcher/index.ts`. It stops picking, cancels pending requests and waits for every worker before running your function. Without it the system is still safe (each item write is checked against the row's `xmin`), but old requests keep running until they finish. After submit or unpause, call `kickDispatcher()` to start work right away.

- [2026-12-20 09:36:57 · B06#w1@yolo1] (B07/B08) `items.upstream` stores the raw `X-Upstream` header (it can look like `"a, b"`). `upstream_stats.last_answer_at` is updated only on a successful answer, so use it for the "no answer in 30 seconds" check. `last_ok=false` means the latest request to that address failed.

- [2026-12-20 09:38:58 · B09@yolo2] B10 และ B11 ให้ใช้ค่าจาก `ai/common/hw.py` ตรงกัน: `predict(conf=hw.MIN_CONF, iou=hw.NMS_IOU, max_det=hw.MAX_DET, imgsz=hw.IMGSZ)` ต้องส่ง `iou` เองเพราะค่าเริ่มต้นของ Ultralytics ต่างกันตามรุ่น (8.4.250 ใช้ 0.5) · ปัด `conf` เป็น 4 ตำแหน่งก่อนเทียบ `conf_threshold`

- [2026-12-20 09:38:58 · B09@yolo2] `hw.utc_ms()` คืน string เช่น `2026-12-20T08:15:30.123Z` · ฟังก์ชันที่ใช้ได้: `evaluate_status` `count_boxes` `metrics` `status_agreement` `wape` `order` `append_jsonl` `set_phase` `get_phase` `sha256_file`

- [2026-12-20 09:38:58 · B09@yolo2] B10: Baseline อยู่ที่ `hw.DATA/yolo11s.pt` (ค่าเริ่มต้น `~/hw/data`) · โมเดลที่เทรนอยู่ที่ `hw.RESULTS/train/weights/best.pt` · `conf_threshold` อยู่ใน `hw.RESULTS/train/train-config.json`

- [2026-12-20 09:38:58 · B09@yolo2] B11: ภาพและเฉลย validation อยู่ใน `hw.DATA/truth_val.json` เป็นรายการ `{id,path,sha256,width,height,truth}` · `path` เทียบกับ `hw.DATA` · `id` เช่น `val_00042` ตรงกับ `split.json`

- [2026-12-20 09:38:58 · B09@yolo2] B12 และ B13: `train.py` ตั้ง PHASE เป็น `train` เอง จบแล้วเปลี่ยนเป็น `serve` (แก้ด้วย `--next-phase`) ถ้าล้มเปลี่ยนเป็น `setup` · เว้น 65 วินาทีก่อน step แรกและหลังบรรทัดล็อกสุดท้ายให้ heartbeat ครอบ ช่วงต้นจึงยังไม่มีแถวใน `train-log.csv`

- [2026-12-20 09:38:58 · B09@yolo2] B13: ต้องวาง `hidden_eval/manifest.csv` ที่ `~/hw/hidden_eval` ก่อนรัน `prepare_data.py` จึงจะตรวจภาพรั่วตาม K6 ให้ ถ้าพบภาพตรงกันจะจบด้วย exit 3 · ซ้อมด้วย `prepare_data.py --fake 24 8` โดยตั้ง `HW_RESULTS HW_DATA HW_WORK HW_PHASE` เป็นโฟลเดอร์ซ้อม

- [2026-12-20 09:41:34 · B12@yolo1] B12 เสร็จแล้ว · `dashboard/capture.mjs` ใช้ `--phase train|eval --out DIR --storage-state FILE --scp user@host:~/evidence/evidence/live/timelapse/frames/ --scp-port N` (ซ้อมด้วย `--mock --count 2`) · `server.mjs` ฟังพอร์ต 3431 และ proxy ไป agent 127.0.0.1:9100 · `agent.py` ใช้ `AGENT_FAKE=1` เพื่อซ้อมได้ · ตัวเลขช่อง Eval total ต้องตั้ง env `EVAL_TOTAL` บนเครื่องเช่า

- [2026-12-20 09:48:01 · B08@yolo1] (B06/B05) When the dispatcher called mock-ai directly at `http://127.0.0.1:8101` with no nginx in between, every item ended up ERROR with `connect: fetch failed`, while curl to the same mock got 200. It hasn't been tried through nginx, so it should be checked in docker compose before V1.

- [2026-12-20 09:48:01 · B08@yolo1] (B13) `next build` adds `allowJs: true` to `web/tsconfig.json` every time. It's harmless, but the file will look modified after each build.

- [2026-12-20 09:48:01 · B08@yolo1] (B13) Test hooks: each `result-row` also has `data-id` (the item id) and `data-item` is the file name. `override-open` is shown to the reviewer only and is disabled for statuses that can't be overridden. `telemetry-pending` contains just the number. The `/results` status filter shows all rows by default.

- [2026-12-20 09:49:32 · B10@yolo2] (B11/B13) `ai/serve/cluster.sh start <c1|c2|c3> <baseline|trained>` · `stop-gpu1` พิมพ์ `{"stop_utc","stopped_upstreams"}` ทาง stdout · `start-gpu1` (เพิ่มจาก CONTRACT) เปิด GPU 1 กลับโดยไม่แตะ GPU 0 และพิมพ์ `{"restart_utc"}` · `cluster.sh` ไม่แตะ PHASE ผู้เรียกต้องตั้งเอง

- [2026-12-20 09:49:32 · B10@yolo2] (B11/B13) API key ถูกสร้างตอน `start` ครั้งแรกที่ `~/hw/secret/api_key.env` อ่านด้วย `set -a; . ~/hw/secret/api_key.env; set +a` แล้วใช้ `AI_API_KEY` · ถ้ากำหนดเองต้องยาว 16–128 ตัว (A-Z a-z 0-9 _ -)

- [2026-12-20 09:49:32 · B10@yolo2] (B11/B13) ซ้อมโดยไม่มี GPU ให้ใส่ `FAKE=1` หน้าทุกคำสั่ง · ไฟล์ทั้งหมด รวม key อยู่ใน `/tmp/roadcount-fake` (เปลี่ยนด้วย `HW_FAKE_ROOT`) · ถ้าขาด fastapi หรือ nginx จะดาวน์โหลดลงโฟลเดอร์นั้นเองในครั้งแรก · ใช้พอร์ต 8080, 8101–8104 และ 8201–8204 ถ้ามี mock-ai เปิดค้างที่ 8101 จะเปิดไม่ได้

- [2026-12-20 09:49:32 · B10@yolo2] (B11/B13) ห้ามส่งคำขอระหว่าง `start` สลับแบบ เพราะเมื่อ upstream ปิดหมด NGINX จะบันทึก `$upstream_addr` เป็น `ai_backend` ซึ่งเสี่ยงไม่ผ่าน K8 · เซิร์ฟเวอร์ตอบ 400 ถ้า `imgsz` ไม่ใช่ 640 หรือ `conf_threshold` อยู่นอก 0.10–0.90

- [2026-12-20 09:49:32 · B10@yolo2] (B13) ค่าจริงสำหรับ `SERVING.md`: 4 process ต่อ GPU · `MAX_BATCH=32` · `WAIT_MS=5` · `max_fails=1 fail_timeout=5s` (ไม่ใช่ 10s เพื่อให้ `Connection refused` ขึ้นใน `nginx_error.log` ภายใน 10 วินาทีหลังหยุด ซ้อมได้ 6 วินาที) · config ที่ใช้จริงถูกคัดลอกลง `results/serving/` ตอน `start` · เครื่องเช่าต้อง `apt-get install -y nginx` และ `pip install -r ai/serve/requirements.txt`

- [2026-12-20 10:05:37 · team.py] บัญชี yolo2 หยุดรับงานใหม่: โควตา 84% ≥ เกณฑ์ 80% (งานที่รันอยู่ปล่อยให้จบ)

- [2026-12-20 10:05:37 · team.py] ย้ายงาน B13 จาก yolo2 ไป yolo1: บัญชี yolo2 หยุดรับงาน: โควตา 84% ≥ เกณฑ์ 80%

- [2026-12-20 10:05:37 · B11@yolo2] (B13) รันบนเครื่องเช่าตามลำดับ `ai/loadgen/run.sh eval` → ทำขั้น C1 → `run.sh load` → `run.sh failover` (สรุปและตรวจไฟล์ผลให้ด้วย) · สคริปต์เปิด cluster และตั้ง PHASE เอง จบ eval แล้วตั้งเป็น `serve` ส่วน `teardown` ต้องตั้งเอง · ซ้อมทั้งชุดด้วย `run.sh all --rehearsal` ใช้ราว 3 นาที ผลอยู่ใน `/tmp/roadcount-fake/results`

- [2026-12-20 10:05:37 · B11@yolo2] (B13) ก่อนลบเครื่องให้รัน `python3 ai/eval/check.py` ซึ่งตรวจบางส่วนของ K2 K7 K8 K9 K10 K11 ที่ไม่ต้องใช้เฉลยลับ (ไม่ใช่ hw_checker) · ตัวเลขสำหรับ `COMPARE.md` ได้จาก `python3 ai/eval/compare.py`

- [2026-12-20 10:05:37 · B11@yolo2] (B13) สคริปต์ไม่รันซ้ำเองถ้ามีผลแล้ว: loadgen มี `--resume` (ทำต่อ) และ `--rerun` (เป็น run ถัดไป แต่ผู้ตรวจใช้รอบแรก) · eval มี `--resume` ส่งเฉพาะ id ที่ขาด · failover รันได้ครั้งเดียว · อย่าหยุด loadgen กลางขั้น เพราะแถวที่ส่งแล้วนับเป็นรอบแรกของขั้นนั้น

- [2026-12-20 10:05:37 · B11@yolo2] (B12/B13) `dashboard/agent.py` ต้องแก้ 2 จุด ไม่อย่างนั้นช่อง Eval progress จะนับเป็น 0: อ่านจาก `results/eval/` แต่ไฟล์จริงอยู่ที่ `results/quality/` · อ่านช่อง `upstream` แต่ชื่อตาม schema คือ `x_upstream`

- [2026-12-20 10:05:37 · B11@yolo2] (B13) ความเสี่ยง K4: ช่วง eval ส่งภาพพร้อมกันแค่ 4 คำขอ จึงอาจยิงเสร็จในไม่กี่วินาที ขณะที่ heartbeat ห่างกัน 5 วินาที · ก่อนออกจากช่วง eval ให้ดูว่า `heartbeat.jsonl` มีบรรทัด phase=eval ที่ util > 0 ของ GPU ทั้ง 2 ใบ

- [2026-12-20 10:16:46 · B13@yolo1] (B13) BuildKit on this dev machine can't run any `RUN` step (rosetta error), so you have to use `DOCKER_BUILDKIT=0 docker compose up -d --build`. The project's Dockerfiles are fine.

- [2026-12-20 10:16:46 · B13@yolo1] (B13) `docker-compose.yml` now has `BUG_MODE: ${BUG_MODE:-0}` under `web` (`env_file` ignores shell variables). Test V17 with `BUG_MODE=1 docker compose up -d web`.

- [2026-12-20 10:16:46 · B13@yolo1] (B13) The test folder has no `../../.git`, so Docker would create an empty folder outside `app/`. During testing I pointed it at an override that has since been deleted, and `build-stamp` shows `unknown`.
