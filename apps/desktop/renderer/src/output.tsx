import type { OutputFrame } from '@studio/shared';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ProgramStage } from './components/stage/ProgramStage';
import { keep } from './media/keep';
import './styles/output.css';

function Output() {
  const [frame, setFrame] = useState<OutputFrame | null>(null);
  useEffect(() => {
    const stop = window.studioOutput.onFrame((next) => setFrame((now) => keep(now, next)));
    // Announced after the listener exists, so the first frame cannot be missed.
    void document.fonts.ready.then(() => window.studioOutput.ready());
    return stop;
  }, []);
  return frame && <ProgramStage frame={frame} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Output /></StrictMode>);
