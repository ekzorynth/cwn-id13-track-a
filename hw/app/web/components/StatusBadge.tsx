import { isStatus, STATUS_HINT, STATUS_LABEL } from './status';

/** ป้ายสถานะ: มีทั้งสีและข้อความ (ไม่พึ่งสีอย่างเดียว) */
export default function StatusBadge({ status, small }: { status: string | null | undefined; small?: boolean }) {
  if (!status) return <span className="badge badge-none">-</span>;
  const known = isStatus(status);
  return (
    <span
      className={`badge badge-${known ? status.toLowerCase() : 'none'}${small ? ' badge-small' : ''}`}
      title={known ? STATUS_HINT[status] : undefined}
    >
      <span className="badge-dot" aria-hidden="true" />
      <span className="badge-code">{status}</span>
      {known ? <span className="badge-label">{STATUS_LABEL[status]}</span> : null}
    </span>
  );
}
