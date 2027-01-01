# RozBill

A billing and management app for restaurants and shops on Windows 10 and 11, made with Electron, React and SQLite. It works offline, updates itself from GitHub Releases, and restores the previous version when an update does not work.

- [Using the restaurant app](docs/RESTAURANT.md)
- [User guide](docs/USER_GUIDE.md)
- [Using shop billing](docs/POS_WORKFLOW.md) and [business types](docs/INDUSTRY_MODULES.md)
- [What is done and what comes next](docs/PRODUCTION_ROADMAP.md), [audit](docs/UNIVERSAL_POS_PROJECT_AUDIT.md), [test report](docs/TESTING_REPORT.md)
- [One app for many businesses](docs/UNIVERSAL_ARCHITECTURE.md): [database](docs/DATABASE_DOCUMENTATION.md), [stock](docs/INVENTORY_ARCHITECTURE.md), [payments](docs/PAYMENT_ARCHITECTURE.md), [security](docs/SECURITY_REVIEW.md), [analysis and AI](docs/AI_ARCHITECTURE.md)
- [Installing and releasing](docs/DEPLOYMENT_GUIDE.md), [changelog](docs/CHANGELOG.md)
- [How it works and why it is built this way](docs/ARCHITECTURE.md)
- [Going live: keys, signing, costs, SmartScreen](docs/RELEASING.md)

## Run it on your computer

You need Windows 10/11 (64-bit), [Node.js 22 or newer](https://nodejs.org) and Git.

```powershell
npm ci
npm start           # run from source (updates are off in this mode)
npm test            # unit tests
npm run test:screens # clicks through every screen of the app
npm run test:e2e    # builds, installs, updates and rolls back real copies of the app (several minutes)
npm run dist        # creates release\rozbill-1.0.0-setup.exe
```

`test:e2e` uses the development channel, so it does not touch an installed stable app. It replaces an installed "RozBill Dev".

## Publish the first release

1. Create a **public** GitHub repository. (To keep the source private, see "Private source code" in [RELEASING.md](docs/RELEASING.md).)
2. Run `npm run keys:generate`. It adds a public key to `update.config.json` and saves the private key in your user folder.
3. In GitHub, open Settings > Secrets and variables > Actions and add the secret `UPDATE_SIGNING_KEY` with the full contents of the private key file. Keep an offline backup of that file.
4. Commit and push everything to `main`. This publishes a staging build.
5. Publish to users:

   ```powershell
   git tag v1.0.0
   git push origin v1.0.0
   ```

6. When the Release workflow has finished, install the app from the `v1.0.0` release page.

For every later version: edit `RELEASE_NOTES.md` and commit all your changes, run `npm version patch` (this commits and creates the tag), then `git push --follow-tags`. Installed apps find it within about four hours, or at once with **Check for updates**.

## Make it your own

| Change | Where |
| --- | --- |
| App name and ID | `scripts/channels.cjs`, `productName` in `package.json`, `appName` in `update.config.json`, the title in `src/renderer/index.html`. Do this **before** the first release: changing them later creates a separate app that existing users will not be updated to. |
| Icon | `build/icon.ico` |
| Update server | `manifestUrl` in `update.config.json`. Any HTTPS file host works. |

## Folders

```
src/updater/     Update engine. No Electron code, so it is fully testable.
src/core/        Business rules, database, analysis. No Electron code.
src/net/         Encrypted connection between PCs in one business.
src/main/        Electron main process: index.ts chooses between app and supervisor mode.
src/preload/     The only bridge between the page and the main process.
src/renderer/    React interface.
scripts/         Key generation, manifest signing, code signing, channel names.
build/           Icon and installer customisation (NSIS).
tests/           Unit tests and the end-to-end update test.
.github/         CI and release workflows.
```
