import { useEffect, useState } from 'react';

/** Sample feature, showing that the app stays usable while updates are checked and downloaded. */
export function Notes() {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState('');

  useEffect(() => {
    window.api.loadNotes().then(setText, () => setState('Your notes could not be opened.'));
  }, []);

  function change(value: string) {
    setText(value);
    window.api.saveNotes(value).then(() => setState('Saved'), () => setState('Not saved. Check that the disk is not full.'));
  }

  return (
    <section className="notes">
      <header>
        <h1><label htmlFor="notes">Notes</label></h1>
        <span role="status">{state}</span>
      </header>
      <textarea id="notes" value={text ?? ''} disabled={text === null} placeholder="Write something. It saves as you type."
        onChange={(e) => change(e.target.value)} />
    </section>
  );
}
