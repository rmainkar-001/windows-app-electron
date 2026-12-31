import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AppApi, UpdateStatus } from '../shared/types';
import { Notes } from './Notes';
import { UpdatePanel } from './UpdatePanel';
import './styles.css';

declare global { interface Window { api: AppApi } }

let reported = false;

function App() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    const stop = window.api.onStatus(setStatus);
    void window.api.getStatus().then((s) => {
      setStatus(s);
      if (!reported) { reported = true; window.api.reportReady(); } // the update is kept only after this
    });
    return stop;
  }, []);

  return (
    <main>
      <Notes />
      {status && <UpdatePanel status={status} />}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
