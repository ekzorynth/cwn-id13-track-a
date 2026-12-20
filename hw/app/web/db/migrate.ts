import { pool } from '../lib/db';
import { hashPassword } from '../lib/password';
import { SCHEMA_SQL, SEED_PASSWORD, SEED_USERS } from './schema';

const LOCK_KEY = 430_001;

export async function migrate(): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    try {
      await c.query(SCHEMA_SQL);
      for (const u of SEED_USERS) {
        const exists = await c.query('SELECT 1 FROM users WHERE username=$1', [u.username]);
        if (exists.rowCount) continue;
        await c.query(
          'INSERT INTO users (username,password_hash,role,unit) VALUES ($1,$2,$3,$4) ON CONFLICT (username) DO NOTHING',
          [u.username, await hashPassword(SEED_PASSWORD), u.role, u.unit],
        );
      }
      await c.query(
        'INSERT INTO dispatcher_state (id,paused,urgent_streak,next_seq) VALUES (1,false,0,1) ON CONFLICT (id) DO NOTHING',
      );
    } finally {
      await c.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
    }
  } finally {
    c.release();
  }
}
