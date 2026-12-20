// อ่านข้อมูลสำหรับ build-stamp ฝั่งเซิร์ฟเวอร์ · อ่าน .git แบบอ่านอย่างเดียว อ่านไม่ได้ → unknown ห้ามล้ม
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

function candidates(): string[] {
  const list = [process.env.REPO_GIT_DIR, '/repo-git'];
  // รันนอก container (เช่น npm run dev ใน web/) ให้ลองหา .git ของ repository ด้านบน
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    list.push(path.join(dir, '.git'));
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return list.filter((p): p is string => typeof p === 'string' && p.length > 0);
}

function resolveGitDir(p: string): string | null {
  try {
    if (!existsSync(p)) return null;
    const st = statSync(p);
    if (st.isDirectory()) return existsSync(path.join(p, 'HEAD')) ? p : null;
    // worktree: ไฟล์ .git มีบรรทัด gitdir: ...
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(p, 'utf8'));
    if (!m) return null;
    const target = path.resolve(path.dirname(p), m[1].trim());
    return existsSync(path.join(target, 'HEAD')) ? target : null;
  } catch {
    return null;
  }
}

function readRef(gitDir: string, ref: string): string | null {
  const dirs = [gitDir];
  // worktree เก็บ refs ร่วมไว้ที่ commondir
  try {
    const common = path.join(gitDir, 'commondir');
    if (existsSync(common)) dirs.push(path.resolve(gitDir, readFileSync(common, 'utf8').trim()));
  } catch {
    /* ไม่มี commondir */
  }
  for (const d of dirs) {
    try {
      const loose = path.join(d, ref);
      if (existsSync(loose)) {
        const v = readFileSync(loose, 'utf8').trim();
        if (/^[0-9a-f]{40,64}$/.test(v)) return v;
      }
      const packed = path.join(d, 'packed-refs');
      if (existsSync(packed)) {
        for (const line of readFileSync(packed, 'utf8').split('\n')) {
          const [sha, name] = line.trim().split(' ');
          if (name === ref && /^[0-9a-f]{40,64}$/.test(sha)) return sha;
        }
      }
    } catch {
      /* ลองที่ถัดไป */
    }
  }
  return null;
}

export function shortCommit(): string {
  for (const c of candidates()) {
    const gitDir = resolveGitDir(c);
    if (!gitDir) continue;
    try {
      const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
      if (/^[0-9a-f]{40,64}$/.test(head)) return head.slice(0, 7);
      const m = /^ref:\s*(\S+)$/.exec(head);
      if (m) {
        const sha = readRef(gitDir, m[1]);
        if (sha) return sha.slice(0, 7);
      }
    } catch {
      /* ลองที่ถัดไป */
    }
    return 'unknown';
  }
  return 'unknown';
}

export type BuildInfo = { tag: string; mode: string; commit: string; time: string; instance: string | null };

export function buildInfo(): BuildInfo {
  const mode = process.env.AI_MODE || 'mock';
  const instance = mode === 'mock' ? null : process.env.VAST_INSTANCE_ID || 'unknown';
  let commit = 'unknown';
  try {
    commit = shortCommit();
  } catch {
    commit = 'unknown';
  }
  return {
    tag: process.env.STUDENT_TAG || 'hw-13a-4hkfa7',
    mode,
    commit,
    time: new Date().toISOString(),
    instance,
  };
}
