import { buildInfo } from './buildInfo';

/** แสดงในทุกหน้า: STUDENT_TAG · AI_MODE · commit แบบสั้น · เวลา UTC ของเซิร์ฟเวอร์ · (โหมด GPU) instance id */
export default function BuildStamp() {
  const b = buildInfo();
  const parts = [b.tag, b.mode, b.commit, b.time];
  if (b.instance !== null) parts.push(`instance ${b.instance}`);
  return (
    <footer className="build-stamp-wrap">
      <span
        data-testid="build-stamp"
        className="build-stamp"
        data-tag={b.tag}
        data-mode={b.mode}
        data-commit={b.commit}
        data-time={b.time}
        {...(b.instance !== null ? { 'data-instance': b.instance } : {})}
      >
        {parts.join(' · ')}
      </span>
    </footer>
  );
}
