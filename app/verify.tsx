'use client';
import { useState } from 'react';

export default function Verify() {
  const [state, setState] = useState<'idle' | 'pending' | 'ok' | 'error'>(
    'idle',
  );
  const [message, setMessage] = useState('');
  async function check() {
    setState('pending');
    setMessage('Reading both receipts and the settlement block…');
    try {
      const response = await fetch('/api/verify', {
        cache: 'no-store',
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (data.verified !== true) {
        setState('error');
        setMessage(
          'The public chain returned a difference from the saved record. Inspect both receipts.',
        );
        return;
      }
      setState('ok');
      setMessage(
        'Both receipts, the five role addresses and all three settlements match at block ' +
          Number(data.block).toLocaleString('en-US') +
          '.',
      );
    } catch {
      setState('error');
      setMessage(
        'The public RPC could not complete the check. The saved receipts and explorer links are still available.',
      );
    }
  }
  return (
    <div className="verify">
      <button type="button" disabled={state === 'pending'} onClick={check}>
        {state === 'pending'
          ? 'Checking Base…'
          : state === 'ok'
            ? 'Recheck on Base'
            : 'Verify on Base'}{' '}
        <span aria-hidden>↗</span>
      </button>
      <output aria-live="polite">{message}</output>
    </div>
  );
}
