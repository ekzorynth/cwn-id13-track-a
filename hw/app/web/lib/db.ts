import { Pool, type PoolClient } from 'pg';

// ใช้ PGHOST/PGDATABASE/PGUSER/PGPASSWORD จาก env (pg อ่านเอง)
const g = globalThis as unknown as { __rcPool?: Pool };

function make(): Pool {
  const p = new Pool({ max: 20 });
  p.on('error', (e) => console.error('pg pool error', e.message));
  return p;
}

export const pool: Pool = g.__rcPool ?? (g.__rcPool = make());

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    try {
      await c.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    c.release();
  }
}
