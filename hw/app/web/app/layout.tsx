import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import BuildStamp from '@/components/BuildStamp';
import './globals.css';

// build-stamp มีเวลาของเซิร์ฟเวอร์ จึงต้องสร้างใหม่ทุกคำขอ
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'RoadCount · ระบบนับรถจากภาพกล้องจราจร',
  description: 'ส่งภาพกล้องจราจร ติดตามผลการนับรถ และรายงานประจำวัน',
  icons: { icon: '/logo.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th">
      <body>
        <div className="page">{children}</div>
        <BuildStamp />
      </body>
    </html>
  );
}
