# Going live

## Channels

| Push | Channel | Installed as | Version |
| --- | --- | --- | --- |
| `develop` | development | MyWindowsApp Dev | `1.2.0-dev.41` |
| `main` | staging | MyWindowsApp Staging | `1.2.0-staging.42` |
| tag `v1.2.0` | stable | MyWindowsApp | `1.2.0` |

They install side by side. After a stable release, raise the version in `package.json` on the branches.

- **Approval:** in Settings > Environments, add required reviewers to `stable`.
- **Required update:** start a line in `RELEASE_NOTES.md` with `[mandatory]`. The app tells people that the update is required; it does not force a restart.
- **Bad release:** publish a fixed version with a higher number. Apps never move to a lower version.

## What you need and what it costs

| Item | Cost |
| --- | --- |
| GitHub public repository, Actions and Releases | Free |
| Private repository | Uses your plan's included Actions minutes; Windows minutes count at a higher rate |
| Update server | None needed: GitHub Releases is the server |
| Update signing key (Ed25519) | Free, created by `npm run keys:generate` |
| Windows code signing | See below |

### Private source code

Installed apps have no GitHub login, so releases must be public. Keep the code private and publish to a second, public repository:

1. Create an empty public repository with one commit (for example a README).
2. Add the Actions **variable** `RELEASE_REPO` = `owner/that-repository`.
3. Add the **secret** `RELEASE_TOKEN`: a fine-grained token with Contents read/write on that repository only.

Do not turn on immutable releases for the repository that holds the `channel-*` releases, because the manifest is replaced there.

## Code signing

Updates are protected by the Ed25519 key even without a certificate. A certificate is what tells Windows and your users who made the app. Microsoft's [signing options](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options) (checked December 2026):

| Option | Cost | Available to |
| --- | --- | --- |
| Azure Artifact Signing | about $9.99/month | Organizations in USA, Canada, EU, UK; individuals in USA and Canada |
| OV certificate | $150-300/year | Worldwide |
| EV certificate | $400+/year | Worldwide |
| Microsoft Store (MSIX) | Free, Microsoft signs | Worldwide; needs a different package and uses Store updates instead of this updater |

**From India**, an OV certificate with a cloud signing service is the practical route outside the Store. EV no longer gives instant SmartScreen trust, so the extra cost brings little.

Set `publisherName` in `update.config.json` to the exact common name (CN) on the certificate, then configure **one** method:

| Method | Settings in GitHub |
| --- | --- |
| Cloud signing (OV/EV) | Secret `WINDOWS_SIGN_COMMAND`: your provider's command with `{file}` for the file name. The tool must be available on the runner; add an install step before the build if it is not. |
| Azure | Variables `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`; secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` |
| `.pfx` file | Secrets `CSC_LINK` (base64) and `CSC_KEY_PASSWORD` |

The workflow stops if a signature is missing, invalid, not timestamped or from another publisher.

**If the certificate name changes**, installed apps refuse the new publisher. First release a version signed with the *old* certificate whose `publisherName` is the *new* name. Then switch certificates.

## Replacing the update key

Run `npm run keys:generate` again and release once with the **old** secret. When users have that version, change `UPDATE_SIGNING_KEY` to the new key. If the old key leaked, also remove its entry from `publicKeys` in the next release.

## Defender, SmartScreen and antivirus

No design can guarantee that there will be no warnings. This one avoids the common causes: per-user installation without administrator rights, a standard NSIS installer, readable code, no changes to security settings, and one stable publisher identity.

- **Unsigned builds** show a strong SmartScreen warning, and some companies block them.
- **Signed builds** can also show a warning at first. Reputation builds over time, so keep the same certificate and do not re-upload changed files under the same version.
- **False positive in Defender:** submit the installer at <https://www.microsoft.com/wdsi/filesubmission> as a software developer. Other antivirus companies have similar forms.
- Never ask users to turn off their antivirus or add exclusions.

## Before the first public release

- [ ] CI is green on **windows-latest**, including the update and rollback test
- [ ] Private update key is backed up offline
- [ ] App name and ID are final
- [ ] `publisherName` is set and the installer's Properties > Digital Signatures shows it
- [ ] On a clean Windows 10 and a clean Windows 11 PC: install, update from one version to the next, and uninstall
- [ ] `stable` environment has a reviewer
