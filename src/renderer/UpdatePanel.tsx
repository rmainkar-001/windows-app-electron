import type { UpdateStatus } from '../shared/types';

function headline(s: UpdateStatus): string {
  switch (s.state) {
    case 'checking': return 'Checking for updates…';
    case 'downloading': return `Downloading version ${s.latestVersion}…`;
    case 'ready': return `Version ${s.latestVersion} is ready to install`;
    case 'installing': return 'Preparing the update. The app will restart.';
    case 'up-to-date': return 'You have the latest version';
    case 'offline': return 'You are offline';
    case 'error': return 'The update did not go through';
    case 'disabled': return 'Updates are off';
    default: return 'Updates are automatic';
  }
}

export function UpdatePanel({ status: s }: { status: UpdateStatus }) {
  const busy = ['checking', 'downloading', 'installing'].includes(s.state);
  return (
    <aside aria-label="Updates">
      <h2 role="status">{headline(s)}</h2>
      {s.message && <p>{s.message}</p>}
      {s.rolledBackFrom && (
        <p className="notice">Version {s.rolledBackFrom} could not be installed, so you are still on {s.currentVersion}. Your data was not changed.</p>
      )}
      {s.progress !== null && <progress aria-label="Download progress" value={s.progress} max={1} />}

      <dl>
        <dt>Current version</dt><dd>{s.currentVersion}</dd>
        <dt>Latest version</dt><dd>{s.latestVersion ?? 'Not checked yet'}</dd>
        <dt>Channel</dt><dd>{s.channel}</dd>
        {s.lastCheckedAt && <><dt>Last checked</dt><dd>{new Date(s.lastCheckedAt).toLocaleString()}</dd></>}
      </dl>

      {s.releaseNotes && <details open><summary>What’s new in {s.latestVersion}</summary><p className="release-notes">{s.releaseNotes}</p></details>}

      {s.state === 'ready' && (
        <>
          <button className="primary" onClick={() => void window.api.installUpdate()}>Restart and update</button>
          <p>{s.mandatory ? 'This update is required. Please restart soon.' : 'Or keep working. It installs when you close the app.'}</p>
        </>
      )}
      <button disabled={busy || s.state === 'disabled'} onClick={() => void window.api.checkForUpdates()}>Check for updates</button>
      <button className="link" onClick={() => void window.api.openLogs()}>Open update log folder</button>
    </aside>
  );
}
