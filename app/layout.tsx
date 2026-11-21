import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './style.css';

export const metadata: Metadata = {
  title: 'QuayProof · Pickup evidence ledger',
  description:
    'Compare the gate signatures, terminal decisions and on-chain settlement of three container pickup scenarios on Base Sepolia.',
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
