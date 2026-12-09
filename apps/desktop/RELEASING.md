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

This workflow publishes macOS stable releases only. Windows, Linux, and Canary publishing are not integrated here. Clients still use GitHub and surface download failures; their update source will not change before the GitCode mirror passes a real release acceptance run. Before the first public Release exists, checking for updates may fail; that does not mean the app is up to date.

## GitCode mirror

The public download repository is the [GitCode mirror](https://gitcode.com/m0_66925868/yunyan-kimi-code). GitCode source synchronization does not copy Release attachments. **Yunyan GitCode mirror** synchronizes published stable macOS releases.

1. Create a GitCode access token with Git push, Release management, and attachment upload permissions for the target repository. This repository uses a non-expiring token scoped to the mirror repository, as selected by the maintainer. Store it as the GitHub repository Actions secret `GITCODE_TOKEN`. Never embed it in source, clients, or download URLs.
2. Put the mirror workflow on the GitHub default branch (`yunyan/dev` for this project). After configuration, dispatch it with `verify-only` checked and no tag to check the public repository API, Release listing, and Git push authentication without uploading files or publishing a release. A stable tag is required when this option is unchecked. Publishing a stable Release manually triggers it; alternatively, dispatch **Yunyan GitCode mirror** with `v<version>`. A Release published by another workflow using `GITHUB_TOKEN` does not trigger this workflow; dispatch it manually in that case.
3. The workflow verifies GitHub SHA-256 asset digests, the update manifest version, both architectures' DMG/ZIP files, and SHA-512 checksums. It pushes the release commit to GitCode `main` and the original version tag without force-pushing.
4. It uploads unchanged attachments and verifies full anonymous downloads before replacing `latest-mac.yml` under the fixed `desktop-updates` tag, then marks the version Latest. Installer URLs in the channel manifest point to GitCode version tags; checksums remain unchanged.

The fixed update directory is `https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/`. GitCode does not provide GitHub's `releases/latest/download` file route.

Missing credentials, missing or corrupt files, mismatched source commits, and version rollback fail explicitly. Existing version attachments are never overwritten. After fixing a failure, manually rerun the workflow; existing attachments must still pass full download verification. Replacing a same-name channel attachment requires deleting it first, so replacement is not atomic. A failure during this step can temporarily leave the channel unavailable until a successful rerun. The first real release must validate token permissions, upload APIs, anonymous downloads, and a macOS client upgrade. Offline tests do not establish that the mirror is live.

## Resource provenance

Retain the upstream MIT copyright notice. Imported board assets are recorded in `src/renderer/yunyan/presets/sources.json` and originate from the Kimi application. The Kimi Code MIT license alone does not establish their redistribution rights; verify permission before distributing installers containing those assets.
