export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const g = globalThis as unknown as { __rcStarted?: boolean };
  if (g.__rcStarted) return;
  g.__rcStarted = true;

  const { pool } = await import('./lib/db');
  const { migrate } = await import('./db/migrate');

  // รอฐานข้อมูลพร้อม
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  await migrate();

  const { startDispatcher } = await import('./dispatcher/index');
  startDispatcher();
}
