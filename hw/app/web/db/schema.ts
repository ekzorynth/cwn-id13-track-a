// สคีมาฐานข้อมูล RoadCount ตาม ER ใน docs/DESIGN.md หัวข้อ 2
// ทำซ้ำได้: ทุกคำสั่งเป็น IF NOT EXISTS

export const SCHEMA_SQL: string = `
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('staff','reviewer','admin')),
  unit          TEXT CHECK (unit IN ('U1','U2'))
);

CREATE TABLE IF NOT EXISTS batches (
  id           BIGSERIAL PRIMARY KEY,
  user_id      INT NOT NULL REFERENCES users(id),
  unit         TEXT NOT NULL CHECK (unit IN ('U1','U2')),
  urgent       BOOLEAN NOT NULL DEFAULT false,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS items (
  id              BIGSERIAL PRIMARY KEY,
  batch_id        BIGINT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  image           BYTEA,
  width           INT NOT NULL,
  height          INT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'QUEUED'
                  CHECK (status IN ('QUEUED','PROCESSING','OK','WARN','ALERT','INVALID','ERROR')),
  original_status TEXT,
  seq             BIGINT UNIQUE,
  attempts        INT NOT NULL DEFAULT 0,
  upstream        TEXT,
  request_id      TEXT,
  raw             JSONB,
  answer          JSONB,
  error           TEXT,
  finished_at     TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS overrides (
  id          BIGSERIAL PRIMARY KEY,
  item_id     BIGINT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id),
  from_status TEXT NOT NULL,
  to_status   TEXT NOT NULL,
  reason      TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS dispatcher_state (
  id            INT PRIMARY KEY CHECK (id = 1),
  paused        BOOLEAN NOT NULL DEFAULT false,
  urgent_streak INT NOT NULL DEFAULT 0,
  next_seq      BIGINT NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS upstream_stats (
  upstream       TEXT PRIMARY KEY,
  answer_count   BIGINT NOT NULL DEFAULT 0,
  last_ok        BOOLEAN NOT NULL DEFAULT true,
  last_answer_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS items_status_id_idx ON items (status, id);
CREATE INDEX IF NOT EXISTS items_batch_idx ON items (batch_id);
CREATE INDEX IF NOT EXISTS overrides_item_idx ON overrides (item_id);
CREATE INDEX IF NOT EXISTS batches_submitted_at_idx ON batches (submitted_at);
`;

export const SEED_PASSWORD = 'Hw-test-pass';

export const SEED_USERS: ReadonlyArray<{
  username: string;
  role: 'staff' | 'reviewer' | 'admin';
  unit: 'U1' | 'U2' | null;
}> = [
  { username: 'staff1', role: 'staff', unit: 'U1' },
  { username: 'staff2', role: 'staff', unit: 'U2' },
  { username: 'reviewer1', role: 'reviewer', unit: null },
  { username: 'admin1', role: 'admin', unit: null },
];
