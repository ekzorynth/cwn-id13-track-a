import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { checkTestKey, jsonError, readJson } from '../../_shared/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const denied = checkTestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (typeof body?.paused !== 'boolean') return jsonError(400, 'ต้องส่ง {"paused": true|false}');
  await pool.query('UPDATE dispatcher_state SET paused = $1 WHERE id = 1', [body.paused]);
  return NextResponse.json({ paused: body.paused });
}
