'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { run } from './evidence';

const Selection = createContext<{ jobId: string; selectJob: (id: string) => void } | null>(null);

export function CaseSelection({ children }: { children: ReactNode }) {
  const [jobId, selectJob] = useState<string>(run.cases[1].id);
  useEffect(() => {
    function followDecision() {
      const match = run.cases.find(job => location.hash === '#decision-' + job.id);
      if (match) selectJob(match.id);
    }
    followDecision();
    window.addEventListener('hashchange', followDecision);
    return () => window.removeEventListener('hashchange', followDecision);
  }, []);
  return <Selection.Provider value={{ jobId, selectJob }}>{children}</Selection.Provider>;
}

export function useCaseSelection() {
  const selection = useContext(Selection);
  if (!selection) throw new Error('Case selection requires a CaseSelection provider');
  return selection;
}

export function CaseEvidenceLink({ jobId }: { jobId: string }) {
  const { selectJob } = useCaseSelection();
  return (
    <a className="case-evidence-link" href={'#decision-' + jobId} onClick={event => {
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) selectJob(jobId);
    }}>
      View case evidence <span aria-hidden>↓</span>
    </a>
  );
}
