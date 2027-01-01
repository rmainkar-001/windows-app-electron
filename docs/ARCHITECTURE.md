# Architecture

## Technology choice

| Option | Strengths | Limits |
| --- | --- | --- |
| **Electron + React (used here)** | Same browser engine on every PC, large ecosystem, React skills carry over, mature Windows packaging | Largest option: about 300 MB installed, highest memory use, needs regular Electron security updates |
| Tauri + React | Small installer, low memory, built-in signed updates | Needs Rust; depends on the WebView2 version on each PC; no automatic rollback |
| .NET WPF / WinUI | Best Windows integration, low memory | Windows only, XAML instead of React |
| Python + PySide6 | Quick for Python teams | Packaged Python programs are more often flagged by antivirus; weaker update tooling |

If low memory use matters more than anything else, .NET or Tauri would be the better choice. Electron is the right one when the team works in React and wants identical behaviour on every PC.

**Why not `electron-updater`?** It is the usual choice and supports smaller, partial downloads. It has no automatic rollback and its update file is not signed independently of the code signing certificate. This project needs both, so it has its own small engine with no runtime dependencies. The cost: every update downloads the full installer, and this code is yours to maintain.

## Update lifecycle

```mermaid
flowchart TD
  A[Push to GitHub] --> B[Test, build, sign installer]
  B --> C[Upload installer]
  C --> D[Upload signed manifest, always last]
  D --> E[App checks: 10 s after start, then about every 4 h]
  E --> F{Signature, app, channel, newer version OK?}
  F -- no --> G[Refuse, log, show message]
  F -- yes --> H[Download with resume and retry]
  H --> I{Size, SHA-256, publisher OK?}
  I -- no --> G
  I -- yes --> J[Person clicks Restart, or closes the app]
  J --> K[Copy current version to recovery folder]
  K --> L[Recovery copy runs as supervisor: verify again, run installer]
  L --> M{New version starts and reports healthy?}
  M -- yes --> N[Keep it]
  M -- no --> O[Restore old version, remember the failed one]
```

## Who does what

| Part | File |
| --- | --- |
| Version manifest and signature | `src/updater/manifest.ts`, `scripts/make-manifest.mjs` |
| Downloader | `src/updater/download.ts` |
| Publisher check (Authenticode) | `src/updater/authenticode.ts` |
| Coordination and status | `src/updater/updateManager.ts` |
| Install, restart, rollback | `src/updater/supervisor.ts` |
| State files | `src/updater/transaction.ts` |
| Logs | `src/updater/logger.ts` |

### The supervisor

Before an update, the working version is copied to `%LOCALAPPDATA%\MyWindowsApp-updates\recovery`, and that copy carries out the update. It is outside the install folder and is the old, proven version, so it still works when the new version cannot start at all. It is the same signed program, not a separate one.

The new version is kept only if its window loads, the restaurant data opens, and it reports back within three minutes, then does not crash for ten more seconds. If the person had closed the app, this check runs without showing a window.

During an update there is one standard sign-in entry for the current user (`MyWindowsApp update recovery`). If the PC loses power, the supervisor resumes at the next sign-in. The entry is removed when the update ends.

### Manifest

One JSON file per channel, at a fixed address. It has the fields from the original brief plus `schema`, `size`, `published_at`, `key_id` and `signature`. The Ed25519 signature covers every field, so nobody who gains access to the file host can change the version, address or hash.

### What happens when…

| Situation | Result |
| --- | --- |
| No internet | App works normally; tries again after about 15 minutes |
| Download is interrupted | Continues where it stopped, also after a restart |
| Manifest or installer was changed | Refused, logged and shown. Nothing is installed |
| Installer fails, or new version crashes, hangs or cannot start | Old version restored |
| A version failed on this PC | Not retried automatically. **Check for updates** tries again |
| Power cut during installation | Old version restored at next sign-in |

Logs are in `%LOCALAPPDATA%\MyWindowsApp-updates\update.log`, one JSON object per line.

### Known limits

- Before a new version changes the database, it makes a copy. If that version is rolled back, the old one continues with the copy, and bills made in between stay in a `newer-v…` file next to it.
- After a rollback, Windows' installed apps list can show the newer version number until the next successful update.
- An update needs free space for about two extra copies of the app.
- Protection is against a tampered server, network or download. Malware already running as the same Windows user can change any per-user app.

## Security settings

Pages run sandboxed with context isolation, no Node.js access, a strict content security policy, and no navigation, pop-ups or permissions. The Electron fuses that would let others run code through the signed app are off, and the app package is integrity-checked.
