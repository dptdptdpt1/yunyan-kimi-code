# Yunyan desktop releases

This is an independent adaptation of Kimi Code, not an official Moonshot AI distribution. Update files are hosted in this repository's GitHub Releases; no dedicated update server is required.

## Setup

Configure these repository Actions secrets:

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE_P12` | Base64-encoded Developer ID Application certificate and private key exported as P12 |
| `APPLE_CERTIFICATE_PASSWORD` | P12 export password |
| `APPLE_NOTARIZATION_KEY_P8` | Base64-encoded App Store Connect API private key |
| `APPLE_NOTARIZATION_KEY_ID` | Notarization API key ID |
| `APPLE_NOTARIZATION_ISSUER_ID` | Notarization API issuer ID |

Keep credentials in GitHub Secrets, never in the repository. Missing signing configuration fails the workflow rather than producing unsigned updates.

## Publish

1. Increase the stable version in `apps/desktop/package.json`. The `v<version>` tag must not already exist.
2. Commit and push validated code. The workflow must be present on the default branch before it can be dispatched from Actions.
3. Run **Yunyan desktop release** against the intended branch and enter Chinese and English release notes.
4. The workflow builds signed, notarized Apple Silicon and Intel DMG/ZIP installers, verifies both, merges `latest-mac.yml`, and creates a draft Release with all assets.
5. Review the draft, source commit, and installers. Test installation and upgrading from an older version on a test machine, then publish the Release as Latest. Drafts are not offered as updates.

Installers use the name **Yunyan Work** and bundle identifier `com.yunyan.work.desktop`, separate from the official Kimi Code application. Development and packaged apps may use different Electron configuration directories; this workflow does not migrate development data.

## Update behavior

Packaged clients use this repository's Releases and the existing Electron download/install flow. Release notes come from `changelog.zh.md` and `changelog.en.md` attached to the matching version tag. Updates no longer use the upstream CDN or KAP's `update_channel` setting. Stable and Canary installations stay on their respective channels and cannot downgrade. Development and Preview builds do not check for updates.

This workflow publishes macOS stable releases only. Windows, Linux, and Canary publishing are not integrated here. No domestic mirror is configured; GitHub download failures surface as errors. Before the first public Release exists, checking for updates may fail; that does not mean the app is up to date.

## Resource provenance

Retain the upstream MIT copyright notice. Imported board assets are recorded in `src/renderer/yunyan/presets/sources.json` and originate from the Kimi application. The Kimi Code MIT license alone does not establish their redistribution rights; verify permission before distributing installers containing those assets.
