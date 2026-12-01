import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'New Deal Intake — WinVestment',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function IntakeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
