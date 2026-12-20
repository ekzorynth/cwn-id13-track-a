#!/usr/bin/env node
// RoadCount smoke test (บล็อก B13) · เรียกเว็บผ่าน HTTP จริงตาม spec/README.md
// "ข้อกำหนดของเว็บเพื่อการตรวจ" ส่วนที่ 5 (V1–V17)
//
// ใช้:  cd app && cp .env.example .env && docker compose up -d --build
//       node smoke/smoke.mjs                 # ครบ V1–V17 (V16 V17 สั่ง docker compose เอง)
//       node smoke/smoke.mjs --only V2,V9     # เฉพาะบางข้อ
//       node smoke/smoke.mjs --skip-docker    # ข้าม V16 V17 (ไม่แตะ container)
// env:  BASE_URL (ค่าเริ่มต้น http://127.0.0.1:3430) · TEST_KEY (hw-test-key)
// ผล:   ตารางทาง stdout และ smoke/last-run.json · exit 0 เมื่อผ่านทุกข้อที่รัน
//
// หมายเหตุ: หน้า /results /report /telemetry วาดแถวฝั่ง client จาก /api/results /api/report
// /api/telemetry จึงตรวจค่าของ data-* จาก API เหล่านั้น และตรวจว่าชื่อ data-testid/แอตทริบิวต์
// ทุกตัวมีอยู่ใน HTML หรือไฟล์ JS ของหน้านั้นจริง

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3430').replace(/\/$/, '');
const TEST_KEY = process.env.TEST_KEY || 'hw-test-key';
const PASSWORD = 'Hw-test-pass';
const ACCESS_LOG = path.join(APP, 'logs', 'nginx_access.log');
const FINAL = new Set(['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR']);

const args = process.argv.slice(2);
const onlyArg = args.find((a, i) => args[i - 1] === '--only') ?? args.find((a) => a.startsWith('--only='))?.slice(7);
const ONLY = onlyArg ? new Set(onlyArg.split(',').map((s) => s.trim().toUpperCase())) : null;
const SKIP_DOCKER = args.includes('--skip-docker');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

// ---------- ตัวช่วย HTTP ----------

class Session {
  constructor(name) {
    this.name = name;
    this.cookie = '';
  }
  async req(method, url, { json, body, headers = {}, redirect = 'manual' } = {}) {
    const h = { ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let payload = body;
    if (json !== undefined) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(json);
    }
    const res = await fetch(BASE + url, { method, headers: h, body: payload, redirect });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) {
      const m = /^hw_session=([^;]*)/.exec(c);
      if (m) this.cookie = m[1] ? `hw_session=${m[1]}` : '';
    }
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* ไม่ใช่ JSON */
    }
    return { status: res.status, headers: res.headers, text, data };
  }
  get(url, o) {
    return this.req('GET', url, o);
  }
  post(url, o) {
    return this.req('POST', url, o);
  }
}

const anon = new Session('anon');
const S = {};

async function login(username) {
  const s = new Session(username);
  const r = await s.post('/api/auth/login', { json: { username, password: PASSWORD } });
  if (r.status !== 200) throw new Error(`login ${username} → ${r.status} ${r.text}`);
  s.home = r.data?.home;
  return s;
}

async function testApi(url, json) {
  const r = await anon.post(url, { json, headers: { 'x-test-key': TEST_KEY } });
  if (r.status !== 200) throw new Error(`${url} → ${r.status} ${r.text}`);
  return r;
}
const reset = () => testApi('/api/test/reset', {});
const pause = (paused) => testApi('/api/test/dispatcher', { paused });

// ---------- สร้างไฟล์ภาพ (header JPG/PNG จริง ขนาดอ่านจากตัวไฟล์) ----------

function jpeg(w, h, size = 0) {
  const sof = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
  const core = Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])]);
  if (size <= core.length) return core;
  return Buffer.concat([core, Buffer.alloc(size - core.length)]); // เติมไบต์ท้ายไฟล์
}

function png(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8;
  b[25] = 2;
  return b;
}

/** files: [{name, w?, h?, size?, buf?}] */
async function submit(session, files, urgent = false) {
  const fd = new FormData();
  for (const f of files) {
    const buf = f.buf ?? jpeg(f.w ?? 640, f.h ?? 640, f.size ?? 0);
    fd.append('files', new Blob([buf], { type: f.type ?? 'image/jpeg' }), f.name);
  }
  fd.append('urgent', urgent ? 'true' : 'false');
  return session.post('/api/submit', { body: fd });
}

async function submitOk(session, files, urgent = false) {
  const r = await submit(session, files, urgent);
  if (r.status !== 201) throw new Error(`submit ${files.length} (urgent=${urgent}) → ${r.status} ${r.text}`);
  return r.data;
}

const many = (n, name = (i) => `c5_b0_t0_n${i + 1}.jpg`) => Array.from({ length: n }, (_, i) => ({ name: name(i) }));

async function items(session = S.reviewer) {
  const r = await session.get('/api/results');
  if (r.status !== 200) throw new Error(`/api/results → ${r.status}`);
  return r.data.items;
}

/** รอจนรายการทั้งหมด (เห็นโดย reviewer) ได้สถานะสุดท้าย และมีอย่างน้อย expected รายการ */
async function waitFinal(expected, timeoutMs = 60000) {
  const t0 = Date.now();
  for (;;) {
    const list = await items();
    if (list.length >= expected && list.every((it) => FINAL.has(it.status))) return { list, ms: Date.now() - t0 };
    if (Date.now() - t0 > timeoutMs) {
      const left = list.filter((it) => !FINAL.has(it.status)).length;
      throw new Error(`ไม่ได้สถานะสุดท้ายครบใน ${timeoutMs} ms (มี ${list.length}/${expected} ยังค้าง ${left})`);
    }
    await sleep(300);
  }
}

function docker(...a) {
  return execFileSync('docker', ['compose', ...a], { cwd: APP, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
}
function dockerEnv(env, ...a) {
  return execFileSync('docker', ['compose', ...a], { cwd: APP, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
}

async function waitHealth(timeoutMs = 600000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await anon.get('/api/health');
      if (r.status === 200 && r.data?.status === 'ok') return Date.now() - t0;
    } catch {
      /* ยังไม่ขึ้น */
    }
    if (Date.now() - t0 > timeoutMs) throw new Error('health ไม่ตอบ 200');
    await sleep(1000);
  }
}

// ---------- ตัวตรวจ ----------

class Check {
  constructor() {
    this.fails = [];
    this.notes = [];
  }
  ok(cond, msg) {
    if (!cond) this.fails.push(msg);
    return !!cond;
  }
  eq(actual, expected, msg) {
    return this.ok(actual === expected, `${msg}: ได้ ${JSON.stringify(actual)} ต้องได้ ${JSON.stringify(expected)}`);
  }
  note(m) {
    this.notes.push(m);
  }
}

const byName = (list, name) => list.filter((it) => it.name === name);

// ---------- กรณีกติกา R1–R4 G7 (ใช้ซ้ำใน V17) ----------

const RULE_CASES = {
  R1: [
    ['TC-R1-1', 'c15_b0_t0.jpg', 640, 640, 'OK'],
    ['TC-R1-2', 'c16_b0_t0.jpg', 640, 640, 'WARN'],
    ['TC-R1-3', 'c17_b0_t0.jpg', 640, 640, 'WARN'],
    ['TC-R1-4', 'c30_b0_t0.jpg', 640, 640, 'WARN'],
    ['TC-R1-5', 'c31_b0_t0.jpg', 640, 640, 'ALERT'],
    ['TC-R1-6', 'c32_b0_t0.jpg', 640, 640, 'ALERT'],
  ],
  R2: [
    ['TC-R2-1', 'c7_b3_t0.jpg', 640, 640, 'OK'],
    ['TC-R2-2', 'c6_b4_t0.jpg', 640, 640, 'OK'],
    ['TC-R2-3', 'c5_b5_t0.jpg', 640, 640, 'WARN'],
  ],
  R3: [
    ['TC-R3-1', 'c9_b0_t7.jpg', 640, 640, 'WARN'],
    ['TC-R3-2', 'c8_b0_t8.jpg', 640, 640, 'ALERT'],
    ['TC-R3-3', 'c7_b0_t9.jpg', 640, 640, 'ALERT'],
  ],
  R4: [
    ['TC-R4-1', 'c5_b0_t0.jpg', 640, 319, 'INVALID'],
    ['TC-R4-2', 'c5_b0_t0.jpg', 640, 320, 'OK'],
    ['TC-R4-3', 'c5_b0_t0.jpg', 640, 321, 'OK'],
  ],
  G7: [
    ['TC-PRI-1', 'c2_b0_t8.jpg', 640, 319, 'INVALID'],
    ['TC-MOCK-1', 'photo.jpg', 640, 640, 'OK'],
  ],
};

/** ส่งทุกกรณีของกติกา (ชุดละกติกา ด้วย PNG/JPG สลับ) แล้วคืน {rule: [{tc, want, got, attempts}]} */
async function runRuleCases(rules) {
  await reset();
  // ชื่อซ้ำกันได้ (R4) จึงจับคู่ตามลำดับการส่ง: ส่งทีละชุด 1 รายการ
  const sent = [];
  for (const rule of rules) {
    for (const [tc, name, w, h, want] of RULE_CASES[rule]) {
      const buf = tc === 'TC-R4-3' ? png(w, h) : jpeg(w, h);
      const d = await submitOk(S.staff1, [{ name, buf }]);
      sent.push({ rule, tc, name, w, h, want, batchId: d.batchId });
    }
  }
  const { list } = await waitFinal(sent.length);
  // /api/results เรียงใหม่อยู่บน → ย้อนกลับให้ตรงลำดับที่ส่ง
  const asc = [...list].sort((a, b) => a.id - b.id);
  const out = {};
  sent.forEach((s, i) => {
    const it = asc[i];
    (out[s.rule] ??= []).push({ tc: s.tc, name: s.name, size: `${s.w}x${s.h}`, want: s.want, got: it?.status, item: it?.name });
  });
  return out;
}

// ---------- V1–V17 ----------

const TESTS = {};

TESTS.V1 = async (c) => {
  const r = await anon.get('/api/health');
  c.eq(r.status, 200, 'health status');
  c.eq(r.data?.status, 'ok', 'health body');
  const homes = { staff1: '/submit', staff2: '/submit', reviewer1: '/results', admin1: '/telemetry' };
  for (const [u, home] of Object.entries(homes)) {
    const s = await login(u);
    c.eq(s.home, home, `home ของ ${u}`);
    const pg = await s.get(home);
    c.eq(pg.status, 200, `เปิด ${home} ด้วย ${u}`);
    c.ok(pg.text.includes('data-testid="build-stamp"') && pg.text.includes('hw-13a-4hkfa7') && pg.text.includes('mock'),
      `build-stamp ใน ${home} ต้องมี STUDENT_TAG และ AI_MODE`);
  }
  for (const [u, p] of [['staff1', 'wrong-pass'], ['nobody', PASSWORD], ['admin1', '']]) {
    const s = new Session('x');
    const bad = await s.post('/api/auth/login', { json: { username: u, password: p } });
    c.eq(bad.status, 401, `รหัสผิด ${u}`);
    c.ok(!s.cookie, `รหัสผิด ${u} ต้องไม่ได้ cookie`);
  }
  const lp = await anon.get('/login');
  c.eq(lp.status, 200, '/login ไม่ redirect');
  for (const id of ['login-username', 'login-password', 'login-submit']) c.ok(lp.text.includes(`data-testid="${id}"`), `/login มี ${id}`);
  await reset();
  await submitOk(S.staff1, [{ name: 'c3_b1_t0.jpg' }]);
  const { list } = await waitFinal(1, 30000);
  c.eq(list[0]?.status, 'OK', 'รายการปกติ');
  c.eq(list[0]?.original_status, 'OK', 'original_status');
  c.eq(list[0]?.seq, 1, 'data-seq แรกหลัง reset');
  c.eq(list[0]?.attempts, 1, 'data-attempts');
  c.ok(!!list[0]?.upstream && !!list[0]?.request_id, 'มี upstream และ request_id');
};

function ruleTest(rule) {
  return async (c) => {
    const res = await runRuleCases([rule]);
    for (const x of res[rule]) c.eq(x.got, x.want, `${x.tc} ${x.name} ${x.size}`);
  };
}
TESTS.V2 = ruleTest('R1');
TESTS.V3 = ruleTest('R2');
TESTS.V4 = ruleTest('R3');
TESTS.V5 = ruleTest('R4');
TESTS.V6 = ruleTest('G7');

TESTS.V7 = async (c) => {
  await reset();
  // G1: 0 · 1 · 2 · 29 · 30 · 31
  const r0 = await submit(S.staff1, []);
  c.eq(r0.status, 400, 'G1 0 ภาพ');
  c.ok(typeof r0.data?.error === 'string' && r0.data.error.length > 0, 'G1 0 ภาพมีข้อความ error');
  let expected = 0;
  for (const n of [1, 2, 29, 30]) {
    const r = await submit(S.staff1, many(n, (i) => `c5_b0_t0_g1n${n}_${i + 1}.jpg`));
    c.eq(r.status, 201, `G1 ${n} ภาพ`);
    if (r.status === 201) expected += n;
  }
  const r31 = await submit(S.staff1, many(31, (i) => `c5_b0_t0_g1n31_${i + 1}.jpg`));
  c.eq(r31.status, 400, 'G1 31 ภาพ');
  // G2: ขนาดไฟล์
  for (const [size, want] of [[5242879, 201], [5242880, 201], [5242881, 400]]) {
    const r = await submit(S.staff1, [{ name: `c5_b0_t0_s${size}.jpg`, size }, { name: 'c5_b0_t0_pair.jpg' }]);
    c.eq(r.status, want, `G2 ไฟล์ ${size} ไบต์`);
    if (r.status === 201) expected += 2;
  }
  // G2: ไฟล์ข้อความเปลี่ยนนามสกุล ปนกับภาพปกติ 2 ไฟล์
  const fake = await submit(S.staff1, [
    { name: 'c5_b0_t0_ok1.jpg' },
    { name: 'notes.jpg', buf: Buffer.from('นี่ไม่ใช่ภาพ แค่ไฟล์ข้อความ\n', 'utf8'), type: 'image/jpeg' },
    { name: 'c5_b0_t0_ok2.jpg' },
  ]);
  c.eq(fake.status, 400, 'G2 ไฟล์ข้อความ .jpg');
  const after = await items();
  c.eq(after.length, expected, 'จำนวนแถวหลังชุดที่ถูกปฏิเสธ (ไม่มีแถวใหม่)');
  c.ok(!after.some((it) => /g1n31_|s5242881|notes|_ok[12]/.test(it.name)), 'ไม่มีรายการของชุดที่ถูกปฏิเสธ');
  // ชุด 30 รายการเสร็จภายใน 60 วินาที
  await reset();
  await submitOk(S.staff1, many(30, (i) => `c5_b0_t0_t30_${i + 1}.jpg`));
  const { ms } = await waitFinal(30, 60000);
  c.note(`ชุด 30 รายการได้สถานะสุดท้ายใน ${(ms / 1000).toFixed(1)} วินาที`);
  // หน้า submit มี testid
  const pg = await S.staff1.get('/submit');
  for (const id of ['submit-files', 'submit-urgent', 'submit-send']) c.ok(pg.text.includes(`data-testid="${id}"`), `/submit มี ${id}`);
  c.ok(/type="file"[^>]*multiple|multiple[^>]*type="file"/.test(pg.text), 'submit-files เป็น input file แบบ multiple');
};

TESTS.V8 = async (c) => {
  await reset();
  for (const [n, want] of [[4, 201], [5, 201], [6, 400]]) {
    const r = await submit(S.staff2, many(n, (i) => `c5_b0_t0_u${n}_${i + 1}.jpg`), true);
    c.eq(r.status, want, `G3 ด่วน ${n} ภาพ`);
  }
  const { list } = await waitFinal(9);
  c.eq(list.length, 9, 'จำนวนรายการด่วนที่รับ');
  c.ok(list.every((it) => it.urgent === true), 'data-urgent = true ทุกรายการด่วน');
  c.ok(!list.some((it) => it.name.includes('_u6_')), 'ไม่มีรายการของชุดด่วน 6');
  await submitOk(S.staff2, [{ name: 'c5_b0_t0_normal.jpg' }], false);
  const l2 = (await waitFinal(10)).list;
  c.eq(byName(l2, 'c5_b0_t0_normal.jpg')[0]?.urgent, false, 'data-urgent = false ของชุดปกติ');
};

TESTS.V9 = async (c) => {
  await reset();
  await pause(true);
  await submitOk(S.staff1, many(10, (i) => `c5_b0_t0_n${i + 1}.jpg`), false);
  await submitOk(S.staff1, many(5, (i) => `c5_b0_t0_ua${i + 1}.jpg`), true);
  await submitOk(S.staff2, many(5, (i) => `c5_b0_t0_ub${i + 1}.jpg`), true);
  await pause(false);
  const { list } = await waitFinal(20);
  const seqs = list.map((it) => it.seq).sort((a, b) => a - b);
  c.ok(seqs.every((s, i) => s === i + 1), `data-seq ต้องเป็น 1..20 ต่อเนื่อง ได้ ${seqs.join(',')}`);
  const order = [...list].sort((a, b) => a.seq - b.seq);
  const pattern = order.map((it) => (it.urgent ? 'U' : 'N')).join('');
  c.eq(pattern, 'UUUUNUUUUNUUNNNNNNNN', 'ลำดับ (ด่วน 4 · ปกติ 1 · ด่วน 4 · ปกติ 1 · ด่วน 2 · ปกติ 8)');
  // เงื่อนไขทั่วไป: ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ · ด่วนทุกรายการถูกหยิบก่อนปกติรายการที่ 3
  let run = 0;
  let normalsLeft = 10;
  let worst = 0;
  for (const it of order) {
    if (it.urgent) {
      run++;
      if (normalsLeft > 0) worst = Math.max(worst, run);
    } else {
      run = 0;
      normalsLeft--;
    }
  }
  c.ok(worst <= 4, `ด่วนติดกันสูงสุด ${worst} ขณะมีปกติรอ`);
  const thirdNormal = order.filter((it) => !it.urgent)[2]?.seq ?? 0;
  const lastUrgent = Math.max(...order.filter((it) => it.urgent).map((it) => it.seq));
  c.ok(lastUrgent < thirdNormal, `ด่วนสุดท้าย seq ${lastUrgent} ต้องก่อนปกติรายการที่ 3 seq ${thirdNormal}`);
  // ลำดับภายในกลุ่มตามเวลาส่ง
  const ua = order.filter((it) => it.name.includes('_ua')).map((it) => it.seq);
  const ub = order.filter((it) => it.name.includes('_ub')).map((it) => it.seq);
  c.ok(Math.max(...ua) < Math.min(...ub), 'ชุดด่วนที่ส่งก่อนถูกหยิบก่อน');
};

TESTS.V10 = async (c) => {
  await reset();
  const names = ['c5_b0_t0_a.jpg', 'c6_b0_t0_fail2.jpg', 'c7_b0_t0_poison.jpg', 'c8_b0_t0_b.jpg', 'c20_b0_t0_c.jpg'];
  await submitOk(S.staff1, names.map((name) => ({ name })));
  const { list } = await waitFinal(5, 60000);
  const f = byName(list, 'c6_b0_t0_fail2.jpg')[0];
  const p = byName(list, 'c7_b0_t0_poison.jpg')[0];
  c.eq(f?.status, 'OK', 'fail2 สถานะ');
  c.eq(f?.attempts, 3, 'fail2 data-attempts');
  c.eq(p?.status, 'ERROR', 'poison สถานะ');
  c.eq(p?.attempts, 3, 'poison data-attempts');
  c.eq(byName(list, 'c5_b0_t0_a.jpg')[0]?.status, 'OK', 'รายการปกติ a');
  c.eq(byName(list, 'c8_b0_t0_b.jpg')[0]?.status, 'OK', 'รายการปกติ b');
  c.eq(byName(list, 'c20_b0_t0_c.jpg')[0]?.status, 'WARN', 'รายการปกติ c');
  c.ok(['c5_b0_t0_a.jpg', 'c8_b0_t0_b.jpg', 'c20_b0_t0_c.jpg'].every((n) => byName(list, n)[0]?.attempts === 1), 'รายการปกติ attempts = 1');
};

TESTS.V11 = async (c) => {
  await reset();
  await pause(true);
  try {
    // ค้าง 199 → +1 = 200 รับ → +1 = 201 ปฏิเสธ
    for (const n of [30, 30, 30, 30, 30, 30, 19]) await submitOk(S.staff1, many(n, (i) => `c5_b0_t0_q${i}.jpg`));
    const tel = await S.admin.get('/api/telemetry');
    c.eq(tel.data?.pending, 199, 'telemetry-pending ที่ 199');
    const r200 = await submit(S.staff2, [{ name: 'c5_b0_t0_200.jpg' }]);
    c.eq(r200.status, 201, 'รายการที่ 200');
    const r201 = await submit(S.staff2, [{ name: 'c5_b0_t0_201.jpg' }]);
    c.eq(r201.status, 429, 'รายการที่ 201');
    c.eq(r201.headers.get('retry-after'), '60', 'Retry-After ของรายการที่ 201');
    c.ok(typeof r201.data?.error === 'string' && r201.data.error.length > 0, '429 มีข้อความ error');
    for (const [n, ra] of [[8, '60'], [9, '120'], [30, '240']]) {
      const r = await submit(S.staff1, many(n, (i) => `c5_b0_t0_x${n}_${i}.jpg`));
      c.eq(r.status, 429, `P=200 ส่งเพิ่ม ${n}`);
      c.eq(r.headers.get('retry-after'), ra, `Retry-After เมื่อส่งเพิ่ม ${n}`);
    }
    const urg = await submit(S.staff1, many(5, (i) => `c5_b0_t0_urg${i}.jpg`), true);
    c.eq(urg.status, 201, 'ชุดด่วนยังรับเมื่อคิวเต็ม');
    const all = await items();
    c.eq(all.length, 205, 'จำนวนรายการ (200 ปกติ + 5 ด่วน ไม่มีของชุดที่ถูกปฏิเสธ)');
    const tel2 = await S.admin.get('/api/telemetry');
    c.eq(tel2.data?.pending, 200, 'telemetry-pending นับเฉพาะปกติ');
  } finally {
    await reset();
  }
};

function thaiReason(n) {
  // ข้อความไทยมีสระและวรรณยุกต์ นับตาม code point
  const src = Array.from('ภาพนี้นับรถผิดเพราะมีเงาบังรถบรรทุกที่จอดข้างทาง');
  return src.slice(0, n).join('');
}

TESTS.V12 = async (c) => {
  await reset();
  await submitOk(S.staff1, [{ name: 'c20_b0_t0_ov.jpg' }, { name: 'c5_b0_t0_poison.jpg' }]);
  const { list } = await waitFinal(2);
  const it = byName(list, 'c20_b0_t0_ov.jpg')[0];
  const err = byName(list, 'c5_b0_t0_poison.jpg')[0];
  c.eq(it?.status, 'WARN', 'สถานะก่อนแก้');
  const url = `/api/results/${it.id}/override`;
  // สิทธิ์
  c.eq((await anon.post(url, { json: { status: 'OK', reason: thaiReason(12) } })).status, 401, 'ไม่ล็อกอินแก้ผล');
  c.eq((await S.staff1.post(url, { json: { status: 'OK', reason: thaiReason(12) } })).status, 403, 'staff1 แก้ผล');
  c.eq((await S.admin.post(url, { json: { status: 'OK', reason: thaiReason(12) } })).status, 403, 'admin1 แก้ผล');
  // เหตุผล 9 · 10 · 11 · 10 ที่มีช่องว่างหัวท้าย
  c.eq(Array.from(thaiReason(9)).length, 9, 'ตรวจตัวนับของชุดทดสอบ');
  const r9 = await S.reviewer.post(url, { json: { status: 'OK', reason: thaiReason(9) } });
  c.eq(r9.status, 400, 'เหตุผล 9 ตัวอักษร');
  c.ok(typeof r9.data?.error === 'string', 'เหตุผล 9 มีข้อความ error');
  const mid = await items();
  c.eq(byName(mid, 'c20_b0_t0_ov.jpg')[0]?.status, 'WARN', 'ถูกปฏิเสธแล้วสถานะไม่เปลี่ยน');
  c.eq(byName(mid, 'c20_b0_t0_ov.jpg')[0]?.history?.length, 0, 'ถูกปฏิเสธแล้วไม่มีประวัติ');
  const steps = [
    [thaiReason(10), 'OK'],
    [thaiReason(11), 'ALERT'],
    [`   ${thaiReason(10)}  `, 'INVALID'],
  ];
  for (const [reason, status] of steps) {
    const r = await S.reviewer.post(url, { json: { status, reason } });
    c.eq(r.status, 200, `เหตุผล ${Array.from(reason).length} code point → ${status}`);
  }
  const after = byName(await items(), 'c20_b0_t0_ov.jpg')[0];
  c.eq(after?.status, 'INVALID', 'สถานะหลังแก้');
  c.eq(after?.original_status, 'WARN', 'data-original-status ยังเป็นสถานะเดิม');
  c.eq(after?.history?.length, 3, 'ประวัติการแก้ 3 ครั้ง');
  c.eq(after?.history?.[0]?.from_status, 'WARN', 'ประวัติครั้งแรก from');
  c.eq(after?.history?.[0]?.by, 'reviewer1', 'ประวัติบันทึกผู้แก้');
  c.eq((await S.reviewer.post(`/api/results/${err.id}/override`, { json: { status: 'OK', reason: thaiReason(12) } })).status, 409, 'แก้รายการ ERROR ไม่ได้');
  c.eq((await S.reviewer.post(url, { json: { status: 'ERROR', reason: thaiReason(12) } })).status, 400, 'เปลี่ยนเป็น ERROR ไม่ได้');
  // staff เห็น original ใน API ของตัวเองด้วย
  const s1 = byName(await items(S.staff1), 'c20_b0_t0_ov.jpg')[0];
  c.eq(s1?.original_status, 'WARN', 'staff1 เห็น original_status');
};

function bangkokToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

async function sendMix(session, spec) {
  // spec: {ok, warn, alert, invalid, error}
  const files = [];
  const add = (n, mk) => {
    for (let i = 0; i < n; i++) files.push(mk(i));
  };
  add(spec.ok ?? 0, (i) => ({ name: `c5_b0_t0_ok${i}.jpg` }));
  add(spec.warn ?? 0, (i) => ({ name: `c20_b0_t0_w${i}.jpg` }));
  add(spec.alert ?? 0, (i) => ({ name: `c40_b0_t0_a${i}.jpg` }));
  add(spec.invalid ?? 0, (i) => ({ name: `c5_b0_t0_inv${i}.jpg`, w: 640, h: 200 }));
  add(spec.error ?? 0, (i) => ({ name: `c5_b0_t0_poison${i}.jpg` }));
  for (let i = 0; i < files.length; i += 30) await submitOk(session, files.slice(i, i + 30));
  return files.length;
}

async function report(date = bangkokToday()) {
  const r = await S.reviewer.get(`/api/report?date=${date}`);
  if (r.status !== 200) throw new Error(`/api/report → ${r.status}`);
  return Object.fromEntries(r.data.rows.map((row) => [row.unit, row]));
}

TESTS.V13 = async (c) => {
  const today = bangkokToday();
  // ค่าขอบ G9 G10: 51/73 → 69.9 แดง · 7/10 → 70.0 ไม่แดง (+ INVALID ไม่นับ)
  await reset();
  let n = await sendMix(S.staff1, { ok: 51, warn: 22, invalid: 2 });
  n += await sendMix(S.staff2, { ok: 7, warn: 2, alert: 1, invalid: 3 });
  await waitFinal(n, 90000);
  let rep = await report(today);
  c.eq(rep.U1?.okRate, '69.9', 'U1 51/73');
  c.eq(rep.U1?.red, true, 'U1 69.9 แดง');
  c.eq(rep.U1?.total, 75, 'U1 total รวม INVALID');
  c.eq(rep.U1?.invalid, 2, 'U1 invalid');
  c.eq(rep.U2?.okRate, '70.0', 'U2 7/10 (INVALID 3 ไม่นับ)');
  c.eq(rep.U2?.red, false, 'U2 70.0 ไม่แดง');
  // หน้า /report: วันที่เริ่มต้น
  const pg = await S.reviewer.get('/report');
  c.ok(pg.text.includes('data-testid="report-date"') && pg.text.includes('data-testid="report-export-csv"'), '/report มี report-date และ report-export-csv');
  c.ok(pg.text.includes(today), `/report เปิดมาเป็นวันนี้ (Asia/Bangkok ${today})`);
  // เปลี่ยนตามการแก้ผล: U1 WARN → OK 1 รายการ = 52/73 = 71.2 ไม่แดง
  const w = (await items()).find((it) => it.unit === 'U1' && it.status === 'WARN');
  const ov = await S.reviewer.post(`/api/results/${w.id}/override`, { json: { status: 'OK', reason: thaiReason(12) } });
  c.eq(ov.status, 200, 'แก้ผล WARN → OK');
  rep = await report(today);
  c.eq(rep.U1?.okRate, '71.2', 'U1 หลังแก้ผล 52/73');
  c.eq(rep.U1?.red, false, 'U1 หลังแก้ผลไม่แดง');
  c.eq(rep.U1?.ok, 52, 'U1 ok หลังแก้ผล');
  // CSV
  const csv = await S.reviewer.get(`/api/report/csv?date=${today}`);
  c.eq(csv.status, 200, 'CSV status');
  c.ok(/text\/csv/.test(csv.headers.get('content-type') ?? ''), 'CSV content-type');
  c.ok(csv.text.charCodeAt(0) !== 0xfeff, 'CSV ไม่มี BOM');
  const lines = csv.text.trim().split(/\r?\n/);
  c.eq(lines[0], 'date,unit,total,ok,warn,alert,invalid,error,ok_rate', 'หัวคอลัมน์ CSV');
  for (const u of ['U1', 'U2']) {
    const row = rep[u];
    const line = lines.find((l) => l.split(',')[1] === u);
    c.eq(line, [today, u, row.total, row.ok, row.warn, row.alert, row.invalid, row.error, row.okRate].join(','), `CSV แถว ${u} ตรงกับ report-row`);
  }
  // 47/67 → 70.1 ไม่แดง · มีเฉพาะ INVALID + ERROR → NA
  await reset();
  n = await sendMix(S.staff1, { ok: 47, warn: 10, alert: 10 });
  n += await sendMix(S.staff2, { invalid: 2, error: 1 });
  await waitFinal(n, 90000);
  rep = await report(today);
  c.eq(rep.U1?.okRate, '70.1', 'U1 47/67');
  c.eq(rep.U1?.red, false, 'U1 70.1 ไม่แดง');
  c.eq(rep.U2?.okRate, 'NA', 'U2 มีเฉพาะ INVALID/ERROR');
  c.eq(rep.U2?.red, false, 'NA ไม่แดง');
  c.eq(rep.U2?.total, 3, 'U2 total');
  c.eq(rep.U2?.error, 1, 'U2 error');
  // ปัดครึ่งขึ้น: 1/27 → 3.7 · 1/16 → 6.3 · แล้ว 2/3 → 66.7
  await reset();
  n = await sendMix(S.staff1, { ok: 1, warn: 26 });
  n += await sendMix(S.staff2, { ok: 1, warn: 15 });
  await waitFinal(n, 60000);
  rep = await report(today);
  c.eq(rep.U1?.okRate, '3.7', 'U1 1/27');
  c.eq(rep.U2?.okRate, '6.3', 'U2 1/16');
  await reset();
  n = await sendMix(S.staff1, { ok: 2, warn: 1 });
  await waitFinal(n);
  rep = await report(today);
  c.eq(rep.U1?.okRate, '66.7', 'U1 2/3');
  c.eq(rep.U2?.okRate, 'NA', 'U2 ไม่มีรายการ');
  c.eq(rep.U2?.total, 0, 'U2 total 0 (ยังมีแถว)');
  // วันอื่นไม่มีข้อมูล · วันที่ผิด 400
  const other = await report('2000-01-01');
  c.eq(other.U1?.total, 0, 'วันอื่นไม่มีข้อมูล');
  c.eq((await S.reviewer.get('/api/report?date=2026-13-40')).status, 400, 'วันที่ผิด');
};

TESTS.V14 = async (c) => {
  await reset();
  await submitOk(S.staff1, [{ name: 'c5_b0_t0_u1only.jpg' }]);
  await submitOk(S.staff2, [{ name: 'c5_b0_t0_u2only.jpg' }]);
  await waitFinal(2);
  const s2 = await items(S.staff2);
  c.ok(s2.length === 1 && s2.every((it) => it.unit === 'U2'), `staff2 เห็นเฉพาะ U2 (เห็น ${s2.map((x) => x.unit).join(',')})`);
  const s1 = await items(S.staff1);
  c.ok(s1.length === 1 && s1.every((it) => it.unit === 'U1'), 'staff1 เห็นเฉพาะ U1');
  c.eq((await items(S.reviewer)).length, 2, 'reviewer1 เห็นทุกหน่วยงาน');
  // admin1 ส่งงานและแก้ผลไม่ได้
  c.eq((await submit(S.admin, [{ name: 'c5_b0_t0_admin.jpg' }])).status, 403, 'admin1 ส่งงาน API');
  const id = s1[0].id;
  c.eq((await S.admin.post(`/api/results/${id}/override`, { json: { status: 'WARN', reason: thaiReason(12) } })).status, 403, 'admin1 แก้ผล API');
  c.eq((await S.admin.get('/api/results')).status, 403, 'admin1 อ่านผล API');
  // staff1 เปิด /telemetry ไม่ได้
  c.eq((await S.staff1.get('/api/telemetry')).status, 403, 'staff1 /api/telemetry');
  // ตารางสิทธิ์ของหน้า: ไม่มีสิทธิ์ → redirect /login หรือ 403
  const pages = ['/submit', '/results', '/report', '/telemetry'];
  const allow = {
    staff1: ['/submit', '/results'],
    staff2: ['/submit', '/results'],
    reviewer1: ['/results', '/report'],
    admin1: ['/telemetry'],
    anon: [],
  };
  const sess = { staff1: S.staff1, staff2: S.staff2, reviewer1: S.reviewer, admin1: S.admin, anon };
  for (const [u, s] of Object.entries(sess)) {
    for (const p of pages) {
      const r = await s.get(p);
      if (allow[u].includes(p)) c.eq(r.status, 200, `${u} เปิด ${p}`);
      else {
        const loc = r.headers.get('location') ?? '';
        c.ok(r.status === 403 || ([302, 303, 307, 308].includes(r.status) && /\/login(\?|$)/.test(loc)),
          `${u} เปิด ${p} ต้องกลับ /login หรือ 403 (ได้ ${r.status} ${loc})`);
      }
    }
  }
  // API ตามตารางสิทธิ์
  const apis = [
    ['GET', '/api/results', ['staff1', 'staff2', 'reviewer1']],
    ['GET', '/api/report', ['reviewer1']],
    ['GET', '/api/report/csv', ['reviewer1']],
    ['GET', '/api/telemetry', ['admin1']],
  ];
  for (const [m, url, ok] of apis) {
    for (const [u, s] of Object.entries(sess)) {
      const r = await s.req(m, url);
      const want = ok.includes(u) ? 200 : u === 'anon' ? 401 : 403;
      c.eq(r.status, want, `${u} ${m} ${url}`);
    }
  }
  c.eq((await submit(S.reviewer, [{ name: 'c5_b0_t0_rv.jpg' }])).status, 403, 'reviewer1 ส่งงาน API');
  c.eq((await submit(anon, [{ name: 'c5_b0_t0_anon.jpg' }])).status, 401, 'ไม่ล็อกอินส่งงาน API');
  // API ทดสอบ: key ผิด 403
  c.eq((await anon.post('/api/test/reset', { json: {}, headers: { 'x-test-key': 'wrong' } })).status, 403, 'test API key ผิด');
  c.eq((await anon.post('/api/test/dispatcher', { json: { paused: false } })).status, 403, 'test API ไม่มี key');
  // /login ไม่ redirect กลับอัตโนมัติ แม้ล็อกอินอยู่
  c.eq((await S.staff1.get('/login')).status, 200, '/login ไม่ redirect เมื่อล็อกอินอยู่');
  // logout แล้วใช้ API ไม่ได้
  const tmp = await login('staff1');
  const lo = await tmp.post('/api/auth/logout', { json: {} });
  c.eq(lo.status, 200, 'logout');
  c.eq((await tmp.get('/api/results')).status, 401, 'หลัง logout');
};

function accessLogSize() {
  return existsSync(ACCESS_LOG) ? statSync(ACCESS_LOG).size : 0;
}
function accessLogSince(offset) {
  if (!existsSync(ACCESS_LOG)) return [];
  const buf = readFileSync(ACCESS_LOG);
  return buf.subarray(offset).toString('utf8').split('\n').filter(Boolean);
}

TESTS.V15 = async (c) => {
  await reset();
  const off = accessLogSize();
  await submitOk(S.staff1, many(30, (i) => `c5_b0_t0_lb${i + 1}.jpg`));
  const { list, ms } = await waitFinal(30, 60000);
  c.note(`30 รายการเสร็จใน ${(ms / 1000).toFixed(1)} วินาที`);
  const tel = await S.admin.get('/api/telemetry');
  const ups = tel.data?.upstreams ?? [];
  c.eq(ups.length, 2, 'upstream-row 2 แถว');
  c.ok(ups.every((u) => u.count > 0), `data-count > 0 ทั้งคู่ (${ups.map((u) => `${u.upstream}=${u.count}`).join(' ')})`);
  c.ok(ups.every((u) => u.state === 'up'), 'data-state = up ทั้งคู่');
  c.eq(ups.reduce((a, u) => a + u.count, 0), 30, 'ผลรวม data-count = 30');
  const fromItems = new Set(list.map((it) => it.upstream));
  c.ok(ups.every((u) => fromItems.has(u.upstream)), 'data-upstream ตรงกับ X-Upstream ของรายการ');
  c.eq(tel.data?.pending, 0, 'telemetry-pending หลังเสร็จ');
  const lines = accessLogSince(off).filter((l) => l.includes('/v1/detect'));
  c.ok(existsSync(ACCESS_LOG), `มีไฟล์ ${path.relative(APP, ACCESS_LOG)}`);
  const addrs = new Set(lines.map((l) => l.split('|')[2]).filter((a) => a && a !== '-'));
  c.ok(addrs.size >= 2, `nginx_access.log มี upstream ${addrs.size} ที่อยู่ (${[...addrs].join(' ')})`);
  c.ok(lines.length >= 30 && lines.every((l) => l.split('|').length === 9 && l.endsWith('|hw-13a-4hkfa7')), 'รูปแบบล็อก hw 9 ช่อง ลงท้ายด้วยป้ายเครื่อง');
  const ids = new Set(lines.map((l) => l.split('|')[0]));
  c.ok(list.every((it) => ids.has(it.request_id)), 'data-request-id ทุกรายการอยู่ใน nginx_access.log');
  const pg = await S.admin.get('/telemetry');
  c.ok(pg.status === 200 && pg.text.includes('data-testid="build-stamp"'), '/telemetry เปิดได้ด้วย admin1');
};

TESTS.V16 = async (c) => {
  await reset();
  docker('stop', 'mock-ai-1');
  try {
    await sleep(10000);
    const t0 = Date.now();
    await submitOk(S.staff1, many(20, (i) => `c5_b0_t0_fo${i + 1}.jpg`));
    const { list, ms } = await waitFinal(20, 60000);
    c.note(`หยุด mock-ai-1 แล้ว 20 รายการเสร็จใน ${(ms / 1000).toFixed(1)} วินาที`);
    c.eq(list.length, 20, 'จำนวนรายการ');
    const bad = list.filter((it) => it.status !== 'OK');
    c.ok(bad.length === 0, `ทุกรายการไม่ใช่ ERROR (ผิด ${bad.map((b) => `${b.name}:${b.status}`).join(' ')})`);
    c.ok(Date.now() - t0 < 60000, 'เสร็จภายใน 60 วินาที');
    const tel = await S.admin.get('/api/telemetry');
    c.note(`telemetry หลังหยุด: ${JSON.stringify(tel.data?.upstreams)}`);
  } finally {
    docker('start', 'mock-ai-1');
  }
};

TESTS.V17 = async (c) => {
  const rules = ['R1', 'R2', 'R3', 'R4', 'G7'];
  // ยืนยันว่า BUG_MODE=0 ผ่านครบก่อน (ใช้ผลชุดเดียวกัน)
  log('    V17: เปิด web ใหม่ด้วย BUG_MODE=1 …');
  dockerEnv({ BUG_MODE: '1' }, 'up', '-d', 'web');
  try {
    await sleep(2000);
    await waitHealth(300000);
    await relogin();
    const res = await runRuleCases(rules);
    const broken = [];
    for (const r of rules) {
      const wrong = res[r].filter((x) => x.got !== x.want);
      if (wrong.length) broken.push(r);
      c.note(`BUG_MODE=1 ${r}: ${wrong.length ? wrong.map((x) => `${x.tc} ต้อง ${x.want} ได้ ${x.got}`).join(' · ') : 'ผ่าน'}`);
    }
    c.ok(broken.length >= 3, `BUG_MODE=1 ต้องผิดอย่างน้อย 3 กติกา (ผิด ${broken.join(' ') || 'ไม่มี'})`);
  } finally {
    log('    V17: เปิด web กลับเป็น BUG_MODE=0 …');
    dockerEnv({ BUG_MODE: '0' }, 'up', '-d', 'web');
    await sleep(2000);
    await waitHealth(300000);
    await relogin();
  }
  // หลังกลับ BUG_MODE=0 ต้องถูกทุกข้อ
  const back = await runRuleCases(rules);
  const still = rules.filter((r) => back[r].some((x) => x.got !== x.want));
  c.ok(still.length === 0, `หลังกลับ BUG_MODE=0 ต้องผ่านทุกกติกา (ผิด ${still.join(' ') || 'ไม่มี'})`);
};

// ตรวจว่าชื่อ data-testid และแอตทริบิวต์ของส่วนที่ 4 อยู่ใน HTML/JS ของหน้าจริง
TESTS.TESTIDS = async (c) => {
  const need = {
    '/login': [anon, ['login-username', 'login-password', 'login-submit', 'login-error', 'build-stamp']],
    '/submit': [S.staff1, ['submit-files', 'submit-urgent', 'submit-send', 'submit-error', 'build-stamp']],
    '/results': [S.reviewer, ['result-row', 'override-open', 'override-status', 'override-reason', 'override-submit', 'override-error',
      'data-item', 'data-unit', 'data-urgent', 'data-status', 'data-original-status', 'data-seq', 'data-attempts', 'data-upstream', 'data-request-id', 'build-stamp']],
    '/report': [S.reviewer, ['report-date', 'report-row', 'report-export-csv', 'data-ok-rate', 'data-alert', 'data-total', 'data-n-ok', 'data-n-warn',
      'data-n-alert', 'data-n-invalid', 'data-n-error', 'build-stamp']],
    '/telemetry': [S.admin, ['telemetry-pending', 'upstream-row', 'data-state', 'data-count', 'data-upstream', 'build-stamp']],
  };
  const chunkCache = new Map();
  for (const [page, [s, ids]] of Object.entries(need)) {
    const r = await s.get(page);
    c.eq(r.status, 200, `เปิด ${page}`);
    let corpus = r.text;
    const srcs = [...r.text.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.js)"/g)].map((m) => m[1]);
    for (const src of new Set(srcs)) {
      if (!chunkCache.has(src)) chunkCache.set(src, (await anon.get(src)).text);
      corpus += chunkCache.get(src);
    }
    for (const id of ids) {
      const plain = id.replace(/^data-/, '');
      const found = corpus.includes(`"${id}"`) || corpus.includes(`${id}=`) || corpus.includes(`"data-${plain}"`) || corpus.includes(`'${id}'`);
      c.ok(found, `${page} มี ${id}`);
    }
  }
};

async function relogin() {
  S.staff1 = await login('staff1');
  S.staff2 = await login('staff2');
  S.reviewer = await login('reviewer1');
  S.admin = await login('admin1');
}

// ---------- main ----------

const ORDER = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9', 'V10', 'V11', 'V12', 'V13', 'V14', 'V15', 'V16', 'V17', 'TESTIDS'];

async function main() {
  log(`RoadCount smoke · ${BASE} · ${new Date().toISOString()}`);
  const hms = await waitHealth(600000);
  log(`health 200 (รอ ${hms} ms)`);
  await relogin();
  const results = [];
  for (const id of ORDER) {
    if (ONLY && !ONLY.has(id)) continue;
    if (SKIP_DOCKER && (id === 'V16' || id === 'V17')) {
      results.push({ id, result: 'SKIP', fails: [], notes: ['--skip-docker'], ms: 0 });
      continue;
    }
    const c = new Check();
    const t0 = Date.now();
    try {
      await TESTS[id](c);
    } catch (e) {
      c.fails.push(`exception: ${e?.message ?? e}`);
    }
    const r = { id, result: c.fails.length ? 'FAIL' : 'PASS', fails: c.fails, notes: c.notes, ms: Date.now() - t0 };
    results.push(r);
    log(`${r.result === 'PASS' ? 'PASS' : 'FAIL'}  ${id.padEnd(8)} ${(r.ms / 1000).toFixed(1).padStart(6)} s`);
    for (const n of c.notes) log(`      · ${n}`);
    for (const f of c.fails) log(`      ✗ ${f}`);
  }
  try {
    await reset();
  } catch {
    /* ไม่เป็นไร */
  }
  const failed = results.filter((r) => r.result === 'FAIL');
  log(`\nสรุป: ผ่าน ${results.filter((r) => r.result === 'PASS').length} · ไม่ผ่าน ${failed.length} · ข้าม ${results.filter((r) => r.result === 'SKIP').length}`);
  writeFileSync(path.join(HERE, 'last-run.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2) + '\n');
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('smoke ล้ม:', e);
  process.exit(2);
});
